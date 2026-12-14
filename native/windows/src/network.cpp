#include "network.hpp"

#include <windows.h>
#include <winhttp.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <random>

#include "assets.hpp"
#include "json.hpp"

namespace qr {

struct NetworkClient::ReplayFetchState {
  std::atomic<bool> fetching{false};
  std::mutex mutex;
  bool ready = false;
  std::vector<ReplaySummary> replays;
  std::string err;
};

struct NetworkClient::WsHandle {
  HINTERNET handle = nullptr;
  std::mutex sendOpMutex;
  std::atomic<bool> shuttingDown{false};

  explicit WsHandle(HINTERNET h) : handle(h) {}
  ~WsHandle() {
    if (handle) {
      WinHttpCloseHandle(handle);
      handle = nullptr;
    }
  }
  WsHandle(const WsHandle&) = delete;
  WsHandle& operator=(const WsHandle&) = delete;
};

namespace {

constexpr size_t kMaxWsMessageBytes = 4u * 1024u * 1024u;  // 4 MiB cap against malformed fragmented frames

struct ScopedWinHttpHandle {
  HINTERNET h = nullptr;
  explicit ScopedWinHttpHandle(HINTERNET handle = nullptr) : h(handle) {}
  ~ScopedWinHttpHandle() { reset(); }
  void reset(HINTERNET next = nullptr) {
    if (h) WinHttpCloseHandle(h);
    h = next;
  }
  ScopedWinHttpHandle(const ScopedWinHttpHandle&) = delete;
  ScopedWinHttpHandle& operator=(const ScopedWinHttpHandle&) = delete;
};

std::string generateSessionUuid() {
  std::random_device rd;
  std::mt19937_64 rng(rd());
  uint64_t a = rng();
  uint64_t b = rng();
  char buf[40];
  std::snprintf(
      buf, sizeof(buf),
      "%08x-%04x-4%03x-%04x-%012llx",
      static_cast<unsigned>(a >> 32),
      static_cast<unsigned>((a >> 16) & 0xFFFFu),
      static_cast<unsigned>(a & 0x0FFFu),
      static_cast<unsigned>(((b >> 48) & 0x3FFFu) | 0x8000u),
      static_cast<unsigned long long>(b & 0xFFFFFFFFFFFFull));
  return buf;
}

json::Array deckToJson(const std::vector<std::string>& deck) {
  json::Array arr;
  arr.reserve(deck.size());
  for (const auto& id : deck) arr.emplace_back(id);
  return arr;
}

}  // namespace

ParsedEndpoint parseServerEndpoint(std::string_view input) {
  ParsedEndpoint ep;
  std::string s(input);
  // Trim whitespace
  auto isSpace = [](unsigned char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
  while (!s.empty() && isSpace(static_cast<unsigned char>(s.front()))) s.erase(s.begin());
  while (!s.empty() && isSpace(static_cast<unsigned char>(s.back()))) s.pop_back();

  if (s.empty()) s = "127.0.0.1:3000";

  std::string scheme;
  if (auto pos = s.find("://"); pos != std::string::npos) {
    scheme = s.substr(0, pos);
    std::transform(scheme.begin(), scheme.end(), scheme.begin(), [](unsigned char c) {
      return static_cast<char>(std::tolower(c));
    });
    s = s.substr(pos + 3);
  }
  ep.secure = (scheme == "wss" || scheme == "https");

  std::string pathStr = "/ws";
  if (auto slash = s.find('/'); slash != std::string::npos) {
    pathStr = s.substr(slash);
    if (pathStr.empty() || pathStr == "/") pathStr = "/ws";
    s = s.substr(0, slash);
  }

  std::string hostStr = s;
  uint16_t port = ep.secure ? 443 : 3000;
  if (auto colon = s.rfind(':'); colon != std::string::npos) {
    hostStr = s.substr(0, colon);
    std::string portStr = s.substr(colon + 1);
    int parsed = std::atoi(portStr.c_str());
    if (parsed > 0 && parsed <= 65535) port = static_cast<uint16_t>(parsed);
  }
  if (hostStr.empty()) hostStr = "127.0.0.1";

  ep.host = utf8ToWide(hostStr);
  ep.port = port;
  ep.path = utf8ToWide(pathStr);
  ep.normalizedDisplay = hostStr + ":" + std::to_string(port);
  return ep;
}

NetworkClient::NetworkClient()
    : sessionId_(generateSessionUuid()),
      replayState_(std::make_shared<ReplayFetchState>()) {}

NetworkClient::~NetworkClient() { stop(); }

void NetworkClient::start(const std::string& address) {
  {
    std::lock_guard<std::mutex> lock(addrMutex_);
    serverAddress_ = address.empty() ? "127.0.0.1:3000" : address;
  }
  if (running_.exchange(true)) {
    setServerAddress(address);
    return;
  }
  workerThread_ = std::thread([this]() { workerLoop(); });
  senderThread_ = std::thread([this]() { senderLoop(); });
}

void NetworkClient::setServerAddress(const std::string& address) {
  {
    std::lock_guard<std::mutex> lock(addrMutex_);
    serverAddress_ = address.empty() ? "127.0.0.1:3000" : address;
  }
  ++generation_;
  abortActiveHandles();
  sendCv_.notify_all();
}

void NetworkClient::stop() {
  if (!running_.exchange(false)) return;
  ++generation_;
  abortActiveHandles();
  sendCv_.notify_all();
  if (senderThread_.joinable()) senderThread_.join();
  if (workerThread_.joinable()) workerThread_.join();
  connected_.store(false);
  connecting_.store(false);
}

std::string NetworkClient::currentAddress() const {
  std::lock_guard<std::mutex> lock(addrMutex_);
  return serverAddress_;
}

std::string NetworkClient::sessionId() const {
  std::lock_guard<std::mutex> lock(addrMutex_);
  return sessionId_;
}

void NetworkClient::abortActiveHandles() {
  std::shared_ptr<WsHandle> ws;
  {
    std::lock_guard<std::mutex> lock(handleMutex_);
    ws = std::move(activeWs_);
  }
  if (ws && !ws->shuttingDown.exchange(true)) {
    // Serialize Shutdown with Send; handle stays valid until all shared_ptr owners drop it.
    std::lock_guard<std::mutex> opLock(ws->sendOpMutex);
    WinHttpWebSocketShutdown(ws->handle, WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS, nullptr, 0);
  }
}

void NetworkClient::enqueueRaw(std::string payload) {
  {
    std::lock_guard<std::mutex> lock(sendMutex_);
    if (sendQueue_.size() > 128) sendQueue_.pop_front();
    sendQueue_.push_back(std::move(payload));
  }
  sendCv_.notify_one();
}

void NetworkClient::pushEvent(ServerEvent ev) {
  std::lock_guard<std::mutex> lock(eventMutex_);
  // Never coalesce STATE_DELTA (sequential baseTick chain); only coalesce back-to-back full keyframes
  if (ev.type == ServerEventType::StateSnapshot && !ev.oneShotVfx && !eventQueue_.empty() &&
      eventQueue_.back().type == ServerEventType::StateSnapshot && !eventQueue_.back().oneShotVfx) {
    eventQueue_.back() = std::move(ev);
    return;
  }
  // Defensive queue cap if the UI thread stalls while window is minimized/dragged
  if (eventQueue_.size() >= 512) {
    eventQueue_.pop_front();
  }
  eventQueue_.push_back(std::move(ev));
}

std::vector<ServerEvent> NetworkClient::pollEvents() {
  std::vector<ServerEvent> out;
  std::lock_guard<std::mutex> lock(eventMutex_);
  out.reserve(eventQueue_.size());
  while (!eventQueue_.empty()) {
    out.push_back(std::move(eventQueue_.front()));
    eventQueue_.pop_front();
  }
  return out;
}

void NetworkClient::sendHello() {
  json::Object obj;
  obj["type"] = "HELLO";
  std::string sid, tok;
  {
    std::lock_guard<std::mutex> lock(addrMutex_);
    sid = sessionId_;
    tok = resumeToken_;
  }
  obj["sessionId"] = sid;
  if (!tok.empty()) obj["resumeToken"] = tok;
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendStartBot(
    const std::vector<std::string>& deck,
    bool infiniteElixir,
    const std::string& difficulty) {
  json::Object obj;
  obj["type"] = "START_BOT";
  obj["deck"] = deckToJson(deck);
  obj["infiniteElixir"] = infiniteElixir;
  if (difficulty == "easy" || difficulty == "normal" || difficulty == "hard") {
    obj["difficulty"] = difficulty;
  }
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendSetInfiniteElixir(bool enabled) {
  json::Object obj;
  obj["type"] = "SET_INFINITE_ELIXIR";
  obj["enabled"] = enabled;
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendQuickMatch(const std::vector<std::string>& deck) {
  json::Object obj;
  obj["type"] = "QUICK_MATCH";
  obj["deck"] = deckToJson(deck);
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendCreateRoom(const std::vector<std::string>& deck) {
  json::Object obj;
  obj["type"] = "CREATE_ROOM";
  obj["deck"] = deckToJson(deck);
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendJoinRoom(const std::string& roomCode, const std::vector<std::string>& deck) {
  json::Object obj;
  obj["type"] = "JOIN_ROOM";
  obj["roomCode"] = roomCode;
  obj["deck"] = deckToJson(deck);
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendCancelMatch() {
  json::Object obj;
  obj["type"] = "CANCEL_MATCH";
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendPlayCard(int slotIndex, float x, float y) {
  json::Object obj;
  obj["type"] = "PLAY_CARD";
  obj["slotIndex"] = slotIndex;
  obj["x"] = static_cast<double>(x);
  obj["y"] = static_cast<double>(y);
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendLeaveRoom() {
  json::Object obj;
  obj["type"] = "LEAVE_ROOM";
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendStartReplay(const std::string& replayId, int viewSide) {
  json::Object obj;
  obj["type"] = "START_REPLAY";
  obj["replayId"] = replayId;
  obj["viewSide"] = (viewSide == 1) ? 1 : 0;
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendReplayControl(
    std::optional<bool> paused,
    std::optional<int> speed,
    std::optional<int> viewSide) {
  json::Object obj;
  obj["type"] = "REPLAY_CONTROL";
  if (paused.has_value()) obj["paused"] = *paused;
  if (speed.has_value()) {
    int sp = (*speed == 2 || *speed == 4) ? *speed : 1;
    obj["speed"] = sp;
  }
  if (viewSide.has_value()) obj["viewSide"] = (*viewSide == 1) ? 1 : 0;
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::sendStopReplay() {
  json::Object obj;
  obj["type"] = "STOP_REPLAY";
  enqueueRaw(json::stringify(json::Value(std::move(obj))));
}

void NetworkClient::senderLoop() {
  while (running_.load()) {
    std::string payload;
    {
      std::unique_lock<std::mutex> lock(sendMutex_);
      sendCv_.wait(lock, [this]() {
        return !running_.load() || (connected_.load() && !sendQueue_.empty());
      });
      if (!running_.load()) break;
      if (!connected_.load() || sendQueue_.empty()) continue;
      payload = std::move(sendQueue_.front());
      sendQueue_.pop_front();
    }

    std::shared_ptr<WsHandle> ws;
    {
      std::lock_guard<std::mutex> lock(handleMutex_);
      ws = activeWs_;
    }
    if (!ws || ws->shuttingDown.load() || !connected_.load()) continue;

    DWORD err = ERROR_SUCCESS;
    {
      std::lock_guard<std::mutex> opLock(ws->sendOpMutex);
      if (ws->shuttingDown.load()) continue;
      err = WinHttpWebSocketSend(
          ws->handle,
          WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
          payload.empty() ? nullptr : const_cast<char*>(payload.data()),
          static_cast<DWORD>(payload.size()));
    }
    if (err != ERROR_SUCCESS) {
      abortActiveHandles();
    }
  }
}

void NetworkClient::workerLoop() {
  ScopedWinHttpHandle session(WinHttpOpen(
      L"QuadRoyaleNativeWin/1.0",
      WINHTTP_ACCESS_TYPE_NO_PROXY,
      WINHTTP_NO_PROXY_NAME,
      WINHTTP_NO_PROXY_BYPASS,
      0));
  if (!session.h) return;

  // Fast connect timeout (2.5s), infinite receive timeout for WebSocket streaming
  WinHttpSetTimeouts(session.h, 2500, 2500, 5000, 0);

  int backoffMs = 800;

  while (running_.load()) {
    uint64_t myGen = generation_.load();
    ParsedEndpoint ep = parseServerEndpoint(currentAddress());
    connecting_.store(true);

    ScopedWinHttpHandle connect(WinHttpConnect(session.h, ep.host.c_str(), ep.port, 0));
    if (connect.h) {
      DWORD flags = ep.secure ? WINHTTP_FLAG_SECURE : 0;
      ScopedWinHttpHandle request(WinHttpOpenRequest(
          connect.h, L"GET", ep.path.c_str(), nullptr,
          WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags));
      if (request.h) {
        std::shared_ptr<WsHandle> ws;
        if (WinHttpSetOption(request.h, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0) &&
            WinHttpSendRequest(request.h, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
            WinHttpReceiveResponse(request.h, nullptr)) {
          DWORD statusCode = 0;
          DWORD statusSize = sizeof(statusCode);
          if (WinHttpQueryHeaders(
                  request.h,
                  WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                  WINHTTP_HEADER_NAME_BY_INDEX,
                  &statusCode,
                  &statusSize,
                  WINHTTP_NO_HEADER_INDEX) &&
              statusCode == 101) {
            if (HINTERNET rawWs = WinHttpWebSocketCompleteUpgrade(request.h, 0)) {
              ws = std::make_shared<WsHandle>(rawWs);
            }
          }
        }
        // Close request handle right after upgrade (or failed handshake)
        request.reset();

        if (ws && running_.load() && generation_.load() == myGen) {
          {
            std::lock_guard<std::mutex> lock(handleMutex_);
            activeWs_ = ws;
          }

          backoffMs = 800;
          connecting_.store(false);
          connected_.store(true);
          {
            std::lock_guard<std::mutex> lock(sendMutex_);
            sendQueue_.clear();
          }
          ServerEvent ev;
          ev.type = ServerEventType::Connected;
          pushEvent(std::move(ev));
          sendHello();
          sendCv_.notify_all();

          std::string msgBuf;
          msgBuf.reserve(16384);
          std::vector<char> chunk(8192);

          while (running_.load() && generation_.load() == myGen) {
            DWORD bytesRead = 0;
            WINHTTP_WEB_SOCKET_BUFFER_TYPE bufType = WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE;
            DWORD err = WinHttpWebSocketReceive(
                ws->handle,
                chunk.data(),
                static_cast<DWORD>(chunk.size()),
                &bytesRead,
                &bufType);
            if (err != ERROR_SUCCESS) break;

            if (bufType == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) {
              break;
            }
            if (bufType == WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE ||
                bufType == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) {
              if (msgBuf.size() + bytesRead > kMaxWsMessageBytes) {
                break;
              }
              msgBuf.append(chunk.data(), bytesRead);
              if (bufType == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) {
                parseAndDispatchMessage(msgBuf);
                msgBuf.clear();
              }
            }
          }

          connected_.store(false);
          {
            std::lock_guard<std::mutex> lock(handleMutex_);
            if (activeWs_ == ws) activeWs_.reset();
          }
          // ws stays alive until senderLoop (if any) releases its shared_ptr; then ~WsHandle closes it safely.
          ServerEvent dev;
          dev.type = ServerEventType::Disconnected;
          pushEvent(std::move(dev));
        }
      }
    }

    connecting_.store(false);
    if (!running_.load()) break;

    // Immediate reconnect if address changed, otherwise exponential backoff up to 8s
    if (generation_.load() != myGen) {
      backoffMs = 800;
      continue;
    }

    int slept = 0;
    while (running_.load() && generation_.load() == myGen && slept < backoffMs) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
      slept += 100;
    }
    backoffMs = std::min(8000, backoffMs * 2);
  }
}

bool NetworkClient::parseServerMessageJson(const std::string& raw, ServerEvent& ev) {
  json::Value v;
  if (!json::parse(raw, v) || !v.isObject()) return false;

  const std::string& type = v["type"].asString();
  ev = ServerEvent{};

  if (type == "SESSION_READY") {
    ev.type = ServerEventType::SessionReady;
    ev.sessionId = v["sessionId"].asString();
    ev.resumed = v["resumed"].asBool(false);
    ev.message = v["resumeToken"].asString();  // Temporarily carry resumeToken for caller
  } else if (type == "OPPONENT_STATUS") {
    ev.type = ServerEventType::OpponentStatus;
    ev.opponentConnected = v["connected"].asBool(true);
    ev.graceSeconds = v["graceSeconds"].asInt(0);
  } else if (type == "ROOM_CREATED") {
    ev.type = ServerEventType::RoomCreated;
    ev.roomCode = v["roomCode"].asString();
  } else if (type == "MATCH_WAITING") {
    ev.type = ServerEventType::MatchWaiting;
    ev.mode = v["mode"].asString();
    ev.roomCode = v["roomCode"].asString();
  } else if (type == "MATCH_STARTED") {
    ev.type = ServerEventType::MatchStarted;
    ev.mySide = v["mySide"].asInt(0);
    ev.mode = v["mode"].asStringOr("bot");
    ev.roomCode = v["roomCode"].asString();
    ev.resumed = v["resumed"].asBool(false);
  } else if (type == "STATE_SNAPSHOT") {
    ev.type = ServerEventType::StateSnapshot;
    ev.snapshot = hydrateSnapshot(v["snapshot"], nullptr, &ev.oneShotVfx);
  } else if (type == "STATE_DELTA") {
    ev.type = ServerEventType::StateDelta;
    ev.delta = parseStateDelta(v["delta"]);
  } else if (type == "REPLAY_STATE") {
    ev.type = ServerEventType::ReplayState;
    ev.replayId = v["replayId"].asString();
    ev.replayTick = v["tick"].asInt(0);
    ev.replayTotalTicks = v["totalTicks"].asInt(0);
    int sp = v["speed"].asInt(1);
    ev.replaySpeed = (sp == 2 || sp == 4) ? sp : 1;
    ev.replayPaused = v["paused"].asBool(false);
    ev.replayViewSide = (v["viewSide"].asInt(0) == 1) ? 1 : 0;
    ev.replayEnded = v["ended"].asBool(false);
  } else if (type == "PLAY_REJECTED") {
    ev.type = ServerEventType::PlayRejected;
    ev.message = v["reason"].asStringOr("出牌失败");
  } else if (type == "MATCH_ENDED") {
    ev.type = ServerEventType::MatchEnded;
    if (const auto* w = v.get("winner")) {
      if (w->isString()) ev.winner = w->asString();
      else if (w->isNumber()) ev.winner = std::to_string(w->asInt(0));
    }
    const auto& cr = v["crowns"].asArray();
    if (cr.size() >= 2) {
      ev.crowns[0] = cr[0].asInt(0);
      ev.crowns[1] = cr[1].asInt(0);
    }
    ev.message = v["reason"].asString();
  } else if (type == "ERROR") {
    ev.type = ServerEventType::ErrorMsg;
    ev.message = v["message"].asStringOr("服务器错误");
  } else {
    return false;
  }
  return true;
}

bool NetworkClient::parseAndDispatchMessage(const std::string& raw) {
  ServerEvent ev;
  if (!parseServerMessageJson(raw, ev)) return false;

  if (ev.type == ServerEventType::SessionReady) {
    std::string tok = std::move(ev.message);
    ev.message.clear();
    if (!ev.sessionId.empty() || !tok.empty()) {
      std::lock_guard<std::mutex> lock(addrMutex_);
      if (!ev.sessionId.empty()) sessionId_ = ev.sessionId;
      if (!tok.empty()) resumeToken_ = std::move(tok);
    }
  }

  pushEvent(std::move(ev));
  return true;
}

bool NetworkClient::isFetchingReplays() const {
  return replayState_ && replayState_->fetching.load();
}

void NetworkClient::fetchReplaysAsync() {
  auto state = replayState_;
  if (!state || state->fetching.exchange(true)) return;
  std::string addr = currentAddress();
  std::thread([state, addr]() {
    std::vector<ReplaySummary> result;
    std::string err;

    ParsedEndpoint ep = parseServerEndpoint(addr);
    ScopedWinHttpHandle sess(WinHttpOpen(
        L"QuadRoyaleNativeWin/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!sess.h) {
      err = "WinHTTP 初始化失败";
    } else {
      WinHttpSetTimeouts(sess.h, 2500, 2500, 4000, 4000);
      ScopedWinHttpHandle conn(WinHttpConnect(sess.h, ep.host.c_str(), ep.port, 0));
      if (!conn.h) {
        err = "无法连接服务器";
      } else {
        DWORD flags = ep.secure ? WINHTTP_FLAG_SECURE : 0;
        ScopedWinHttpHandle req(WinHttpOpenRequest(
            conn.h, L"GET", L"/api/replays", nullptr,
            WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags));
        if (!req.h ||
            !WinHttpSendRequest(req.h, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
            !WinHttpReceiveResponse(req.h, nullptr)) {
          err = "请求 /api/replays 失败（请确认服务端已启动）";
        } else {
          DWORD statusCode = 0;
          DWORD statusSize = sizeof(statusCode);
          WinHttpQueryHeaders(
              req.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
              WINHTTP_HEADER_NAME_BY_INDEX, &statusCode, &statusSize, WINHTTP_NO_HEADER_INDEX);
          if (statusCode != 200) {
            err = "服务端返回 HTTP " + std::to_string(statusCode);
          } else {
            std::string body;
            body.reserve(8192);
            std::vector<char> buf(4096);
            DWORD avail = 0;
            while (WinHttpQueryDataAvailable(req.h, &avail) && avail > 0) {
              DWORD toRead = std::min<DWORD>(avail, static_cast<DWORD>(buf.size()));
              DWORD got = 0;
              if (!WinHttpReadData(req.h, buf.data(), toRead, &got) || got == 0) break;
              if (body.size() + got > 2u * 1024u * 1024u) break;
              body.append(buf.data(), got);
            }
            json::Value parsed;
            if (json::parse(body, parsed)) {
              result = parseReplayList(parsed);
            } else {
              err = "战报 JSON 解析失败";
            }
          }
        }
      }
    }

    {
      std::lock_guard<std::mutex> lock(state->mutex);
      state->replays = std::move(result);
      state->err = std::move(err);
      state->ready = true;
    }
    state->fetching.store(false);
  }).detach();
}

bool NetworkClient::pollReplays(std::vector<ReplaySummary>& outReplays, std::string& outErr) {
  if (!replayState_) return false;
  std::lock_guard<std::mutex> lock(replayState_->mutex);
  if (!replayState_->ready) return false;
  replayState_->ready = false;
  outReplays = std::move(replayState_->replays);
  outErr = std::move(replayState_->err);
  return true;
}

}  // namespace qr
