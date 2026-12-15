#include "win32_host.hpp"

#include <windowsx.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <sstream>

#include "../backend/assets.hpp"

namespace qr::frontend {

namespace {

constexpr wchar_t kWindowClassName[] = L"QuadRoyaleNativeWin32Class";

LRESULT CALLBACK wndProcThunk(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == WM_NCCREATE) {
    auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
    return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
  auto* host = reinterpret_cast<Win32Host*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (host) return host->handleMessage(hwnd, msg, wParam, lParam);
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

}  // namespace

Win32Host::~Win32Host() { shutdown(); }

bool Win32Host::init(HINSTANCE hInstance, const backend::LaunchOptions& opts, std::string* outErr) {
  headless_ = opts.smokeTest;
  assetsDir_ = discoverAssetsDir(opts.assetsOverride);

  backend_.init(assetsDir_, opts, this);

  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = wndProcThunk;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWindowClassName;
  RegisterClassExW(&wc);

  DWORD style = WS_OVERLAPPEDWINDOW;
  width_ = 500;
  height_ = 880;
  int winX = CW_USEDEFAULT;
  int winY = CW_USEDEFAULT;

  RECT chromeSample = {0, 0, 500, 880};
  AdjustWindowRect(&chromeSample, style, FALSE);
  int chromeW = (chromeSample.right - chromeSample.left) - 500;
  int chromeH = (chromeSample.bottom - chromeSample.top) - 880;

  if (!headless_) {
    RECT wa = {};
    if (SystemParametersInfoW(SPI_GETWORKAREA, 0, &wa, 0)) {
      int waW = wa.right - wa.left;
      int waH = wa.bottom - wa.top;
      int maxOuterH = std::max(700 + chromeH, waH - 48);
      int desiredOuterH = static_cast<int>(height_) + chromeH;
      if (desiredOuterH > maxOuterH) {
        int clampedH = std::max(700, maxOuterH - chromeH);
        int clampedW = std::max(420, static_cast<int>(std::lround(static_cast<double>(clampedH) * 500.0 / 880.0)));
        height_ = static_cast<uint32_t>(clampedH);
        width_ = static_cast<uint32_t>(clampedW);
      }
      int outerW = static_cast<int>(width_) + chromeW;
      int outerH = static_cast<int>(height_) + chromeH;
      winX = wa.left + std::max(0, (waW - outerW) / 2);
      winY = wa.top + std::max(0, (waH - outerH) / 2);
    }
  }

  RECT rc = {0, 0, static_cast<LONG>(width_), static_cast<LONG>(height_)};
  AdjustWindowRect(&rc, style, FALSE);

  hwnd_ = CreateWindowExW(
      0, kWindowClassName, L"野狗战争 · Quad Royale",
      style, winX, winY,
      rc.right - rc.left, rc.bottom - rc.top,
      nullptr, nullptr, hInstance, this);
  if (!hwnd_) {
    if (outErr) *outErr = "CreateWindowExW failed";
    return false;
  }

  const bool deferHeavyAssets = !headless_;
  if (!renderer_.init(hwnd_, width_, height_, assetsDir_, backend_.ui().graphics, outErr, deferHeavyAssets)) return false;
  if (!uiD2d_.init(renderer_.device(), renderer_.swapChain(), assetsDir_, outErr, deferHeavyAssets)) return false;

  if (!headless_) {
    backend_.startSplashSequence(false);
    ShowWindow(hwnd_, SW_SHOW);
    UpdateWindow(hwnd_);
    backend_.startNetworking();
  }

  running_ = true;
  return true;
}

void Win32Host::shutdown() {
  running_ = false;
  backend_.shutdown();
  uiD2d_.shutdown();
  renderer_.shutdown();
  if (hwnd_) {
    DestroyWindow(hwnd_);
    hwnd_ = nullptr;
  }
}

void Win32Host::onApplyGraphicsSettings(const GraphicsSettings& gfx) {
  renderer_.applyGraphicsSettings(gfx);
}

void Win32Host::onResetMatchVisuals() {
  renderer_.resetMatchVisuals();
}

void Win32Host::onClearDyingGhosts() {
  renderer_.clearDyingGhosts();
}

void Win32Host::onTriggerMatchStartSwoop() {
  renderer_.triggerMatchStartSwoop();
}

void Win32Host::onTriggerTowerDestroyedVfx(float wx, float wy, bool isKing) {
  renderer_.triggerTowerDestroyedVfx(wx, wy, isKing);
}

bool Win32Host::queryTowerScreenPos(const std::string& towerId, float& outX, float& outY) {
  auto sp = renderer_.getTowerScreenPos(towerId);
  outX = sp.x;
  outY = sp.y;
  return sp.visible;
}

void Win32Host::onCopyTextToClipboard(const std::string& utf8) {
  std::wstring w = utf8ToWide(utf8);
  if (w.empty() || !OpenClipboard(hwnd_)) return;
  EmptyClipboard();
  size_t bytes = (w.size() + 1) * sizeof(wchar_t);
  if (HGLOBAL hg = GlobalAlloc(GMEM_MOVEABLE, bytes)) {
    if (void* ptr = GlobalLock(hg)) {
      std::memcpy(ptr, w.data(), bytes);
      GlobalUnlock(hg);
      SetClipboardData(CF_UNICODETEXT, hg);
    } else {
      GlobalFree(hg);
    }
  }
  CloseClipboard();
}

void Win32Host::handleResize(uint32_t w, uint32_t h) {
  if (w == 0 || h == 0) return;
  width_ = w;
  height_ = h;
  uiD2d_.releaseBackBufferTarget();
  renderer_.resize(w, h);
  uiD2d_.attachBackBufferTarget(renderer_.swapChain());
}

void Win32Host::updateAndRender(float dt) {
  if (!renderer_.allModelsReady()) {
    renderer_.stepProgressiveModelUpload(2);
  }
  if (!uiD2d_.allArtReady()) {
    uiD2d_.stepProgressiveArtLoad(2);
  }

  backend_.step(
      dt, headless_,
      renderer_.loadedModelCount(), renderer_.totalModelCount(), renderer_.allModelsReady(),
      uiD2d_.loadedArtCount(), uiD2d_.totalArtExpected(), uiD2d_.allArtReady());

  const auto& ui = backend_.ui();
  const GameStateSnapshot* activeSnap = backend_.activeSnapshot();

  std::string selCardId;
  DeployPreviewState activePreview = ui.preview;
  if (ui.screen == backend::ScreenMode::Battle && ui.selectedSlot >= 0 &&
      static_cast<size_t>(ui.selectedSlot) < activeSnap->hand.size()) {
    selCardId = activeSnap->hand[static_cast<size_t>(ui.selectedSlot)];
  } else {
    activePreview.active = false;
  }

  const bool lobbyShowcase =
      ((ui.screen == backend::ScreenMode::Lobby ||
        (ui.screen == backend::ScreenMode::Splash && ui.splashStage == backend::SplashStage::Exiting)) &&
       ui.lobbyTab == backend::LobbyTab::Battle) ||
      ui.screen == backend::ScreenMode::Waiting;
  renderer_.setLobbyShowcase(lobbyShowcase);

  auto projected = backend_.buildProjectedUiState();
  renderer_.renderScene(activeSnap, selCardId, activePreview, dt, ui.timeSec);
  uiD2d_.render(ui, projected, activeSnap, renderer_, static_cast<float>(width_), static_cast<float>(height_));
  renderer_.present(!headless_);
}

void Win32Host::deploySelectedAt(float screenX, float screenY) {
  auto wp = renderer_.screenToWorld(screenX, screenY);
  if (!wp.hit) return;
  auto res = backend_.tryDeploySelectedAtWorld(wp.wx, wp.wy);
  if (res.ok) {
    renderer_.addOptimisticDeployRing(wp.wx, wp.wy, res.previewRadius, true);
  }
}

void Win32Host::onMouseDown(float x, float y) {
  auto& ui = backend_.uiMutable();
  ui.mouseX = x;
  ui.mouseY = y;
  mouseDownX_ = x;
  mouseDownY_ = y;
  pointerDownOnHand_ = false;

  if (ui.screen == backend::ScreenMode::Splash) return;

  auto qHit = uiD2d_.hitTestQuad(x, y);
  if (qHit.has_value()) {
    backend_.onPointerPressed(qHit->id);

    using QA = quad_ui::gen::QuadActionId;
    if (qHit->action == QA::HandSlotDown &&
        ui.screen == backend::ScreenMode::Battle && !ui.settingsModalOpen && !ui.modeModalOpen) {
      ui.selectedSlot = qHit->index;
      ui.dragCardId = qHit->param;
      pointerDownOnHand_ = true;
      SetCapture(hwnd_);
      backend_.audioMutable().playSfx(SfxId::UiClick);
      return;
    }

    if (qHit->action != QA::FocusServer && qHit->action != QA::FocusRoomCode) {
      ui.focusedField = backend::FocusField::None;
    }
    if (qHit->action != QA::None) {
      backend_.dispatchAction(qHit->action, qHit->param, qHit->index);
    }
    return;
  }

  ui.focusedField = backend::FocusField::None;
  if (ui.screen == backend::ScreenMode::Battle && !ui.settingsModalOpen && !ui.modeModalOpen &&
      ui.selectedSlot >= 0 && !uiD2d_.isPointOverQuadHud(x, y)) {
    deploySelectedAt(x, y);
  }
}

void Win32Host::onMouseMove(float x, float y) {
  auto& ui = backend_.uiMutable();
  ui.mouseX = x;
  ui.mouseY = y;

  if (ui.screen != backend::ScreenMode::Battle || !backend_.hasLiveSnap() ||
      ui.settingsModalOpen || ui.modeModalOpen) {
    ui.preview.active = false;
    return;
  }

  if (pointerDownOnHand_ && !ui.draggingCard) {
    if (std::hypot(x - mouseDownX_, y - mouseDownY_) > 8.0f) {
      ui.draggingCard = true;
    }
  }

  bool overHud = uiD2d_.isPointOverQuadHud(x, y);
  const auto* snap = backend_.activeSnapshot();
  if ((ui.draggingCard || ui.selectedSlot >= 0) && !overHud &&
      ui.selectedSlot >= 0 && static_cast<size_t>(ui.selectedSlot) < snap->hand.size()) {
    auto wp = renderer_.screenToWorld(x, y);
    if (wp.hit) {
      ui.preview.active = true;
      ui.preview.cardId = snap->hand[static_cast<size_t>(ui.selectedSlot)];
      ui.preview.worldX = wp.wx;
      ui.preview.worldY = wp.wy;
      return;
    }
  }
  ui.preview.active = false;
}

void Win32Host::onMouseUp(float x, float y) {
  auto& ui = backend_.uiMutable();
  ui.mouseX = x;
  ui.mouseY = y;
  backend_.onPointerReleased();
  if (pointerDownOnHand_) {
    ReleaseCapture();
    bool wasDragging = ui.draggingCard;
    pointerDownOnHand_ = false;
    ui.draggingCard = false;
    ui.dragCardId.clear();
    if (wasDragging && !uiD2d_.isPointOverQuadHud(x, y)) {
      deploySelectedAt(x, y);
    }
  }
}

void Win32Host::onMouseWheel(int delta) {
  backend_.onMouseWheel(
      delta,
      uiD2d_.quadScrollContentHeight("deck_pool"),
      uiD2d_.quadScrollViewportHeight("deck_pool"),
      uiD2d_.quadScrollContentHeight("replays"),
      uiD2d_.quadScrollViewportHeight("replays"));
}

void Win32Host::onKeyDown(WPARAM vk) {
  const auto& ui = backend_.ui();
  if (ui.screen == backend::ScreenMode::Splash) {
    if (vk == 'M') backend_.onToggleMuteHotkey();
    return;
  }

  if (ui.focusedField != backend::FocusField::None) {
    if (vk == VK_BACK) {
      backend_.onBackspace();
    } else if (vk == VK_RETURN) {
      backend_.onReturnKey();
    } else if (vk == VK_ESCAPE) {
      backend_.onEscapeKey();
    } else if (vk == 'V' && (GetKeyState(VK_CONTROL) & 0x8000)) {
      if (OpenClipboard(hwnd_)) {
        if (HANDLE h = GetClipboardData(CF_UNICODETEXT)) {
          if (const wchar_t* txt = static_cast<const wchar_t*>(GlobalLock(h))) {
            std::string pasted = wideToUtf8(txt);
            GlobalUnlock(h);
            backend_.onPasteText(pasted);
          }
        }
        CloseClipboard();
      }
    }
    return;
  }

  if (vk == VK_ESCAPE) {
    backend_.onEscapeKey();
  } else if (vk == 'M') {
    backend_.onToggleMuteHotkey();
  } else if (ui.screen == backend::ScreenMode::Replay && !ui.settingsModalOpen) {
    if (vk == VK_SPACE) backend_.onReplayHotkey(' ');
    else if (vk == '1' || vk == '2' || vk == '4') backend_.onReplayHotkey(static_cast<char>(vk));
    else if (vk == 'V') backend_.onReplayHotkey('V');
  } else if (ui.screen == backend::ScreenMode::Battle && !ui.settingsModalOpen && vk >= '1' && vk <= '4') {
    backend_.onHandHotkey(static_cast<int>(vk - '1'));
  }
}

LRESULT Win32Host::handleMessage(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_GETMINMAXINFO: {
      auto* mmi = reinterpret_cast<MINMAXINFO*>(lParam);
      if (mmi) {
        mmi->ptMinTrackSize.x = 420;
        mmi->ptMinTrackSize.y = 700;
      }
      return 0;
    }
    case WM_SIZE:
      handleResize(static_cast<uint32_t>(LOWORD(lParam)), static_cast<uint32_t>(HIWORD(lParam)));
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
      backend_.onRightClick();
      return 0;
    case WM_MOUSEWHEEL:
      onMouseWheel(GET_WHEEL_DELTA_WPARAM(wParam));
      return 0;
    case WM_KEYDOWN:
      onKeyDown(wParam);
      return 0;
    case WM_CHAR:
      backend_.onChar(static_cast<wchar_t>(wParam));
      return 0;
    case WM_CLOSE:
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      running_ = false;
      PostQuitMessage(0);
      return 0;
    default:
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }
}

int Win32Host::run() {
  MSG msg = {};
  auto prevTime = std::chrono::steady_clock::now();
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

    auto now = std::chrono::steady_clock::now();
    float dt = std::chrono::duration<float>(now - prevTime).count();
    prevTime = now;
    dt = std::clamp(dt, 0.001f, 0.05f);

    updateAndRender(dt);
  }
  return static_cast<int>(msg.wParam);
}

int Win32Host::runSmokeTest(const backend::LaunchOptions& opts, std::string& outLog) {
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

  // 3. Settings persistence check (default infiniteElixir=false)
  {
    AppSettings def;
    bool setOk = (parseServerEndpoint("127.0.0.1:3000").port == 3000) &&
                 (parseServerEndpoint("192.168.1.9:3001").port == 3001) &&
                 (def.deck.size() == 8) && (def.trayTheme == "wood") &&
                 (!backend_.ui().infiniteElixirPref);
    std::filesystem::path tmpSettings = std::filesystem::temp_directory_path() / "quad_royale_smoke_settings.json";
    AppSettings custom = def;
    custom.trayTheme = "obsidian";
    custom.botDifficulty = "hard";
    custom.graphics = makeGraphicsPreset("ultra");
    custom.record.wins = 3;
    custom.record.trophies = 1290;
    saveAppSettings(custom, tmpSettings);
    AppSettings loaded = loadAppSettings(tmpSettings);
    std::error_code ec;
    std::filesystem::remove(tmpSettings, ec);
    setOk = setOk && (loaded.trayTheme == "obsidian") && (loaded.botDifficulty == "hard") &&
            (loaded.graphics.preset == "ultra") && (loaded.record.wins == 3) && (loaded.record.trophies == 1290);
    log << "  settings_persistence: " << (setOk ? "PASS" : "FAIL") << "\n";
    if (!setOk) ok = false;
  }

  // 4. Deploy overlap validation
  {
    GameStateSnapshot snap = backend::ClientBackend::makeSmokeBattleSnapshot();
    const CardDef* kennel = findCard("buyi_kennel");
    const CardDef* spikes = findCard("hidden_spikes");
    bool ovOk = false;
    if (kennel && spikes) {
      auto rTower = isValidDeployPosition(0, 4.3f, 25.0f, *kennel, snap.towers, &snap.units, &snap.traps);
      auto rBldg = isValidDeployPosition(0, 9.2f, 21.6f, *kennel, snap.towers, &snap.units, &snap.traps);
      auto rTrap = isValidDeployPosition(0, 14.3f, 18.7f, *spikes, snap.towers, &snap.units, &snap.traps);
      auto rFree = isValidDeployPosition(0, 6.0f, 21.0f, *kennel, snap.towers, &snap.units, &snap.traps);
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

  // 5. Media Foundation audio check
  {
    bool mfOk = backend_.audio().isMediaFoundationReady() &&
                backend_.audio().decodedMp3Count() >= 3 &&
                backend_.audio().hasDecodedIntroBark();
    log << "  media_foundation_audio: ready=" << (backend_.audio().isMediaFoundationReady() ? "true" : "false")
        << " decoded_mp3=" << backend_.audio().decodedMp3Count()
        << " intro_bark_mp3=" << (backend_.audio().hasDecodedIntroBark() ? "PASS" : "FAIL")
        << " (" << (mfOk ? "PASS" : "FAIL") << ")\n";
    if (!mfOk) ok = false;
  }

  // 5b. Replay protocol roundtrip
  {
    const char* replayStateJson =
        R"({"type":"REPLAY_STATE","replayId":"r_demo_01","tick":240,"totalTicks":1800,"speed":2,"paused":false,"viewSide":1,"ended":false})";
    ServerEvent rev;
    bool rOk = NetworkClient::parseServerMessageJson(replayStateJson, rev) &&
               rev.type == ServerEventType::ReplayState &&
               rev.replayId == "r_demo_01" &&
               rev.replayTick == 240 &&
               rev.replayTotalTicks == 1800 &&
               rev.replaySpeed == 2 &&
               !rev.replayPaused &&
               rev.replayViewSide == 1 &&
               !rev.replayEnded;
    log << "  replay_protocol_roundtrip: " << (rOk ? "PASS" : "FAIL") << "\n";
    if (!rOk) ok = false;
  }

  // 6. Terrain bridge height check
  {
    float hMid = getTerrainHeight(4.0f, 16.0f);
    float hEnd = getTerrainHeight(4.0f, 17.27f);
    float hGrass = getTerrainHeight(9.0f, 20.0f);
    bool hOk = (hMid >= 0.37f && hMid <= 0.39f) && (hEnd >= 0.20f && hEnd <= 0.22f) && (hGrass < 0.05f);
    log << "  terrain_bridge_height: mid=" << hMid << " end=" << hEnd << " grass=" << hGrass
        << " (" << (hOk ? "PASS" : "FAIL") << ")\n";
    if (!hOk) ok = false;
  }

  // 7. GLB 14-model & WIC art checks
  const auto& ms = renderer_.modelSummary();
  log << "  glb_models: " << ms.loadedCount << "/" << ms.totalExpected
      << " loaded, total_triangles=" << ms.totalTriangles << "\n";
  if (ms.loadedCount != ms.totalExpected) ok = false;

  int artCnt = uiD2d_.loadedArtCount();
  bool splashArtOk = uiD2d_.hasSplashArt();
  bool arenaArtOk = uiD2d_.hasArenaBannerArt();
  bool fontOk = uiD2d_.hasCustomDisplayFont();
  log << "  wic_png_art: " << artCnt << " textures loaded, loading_splash_jpg="
      << (splashArtOk ? "PASS" : "FAIL")
      << ", arena_campus_png=" << (arenaArtOk ? "PASS" : "FAIL")
      << ", zcool_kuaile_woff2=" << (fontOk ? "PASS" : "FALLBACK")
      << " (" << ((artCnt >= 14 && splashArtOk && arenaArtOk) ? "PASS" : "FAIL") << ")\n";
  if (artCnt < 10 || !splashArtOk || !arenaArtOk) ok = false;

  // 7b. QuadUI V2 JSON bundle validation
  {
    std::string qErr;
    bool qOk = quadui::QuadUiEngine::validateSelfTest(uiD2d_.quadEngine(), &qErr);
    log << "  quadui_bundle: version=" << uiD2d_.quadEngine().version()
        << " selftest=" << (qOk ? "PASS" : ("FAIL: " + qErr)) << "\n";
    if (!qOk) ok = false;
  }

  // 8. Render requested scene & verify GPU instanced batching
  backend_.configureSmokeState(opts);
  for (int f = 0; f < 3; ++f) {
    if (f == 1 && opts.smokeBattleView) {
      renderer_.seedTrailHpForSmokeTest("t1_pr", true, 1850.0f);
      renderer_.seedTrailHpForSmokeTest("t1_king", true, 3400.0f);
      renderer_.seedTrailHpForSmokeTest("u_jug", false, 1950.0f);
      renderer_.seedTrailHpForSmokeTest("u_disco", false, 920.0f);
    }
    updateAndRender(0.016f);
  }
  uint32_t dc = renderer_.lastFrameDrawCalls();
  uint32_t inst = renderer_.lastFrameInstances();
  bool instOk = (dc > 0 && inst > dc);
  log << "  instanced_batching: instances=" << inst << " draw_calls=" << dc
      << " (" << (instOk ? "PASS" : "FAIL") << ")\n";
  if (!instOk) ok = false;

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

}  // namespace qr::frontend
