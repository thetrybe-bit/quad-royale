#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "game_data.hpp"

namespace qr {

enum class ServerEventType {
  Connected,
  Disconnected,
  SessionReady,
  OpponentStatus,
  RoomCreated,
  MatchWaiting,
  MatchStarted,
  StateSnapshot,
  StateDelta,
  ReplayState,
  PlayRejected,
  MatchEnded,
  ErrorMsg
};

struct ServerEvent {
  ServerEventType type = ServerEventType::ErrorMsg;
  std::string sessionId;
  bool resumed = false;
  bool opponentConnected = true;
  int graceSeconds = 0;
  std::string roomCode;
  std::string mode;     // "bot", "pvp", "quick", "room"
  int mySide = 0;
  std::string winner;   // "0", "1", "draw"
  int crowns[2] = {0, 0};
  std::string message;  // reason / error text
  bool oneShotVfx = false;
  GameStateSnapshot snapshot;
  GameStateDelta delta;

  // REPLAY_STATE fields (matching shared/types.ts)
  std::string replayId;
  int replayTick = 0;
  int replayTotalTicks = 0;
  int replaySpeed = 1;
  bool replayPaused = false;
  int replayViewSide = 0;
  bool replayEnded = false;
};

struct ParsedEndpoint {
  std::wstring host = L"127.0.0.1";
  uint16_t port = 3000;
  std::wstring path = L"/ws";
  bool secure = false;
  std::string normalizedDisplay = "127.0.0.1:3000";
};

ParsedEndpoint parseServerEndpoint(std::string_view input);

class NetworkClient {
 public:
  NetworkClient();
  ~NetworkClient();

  NetworkClient(const NetworkClient&) = delete;
  NetworkClient& operator=(const NetworkClient&) = delete;

  void start(const std::string& address);
  void setServerAddress(const std::string& address);
  void stop();

  bool isConnected() const { return connected_.load(); }
  bool isConnecting() const { return connecting_.load(); }
  std::string currentAddress() const;
  std::string sessionId() const;

  // All 12 ClientMessage protocol methods (matching shared/types.ts)
  void sendHello();
  void sendStartBot(const std::vector<std::string>& deck, bool infiniteElixir, const std::string& difficulty = "normal");
  void sendSetInfiniteElixir(bool enabled);
  void sendQuickMatch(const std::vector<std::string>& deck);
  void sendCreateRoom(const std::vector<std::string>& deck);
  void sendJoinRoom(const std::string& roomCode, const std::vector<std::string>& deck);
  void sendCancelMatch();
  void sendPlayCard(int slotIndex, float x, float y);
  void sendLeaveRoom();
  void sendStartReplay(const std::string& replayId, int viewSide = 0);
  void sendReplayControl(std::optional<bool> paused, std::optional<int> speed, std::optional<int> viewSide);
  void sendStopReplay();

  // Helper exposed for --smoke-test protocol verification
  static bool parseServerMessageJson(const std::string& raw, ServerEvent& outEvent);

  // Drain incoming events on the UI/main thread
  std::vector<ServerEvent> pollEvents();

  // Asynchronous HTTP GET /api/replays via WinHTTP
  void fetchReplaysAsync();
  bool pollReplays(std::vector<ReplaySummary>& outReplays, std::string& outErr);
  bool isFetchingReplays() const;

 private:
  void enqueueRaw(std::string payload);
  void pushEvent(ServerEvent ev);
  void workerLoop();
  void abortActiveHandles();
  bool parseAndDispatchMessage(const std::string& raw);

  std::atomic<bool> running_{false};
  std::atomic<bool> connected_{false};
  std::atomic<bool> connecting_{false};
  std::atomic<uint64_t> generation_{0};

  mutable std::mutex addrMutex_;
  std::string serverAddress_ = "127.0.0.1:3000";
  std::string sessionId_;
  std::string resumeToken_;

  struct WsHandle;

  std::mutex handleMutex_;
  std::shared_ptr<WsHandle> activeWs_;

  std::mutex sendMutex_;
  std::deque<std::string> sendQueue_;
  std::condition_variable sendCv_;

  std::mutex eventMutex_;
  std::deque<ServerEvent> eventQueue_;

  struct ReplayFetchState;
  std::shared_ptr<ReplayFetchState> replayState_;

  std::thread workerThread_;
  std::thread senderThread_;
  void senderLoop();
};

}  // namespace qr
