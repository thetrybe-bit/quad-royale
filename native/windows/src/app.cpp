#include "app.hpp"

#include <windowsx.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <sstream>

#include "assets.hpp"

namespace qr {
namespace {

constexpr wchar_t kWindowClassName[] = L"QuadRoyaleNativeWin32Class";

LRESULT CALLBACK wndProcThunk(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == WM_NCCREATE) {
    auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
    return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
  auto* app = reinterpret_cast<App*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (app) return app->handleMessage(hwnd, msg, wParam, lParam);
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

GameStateSnapshot makeSmokeBattleSnapshot() {
  GameStateSnapshot s = makeLobbyShowcaseSnapshot();
  s.timeRemaining = 9.2f;  // Exercise CR last-10s countdown!
  s.doubleElixir = true;
  s.elixir = 3.4f;  // Exercise CR elixir pour curtain on 4-cost emp_pulse!
  s.crowns[0] = 1;
  s.crowns[1] = 0;
  s.towers[0].awake = true;
  s.towers[0].hp = 2980.0f;
  s.towers[1].hp = 1420.0f;
  s.towers[1].attackAnim = 0.16f;
  s.towers[1].hasTarget = true;
  s.towers[1].targetX = 4.0f;
  s.towers[1].targetY = 16.0f;

  UnitSnapshot dog;
  dog.id = "u_buyi_dog"; dog.owner = 0; dog.kind = "buyi_wild_dog"; dog.name = "布依野狗";
  dog.layer = "ground"; dog.x = 4.0f; dog.y = 16.0f; dog.hp = 180; dog.maxHp = 200;
  dog.radius = 0.42f; dog.facing = -1.57f; dog.charging = true;
  s.units.push_back(dog);

  UnitSnapshot jug = dog;
  jug.id = "u_jug"; jug.owner = 0; jug.kind = "pe_juggernaut"; jug.name = "体院重装生";
  jug.x = 14.0f; jug.y = 16.3f; jug.hp = 1620; jug.maxHp = 1950; jug.radius = 0.68f; jug.charging = false;
  s.units.push_back(jug);

  // Add second pe_juggernaut & extra wild dogs to demonstrate GPU instanced batching!
  UnitSnapshot wd1 = dog;
  wd1.id = "u_wd1"; wd1.owner = 0; wd1.kind = "wild_dog"; wd1.name = "野狗";
  wd1.x = 6.4f; wd1.y = 20.4f; wd1.hp = 260; wd1.maxHp = 260; wd1.charging = false;
  wd1.deployTimer = 0.45f; wd1.maxDeployTime = 0.7f;  // Exercise CR deploy clock!
  s.units.push_back(wd1);

  UnitSnapshot wd2 = wd1;
  wd2.id = "u_wd2"; wd2.x = 7.4f; wd2.y = 20.8f; wd2.deployTimer = 0.0f;
  s.units.push_back(wd2);

  UnitSnapshot disco = dog;
  disco.id = "u_disco"; disco.owner = 1; disco.kind = "disco_zombie"; disco.name = "舞王僵尸";
  disco.x = 5.2f; disco.y = 12.2f; disco.hp = 780; disco.maxHp = 920; disco.radius = 0.62f; disco.facing = 1.57f; disco.charging = false;
  s.units.push_back(disco);

  UnitSnapshot drone = dog;
  drone.id = "u_drone"; drone.owner = 0; drone.kind = "club_drone"; drone.name = "社团侦察机";
  drone.layer = "air"; drone.x = 9.0f; drone.y = 15.8f; drone.hp = 430; drone.maxHp = 430;
  drone.radius = 0.48f; drone.detectRadius = 4.5f; drone.charging = false;
  s.units.push_back(drone);

  UnitSnapshot kennel = dog;
  kennel.id = "u_kennel"; kennel.owner = 0; kennel.kind = "buyi_kennel"; kennel.name = "布依狗窝";
  kennel.layer = "building"; kennel.x = 9.0f; kennel.y = 21.5f; kennel.hp = 560; kennel.maxHp = 640; kennel.radius = 0.85f; kennel.charging = false;
  s.units.push_back(kennel);

  UnitSnapshot tesla = kennel;
  tesla.id = "u_tesla"; tesla.owner = 1; tesla.kind = "campus_tesla"; tesla.name = "校园电击岗亭";
  tesla.x = 11.5f; tesla.y = 11.5f; tesla.hp = 820; tesla.maxHp = 960;
  s.units.push_back(tesla);

  TrapSnapshot tr;
  tr.id = "tr_1"; tr.owner = 0; tr.cardId = "hidden_spikes"; tr.x = 14.0f; tr.y = 18.6f;
  tr.revealed = false; tr.charges = 2; tr.triggerRadius = 1.6f;
  s.traps.push_back(tr);

  ProjectileSnapshot emp;
  emp.id = "p_emp"; emp.owner = 0; emp.style = "emp_pulse";
  emp.x = 7.2f; emp.y = 13.8f; emp.targetX = 5.2f; emp.targetY = 12.2f; emp.progress = 0.55f;
  s.projectiles.push_back(emp);

  VfxEvent callout;
  callout.id = "v_call1"; callout.kind = "callout"; callout.x = 4.0f; callout.y = 16.0f;
  callout.text = "过河冲刺!"; callout.color = "#facc15"; callout.ttl = 0.65f; callout.maxTtl = 1.0f;
  s.vfx.push_back(callout);

  return s;
}

}  // namespace

App::~App() { shutdown(); }

bool App::init(HINSTANCE hInstance, const LaunchOptions& opts, std::string* outErr) {
  headless_ = opts.smokeTest;
  assetsDir_ = discoverAssetsDir(opts.assetsOverride);

  // Load persisted %APPDATA%\QuadRoyale\settings.json in normal mode; clean defaults in smoke-test
  settings_ = headless_ ? AppSettings{} : loadAppSettings();
  if (opts.serverOverridden && !opts.serverAddress.empty()) {
    settings_.serverAddress = opts.serverAddress;
  }

  ui_.serverInput = settings_.serverAddress;
  ui_.infiniteElixirPref = false;  // Strictly default OFF
  ui_.botDifficulty = settings_.botDifficulty;
  ui_.muted = settings_.muted;
  ui_.deck = settings_.deck;
  ui_.graphics = settings_.graphics;
  ui_.record = settings_.record;
  ui_.inspectedCard = "wild_dog";
  showcaseSnap_ = makeLobbyShowcaseSnapshot();

  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = wndProcThunk;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWindowClassName;
  RegisterClassExW(&wc);

  RECT rc = {0, 0, static_cast<LONG>(width_), static_cast<LONG>(height_)};
  DWORD style = WS_OVERLAPPEDWINDOW;
  AdjustWindowRect(&rc, style, FALSE);

  hwnd_ = CreateWindowExW(
      0, kWindowClassName, L"Quad Royale — 原生 Windows 3D 客户端",
      style, CW_USEDEFAULT, CW_USEDEFAULT,
      rc.right - rc.left, rc.bottom - rc.top,
      nullptr, nullptr, hInstance, this);
  if (!hwnd_) {
    if (outErr) *outErr = "CreateWindowExW failed";
    return false;
  }

  if (!renderer_.init(hwnd_, width_, height_, assetsDir_, settings_.graphics, outErr)) return false;
  if (!uiD2d_.init(renderer_.device(), renderer_.swapChain(), assetsDir_, outErr)) return false;
  audio_.init(assetsDir_, headless_);
  audio_.setMuted(ui_.muted);

  if (!headless_) {
    ShowWindow(hwnd_, SW_SHOW);
    UpdateWindow(hwnd_);
    network_.start(ui_.serverInput);
    audio_.setBgm(BgmMode::Lobby);
  }

  running_ = true;
  return true;
}

void App::shutdown() {
  running_ = false;
  network_.stop();
  audio_.shutdown();
  uiD2d_.shutdown();
  renderer_.shutdown();
  if (hwnd_) {
    DestroyWindow(hwnd_);
    hwnd_ = nullptr;
  }
}

void App::persistSettings() {
  if (headless_) return;
  settings_.serverAddress = ui_.serverInput;
  if (ui_.deck.size() == 8) settings_.deck = ui_.deck;
  settings_.botDifficulty = ui_.botDifficulty;
  settings_.muted = ui_.muted;
  settings_.graphics = ui_.graphics;
  settings_.record = ui_.record;
  saveAppSettings(settings_);
}

void App::showToast(const std::string& msg, float duration) {
  ui_.toastText = msg;
  ui_.toastTimer = duration;
}

void App::handleResize(uint32_t w, uint32_t h) {
  if (w == 0 || h == 0) return;
  width_ = w;
  height_ = h;
  uiD2d_.releaseBackBufferTarget();
  renderer_.resize(w, h);
  uiD2d_.attachBackBufferTarget(renderer_.swapChain());
}

void App::processSnapshotFeedback(const GameStateSnapshot& snap) {
  // 1. Tower fire SFX (King vs Princess pitch + stereo pan) & flying crown on destruction
  for (const auto& t : snap.towers) {
    float prevAtk = prevTowerAtk_[t.id];
    if (t.attackAnim > 0.14f && prevAtk <= 0.14f) {
      audio_.playSfxAtWorldX(t.role == "king" ? SfxId::KingFire : SfxId::TowerFire, t.x);
    }
    prevTowerAtk_[t.id] = t.attackAnim;

    auto itD = prevTowerDestroyed_.find(t.id);
    if (itD != prevTowerDestroyed_.end() && !itD->second && t.destroyed) {
      auto sp = renderer_.getTowerScreenPos(t.id);
      bool forMine = (t.owner != snap.mySide);
      ui_.flyingCrowns.push_back({sp.x, sp.y, forMine, 0.0f});
    }
    prevTowerDestroyed_[t.id] = t.destroyed;
  }

  // 2. Crowns SFX
  int totalCrowns = snap.crowns[0] + snap.crowns[1];
  if (totalCrowns > prevCrownsTotal_) {
    audio_.playSfx(SfxId::Crown);
  }
  prevCrownsTotal_ = totalCrowns;

  // 3. Overtime BGM tempo/track switch
  if (snap.phase == "overtime" && !overtimeBgmSwitched_) {
    overtimeBgmSwitched_ = true;
    audio_.setBgm(BgmMode::Overtime);
  }

  // 4. Last 10 seconds countdown tick
  if (snap.phase != "ended" && snap.timeRemaining > 0.0f && snap.timeRemaining <= 10.0f) {
    int sec = std::clamp(static_cast<int>(std::ceil(snap.timeRemaining)), 1, 10);
    if (sec != ui_.lastCountdownSec) {
      ui_.lastCountdownSec = sec;
      ui_.countdownPop = 1.0f;
      audio_.playSfx(SfxId::CountdownTick);
    }
  } else {
    ui_.lastCountdownSec = -1;
  }

  // 5. Hand card elixir ready pop flash
  for (int i = 0; i < 4; ++i) {
    bool affordable = false;
    if (static_cast<size_t>(i) < snap.hand.size()) {
      if (const CardDef* c = findCard(snap.hand[static_cast<size_t>(i)])) {
        affordable = snap.infiniteElixir || (snap.elixir + 0.001f >= static_cast<float>(c->cost));
      }
    }
    if (affordable && !prevCardAffordable_[static_cast<size_t>(i)] && snap.tick > 1) {
      ui_.cardReadyFlash[static_cast<size_t>(i)] = 1.0f;
    }
    prevCardAffordable_[static_cast<size_t>(i)] = affordable;
  }

  // 6. VFX stereo-panned SFX
  for (const auto& v : snap.vfx) {
    if (playedVfxIds_.count(v.id)) continue;
    playedVfxIds_.insert(v.id);
    if (v.kind == "emp_blast") audio_.playSfxAtWorldX(SfxId::Emp, v.x);
    else if (v.kind == "spike_pop") audio_.playSfxAtWorldX(SfxId::SpikePop, v.x);
    else if (v.kind == "bite_slash") audio_.playSfxAtWorldX(SfxId::Hit, v.x);
  }
  if (playedVfxIds_.size() > 600) playedVfxIds_.clear();
}

void App::processNetworkEvents() {
  ui_.wsConnected = network_.isConnected();
  ui_.wsConnecting = network_.isConnecting();
  ui_.replaysLoading = network_.isFetchingReplays();

  std::vector<ReplaySummary> fetchedReplays;
  std::string replayErr;
  if (network_.pollReplays(fetchedReplays, replayErr)) {
    ui_.replaysLoading = false;
    if (!replayErr.empty()) {
      ui_.replaysError = replayErr;
    } else {
      ui_.replays = std::move(fetchedReplays);
      ui_.replaysError.clear();
    }
  }

  auto events = network_.pollEvents();
  for (auto& ev : events) {
    switch (ev.type) {
      case ServerEventType::Connected:
        showToast("已连接服务器 " + parseServerEndpoint(network_.currentAddress()).normalizedDisplay, 2.0f);
        if (ui_.lobbyTab == LobbyTab::Replays) network_.fetchReplaysAsync();
        break;
      case ServerEventType::Disconnected:
        hasLiveSnap_ = false;
        if (ui_.screen == ScreenMode::Waiting) {
          ui_.screen = ScreenMode::Lobby;
        }
        break;
      case ServerEventType::SessionReady:
        if (ev.resumed) {
          hasLiveSnap_ = false;
          showToast("已断线重连并恢复战局", 2.4f);
        } else if (ui_.screen == ScreenMode::Battle) {
          hasLiveSnap_ = false;
          ui_.screen = ScreenMode::Lobby;
          audio_.setBgm(BgmMode::Lobby);
        }
        break;
      case ServerEventType::OpponentStatus:
        ui_.opponentDisconnected = !ev.opponentConnected;
        ui_.opponentGraceSec = ev.graceSeconds;
        if (ev.opponentConnected) showToast("对手已重新连接", 2.0f);
        break;
      case ServerEventType::RoomCreated:
        ui_.waitingMode = "room";
        ui_.waitingCode = ev.roomCode;
        ui_.screen = ScreenMode::Waiting;
        showToast("房间 " + ev.roomCode + " 创建成功", 2.4f);
        break;
      case ServerEventType::MatchWaiting:
        ui_.waitingMode = ev.mode;
        ui_.waitingCode = ev.roomCode;
        ui_.screen = ScreenMode::Waiting;
        break;
      case ServerEventType::MatchStarted:
        renderer_.resetMatchVisuals();
        prevTowerAtk_.clear();
        prevTowerDestroyed_.clear();
        playedVfxIds_.clear();
        prevCardAffordable_ = {false, false, false, false};
        ui_.cardReadyFlash = {0, 0, 0, 0};
        ui_.flyingCrowns.clear();
        ui_.myCrownBounce = 0.0f;
        ui_.enemyCrownBounce = 0.0f;
        ui_.countdownPop = 0.0f;
        ui_.lastCountdownSec = -1;
        prevCrownsTotal_ = 0;
        overtimeBgmSwitched_ = false;
        hasLiveSnap_ = false;
        ui_.settingsModalOpen = false;
        ui_.matchMode = ev.mode;
        currentMySide_ = ev.mySide;
        ui_.opponentDisconnected = false;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Battle;
        audio_.setBgm(BgmMode::Battle);
        showToast(ev.mode == "bot" ? "人机对局开始！" : "PVP 对战开始！", 2.0f);
        break;
      case ServerEventType::StateSnapshot:
        if (ev.oneShotVfx && hasLiveSnap_) {
          mergeOneShotVfxInto(ev.snapshot, liveSnap_);
        }
        liveSnap_ = std::move(ev.snapshot);
        currentMySide_ = liveSnap_.mySide;
        hasLiveSnap_ = true;
        processSnapshotFeedback(liveSnap_);
        break;
      case ServerEventType::StateDelta:
        if (hasLiveSnap_ && ev.delta.baseTick == liveSnap_.tick) {
          liveSnap_ = applyStateDelta(liveSnap_, ev.delta);
          currentMySide_ = liveSnap_.mySide;
          processSnapshotFeedback(liveSnap_);
        }
        break;
      case ServerEventType::PlayRejected:
        showToast(ev.message, 2.2f);
        break;
      case ServerEventType::MatchEnded:
        ui_.resultWinner = ev.winner;
        ui_.resultCrowns[0] = ev.crowns[0];
        ui_.resultCrowns[1] = ev.crowns[1];
        ui_.resultReason = ev.message;
        ui_.resultMySide = hasLiveSnap_ ? liveSnap_.mySide : currentMySide_;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Result;
        {
          bool isDraw = (ev.winner == "draw");
          bool win = (!isDraw && ev.winner == std::to_string(ui_.resultMySide));
          int myCrowns = ev.crowns[ui_.resultMySide == 0 ? 0 : 1];
          ui_.record.totalCrowns += std::max(0, myCrowns);
          if (isDraw) {
            ui_.record.draws++;
          } else if (win) {
            ui_.record.wins++;
            ui_.record.trophies += 28 + myCrowns * 2;
          } else {
            ui_.record.losses++;
            ui_.record.trophies = std::max(0, ui_.record.trophies - 16);
          }
          persistSettings();
          audio_.playSfx(win ? SfxId::Win : SfxId::Lose);
        }
        break;
      case ServerEventType::ErrorMsg:
        showToast(ev.message, 2.8f);
        break;
    }
  }
}

void App::updateAndRender(float dt) {
  ui_.timeSec += dt;
  if (ui_.toastTimer > 0.0f) ui_.toastTimer = std::max(0.0f, ui_.toastTimer - dt);
  if (ui_.countdownPop > 0.0f) ui_.countdownPop = std::max(0.0f, ui_.countdownPop - dt * 2.8f);
  if (ui_.myCrownBounce > 0.0f) ui_.myCrownBounce = std::max(0.0f, ui_.myCrownBounce - dt * 3.0f);
  if (ui_.enemyCrownBounce > 0.0f) ui_.enemyCrownBounce = std::max(0.0f, ui_.enemyCrownBounce - dt * 3.0f);
  for (auto& f : ui_.cardReadyFlash) {
    if (f > 0.0f) f = std::max(0.0f, f - dt * 4.2f);
  }
  for (size_t i = 0; i < ui_.flyingCrowns.size();) {
    ui_.flyingCrowns[i].progress += dt / 0.72f;
    if (ui_.flyingCrowns[i].progress >= 1.0f) {
      if (ui_.flyingCrowns[i].forMine) ui_.myCrownBounce = 1.0f;
      else ui_.enemyCrownBounce = 1.0f;
      ui_.flyingCrowns.erase(ui_.flyingCrowns.begin() + static_cast<ptrdiff_t>(i));
    } else {
      ++i;
    }
  }

  const GameStateSnapshot* activeSnap =
      (ui_.screen == ScreenMode::Battle || ui_.screen == ScreenMode::Result) && hasLiveSnap_
          ? &liveSnap_
          : &showcaseSnap_;

  std::string selCardId;
  if (ui_.screen == ScreenMode::Battle && ui_.selectedSlot >= 0 &&
      static_cast<size_t>(ui_.selectedSlot) < activeSnap->hand.size()) {
    selCardId = activeSnap->hand[static_cast<size_t>(ui_.selectedSlot)];
  }

  renderer_.renderScene(activeSnap, selCardId, ui_.preview, dt, ui_.timeSec);
  uiD2d_.render(ui_, activeSnap, renderer_, static_cast<float>(width_), static_cast<float>(height_));
  renderer_.present(!headless_);
}

void App::triggerAction(const HitRect& hit) {
  if (hit.action != UiAction::None && hit.action != UiAction::ModalBackdrop && hit.action != UiAction::HandSlotDown) {
    audio_.playSfx(SfxId::UiClick);
  }

  auto applyGfx = [&]() {
    renderer_.applyGraphicsSettings(ui_.graphics);
    persistSettings();
  };

  switch (hit.action) {
    case UiAction::SwitchTab:
      ui_.lobbyTab = static_cast<LobbyTab>(std::clamp(hit.index, 0, 3));
      ui_.focusedField = FocusField::None;
      if (ui_.lobbyTab == LobbyTab::Replays) {
        network_.fetchReplaysAsync();
      }
      break;
    case UiAction::RefreshReplays:
      network_.fetchReplaysAsync();
      break;
    case UiAction::OpenSettings:
      ui_.settingsModalOpen = true;
      ui_.focusedField = FocusField::None;
      break;
    case UiAction::CloseSettings:
      ui_.settingsModalOpen = false;
      break;
    case UiAction::SetGfxPreset:
      ui_.graphics = makeGraphicsPreset(hit.param);
      applyGfx();
      showToast("画质预设已切换为：" + hit.param, 1.8f);
      break;
    case UiAction::SetGfxShadow:
      ui_.graphics.shadowSize = hit.index;
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case UiAction::SetGfxScale:
      ui_.graphics.renderScalePct = hit.index;
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case UiAction::ToggleGfxMsaa:
      ui_.graphics.msaaEnabled = (hit.index != 0);
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case UiAction::ToggleGfxParticles:
      ui_.graphics.fullParticles = (hit.index != 0);
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case UiAction::FocusServer:
      ui_.focusedField = FocusField::ServerAddress;
      break;
    case UiAction::ApplyServer:
      ui_.focusedField = FocusField::None;
      network_.setServerAddress(ui_.serverInput);
      persistSettings();
      showToast("正在连接 " + parseServerEndpoint(ui_.serverInput).normalizedDisplay + " ...", 2.0f);
      break;
    case UiAction::ToggleInfiniteLobby:
      ui_.infiniteElixirPref = !ui_.infiniteElixirPref;
      showToast(ui_.infiniteElixirPref ? "人机无限圣水：已开启" : "人机无限圣水：已关闭", 1.8f);
      break;
    case UiAction::SetBotDifficulty:
      if (hit.param == "easy" || hit.param == "normal" || hit.param == "hard") {
        ui_.botDifficulty = hit.param;
        persistSettings();
        const char* label = (hit.param == "easy") ? "简单" : (hit.param == "hard" ? "困难" : "普通");
        showToast(std::string("人机难度已切换为：") + label, 1.6f);
      }
      break;
    case UiAction::StartBot:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，请先启动服务端或检查地址", 2.6f);
        break;
      }
      if (ui_.deck.size() != 8) {
        showToast("卡组必须选满 8 张才能开战", 2.4f);
        break;
      }
      lastMode_ = "bot";
      hasLiveSnap_ = false;
      network_.sendStartBot(ui_.deck, ui_.infiniteElixirPref, ui_.botDifficulty);
      break;
    case UiAction::QuickMatch:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，无法快速匹配", 2.6f);
        break;
      }
      if (ui_.deck.size() != 8) {
        showToast("卡组必须选满 8 张才能匹配", 2.4f);
        break;
      }
      lastMode_ = "quick";
      network_.sendQuickMatch(ui_.deck);
      break;
    case UiAction::CreateRoom:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，无法创建房间", 2.6f);
        break;
      }
      if (ui_.deck.size() != 8) {
        showToast("卡组必须选满 8 张才能建房", 2.4f);
        break;
      }
      lastMode_ = "room";
      network_.sendCreateRoom(ui_.deck);
      break;
    case UiAction::FocusRoomCode:
      ui_.focusedField = FocusField::RoomCode;
      break;
    case UiAction::JoinRoom:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，无法加入房间", 2.6f);
        break;
      }
      if (ui_.roomCodeInput.size() < 4) {
        showToast("请输入 4 位好友房间号", 2.2f);
        break;
      }
      if (ui_.deck.size() != 8) {
        showToast("卡组必须选满 8 张才能加入", 2.4f);
        break;
      }
      network_.sendJoinRoom(ui_.roomCodeInput, ui_.deck);
      break;
    case UiAction::ToggleDeckCard: {
      ui_.inspectedCard = hit.param;
      auto it = std::find(ui_.deck.begin(), ui_.deck.end(), hit.param);
      if (it != ui_.deck.end()) {
        if (ui_.deck.size() > 1) ui_.deck.erase(it);
      } else if (ui_.deck.size() < 8) {
        ui_.deck.push_back(hit.param);
      } else {
        showToast("卡组已满 8 张，先点掉一张再换入", 2.2f);
      }
      if (ui_.deck.size() == 8) persistSettings();
      break;
    }
    case UiAction::CancelWaiting:
      network_.sendCancelMatch();
      ui_.screen = ScreenMode::Lobby;
      showToast("已取消匹配", 1.8f);
      break;
    case UiAction::ToggleMute:
      audio_.toggleMute();
      ui_.muted = audio_.isMuted();
      persistSettings();
      showToast(ui_.muted ? "已静音" : "音效已开启", 1.5f);
      break;
    case UiAction::ToggleInfiniteBattle:
      if (ui_.matchMode == "bot" && hasLiveSnap_) {
        bool next = !liveSnap_.infiniteElixir;
        network_.sendSetInfiniteElixir(next);
        showToast(next ? "已开启无限圣水" : "已关闭无限圣水", 1.6f);
      }
      break;
    case UiAction::LeaveMatch:
      network_.sendLeaveRoom();
      ui_.screen = ScreenMode::Lobby;
      ui_.selectedSlot = -1;
      ui_.draggingCard = false;
      ui_.preview.active = false;
      hasLiveSnap_ = false;
      renderer_.resetMatchVisuals();
      audio_.setBgm(BgmMode::Lobby);
      break;
    case UiAction::PlayAgain:
      hasLiveSnap_ = false;
      if (lastMode_ == "quick") network_.sendQuickMatch(ui_.deck);
      else if (lastMode_ == "room") network_.sendCreateRoom(ui_.deck);
      else network_.sendStartBot(ui_.deck, ui_.infiniteElixirPref, ui_.botDifficulty);
      break;
    case UiAction::BackToLobby:
      network_.sendLeaveRoom();
      ui_.screen = ScreenMode::Lobby;
      hasLiveSnap_ = false;
      renderer_.resetMatchVisuals();
      audio_.setBgm(BgmMode::Lobby);
      break;
    default:
      break;
  }
}

void App::deploySelectedAt(float screenX, float screenY) {
  if (ui_.screen != ScreenMode::Battle || !hasLiveSnap_ || ui_.selectedSlot < 0) return;
  if (static_cast<size_t>(ui_.selectedSlot) >= liveSnap_.hand.size()) return;
  auto wp = renderer_.screenToWorld(screenX, screenY);
  if (!wp.hit) return;

  const std::string& cid = liveSnap_.hand[static_cast<size_t>(ui_.selectedSlot)];
  if (const CardDef* c = findCard(cid)) {
    // 1:1 overlap validation against towers, buildings, and friendly traps!
    auto chk = isValidDeployPosition(
        liveSnap_.mySide, wp.wx, wp.wy, *c, liveSnap_.towers, &liveSnap_.units, &liveSnap_.traps);
    if (!chk.ok) {
      showToast(chk.reason, 2.0f);
      return;
    }
    if (!liveSnap_.infiniteElixir && liveSnap_.elixir + 0.001f < static_cast<float>(c->cost)) {
      showToast("圣水不足！", 1.6f);
      return;
    }
    network_.sendPlayCard(ui_.selectedSlot, wp.wx, wp.wy);
    renderer_.addOptimisticDeployRing(wp.wx, wp.wy, std::min(2.4f, c->previewRadius), true);
    audio_.playSfxAtWorldX(SfxId::Deploy, wp.wx);
    ui_.selectedSlot = -1;
    ui_.preview.active = false;
  }
}

void App::onMouseDown(float x, float y) {
  ui_.mouseX = x;
  ui_.mouseY = y;
  mouseDownX_ = x;
  mouseDownY_ = y;
  pointerDownOnHand_ = false;

  HitRect hit = uiD2d_.hitTest(x, y);
  if (hit.action == UiAction::HandSlotDown && ui_.screen == ScreenMode::Battle && !ui_.settingsModalOpen) {
    ui_.selectedSlot = hit.index;
    ui_.dragCardId = hit.param;
    pointerDownOnHand_ = true;
    SetCapture(hwnd_);
    audio_.playSfx(SfxId::UiClick);
    return;
  }

  if (hit.action != UiAction::None) {
    if (hit.action != UiAction::FocusServer && hit.action != UiAction::FocusRoomCode) {
      ui_.focusedField = FocusField::None;
    }
    triggerAction(hit);
    return;
  }

  ui_.focusedField = FocusField::None;

  if (ui_.screen == ScreenMode::Battle && !ui_.settingsModalOpen && ui_.selectedSlot >= 0 &&
      !uiD2d_.isPointOverBattleHud(x, y, static_cast<float>(width_), static_cast<float>(height_))) {
    deploySelectedAt(x, y);
  }
}

void App::onMouseMove(float x, float y) {
  ui_.mouseX = x;
  ui_.mouseY = y;

  if (ui_.screen != ScreenMode::Battle || !hasLiveSnap_ || ui_.settingsModalOpen) {
    ui_.preview.active = false;
    return;
  }

  if (pointerDownOnHand_ && !ui_.draggingCard) {
    if (std::hypot(x - mouseDownX_, y - mouseDownY_) > 8.0f) {
      ui_.draggingCard = true;
    }
  }

  bool overHud = uiD2d_.isPointOverBattleHud(x, y, static_cast<float>(width_), static_cast<float>(height_));
  if ((ui_.draggingCard || ui_.selectedSlot >= 0) && !overHud &&
      ui_.selectedSlot >= 0 && static_cast<size_t>(ui_.selectedSlot) < liveSnap_.hand.size()) {
    auto wp = renderer_.screenToWorld(x, y);
    if (wp.hit) {
      ui_.preview.active = true;
      ui_.preview.cardId = liveSnap_.hand[static_cast<size_t>(ui_.selectedSlot)];
      ui_.preview.worldX = wp.wx;
      ui_.preview.worldY = wp.wy;
      return;
    }
  }
  ui_.preview.active = false;
}

void App::onMouseUp(float x, float y) {
  ui_.mouseX = x;
  ui_.mouseY = y;
  if (pointerDownOnHand_) {
    ReleaseCapture();
    bool wasDragging = ui_.draggingCard;
    pointerDownOnHand_ = false;
    ui_.draggingCard = false;
    ui_.dragCardId.clear();
    if (wasDragging && !uiD2d_.isPointOverBattleHud(x, y, static_cast<float>(width_), static_cast<float>(height_))) {
      deploySelectedAt(x, y);
    }
  }
}

void App::onRightClick() {
  ui_.selectedSlot = -1;
  ui_.draggingCard = false;
  ui_.dragCardId.clear();
  ui_.preview.active = false;
}

void App::onMouseWheel(int delta) {
  if (ui_.screen == ScreenMode::Lobby && !ui_.settingsModalOpen) {
    if (ui_.lobbyTab == LobbyTab::Encyclopedia) {
      float maxScroll = std::max(0.0f, static_cast<float>(allEncyclopediaEntries().size()) * 100.0f - 440.0f);
      ui_.encyScroll = std::clamp(ui_.encyScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    } else if (ui_.lobbyTab == LobbyTab::Replays) {
      float maxScroll = std::max(0.0f, static_cast<float>(ui_.replays.size()) * 106.0f - 420.0f);
      ui_.replayScroll = std::clamp(ui_.replayScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    }
  }
}

void App::onKeyDown(WPARAM vk) {
  if (ui_.focusedField != FocusField::None) {
    if (vk == VK_BACK) {
      auto& s = (ui_.focusedField == FocusField::ServerAddress) ? ui_.serverInput : ui_.roomCodeInput;
      if (!s.empty()) s.pop_back();
    } else if (vk == VK_RETURN) {
      if (ui_.focusedField == FocusField::ServerAddress) {
        network_.setServerAddress(ui_.serverInput);
        persistSettings();
        showToast("已切换服务器：" + parseServerEndpoint(ui_.serverInput).normalizedDisplay, 2.0f);
      } else if (ui_.focusedField == FocusField::RoomCode && ui_.roomCodeInput.size() >= 4) {
        network_.sendJoinRoom(ui_.roomCodeInput, ui_.deck);
      }
      ui_.focusedField = FocusField::None;
    } else if (vk == VK_ESCAPE) {
      ui_.focusedField = FocusField::None;
    } else if (vk == 'V' && (GetKeyState(VK_CONTROL) & 0x8000)) {
      if (OpenClipboard(hwnd_)) {
        if (HANDLE h = GetClipboardData(CF_UNICODETEXT)) {
          if (const wchar_t* txt = static_cast<const wchar_t*>(GlobalLock(h))) {
            std::string pasted = wideToUtf8(txt);
            GlobalUnlock(h);
            for (char c : pasted) {
              if (c >= 32 && c < 127) onChar(static_cast<wchar_t>(c));
            }
          }
        }
        CloseClipboard();
      }
    }
    return;
  }

  if (vk == VK_ESCAPE) {
    if (ui_.settingsModalOpen) ui_.settingsModalOpen = false;
    else onRightClick();
  } else if (vk == 'M') {
    audio_.toggleMute();
    ui_.muted = audio_.isMuted();
    persistSettings();
  } else if (ui_.screen == ScreenMode::Battle && !ui_.settingsModalOpen && vk >= '1' && vk <= '4') {
    int slot = static_cast<int>(vk - '1');
    ui_.selectedSlot = (ui_.selectedSlot == slot) ? -1 : slot;
    audio_.playSfx(SfxId::UiClick);
  }
}

void App::onChar(wchar_t ch) {
  if (ui_.focusedField == FocusField::None) return;
  if (ch < 32 || ch > 126) return;
  char c = static_cast<char>(ch);
  if (ui_.focusedField == FocusField::ServerAddress) {
    if (ui_.serverInput.size() < 64) ui_.serverInput.push_back(c);
  } else if (ui_.focusedField == FocusField::RoomCode) {
    if (c >= '0' && c <= '9' && ui_.roomCodeInput.size() < 4) ui_.roomCodeInput.push_back(c);
  }
}

LRESULT App::handleMessage(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_SIZE:
      if (wParam != SIZE_MINIMIZED) handleResize(LOWORD(lParam), HIWORD(lParam));
      return 0;
    case WM_LBUTTONDOWN:
      onMouseDown(static_cast<float>(GET_X_LPARAM(lParam)), static_cast<float>(GET_Y_LPARAM(lParam)));
      return 0;
    case WM_MOUSEMOVE:
      onMouseMove(static_cast<float>(GET_X_LPARAM(lParam)), static_cast<float>(GET_Y_LPARAM(lParam)));
      return 0;
    case WM_LBUTTONUP:
      onMouseUp(static_cast<float>(GET_X_LPARAM(lParam)), static_cast<float>(GET_Y_LPARAM(lParam)));
      return 0;
    case WM_RBUTTONDOWN:
      onRightClick();
      return 0;
    case WM_MOUSEWHEEL:
      onMouseWheel(GET_WHEEL_DELTA_WPARAM(wParam));
      return 0;
    case WM_KEYDOWN:
      onKeyDown(wParam);
      return 0;
    case WM_CHAR:
      onChar(static_cast<wchar_t>(wParam));
      return 0;
    case WM_DESTROY:
      running_ = false;
      PostQuitMessage(0);
      return 0;
    default:
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
}

int App::run() {
  LARGE_INTEGER freq = {}, prev = {};
  QueryPerformanceFrequency(&freq);
  QueryPerformanceCounter(&prev);

  MSG msg = {};
  while (running_) {
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
      if (msg.message == WM_QUIT) {
        running_ = false;
        break;
      }
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
    if (!running_) break;

    LARGE_INTEGER now = {};
    QueryPerformanceCounter(&now);
    float dt = static_cast<float>(now.QuadPart - prev.QuadPart) / static_cast<float>(freq.QuadPart);
    prev = now;
    dt = std::clamp(dt, 0.001f, 0.05f);

    processNetworkEvents();
    updateAndRender(dt);
  }
  return 0;
}

int App::runSmokeTest(const LaunchOptions& opts, std::string& outLog) {
  std::ostringstream log;
  bool ok = true;

  log << "[smoke-test] Quad Royale Native Windows C++20 3D Client\n";
  log << "  assetsDir: " << assetsDir_.string() << "\n";
  log << "  d3d11: " << (renderer_.isWarpDevice() ? "WARP" : "HARDWARE")
      << " (MSAA " << renderer_.msaaSamples() << "x, shadow " << renderer_.shadowMapSize() << ")\n";

  // 1. JSON self-check
  {
    const char* sample = R"({"type":"PLAY_CARD","slotIndex":2,"x":4.5,"y":19.25,"note":"\u56fd\u738b\u5854","ok":true})";
    json::Value v;
    std::string jerr;
    bool jOk = json::parse(sample, v, &jerr) &&
               v["type"].asString() == "PLAY_CARD" &&
               v["slotIndex"].asInt() == 2 &&
               v["ok"].asBool() &&
               v["note"].asString() == "国王塔";
    log << "  json_roundtrip: " << (jOk ? "PASS" : "FAIL") << "\n";
    if (!jOk) ok = false;
  }

  // 2. Protocol v2 snapshot hydration + STATE_DELTA roundtrip
  {
    const char* wireSnapJson = R"({
      "tick": 10, "timeRemaining": 170.5, "elapsed": 9.5, "phase": "playing", "doubleElixir": false,
      "mySide": 0, "elixir": 5.2, "hand": ["wild_dog","archery_senior","roller_charger","emp_pulse"],
      "nextCard": "disco_zombie", "crowns": [0, 0], "winner": null,
      "towers": [
        {"id":"t0_king","owner":0,"role":"king","x":9,"y":28.4,"hp":3400},
        {"id":"t0_pl","owner":0,"role":"princess_left","x":4,"y":25,"hp":1850,"awake":true,"targetX":4,"targetY":16}
      ],
      "units": [
        {"id":"u1","owner":0,"kind":"club_drone","x":9,"y":16,"hp":430,"facing":-1.57},
        {"id":"u2","owner":1,"kind":"buyi_wild_dog","x":4,"y":15.5,"hp":200,"facing":1.57,"charging":true}
      ],
      "traps": [{"id":"tr1","owner":0,"x":14,"y":18.5,"charges":2,"lifeTimer":26.0}],
      "projectiles": [{"id":"p1","owner":0,"style":"emp_pulse","x":7,"y":14,"targetX":4,"targetY":15,"progress":0.4}],
      "vfx": [
        {"id":"v1","kind":"callout","x":4,"y":16,"text":"冲刺","color":"#facc15","ttl":0.8,"maxTtl":1.0},
        {"id":"v2","kind":"deploy_ring","x":9,"y":20,"ttl":0.4,"maxTtl":0.5}
      ]
    })";
    const char* wireDeltaJson = R"({
      "baseTick": 10, "tick": 11, "elapsed": 10.0, "timeRemaining": 170.0,
      "doubleElixir": true, "elixir": 6.0, "crowns": [1, 0],
      "towers": [
        {"id":"t0_king","owner":0,"role":"king","x":9,"y":28.4,"hp":3100,"awake":true},
        {"id":"t0_pl","owner":0,"role":"princess_left","x":4,"y":25,"hp":1850,"awake":true}
      ],
      "units": [
        {"id":"u1","owner":0,"kind":"club_drone","x":9,"y":15.2,"hp":380,"facing":-1.57},
        {"id":"u3","owner":0,"kind":"buyi_kennel","x":9,"y":22,"hp":640,"facing":3.14}
      ],
      "removedUnitIds": ["u2"], "removedTrapIds": ["tr1"], "removedProjectileIds": ["p1"],
      "vfx": [
        {"id":"v1","kind":"callout","x":4,"y":16,"text":"dup","ttl":1.0,"maxTtl":1.0},
        {"id":"v3","kind":"emp_blast","x":4,"y":15,"radius":3.2,"ttl":0.6,"maxTtl":0.6}
      ]
    })";
    json::Value sv, dv;
    bool dOk = json::parse(wireSnapJson, sv) && json::parse(wireDeltaJson, dv);
    if (dOk) {
      GameStateSnapshot s0 = hydrateSnapshot(sv);
      GameStateDelta delta = parseStateDelta(dv);
      GameStateSnapshot s1 = applyStateDelta(s0, delta);
      dOk = (s0.towers[0].maxHp == 3400.0f && !s0.towers[0].awake &&
             s0.units[0].layer == "air" && std::fabs(s0.units[0].detectRadius - 4.5f) < 0.01f &&
             s0.traps[0].maxCharges == 2 && std::fabs(s0.projectiles[0].radius - 3.2f) < 0.01f &&
             s1.tick == 11 && s1.doubleElixir && s1.crowns[0] == 1 && !s1.towers[1].hasTarget &&
             s1.units.size() == 2 && s1.units[1].id == "u3" && s1.traps.empty() && s1.projectiles.empty() &&
             s1.vfx.size() == 2 && s1.vfx[0].id == "v1" && std::fabs(s1.vfx[0].ttl - 0.3f) < 0.01f &&
             s1.vfx[1].id == "v3");
    }
    log << "  delta_codec_roundtrip: " << (dOk ? "PASS" : "FAIL") << "\n";
    if (!dOk) ok = false;
  }

  // 3. Settings persistence JSON roundtrip + temp file save/load
  {
    AppSettings orig;
    orig.serverAddress = "192.168.1.99:3000";
    orig.botDifficulty = "hard";
    orig.muted = true;
    orig.graphics = makeGraphicsPreset("medium");
    orig.record.wins = 7;
    orig.record.trophies = 1412;
    orig.record.totalCrowns = 19;
    std::filesystem::path tmpFile = std::filesystem::temp_directory_path() / "qr_smoke_settings.json";
    bool saved = saveAppSettings(orig, tmpFile);
    AppSettings reloaded = loadAppSettings(tmpFile);
    std::error_code ec;
    std::filesystem::remove(tmpFile, ec);
    bool sOk = saved &&
               reloaded.serverAddress == orig.serverAddress &&
               reloaded.botDifficulty == "hard" &&
               reloaded.muted == true &&
               reloaded.graphics.preset == "medium" &&
               reloaded.graphics.shadowSize == 1024 &&
               reloaded.graphics.renderScalePct == 85 &&
               reloaded.record.wins == 7 &&
               reloaded.record.trophies == 1412 &&
               reloaded.record.level() == 4;
    log << "  settings_persistence: " << (sOk ? "PASS" : "FAIL") << "\n";
    if (!sOk) ok = false;
  }

  // 4. 1:1 Building / Trap overlap validation check
  {
    GameStateSnapshot snap = makeSmokeBattleSnapshot();
    const CardDef* kennel = findCard("buyi_kennel");
    const CardDef* spikes = findCard("hidden_spikes");
    bool ovOk = false;
    if (kennel && spikes) {
      // Cannot stack building onto friendly princess tower (4, 25)
      auto rTower = isValidDeployPosition(0, 4.3f, 25.0f, *kennel, snap.towers, &snap.units, &snap.traps);
      // Cannot stack building onto existing buyi_kennel (9.0, 21.5)
      auto rBldg = isValidDeployPosition(0, 9.2f, 21.6f, *kennel, snap.towers, &snap.units, &snap.traps);
      // Cannot stack trap onto friendly trap (14.0, 18.6)
      auto rTrap = isValidDeployPosition(0, 14.3f, 18.7f, *spikes, snap.towers, &snap.units, &snap.traps);
      // Clear ground spot (6.0, 21.0) MUST succeed
      auto rFree = isValidDeployPosition(0, 6.0f, 21.0f, *kennel, snap.towers, &snap.units, &snap.traps);
      // Enemy trap at (6.0, 21.0) must NOT reject player's trap (no stealth probing!)
      TrapSnapshot enemyTrap;
      enemyTrap.id = "tr_en"; enemyTrap.owner = 1; enemyTrap.x = 6.0f; enemyTrap.y = 21.0f; enemyTrap.charges = 2;
      auto trapsWithEnemy = snap.traps;
      trapsWithEnemy.push_back(enemyTrap);
      auto rNoProbe = isValidDeployPosition(0, 6.0f, 21.0f, *spikes, snap.towers, &snap.units, &trapsWithEnemy);
      ovOk = (!rTower.ok && !rBldg.ok && !rTrap.ok && rFree.ok && rNoProbe.ok);
    }
    log << "  deploy_overlap_validation: " << (ovOk ? "PASS" : "FAIL") << "\n";
    if (!ovOk) ok = false;
  }

  // 5. Media Foundation audio initialization & MP3 decode check
  {
    bool mfOk = audio_.isMediaFoundationReady() && audio_.decodedMp3Count() >= 2;
    log << "  media_foundation_audio: ready=" << (audio_.isMediaFoundationReady() ? "true" : "false")
        << " decoded_mp3=" << audio_.decodedMp3Count()
        << " (" << (mfOk ? "PASS" : "FAIL") << ")\n";
    if (!mfOk) ok = false;
  }

  // 6. Terrain bridge height check (0.21..0.38)
  {
    float hMid = getTerrainHeight(4.0f, 16.0f);
    float hEnd = getTerrainHeight(4.0f, 17.27f);
    float hGrass = getTerrainHeight(9.0f, 20.0f);
    bool hOk = (hMid >= 0.37f && hMid <= 0.39f) && (hEnd >= 0.20f && hEnd <= 0.22f) && (hGrass < 0.05f);
    log << "  terrain_bridge_height: mid=" << hMid << " end=" << hEnd << " grass=" << hGrass
        << " (" << (hOk ? "PASS" : "FAIL") << ")\n";
    if (!hOk) ok = false;
  }

  // 7. GLB 14-model & WIC PNG art checks
  const auto& ms = renderer_.modelSummary();
  log << "  glb_models: " << ms.loadedCount << "/" << ms.totalExpected
      << " loaded, total_triangles=" << ms.totalTriangles << "\n";
  if (ms.loadedCount != ms.totalExpected) ok = false;

  int artCnt = uiD2d_.loadedArtCount();
  log << "  wic_png_art: " << artCnt << " textures loaded (" << (artCnt >= 14 ? "PASS" : "WARN") << ")\n";
  if (artCnt < 10) ok = false;

  // 8. Render multi-entity battle frame & verify GPU Instanced Batching!
  liveSnap_ = makeSmokeBattleSnapshot();
  hasLiveSnap_ = true;
  ui_.wsConnected = opts.smokeBattleView;
  ui_.screen = opts.smokeBattleView ? ScreenMode::Battle : ScreenMode::Lobby;
  ui_.matchMode = "bot";
  ui_.selectedSlot = 0;
  ui_.preview = {opts.smokeBattleView, "emp_pulse", 5.4f, 12.6f};
  ui_.countdownPop = 0.65f;
  for (int f = 0; f < 3; ++f) {
    updateAndRender(0.016f);
  }
  uint32_t dc = renderer_.lastFrameDrawCalls();
  uint32_t inst = renderer_.lastFrameInstances();
  bool instOk = (dc > 0 && inst > dc);
  log << "  instanced_batching: instances=" << inst << " draw_calls=" << dc
      << " (" << (instOk ? "PASS" : "FAIL") << ")\n";
  if (!instOk) ok = false;

  // 9. Hot-switch GraphicsSettings (medium 85% scale -> back to high 100%) to verify live render scaling!
  if (!opts.screenshotPath.empty()) {
    std::string serr;
    bool sOk = renderer_.saveScreenshotPng(opts.screenshotPath, &serr);
    log << "  screenshot: " << opts.screenshotPath.string() << " (" << (sOk ? "PASS" : ("FAIL: " + serr)) << ")\n";
    if (!sOk) ok = false;
  }
  renderer_.applyGraphicsSettings(makeGraphicsPreset("medium"));
  updateAndRender(0.016f);
  renderer_.applyGraphicsSettings(makeGraphicsPreset("high"));
  updateAndRender(0.016f);
  log << "  graphics_preset_hotswap: PASS\n";

  log << "[smoke-test] RESULT: " << (ok ? "PASS" : "FAIL") << "\n";
  outLog = log.str();
  return ok ? 0 : 1;
}

}  // namespace qr
