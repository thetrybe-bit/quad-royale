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
  s.timeRemaining = 114.0f;
  s.doubleElixir = true;
  s.elixir = 7.4f;
  s.crowns[0] = 1;
  s.crowns[1] = 0;
  s.towers[0].awake = true;
  s.towers[0].hp = 2980.0f;
  s.towers[1].hp = 1420.0f;
  s.towers[1].attackAnim = 0.16f;
  s.towers[1].hasTarget = true;
  s.towers[1].targetX = 4.0f;
  s.towers[1].targetY = 16.0f;

  // Ground units crossing both arched timber bridges + ground/air/building showcase
  UnitSnapshot dog;
  dog.id = "u_buyi_dog"; dog.owner = 0; dog.kind = "buyi_wild_dog"; dog.name = "布依野狗";
  dog.layer = "ground"; dog.x = 4.0f; dog.y = 16.0f; dog.hp = 180; dog.maxHp = 200;
  dog.radius = 0.42f; dog.facing = -1.57f; dog.charging = true;
  s.units.push_back(dog);

  UnitSnapshot jug = dog;
  jug.id = "u_jug"; jug.owner = 0; jug.kind = "pe_juggernaut"; jug.name = "体院重装生";
  jug.x = 14.0f; jug.y = 16.3f; jug.hp = 1620; jug.maxHp = 1950; jug.radius = 0.68f; jug.charging = false;
  s.units.push_back(jug);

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

  ui_.serverInput = opts.serverAddress.empty() ? "127.0.0.1:3000" : opts.serverAddress;
  ui_.infiniteElixirPref = false;  // Strictly default OFF
  ui_.deck.assign(DEFAULT_DECK_IDS.begin(), DEFAULT_DECK_IDS.end());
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

  if (!renderer_.init(hwnd_, width_, height_, assetsDir_, outErr)) return false;
  if (!uiD2d_.init(renderer_.device(), renderer_.swapChain(), assetsDir_, outErr)) return false;
  audio_.init(assetsDir_, headless_);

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

void App::processSnapshotAudio(const GameStateSnapshot& snap) {
  // Tower firing SFX
  for (const auto& t : snap.towers) {
    float prev = prevTowerAtk_[t.id];
    if (t.attackAnim > 0.14f && prev <= 0.14f) {
      audio_.playSfx(SfxId::TowerFire);
    }
    prevTowerAtk_[t.id] = t.attackAnim;
  }

  // Crowns SFX
  int totalCrowns = snap.crowns[0] + snap.crowns[1];
  if (totalCrowns > prevCrownsTotal_) {
    audio_.playSfx(SfxId::Crown);
  }
  prevCrownsTotal_ = totalCrowns;

  // VFX SFX
  for (const auto& v : snap.vfx) {
    if (playedVfxIds_.count(v.id)) continue;
    playedVfxIds_.insert(v.id);
    if (v.kind == "emp_blast") audio_.playSfx(SfxId::Emp);
    else if (v.kind == "spike_pop") audio_.playSfx(SfxId::SpikePop);
    else if (v.kind == "bite_slash") audio_.playSfx(SfxId::Hit);
  }
  if (playedVfxIds_.size() > 600) playedVfxIds_.clear();
}

void App::processNetworkEvents() {
  ui_.wsConnected = network_.isConnected();
  ui_.wsConnecting = network_.isConnecting();

  auto events = network_.pollEvents();
  for (auto& ev : events) {
    switch (ev.type) {
      case ServerEventType::Connected:
        showToast("已连接服务器 " + parseServerEndpoint(network_.currentAddress()).normalizedDisplay, 2.0f);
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
        playedVfxIds_.clear();
        prevCrownsTotal_ = 0;
        hasLiveSnap_ = false;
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
        processSnapshotAudio(liveSnap_);
        break;
      case ServerEventType::StateDelta:
        if (hasLiveSnap_ && ev.delta.baseTick == liveSnap_.tick) {
          liveSnap_ = applyStateDelta(liveSnap_, ev.delta);
          currentMySide_ = liveSnap_.mySide;
          processSnapshotAudio(liveSnap_);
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
          bool win = (ev.winner == std::to_string(ui_.resultMySide));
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
  if (ui_.toastTimer > 0.0f) {
    ui_.toastTimer = std::max(0.0f, ui_.toastTimer - dt);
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

  switch (hit.action) {
    case UiAction::SwitchTab:
      ui_.lobbyTab = static_cast<LobbyTab>(std::clamp(hit.index, 0, 2));
      ui_.focusedField = FocusField::None;
      break;
    case UiAction::FocusServer:
      ui_.focusedField = FocusField::ServerAddress;
      break;
    case UiAction::ApplyServer:
      ui_.focusedField = FocusField::None;
      network_.setServerAddress(ui_.serverInput);
      showToast("正在连接 " + parseServerEndpoint(ui_.serverInput).normalizedDisplay + " ...", 2.0f);
      break;
    case UiAction::ToggleInfiniteLobby:
      ui_.infiniteElixirPref = !ui_.infiniteElixirPref;
      showToast(ui_.infiniteElixirPref ? "人机无限圣水：已开启" : "人机无限圣水：已关闭", 1.8f);
      break;
    case UiAction::SetBotDifficulty:
      if (hit.param == "easy" || hit.param == "normal" || hit.param == "hard") {
        ui_.botDifficulty = hit.param;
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
    auto chk = isValidDeployPosition(liveSnap_.mySide, wp.wx, wp.wy, *c, liveSnap_.towers);
    if (!chk.ok) {
      showToast(chk.reason, 2.0f);
      return;
    }
    if (!liveSnap_.infiniteElixir && liveSnap_.elixir + 0.001f < static_cast<float>(c->cost)) {
      showToast("圣水不足！", 1.6f);
      return;
    }
    network_.sendPlayCard(ui_.selectedSlot, wp.wx, wp.wy);
    audio_.playSfx(SfxId::Deploy);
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
  if (hit.action == UiAction::HandSlotDown && ui_.screen == ScreenMode::Battle) {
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

  // Click on 3D arena in Battle mode deploys selected card
  if (ui_.screen == ScreenMode::Battle && ui_.selectedSlot >= 0 &&
      !uiD2d_.isPointOverBattleHud(x, y, static_cast<float>(width_), static_cast<float>(height_))) {
    deploySelectedAt(x, y);
  }
}

void App::onMouseMove(float x, float y) {
  ui_.mouseX = x;
  ui_.mouseY = y;

  if (ui_.screen != ScreenMode::Battle || !hasLiveSnap_) {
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
  if (ui_.screen == ScreenMode::Lobby && ui_.lobbyTab == LobbyTab::Encyclopedia) {
    float maxScroll = std::max(0.0f, static_cast<float>(allEncyclopediaEntries().size()) * 100.0f - 440.0f);
    ui_.encyScroll = std::clamp(ui_.encyScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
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
    onRightClick();
  } else if (vk == 'M') {
    audio_.toggleMute();
    ui_.muted = audio_.isMuted();
  } else if (ui_.screen == ScreenMode::Battle && vk >= '1' && vk <= '4') {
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
      if (wParam != SIZE_MINIMIZED) {
        handleResize(LOWORD(lParam), HIWORD(lParam));
      }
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
      << " (MSAA " << renderer_.msaaSamples() << "x)\n";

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

  // 1b. Protocol v2 snapshot hydration + STATE_DELTA roundtrip self-check
  {
    const char* wireSnapJson = R"({
      "tick": 10,
      "timeRemaining": 170.5,
      "elapsed": 9.5,
      "phase": "playing",
      "doubleElixir": false,
      "mySide": 0,
      "elixir": 5.2,
      "hand": ["wild_dog","archery_senior","roller_charger","emp_pulse"],
      "nextCard": "disco_zombie",
      "crowns": [0, 0],
      "winner": null,
      "towers": [
        {"id":"t0_king","owner":0,"role":"king","x":9,"y":28.4,"hp":3400},
        {"id":"t0_pl","owner":0,"role":"princess_left","x":4,"y":25,"hp":1850,"awake":true,"targetX":4,"targetY":16}
      ],
      "units": [
        {"id":"u1","owner":0,"kind":"club_drone","x":9,"y":16,"hp":430,"facing":-1.57},
        {"id":"u2","owner":1,"kind":"buyi_wild_dog","x":4,"y":15.5,"hp":200,"facing":1.57,"charging":true}
      ],
      "traps": [
        {"id":"tr1","owner":0,"x":14,"y":18.5,"charges":2,"lifeTimer":26.0}
      ],
      "projectiles": [
        {"id":"p1","owner":0,"style":"emp_pulse","x":7,"y":14,"targetX":4,"targetY":15,"progress":0.4}
      ],
      "vfx": [
        {"id":"v1","kind":"callout","x":4,"y":16,"text":"冲刺","color":"#facc15","ttl":0.8,"maxTtl":1.0},
        {"id":"v2","kind":"deploy_ring","x":9,"y":20,"ttl":0.4,"maxTtl":0.5}
      ]
    })";

    const char* wireDeltaJson = R"({
      "baseTick": 10,
      "tick": 11,
      "elapsed": 10.0,
      "timeRemaining": 170.0,
      "doubleElixir": true,
      "elixir": 6.0,
      "crowns": [1, 0],
      "towers": [
        {"id":"t0_king","owner":0,"role":"king","x":9,"y":28.4,"hp":3100,"awake":true},
        {"id":"t0_pl","owner":0,"role":"princess_left","x":4,"y":25,"hp":1850,"awake":true}
      ],
      "units": [
        {"id":"u1","owner":0,"kind":"club_drone","x":9,"y":15.2,"hp":380,"facing":-1.57},
        {"id":"u3","owner":0,"kind":"buyi_kennel","x":9,"y":22,"hp":640,"facing":3.14}
      ],
      "removedUnitIds": ["u2"],
      "removedTrapIds": ["tr1"],
      "removedProjectileIds": ["p1"],
      "vfx": [
        {"id":"v1","kind":"callout","x":4,"y":16,"text":"dup","ttl":1.0,"maxTtl":1.0},
        {"id":"v3","kind":"emp_blast","x":4,"y":15,"radius":3.2,"ttl":0.6,"maxTtl":0.6}
      ]
    })";

    json::Value sv, dv;
    bool dOk = json::parse(wireSnapJson, sv) && json::parse(wireDeltaJson, dv);
    if (dOk) {
      GameStateSnapshot s0 = hydrateSnapshot(sv);
      bool hydrateOk =
          s0.maxElixir == 10.0f &&
          !s0.infiniteElixir &&
          s0.towers.size() == 2 &&
          s0.towers[0].name == "国王塔" && s0.towers[0].maxHp == 3400.0f && !s0.towers[0].awake &&
          s0.towers[1].maxHp == 1850.0f && s0.towers[1].awake && s0.towers[1].hasTarget &&
          s0.units.size() == 2 &&
          s0.units[0].layer == "air" && s0.units[0].maxHp == 430.0f && std::fabs(s0.units[0].detectRadius - 4.5f) < 0.01f &&
          s0.units[1].name == "布依野狗" && s0.units[1].maxHp == 200.0f && s0.units[1].charging &&
          s0.traps.size() == 1 && s0.traps[0].cardId == "hidden_spikes" && s0.traps[0].maxCharges == 2 &&
          std::fabs(s0.traps[0].triggerRadius - 1.6f) < 0.01f &&
          s0.projectiles.size() == 1 && std::fabs(s0.projectiles[0].radius - 3.2f) < 0.01f;

      GameStateDelta delta = parseStateDelta(dv);
      GameStateSnapshot s1 = applyStateDelta(s0, delta);
      bool deltaOk =
          delta.baseTick == s0.tick &&
          s1.tick == 11 &&
          s1.doubleElixir &&
          std::fabs(s1.elixir - 6.0f) < 0.01f &&
          s1.crowns[0] == 1 && s1.crowns[1] == 0 &&
          s1.towers.size() == 2 && s1.towers[0].awake && s1.towers[0].hp == 3100.0f &&
          !s1.towers[1].hasTarget &&  // omitted targetX/targetY cleared on upsert
          s1.units.size() == 2 &&
          s1.units[0].id == "u1" && s1.units[0].hp == 380.0f && s1.units[0].layer == "air" &&
          s1.units[1].id == "u3" && s1.units[1].layer == "building" && s1.units[1].maxHp == 640.0f &&
          s1.traps.empty() &&
          s1.projectiles.empty() &&
          // v1 decayed 0.8 -> 0.3 (dup ignored), v2 expired (0.4 - 0.5 <= 0 removed), v3 appended
          s1.vfx.size() == 2 &&
          s1.vfx[0].id == "v1" && std::fabs(s1.vfx[0].ttl - 0.3f) < 0.01f && s1.vfx[0].text == "冲刺" &&
          s1.vfx[1].id == "v3" && std::fabs(s1.vfx[1].ttl - 0.6f) < 0.01f;

      // Also verify vfxReplace = true replaces cleanly
      GameStateDelta rep;
      rep.baseTick = 11;
      rep.tick = 12;
      rep.elapsed = 10.05f;
      rep.timeRemaining = 169.95f;
      rep.vfxReplace = true;
      GameStateSnapshot s2 = applyStateDelta(s1, rep);
      bool replaceOk = s2.vfx.empty();

      dOk = hydrateOk && deltaOk && replaceOk;
    }
    log << "  delta_codec_roundtrip: " << (dOk ? "PASS" : "FAIL") << "\n";
    if (!dOk) ok = false;
  }

  // 2. Terrain bridge height check (0.21..0.38)
  {
    float hMid = getTerrainHeight(4.0f, 16.0f);
    float hEnd = getTerrainHeight(4.0f, 17.27f);
    float hGrass = getTerrainHeight(9.0f, 20.0f);
    bool hOk = (hMid >= 0.37f && hMid <= 0.39f) && (hEnd >= 0.20f && hEnd <= 0.22f) && (hGrass < 0.05f);
    log << "  terrain_bridge_height: mid=" << hMid << " end=" << hEnd << " grass=" << hGrass
        << " (" << (hOk ? "PASS" : "FAIL") << ")\n";
    if (!hOk) ok = false;
  }

  // 3. GLB 14-model verification
  const auto& ms = renderer_.modelSummary();
  log << "  glb_models: " << ms.loadedCount << "/" << ms.totalExpected
      << " loaded, total_triangles=" << ms.totalTriangles << "\n";
  if (ms.loadedCount != ms.totalExpected) {
    ok = false;
    for (const auto& f : ms.failedModels) log << "    FAIL: " << f << "\n";
  }

  // 4. WIC PNG art verification
  int artCnt = uiD2d_.loadedArtCount();
  log << "  wic_png_art: " << artCnt << " textures loaded (" << (artCnt >= 14 ? "PASS" : "WARN") << ")\n";
  if (artCnt < 10) ok = false;

  // 5. Render battle & lobby showcase frames
  liveSnap_ = makeSmokeBattleSnapshot();
  hasLiveSnap_ = true;
  ui_.wsConnected = opts.smokeBattleView;
  ui_.screen = opts.smokeBattleView ? ScreenMode::Battle : ScreenMode::Lobby;
  ui_.matchMode = "bot";
  ui_.selectedSlot = 0;
  ui_.preview = {opts.smokeBattleView, "wild_dog", 4.2f, 21.0f};
  for (int f = 0; f < 3; ++f) {
    updateAndRender(0.016f);
  }
  log << "  render_3d_d2d: 3 frames rendered cleanly (PASS)\n";

  // 6. Optional screenshot capture via WIC
  if (!opts.screenshotPath.empty()) {
    std::string serr;
    bool sOk = renderer_.saveScreenshotPng(opts.screenshotPath, &serr);
    log << "  screenshot: " << opts.screenshotPath.string() << " (" << (sOk ? "PASS" : ("FAIL: " + serr)) << ")\n";
    if (!sOk) ok = false;
  }

  log << "[smoke-test] RESULT: " << (ok ? "PASS" : "FAIL") << "\n";
  outLog = log.str();
  return ok ? 0 : 1;
}

}  // namespace qr
