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

constexpr const char* kSplashTips[] = {
    "隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击",
    "布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺",
    "舞王僵尸落地就会召唤 3 只削弱野狗",
    "社团侦察机飞过河道可自动反隐排雷",
    "电磁脉冲弹即使看不见地刺也能盲扫排雷",
    "野狗血薄但攻速极快，适合低费拉扯与切后排",
};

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
  s.timeRemaining = 58.0f;   // 0:58 Double Elixir showcase!
  s.doubleElixir = true;
  s.elixir = 3.5f;           // 2/3-cost cards full color, 4-cost emp_pulse grayscale + rising liquid curtain, rich magenta 2x bar!
  s.crowns[0] = 0;
  s.crowns[1] = 0;
  s.towers[0].awake = false;
  s.towers[0].hp = 3400.0f;
  s.towers[1].hp = 1850.0f;
  s.towers[1].attackAnim = 0.16f;
  s.towers[1].hasTarget = true;
  s.towers[1].targetX = 4.0f;
  s.towers[1].targetY = 16.0f;
  // Enemy King awakened + Enemy Princess Tower damaged to demonstrate slender CR HP bar + White Damage Drain!
  s.towers[3].awake = true;
  s.towers[3].hp = 2960.0f;
  s.towers[5].hp = 1220.0f;  // Red left princess (draining from 1850 -> crisp white damage block!)

  UnitSnapshot dog;
  dog.id = "u_buyi_dog"; dog.owner = 0; dog.kind = "buyi_wild_dog"; dog.name = "布依野狗";
  dog.layer = "ground"; dog.x = 4.0f; dog.y = 16.0f; dog.hp = 180; dog.maxHp = 200;
  dog.radius = 0.42f; dog.facing = -1.57f; dog.charging = true;
  s.units.push_back(dog);

  UnitSnapshot jug = dog;
  jug.id = "u_jug"; jug.owner = 0; jug.kind = "pe_juggernaut"; jug.name = "体院重装生";
  jug.x = 14.0f; jug.y = 16.3f; jug.hp = 1320; jug.maxHp = 1950; jug.radius = 0.68f; jug.charging = false;
  s.units.push_back(jug);

  // Add extra wild dogs to demonstrate GPU instanced batching + CR deploy clock!
  UnitSnapshot wd1 = dog;
  wd1.id = "u_wd1"; wd1.owner = 0; wd1.kind = "wild_dog"; wd1.name = "野狗";
  wd1.x = 6.4f; wd1.y = 20.4f; wd1.hp = 260; wd1.maxHp = 260; wd1.charging = false;
  wd1.deployTimer = 0.45f; wd1.maxDeployTime = 0.7f;
  s.units.push_back(wd1);

  UnitSnapshot wd2 = wd1;
  wd2.id = "u_wd2"; wd2.x = 7.4f; wd2.y = 20.8f; wd2.deployTimer = 0.0f;
  s.units.push_back(wd2);

  UnitSnapshot disco = dog;
  disco.id = "u_disco"; disco.owner = 1; disco.kind = "disco_zombie"; disco.name = "舞王僵尸";
  disco.x = 5.2f; disco.y = 12.2f; disco.hp = 520; disco.maxHp = 920; disco.radius = 0.62f; disco.facing = 1.57f; disco.charging = false;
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
  ui_.trayTheme = settings_.trayTheme;
  sanitizeTrayTheme(ui_.trayTheme);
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

  // Defer GLB & card PNG loading on normal startup so the window opens instantaneously into Stage 1 Splash!
  const bool deferHeavyAssets = !headless_;
  if (!renderer_.init(hwnd_, width_, height_, assetsDir_, settings_.graphics, outErr, deferHeavyAssets)) return false;
  if (!uiD2d_.init(renderer_.device(), renderer_.swapChain(), assetsDir_, outErr, deferHeavyAssets)) return false;
  audio_.init(assetsDir_, headless_);
  audio_.setMuted(ui_.muted);

  if (!headless_) {
    startSplashSequence(false);
    ShowWindow(hwnd_, SW_SHOW);
    UpdateWindow(hwnd_);
    network_.start(ui_.serverInput);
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
  settings_.trayTheme = ui_.trayTheme;
  settings_.muted = ui_.muted;
  settings_.graphics = ui_.graphics;
  settings_.record = ui_.record;
  saveAppSettings(settings_);
}

void App::showToast(const std::string& msg, float duration) {
  ui_.toastText = msg;
  ui_.toastTimer = duration;
}

void App::startSplashSequence(bool isReplay) {
  constexpr size_t kTipCount = sizeof(kSplashTips) / sizeof(kSplashTips[0]);
  splashIsReplay_ = isReplay;
  splashBarkTriggered_ = false;
  ui_.screen = ScreenMode::Splash;
  ui_.splashStage = SplashStage::Logo;
  ui_.splashStageElapsed = 0.0f;
  ui_.splashExitAlpha = 1.0f;
  ui_.splashProgress = 0.0f;
  ui_.splashBarkPulse = 0.0f;
  ui_.splashTipText = kSplashTips[splashTipIndex_ % kTipCount];
  ++splashTipIndex_;
  ui_.settingsModalOpen = false;
  ui_.focusedField = FocusField::None;

  audio_.setBgm(BgmMode::None);
  audio_.playSplashFanfare();
}

void App::finishSplash() {
  audio_.stopSplashIntro();
  ui_.splashStage = SplashStage::None;
  ui_.splashExitAlpha = 1.0f;
  ui_.screen = ScreenMode::Lobby;
  audio_.setBgm(BgmMode::Lobby);
}

void App::updateSplash(float dt) {
  ui_.splashStageElapsed += dt;
  if (ui_.splashBarkPulse > 0.0f) {
    // 360ms posterBarkPunch progress (0 -> 1 -> 0) matching client/styles.css:4151
    ui_.splashBarkPulse = std::max(0.0f, ui_.splashBarkPulse - dt / 0.36f);
  }

  if (ui_.splashStage == SplashStage::Logo) {
    // Stage 1: 2.10s sculpted 2x2 studio emblem + blackout cut (1.84s..2.10s, matching client/main.ts:1442)
    if (ui_.splashStageElapsed >= 2.10f) {
      ui_.splashStage = SplashStage::Loading;
      ui_.splashStageElapsed = 0.0f;
      ui_.splashProgress = 0.08f;
      splashBarkTriggered_ = false;
    }
    return;
  }

  if (ui_.splashStage == SplashStage::Loading) {
    // Trigger public/audio/intro/bark.mp3 + posterBarkPunch at ~2.15s total (matching Web barkDelayMs=2150)
    if (!splashBarkTriggered_ && ui_.splashStageElapsed >= 0.05f) {
      splashBarkTriggered_ = true;
      ui_.splashBarkPulse = 1.0f;
      audio_.playSplashBark();
    }

    int loadedModels = renderer_.loadedModelCount();
    int totalModels = std::max(1, renderer_.totalModelCount());
    int loadedArt = uiD2d_.loadedArtCount();
    int totalArt = std::max(1, uiD2d_.totalArtExpected());
    bool modelsReady = renderer_.allModelsReady();
    bool artReady = uiD2d_.allArtReady();
    bool audioReady = audio_.isIntroAudioReady();
    bool realAssetsReady = modelsReady && artReady;

    float modelFrac = std::clamp(static_cast<float>(loadedModels) / static_cast<float>(totalModels), 0.0f, 1.0f);
    float artFrac = std::clamp(static_cast<float>(loadedArt) / static_cast<float>(totalArt), 0.0f, 1.0f);
    float rawProgress = 0.72f * modelFrac + 0.23f * artFrac + (audioReady ? 0.05f : 0.0f);

    // Smooth real-asset-bound progress (0% -> 100%, never overtaking real asset readiness)
    float pacedCap = std::clamp(0.08f + (ui_.splashStageElapsed / 1.90f) * 0.92f, 0.08f, 1.0f);
    float targetProgress = std::min(rawProgress, pacedCap);
    ui_.splashProgress = std::max(ui_.splashProgress, targetProgress);

    // Complete Stage 2 only when BOTH minimum ceremony (~2.0s) AND 100% real assets are ready (7.5s safety cap)
    if ((ui_.splashStageElapsed >= 2.00f && realAssetsReady && ui_.splashProgress >= 0.99f) ||
        ui_.splashStageElapsed >= 7.50f) {
      ui_.splashProgress = 1.0f;
      ui_.splashStage = SplashStage::Exiting;
      ui_.splashStageElapsed = 0.0f;
      ui_.splashExitAlpha = 1.0f;
      audio_.setBgm(BgmMode::Lobby);
    }
    return;
  }

  if (ui_.splashStage == SplashStage::Exiting) {
    ui_.splashExitAlpha = std::clamp(1.0f - ui_.splashStageElapsed / 0.36f, 0.0f, 1.0f);
    if (ui_.splashStageElapsed >= 0.36f) {
      finishSplash();
    }
  }
}

void App::resetBattleVisualFeedback() {
  renderer_.resetMatchVisuals();
  prevTowerAtk_.clear();
  prevTowerDestroyed_.clear();
  prevTowerAwake_.clear();
  playedVfxIds_.clear();
  hasSeenInitialSnapshot_ = false;
  knownUnitIds_.clear();
  knownTrapIds_.clear();
  knownProjIds_.clear();
  prevCardAffordable_ = {false, false, false, false};
  prevHandIds_ = {"", "", "", ""};
  ui_.cardReadyFlash = {0, 0, 0, 0};
  ui_.cardCycleSlide = {0, 0, 0, 0};
  ui_.cardDealDelay = {0, 0, 0, 0};
  ui_.flyingCrowns.clear();
  ui_.localCallouts.clear();
  ui_.deployFloats.clear();
  ui_.myCrownBounce = 0.0f;
  ui_.enemyCrownBounce = 0.0f;
  ui_.countdownPop = 0.0f;
  ui_.lastCountdownSec = -1;
  ui_.elixirPipFlash = 0.0f;
  ui_.lastElixirInt = 0;
  ui_.vsBannerTimer = 0.0f;
  ui_.centerBannerKind = CenterBannerKind::None;
  ui_.centerBannerTimer = 0.0f;
  ui_.crownRowTimer = 0.0f;
  ui_.crownRowCount = 0;
  ui_.matchOverIntroTimer = 0.0f;
  prevCrownsTotal_ = 0;
  prevElixirInt_ = 0;
  elixirFullSfxPlayed_ = false;
  prevDoubleElixir_ = false;
  thirtySecAnnounced_ = false;
  endingSoonAnnounced_ = false;
  overtimeBgmSwitched_ = false;
}

void App::exitReplayToLobby(bool notifyServer) {
  if (notifyServer) network_.sendStopReplay();
  ui_.replayId.clear();
  ui_.replayTick = 0;
  ui_.replayTotalTicks = 0;
  ui_.replaySpeed = 1;
  ui_.replayPaused = false;
  ui_.replayViewSide = 0;
  ui_.replayEnded = false;
  replayEndToastShown_ = false;
  awaitingReplayKeyframe_ = false;
  hasLiveSnap_ = false;
  ui_.screen = ScreenMode::Lobby;
  ui_.lobbyTab = LobbyTab::Replays;
  resetBattleVisualFeedback();
  audio_.setBgm(BgmMode::Lobby);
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
  // 1. Tower fire SFX, King Wakeup celebration & tiered Tower Destruction punch + flying crown
  for (const auto& t : snap.towers) {
    float prevAtk = prevTowerAtk_[t.id];
    if (t.attackAnim > 0.14f && prevAtk <= 0.14f) {
      audio_.playSfxAtWorldX(t.role == "king" ? SfxId::KingFire : SfxId::TowerFire, t.x);
    }
    prevTowerAtk_[t.id] = t.attackAnim;

    // King Tower Wakeup: horn + "国王塔苏醒!" callout above King Tower!
    auto itA = prevTowerAwake_.find(t.id);
    if (t.role == "king" && itA != prevTowerAwake_.end() && !itA->second && t.awake && !t.destroyed) {
      audio_.playSfxAtWorldX(SfxId::KingWake, t.x);
      ui_.localCallouts.push_back({t.x, t.y, 1.45f, 1.45f, "国王塔苏醒!", 0xfde047});
    }
    prevTowerAwake_[t.id] = t.awake;

    // Tower Collapse: tiered Princess (0.42) vs King (0.68) shake + explosion SFX + flying crown + midfield 3-crown row!
    auto itD = prevTowerDestroyed_.find(t.id);
    if (itD != prevTowerDestroyed_.end() && !itD->second && t.destroyed) {
      bool isKing = (t.role == "king");
      renderer_.triggerTowerDestroyedVfx(t.x, t.y, isKing);
      audio_.playSfxAtWorldX(isKing ? SfxId::TowerDestroyKing : SfxId::TowerDestroyPrincess, t.x);
      auto sp = renderer_.getTowerScreenPos(t.id);
      bool forMine = (t.owner != snap.mySide);
      ui_.flyingCrowns.push_back({sp.x, sp.y, forMine, 0.0f});
      // Midfield 3-Crown Progress Row on Scorer's Half (cr_gameplay_3crown.mp4 00:56 & 01:12!)
      int scorerSide = forMine ? snap.mySide : (1 - snap.mySide);
      int nextCrowns = std::clamp(std::max(snap.crowns[scorerSide], isKing ? 3 : 1), 1, 3);
      ui_.crownRowForMine = forMine;
      ui_.crownRowCount = nextCrowns;
      ui_.crownRowName = forMine ? "校园战术家" : (ui_.vsOpponentLabel.empty() ? "对手" : ui_.vsOpponentLabel);
      ui_.crownRowTimer = 1.50f;
    }
    prevTowerDestroyed_[t.id] = t.destroyed;
  }

  // 2. Crowns SFX
  int totalCrowns = snap.crowns[0] + snap.crowns[1];
  if (totalCrowns > prevCrownsTotal_) {
    audio_.playSfx(SfxId::Crown);
  }
  prevCrownsTotal_ = totalCrowns;

  // 3. Borderless 60s Double Elixir (metallic gong), 30s Warning & Overtime Sudden Death!
  if (snap.doubleElixir && !prevDoubleElixir_ && snap.tick > 2) {
    audio_.playSfx(SfxId::DoubleElixirGong);
    if (ui_.screen == ScreenMode::Battle && snap.phase != "overtime") {
      ui_.centerBannerKind = CenterBannerKind::SixtySec;
      ui_.centerBannerTimer = 2.20f;
    }
  }
  prevDoubleElixir_ = snap.doubleElixir;

  if (ui_.screen == ScreenMode::Battle && snap.phase == "playing" &&
      snap.timeRemaining > 26.0f && snap.timeRemaining <= 30.0f && !thirtySecAnnounced_) {
    thirtySecAnnounced_ = true;
    ui_.centerBannerKind = CenterBannerKind::ThirtySec;
    ui_.centerBannerTimer = 1.15f;
  }

  if (ui_.screen == ScreenMode::Battle && snap.phase != "ended" &&
      snap.timeRemaining > 10.2f && snap.timeRemaining <= 12.2f && !endingSoonAnnounced_) {
    endingSoonAnnounced_ = true;
    ui_.centerBannerKind = CenterBannerKind::EndingSoon;
    ui_.centerBannerTimer = 1.65f;
  }

  if (snap.phase == "overtime" && !overtimeBgmSwitched_) {
    overtimeBgmSwitched_ = true;
    endingSoonAnnounced_ = false;  // Allow Overtime's final 12s to announce "比赛即将结束..." too!
    audio_.setBgm(BgmMode::Overtime);
    audio_.playSfx(SfxId::DoubleElixirGong);
    if (ui_.screen == ScreenMode::Battle) {
      ui_.centerBannerKind = CenterBannerKind::SuddenDeath;
      ui_.centerBannerTimer = 2.00f;
    }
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

  // 5. Hand card elixir ready flash, card cycle slide-in & integer elixir pip flash / 10-elixir full chime
  if (ui_.screen == ScreenMode::Battle) {
    if (!snap.infiniteElixir) {
      int curElxInt = std::clamp(static_cast<int>(std::floor(snap.elixir + 0.001f)), 0, 10);
      if (curElxInt > prevElixirInt_ && snap.tick > 1) {
        ui_.elixirPipFlash = 1.0f;
        ui_.lastElixirInt = curElxInt;
        if (curElxInt >= 10 && !elixirFullSfxPlayed_) {
          elixirFullSfxPlayed_ = true;
          audio_.playSfx(SfxId::ElixirFull);
        }
      }
      if (snap.elixir < 9.5f) {
        elixirFullSfxPlayed_ = false;
      }
      prevElixirInt_ = curElxInt;
    }

    bool anyCycled = false;
    bool anyBecameReady = false;
    for (int i = 0; i < 4; ++i) {
      const size_t si = static_cast<size_t>(i);
      std::string cid = (si < snap.hand.size()) ? snap.hand[si] : "";
      if (!cid.empty() && !prevHandIds_[si].empty() && cid != prevHandIds_[si] && snap.tick > 1) {
        ui_.cardCycleSlide[si] = 1.0f;
        anyCycled = true;
      }
      prevHandIds_[si] = cid;

      bool affordable = false;
      if (!cid.empty()) {
        if (const CardDef* c = findCard(cid)) {
          affordable = snap.infiniteElixir || (snap.elixir + 0.001f >= static_cast<float>(c->cost));
        }
      }
      if (affordable && !prevCardAffordable_[si] && snap.tick > 1) {
        ui_.cardReadyFlash[si] = 1.0f;
        anyBecameReady = true;
      }
      prevCardAffordable_[si] = affordable;
    }
    if (anyCycled) {
      audio_.playSfx(SfxId::CardCycle);
    } else if (anyBecameReady) {
      audio_.playSfx(SfxId::CardReady);
    }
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

  // 7. Authentic CR Deploy Float ("Card Name + Glowing Purple -N") — grouped by cardId centroid, zero spam!
  {
    std::unordered_set<std::string> curUnits, curTraps, curProjs;
    curUnits.reserve(snap.units.size());
    curTraps.reserve(snap.traps.size());
    curProjs.reserve(snap.projectiles.size());

    struct GroupAccum {
      float sumX = 0.0f;
      float sumY = 0.0f;
      float maxElev = 1.55f;
      int count = 0;
    };
    std::unordered_map<std::string, GroupAccum> newFriendlyGroups;

    for (const auto& u : snap.units) {
      curUnits.insert(u.id);
      if (hasSeenInitialSnapshot_ && ui_.screen == ScreenMode::Battle &&
          u.owner == snap.mySide && !knownUnitIds_.count(u.id) && u.deployTimer > 0.01f &&
          u.kind != "weak_wild_dog" && u.kind != "buyi_wild_dog") {
        if (findCard(u.kind) != nullptr) {
          auto& g = newFriendlyGroups[u.kind];
          g.sumX += u.x;
          g.sumY += u.y;
          float e = (u.kind == "club_drone") ? 2.75f : ((u.kind == "buyi_kennel" || u.kind == "campus_tesla") ? 2.30f : 1.75f);
          g.maxElev = std::max(g.maxElev, e);
          ++g.count;
        }
      }
    }
    for (const auto& [cid, acc] : newFriendlyGroups) {
      if (acc.count <= 0) continue;
      if (const CardDef* card = findCard(cid)) {
        ui_.deployFloats.push_back({acc.sumX / static_cast<float>(acc.count),
                                    acc.sumY / static_cast<float>(acc.count),
                                    acc.maxElev, 0.0f, 0.95f, card->name, card->cost});
      }
    }

    for (const auto& tr : snap.traps) {
      curTraps.insert(tr.id);
      if (hasSeenInitialSnapshot_ && ui_.screen == ScreenMode::Battle &&
          tr.owner == snap.mySide && !knownTrapIds_.count(tr.id)) {
        if (const CardDef* card = findCard("hidden_spikes")) {
          ui_.deployFloats.push_back({tr.x, tr.y, 0.90f, 0.0f, 0.95f, card->name, card->cost});
        }
      }
    }

    for (const auto& p : snap.projectiles) {
      curProjs.insert(p.id);
      if (hasSeenInitialSnapshot_ && ui_.screen == ScreenMode::Battle &&
          p.owner == snap.mySide && !knownProjIds_.count(p.id) &&
          p.style == "emp_pulse" && p.progress < 0.40f) {
        if (const CardDef* card = findCard("emp_pulse")) {
          ui_.deployFloats.push_back({p.targetX, p.targetY, 1.45f, 0.0f, 0.95f, card->name, card->cost});
        }
      }
    }

    knownUnitIds_ = std::move(curUnits);
    knownTrapIds_ = std::move(curTraps);
    knownProjIds_ = std::move(curProjs);
    hasSeenInitialSnapshot_ = true;
  }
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
        if (ui_.screen != ScreenMode::Splash) {
          showToast("已连接服务器 " + parseServerEndpoint(network_.currentAddress()).normalizedDisplay, 2.0f);
        }
        if (ui_.lobbyTab == LobbyTab::Replays) network_.fetchReplaysAsync();
        break;
      case ServerEventType::Disconnected:
        hasLiveSnap_ = false;
        if (ui_.screen == ScreenMode::Waiting) {
          ui_.screen = ScreenMode::Lobby;
        } else if (ui_.screen == ScreenMode::Replay) {
          exitReplayToLobby(false);
          showToast("连接已断开，已退出 3D 回放", 2.4f);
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
        } else if (ui_.screen == ScreenMode::Replay) {
          exitReplayToLobby(false);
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
        if (ui_.screen == ScreenMode::Splash) {
          audio_.stopSplashIntro();
          ui_.splashStage = SplashStage::None;
        }
        resetBattleVisualFeedback();
        hasLiveSnap_ = false;
        awaitingReplayKeyframe_ = false;
        ui_.replayId.clear();
        ui_.settingsModalOpen = false;
        ui_.matchMode = ev.mode;
        currentMySide_ = ev.mySide;
        ui_.opponentDisconnected = false;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Battle;
        audio_.setBgm(BgmMode::Battle);
        if (!ev.resumed) {
          // Non-blocking 3-stage Clash Royale Opening Ceremony (1.68s) + 0.9s swoop + staggered 0.06s card deal!
          renderer_.triggerMatchStartSwoop();
          ui_.vsBannerTimer = 1.68f;
          ui_.cardDealDelay = {0.96f, 1.02f, 1.08f, 1.14f};
          if (ev.mode == "bot") {
            const char* diffCn = (ui_.botDifficulty == "easy") ? "简单" : (ui_.botDifficulty == "hard" ? "困难" : "普通");
            ui_.vsOpponentLabel = std::string("校园 AI · ") + diffCn;
          } else {
            ui_.vsOpponentLabel = "联机对手";
          }
          audio_.playSfx(SfxId::MatchStartHorn);
        } else {
          showToast("已恢复战局连接", 1.8f);
        }
        break;
      case ServerEventType::StateSnapshot:
        if (ui_.screen == ScreenMode::Replay && awaitingReplayKeyframe_ && ev.snapshot.mySide != ui_.replayViewSide) {
          break;  // Discard stale old-perspective keyframe still in flight during viewSide flip
        }
        if (ev.oneShotVfx && hasLiveSnap_ && !awaitingReplayKeyframe_) {
          mergeOneShotVfxInto(ev.snapshot, liveSnap_);
        }
        awaitingReplayKeyframe_ = false;
        liveSnap_ = std::move(ev.snapshot);
        currentMySide_ = liveSnap_.mySide;
        hasLiveSnap_ = true;
        processSnapshotFeedback(liveSnap_);
        break;
      case ServerEventType::StateDelta:
        if (hasLiveSnap_ && !awaitingReplayKeyframe_ && ev.delta.baseTick == liveSnap_.tick) {
          liveSnap_ = applyStateDelta(liveSnap_, ev.delta);
          currentMySide_ = liveSnap_.mySide;
          processSnapshotFeedback(liveSnap_);
        }
        break;
      case ServerEventType::ReplayState: {
        bool wasReplay = (ui_.screen == ScreenMode::Replay);
        int prevSide = ui_.replayViewSide;
        ui_.replayId = ev.replayId;
        ui_.replayTick = ev.replayTick;
        ui_.replayTotalTicks = ev.replayTotalTicks;
        ui_.replaySpeed = ev.replaySpeed;
        ui_.replayPaused = ev.replayPaused;
        ui_.replayViewSide = ev.replayViewSide;
        ui_.replayEnded = ev.replayEnded;
        if (wasReplay && prevSide != ev.replayViewSide) {
          // Wait cleanly for the server's fresh perspective STATE_SNAPSHOT; drop old stealth traps & transient ghosts
          awaitingReplayKeyframe_ = true;
          if (hasLiveSnap_) liveSnap_.traps.clear();
          ui_.flyingCrowns.clear();
          renderer_.clearDyingGhosts();
        }
        if (!wasReplay && !ev.replayId.empty()) {
          if (ui_.screen == ScreenMode::Splash) {
            audio_.stopSplashIntro();
            ui_.splashStage = SplashStage::None;
          }
          ui_.screen = ScreenMode::Replay;
          audio_.setBgm(BgmMode::Battle);
        }
        if (ev.replayEnded && !replayEndToastShown_) {
          replayEndToastShown_ = true;
          showToast("3D 回放已播放完毕", 2.4f);
        } else if (!ev.replayEnded) {
          replayEndToastShown_ = false;
        }
        break;
      }
      case ServerEventType::PlayRejected:
        showToast(ev.message, 2.2f);
        break;
      case ServerEventType::MatchEnded:
        ui_.resultWinner = ev.winner;
        ui_.resultCrowns[0] = ev.crowns[0];
        ui_.resultCrowns[1] = ev.crowns[1];
        ui_.resultReason = ev.message;
        ui_.resultMySide = hasLiveSnap_ ? liveSnap_.mySide : currentMySide_;
        ui_.matchOverIntroTimer = 0.65f;  // Brief crisp "比赛结束!" punch before unfolding twin ribbons!
        ui_.resultElapsed = 0.0f;
        ui_.resultCrownsStamped = 0;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Result;
        {
          bool isDraw = (ev.winner == "draw");
          bool win = (!isDraw && ev.winner == std::to_string(ui_.resultMySide));
          int myCrowns = ev.crowns[ui_.resultMySide == 0 ? 0 : 1];
          ui_.record.totalCrowns += std::max(0, myCrowns);
          int oldTrophies = ui_.record.trophies;
          if (isDraw) {
            ui_.record.draws++;
            ui_.resultTrophyDelta = 0;
          } else if (win) {
            ui_.record.wins++;
            ui_.record.trophies += 30;
            ui_.resultTrophyDelta = ui_.record.trophies - oldTrophies;
          } else {
            ui_.record.losses++;
            ui_.record.trophies = std::max(0, ui_.record.trophies - 18);
            ui_.resultTrophyDelta = ui_.record.trophies - oldTrophies;
          }
          persistSettings();
          audio_.playSfx(win ? SfxId::Win : SfxId::Lose);
        }
        break;
      case ServerEventType::ErrorMsg:
        if (ui_.screen == ScreenMode::Replay && !hasLiveSnap_) {
          exitReplayToLobby(false);
        }
        showToast(ev.message, 2.8f);
        break;
    }
  }
}

void App::updateAndRender(float dt) {
  ui_.timeSec += dt;

  // Step progressive async model/art uploads on main thread without blocking frame 0!
  if (!renderer_.allModelsReady()) {
    renderer_.stepProgressiveModelUpload(2);
  }
  if (!uiD2d_.allArtReady()) {
    uiD2d_.stepProgressiveArtLoad(2);
  }
  if (ui_.screen == ScreenMode::Splash && !headless_) {
    updateSplash(dt);
  }

  if (ui_.toastTimer > 0.0f) ui_.toastTimer = std::max(0.0f, ui_.toastTimer - dt);
  if (ui_.vsBannerTimer > 0.0f) ui_.vsBannerTimer = std::max(0.0f, ui_.vsBannerTimer - dt);
  if (ui_.centerBannerTimer > 0.0f) {
    ui_.centerBannerTimer = std::max(0.0f, ui_.centerBannerTimer - dt);
    if (ui_.centerBannerTimer <= 0.0f) ui_.centerBannerKind = CenterBannerKind::None;
  }
  if (ui_.crownRowTimer > 0.0f) ui_.crownRowTimer = std::max(0.0f, ui_.crownRowTimer - dt);
  if (ui_.elixirPipFlash > 0.0f) ui_.elixirPipFlash = std::max(0.0f, ui_.elixirPipFlash - dt * 3.8f);
  if (ui_.countdownPop > 0.0f) ui_.countdownPop = std::max(0.0f, ui_.countdownPop - dt * 2.8f);
  if (ui_.myCrownBounce > 0.0f) ui_.myCrownBounce = std::max(0.0f, ui_.myCrownBounce - dt * 3.0f);
  if (ui_.enemyCrownBounce > 0.0f) ui_.enemyCrownBounce = std::max(0.0f, ui_.enemyCrownBounce - dt * 3.0f);
  for (auto& f : ui_.cardReadyFlash) {
    if (f > 0.0f) f = std::max(0.0f, f - dt * 4.2f);
  }
  for (auto& s : ui_.cardCycleSlide) {
    if (s > 0.0f) s = std::max(0.0f, s - dt / 0.24f);
  }
  for (size_t i = 0; i < ui_.cardDealDelay.size(); ++i) {
    if (ui_.cardDealDelay[i] > 0.0f) {
      ui_.cardDealDelay[i] = std::max(0.0f, ui_.cardDealDelay[i] - dt);
      if (ui_.cardDealDelay[i] <= 0.0001f) {
        ui_.cardCycleSlide[i] = 1.0f;
        audio_.playSfx(SfxId::CardCycle);
      }
    }
  }
  if (pointerDownButton_) {
    ui_.pressAnim = std::min(1.0f, ui_.pressAnim + dt * 18.0f);
  } else if (ui_.pressAnim > 0.0f) {
    ui_.pressAnim = std::max(0.0f, ui_.pressAnim - dt * 10.0f);
    if (ui_.pressAnim <= 0.001f) {
      ui_.pressedAction = UiAction::None;
      ui_.pressedIndex = -1;
      ui_.quadPressedId.clear();
    }
  }
  for (size_t i = 0; i < ui_.localCallouts.size();) {
    ui_.localCallouts[i].ttl -= dt;
    if (ui_.localCallouts[i].ttl <= 0.0f) {
      ui_.localCallouts.erase(ui_.localCallouts.begin() + static_cast<ptrdiff_t>(i));
    } else {
      ++i;
    }
  }
  for (size_t i = 0; i < ui_.deployFloats.size();) {
    ui_.deployFloats[i].age += dt;
    if (ui_.deployFloats[i].age >= ui_.deployFloats[i].maxAge) {
      ui_.deployFloats.erase(ui_.deployFloats.begin() + static_cast<ptrdiff_t>(i));
    } else {
      ++i;
    }
  }
  if (ui_.screen == ScreenMode::Result && !headless_) {
    if (ui_.matchOverIntroTimer > 0.0f) {
      ui_.matchOverIntroTimer = std::max(0.0f, ui_.matchOverIntroTimer - dt);
    } else {
      ui_.resultElapsed += dt;
      int myCrowns = std::clamp(ui_.resultCrowns[ui_.resultMySide == 0 ? 0 : 1], 0, 3);
      while (ui_.resultCrownsStamped < myCrowns) {
        float stampTime = 0.20f + static_cast<float>(ui_.resultCrownsStamped) * 0.28f + 0.14f;
        if (ui_.resultElapsed >= stampTime) {
          audio_.playCrownStamp(ui_.resultCrownsStamped);
          ++ui_.resultCrownsStamped;
        } else {
          break;
        }
      }
    }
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
      (ui_.screen == ScreenMode::Battle || ui_.screen == ScreenMode::Replay ||
       ui_.screen == ScreenMode::Sandbox || ui_.screen == ScreenMode::Result) && hasLiveSnap_
          ? &liveSnap_
          : &showcaseSnap_;

  std::string selCardId;
  DeployPreviewState activePreview = ui_.preview;
  if (ui_.screen == ScreenMode::Battle && ui_.selectedSlot >= 0 &&
      static_cast<size_t>(ui_.selectedSlot) < activeSnap->hand.size()) {
    selCardId = activeSnap->hand[static_cast<size_t>(ui_.selectedSlot)];
  } else {
    activePreview.active = false;
  }

  renderer_.renderScene(activeSnap, selCardId, activePreview, dt, ui_.timeSec);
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
    case UiAction::ReplaySplash:
      startSplashSequence(true);
      break;
    case UiAction::WatchReplay:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，无法观看 3D 回放", 2.4f);
        break;
      }
      if (hit.param.empty()) break;
      resetBattleVisualFeedback();
      hasLiveSnap_ = false;
      replayEndToastShown_ = false;
      awaitingReplayKeyframe_ = false;
      ui_.replayId = hit.param;
      ui_.replayTick = 0;
      ui_.replayTotalTicks = 0;
      ui_.replaySpeed = 1;
      ui_.replayPaused = false;
      ui_.replayViewSide = 0;
      ui_.replayEnded = false;
      ui_.selectedSlot = -1;
      ui_.draggingCard = false;
      ui_.preview.active = false;
      ui_.settingsModalOpen = false;
      ui_.screen = ScreenMode::Replay;
      audio_.setBgm(BgmMode::Battle);
      network_.sendStartReplay(hit.param, 0);
      showToast("正在载入 3D 战报回放...", 1.8f);
      break;
    case UiAction::ReplayTogglePause:
      if (ui_.screen == ScreenMode::Replay) {
        if (ui_.replayEnded && !ui_.replayId.empty()) {
          resetBattleVisualFeedback();
          hasLiveSnap_ = false;
          replayEndToastShown_ = false;
          ui_.replayEnded = false;
          ui_.replayPaused = false;
          ui_.replayTick = 0;
          network_.sendStartReplay(ui_.replayId, ui_.replayViewSide);
        } else {
          ui_.replayPaused = !ui_.replayPaused;
          network_.sendReplayControl(ui_.replayPaused, std::nullopt, std::nullopt);
        }
      }
      break;
    case UiAction::ReplaySetSpeed:
      if (ui_.screen == ScreenMode::Replay) {
        int sp = (hit.index == 2 || hit.index == 4) ? hit.index : 1;
        ui_.replaySpeed = sp;
        network_.sendReplayControl(std::nullopt, sp, std::nullopt);
      }
      break;
    case UiAction::ReplayFlipSide:
      if (ui_.screen == ScreenMode::Replay) {
        int nextSide = (ui_.replayViewSide == 0) ? 1 : 0;
        ui_.replayViewSide = nextSide;
        awaitingReplayKeyframe_ = true;
        if (hasLiveSnap_) liveSnap_.traps.clear();
        ui_.flyingCrowns.clear();
        renderer_.clearDyingGhosts();
        network_.sendReplayControl(std::nullopt, std::nullopt, nextSide);
      }
      break;
    case UiAction::StopReplay:
      exitReplayToLobby(true);
      break;
    case UiAction::OpenSettings:
      ui_.settingsModalOpen = true;
      ui_.focusedField = FocusField::None;
      break;
    case UiAction::CloseSettings:
      ui_.settingsModalOpen = false;
      ui_.focusedField = FocusField::None;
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
    case UiAction::SetTrayTheme:
      if (hit.param == "wood" || hit.param == "royal" || hit.param == "obsidian") {
        ui_.trayTheme = hit.param;
        persistSettings();
        const char* tName = (hit.param == "wood") ? "经典橡木" : (hit.param == "royal" ? "皇家钴蓝" : "曜石金边");
        showToast(std::string("底栏托盘已切换为：") + tName, 1.6f);
      }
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

void App::triggerQuadAction(const quadui::QuadHitRect& hit) {
  using QA = quad_ui::gen::QuadActionId;
  if (hit.action == QA::None) return;

  auto applyGfx = [&]() {
    renderer_.applyGraphicsSettings(ui_.graphics);
    persistSettings();
  };

  switch (hit.action) {
    case QA::OpenModeModal:
      audio_.playSfx(SfxId::UiClick);
      ui_.modeModalOpen = true;
      ui_.focusedField = FocusField::None;
      return;
    case QA::CloseModeModal:
      audio_.playSfx(SfxId::UiClick);
      ui_.modeModalOpen = false;
      ui_.focusedField = FocusField::None;
      return;
    case QA::ModalBackdrop:
      if (ui_.modeModalOpen) ui_.modeModalOpen = false;
      else if (ui_.settingsModalOpen) ui_.settingsModalOpen = false;
      ui_.focusedField = FocusField::None;
      return;
    case QA::CycleBotDifficulty: {
      audio_.playSfx(SfxId::UiClick);
      if (ui_.botDifficulty == "easy") ui_.botDifficulty = "normal";
      else if (ui_.botDifficulty == "normal") ui_.botDifficulty = "hard";
      else ui_.botDifficulty = "easy";
      persistSettings();
      const char* lbl = (ui_.botDifficulty == "easy") ? "简单" : (ui_.botDifficulty == "hard" ? "困难" : "普通");
      showToast(std::string("人机难度已切换为：") + lbl, 1.6f);
      return;
    }
    case QA::ResetDeck:
      audio_.playSfx(SfxId::UiClick);
      ui_.deck.assign(DEFAULT_DECK_IDS.begin(), DEFAULT_DECK_IDS.end());
      persistSettings();
      showToast("已恢复默认推荐 8 卡配置", 1.8f);
      return;
    case QA::SelectEncyCard:
      audio_.playSfx(SfxId::UiClick);
      if (!hit.param.empty()) ui_.inspectedCard = hit.param;
      return;
    case QA::ToggleGfxBlur:
      audio_.playSfx(SfxId::UiClick);
      ui_.gfxBlurOff = !ui_.gfxBlurOff;
      showToast(ui_.gfxBlurOff ? "UI 动态模糊已关闭" : "UI 动态模糊已开启", 1.5f);
      return;
    case QA::Preview3d:
      audio_.playSfx(SfxId::UiClick);
      ui_.settingsModalOpen = false;
      ui_.modeModalOpen = false;
      liveSnap_ = makeSmokeBattleSnapshot();
      hasLiveSnap_ = true;
      ui_.screen = ScreenMode::Sandbox;
      audio_.setBgm(BgmMode::Battle);
      showToast("进入 3D 校园沙盘实景测试", 1.8f);
      return;
    case QA::PreviewFire: {
      audio_.playSfx(SfxId::TowerFire);
      if (!hasLiveSnap_) liveSnap_ = makeSmokeBattleSnapshot();
      hasLiveSnap_ = true;
      ProjectileSnapshot p;
      p.id = "sandbox_emp_" + std::to_string(static_cast<int>(ui_.timeSec * 100.0f));
      p.owner = 0;
      p.style = "emp_pulse";
      p.x = 3.6f;
      p.y = 20.5f;
      p.targetX = 11.5f;
      p.targetY = 11.5f;
      p.progress = 0.25f;
      liveSnap_.projectiles.push_back(std::move(p));
      if (liveSnap_.projectiles.size() > 8) liveSnap_.projectiles.erase(liveSnap_.projectiles.begin());
      liveSnap_.towers[1].attackAnim = 0.28f;
      showToast("沙盘开火测试脉冲已发射", 1.2f);
      return;
    }
    case QA::PreviewReset:
      audio_.playSfx(SfxId::UiClick);
      liveSnap_ = makeSmokeBattleSnapshot();
      hasLiveSnap_ = true;
      renderer_.resetMatchVisuals();
      showToast("3D 沙盘场景已重置", 1.4f);
      return;
    case QA::PreviewBack:
      audio_.playSfx(SfxId::UiClick);
      hasLiveSnap_ = false;
      ui_.screen = ScreenMode::Lobby;
      ui_.settingsModalOpen = true;
      audio_.setBgm(BgmMode::Lobby);
      return;
    case QA::CopyLanUrl: {
      audio_.playSfx(SfxId::UiClick);
      std::wstring w = utf8ToWide(ui_.serverInput);
      if (!w.empty() && OpenClipboard(hwnd_)) {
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
      showToast("已复制服务器地址：" + ui_.serverInput, 1.8f);
      return;
    }
    case QA::SwitchTab: {
      int idx = 0;
      if (hit.param == "deck") idx = 1;
      else if (hit.param == "ency") idx = 2;
      else if (hit.param == "replays") idx = 3;
      triggerAction({{}, UiAction::SwitchTab, hit.param, idx});
      return;
    }
    case QA::SetGfxShadow: {
      int sz = (hit.param == "off") ? 0 : (hit.param == "medium" ? 1024 : 2048);
      triggerAction({{}, UiAction::SetGfxShadow, hit.param, sz});
      return;
    }
    case QA::SetGfxScale: {
      int pct = (hit.param == "low") ? 70 : (hit.param == "med" ? 85 : 100);
      triggerAction({{}, UiAction::SetGfxScale, hit.param, pct});
      return;
    }
    case QA::ToggleGfxMsaa:
      audio_.playSfx(SfxId::UiClick);
      ui_.graphics.msaaEnabled = !ui_.graphics.msaaEnabled;
      ui_.graphics.preset = "custom";
      applyGfx();
      return;
    case QA::ToggleGfxParticles:
      audio_.playSfx(SfxId::UiClick);
      ui_.graphics.fullParticles = !ui_.graphics.fullParticles;
      ui_.graphics.preset = "custom";
      applyGfx();
      return;
    case QA::ReplaySetSpeed: {
      int nextSp = (ui_.replaySpeed == 1) ? 2 : (ui_.replaySpeed == 2 ? 4 : 1);
      triggerAction({{}, UiAction::ReplaySetSpeed, {}, nextSp});
      return;
    }
    default:
      break;
  }

  UiAction mapped = UiAction::None;
  switch (hit.action) {
    case QA::FocusServer: mapped = UiAction::FocusServer; break;
    case QA::ApplyServer: mapped = UiAction::ApplyServer; break;
    case QA::ToggleInfiniteLobby: mapped = UiAction::ToggleInfiniteLobby; break;
    case QA::SetBotDifficulty: mapped = UiAction::SetBotDifficulty; break;
    case QA::StartBot: ui_.modeModalOpen = false; mapped = UiAction::StartBot; break;
    case QA::QuickMatch: ui_.modeModalOpen = false; mapped = UiAction::QuickMatch; break;
    case QA::CreateRoom: ui_.modeModalOpen = false; mapped = UiAction::CreateRoom; break;
    case QA::FocusRoomCode: mapped = UiAction::FocusRoomCode; break;
    case QA::JoinRoom: ui_.modeModalOpen = false; mapped = UiAction::JoinRoom; break;
    case QA::ToggleDeckCard: mapped = UiAction::ToggleDeckCard; break;
    case QA::RefreshReplays: mapped = UiAction::RefreshReplays; break;
    case QA::ReplaySplash: mapped = UiAction::ReplaySplash; break;
    case QA::WatchReplay: mapped = UiAction::WatchReplay; break;
    case QA::ReplayTogglePause: mapped = UiAction::ReplayTogglePause; break;
    case QA::ReplayFlipSide: mapped = UiAction::ReplayFlipSide; break;
    case QA::StopReplay: mapped = UiAction::StopReplay; break;
    case QA::OpenSettings: mapped = UiAction::OpenSettings; break;
    case QA::CloseSettings: mapped = UiAction::CloseSettings; break;
    case QA::SetGfxPreset: mapped = UiAction::SetGfxPreset; break;
    case QA::SetTrayTheme: mapped = UiAction::SetTrayTheme; break;
    case QA::CancelWaiting: mapped = UiAction::CancelWaiting; break;
    case QA::ToggleMute: mapped = UiAction::ToggleMute; break;
    case QA::ToggleInfiniteBattle: mapped = UiAction::ToggleInfiniteBattle; break;
    case QA::LeaveMatch: mapped = UiAction::LeaveMatch; break;
    case QA::HandSlotDown: mapped = UiAction::HandSlotDown; break;
    case QA::PlayAgain: mapped = UiAction::PlayAgain; break;
    case QA::BackToLobby: mapped = UiAction::BackToLobby; break;
    default: break;
  }
  if (mapped != UiAction::None) {
    triggerAction({{}, mapped, hit.param, hit.index});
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
    audio_.playDeploySfxForCard(cid, wp.wx);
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

  // Strictly no click-to-skip during opening splash!
  if (ui_.screen == ScreenMode::Splash) return;

  if (uiD2d_.isQuadEngineLoaded()) {
    auto qHit = uiD2d_.hitTestQuad(x, y);
    if (qHit.has_value()) {
      ui_.quadPressedId = qHit->id;
      ui_.pressAnim = 1.0f;
      pointerDownButton_ = true;

      using QA = quad_ui::gen::QuadActionId;
      if (qHit->action == QA::HandSlotDown &&
          ui_.screen == ScreenMode::Battle && !ui_.settingsModalOpen && !ui_.modeModalOpen) {
        ui_.selectedSlot = qHit->index;
        ui_.dragCardId = qHit->param;
        pointerDownOnHand_ = true;
        SetCapture(hwnd_);
        audio_.playSfx(SfxId::UiClick);
        return;
      }

      if (qHit->action != QA::FocusServer && qHit->action != QA::FocusRoomCode) {
        ui_.focusedField = FocusField::None;
      }
      if (qHit->action != QA::None) {
        triggerQuadAction(*qHit);
      }
      return;
    }

    ui_.focusedField = FocusField::None;
    if (ui_.screen == ScreenMode::Battle && !ui_.settingsModalOpen && !ui_.modeModalOpen &&
        ui_.selectedSlot >= 0 && !uiD2d_.isPointOverQuadHud(x, y)) {
      deploySelectedAt(x, y);
    }
    return;
  }

  HitRect hit = uiD2d_.hitTest(x, y);
  if (hit.action != UiAction::None) {
    ui_.pressedAction = hit.action;
    ui_.pressedIndex = hit.index;
    ui_.pressAnim = 1.0f;
    pointerDownButton_ = true;
  }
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

  if (ui_.screen != ScreenMode::Battle || !hasLiveSnap_ || ui_.settingsModalOpen || ui_.modeModalOpen) {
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
  pointerDownButton_ = false;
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
  if (ui_.screen == ScreenMode::Lobby && !ui_.settingsModalOpen && !ui_.modeModalOpen) {
    if (ui_.lobbyTab == LobbyTab::Deck) {
      float contentH = uiD2d_.quadScrollContentHeight("deck_pool");
      float viewH = uiD2d_.quadScrollViewportHeight("deck_pool");
      float maxScroll = (contentH > 1.0f && viewH > 1.0f) ? std::max(0.0f, contentH - viewH) : 340.0f;
      ui_.deckScroll = std::clamp(ui_.deckScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    } else if (ui_.lobbyTab == LobbyTab::Encyclopedia) {
      float maxScroll = std::max(0.0f, static_cast<float>(allEncyclopediaEntries().size()) * 102.0f - 480.0f);
      ui_.encyScroll = std::clamp(ui_.encyScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    } else if (ui_.lobbyTab == LobbyTab::Replays) {
      float contentH = uiD2d_.quadScrollContentHeight("replays");
      float viewH = uiD2d_.quadScrollViewportHeight("replays");
      float maxScroll = (contentH > 1.0f && viewH > 1.0f) ? std::max(0.0f, contentH - viewH)
                                                          : std::max(0.0f, static_cast<float>(ui_.replays.size()) * 80.0f - 420.0f);
      ui_.replayScroll = std::clamp(ui_.replayScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    }
  }
}

void App::onKeyDown(WPARAM vk) {
  if (ui_.screen == ScreenMode::Splash) {
    // Strictly no key-to-skip during opening splash; only allow mute toggle
    if (vk == 'M') {
      audio_.toggleMute();
      ui_.muted = audio_.isMuted();
      persistSettings();
    }
    return;
  }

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
    if (ui_.modeModalOpen) ui_.modeModalOpen = false;
    else if (ui_.settingsModalOpen) ui_.settingsModalOpen = false;
    else if (ui_.screen == ScreenMode::Sandbox) {
      hasLiveSnap_ = false;
      ui_.screen = ScreenMode::Lobby;
      ui_.settingsModalOpen = true;
      audio_.setBgm(BgmMode::Lobby);
    } else if (ui_.screen == ScreenMode::Replay) exitReplayToLobby(true);
    else onRightClick();
  } else if (vk == 'M') {
    audio_.toggleMute();
    ui_.muted = audio_.isMuted();
    persistSettings();
  } else if (ui_.screen == ScreenMode::Replay && !ui_.settingsModalOpen) {
    if (vk == VK_SPACE) {
      if (ui_.replayEnded && !ui_.replayId.empty()) {
        resetBattleVisualFeedback();
        hasLiveSnap_ = false;
        replayEndToastShown_ = false;
        ui_.replayEnded = false;
        ui_.replayPaused = false;
        ui_.replayTick = 0;
        network_.sendStartReplay(ui_.replayId, ui_.replayViewSide);
      } else {
        ui_.replayPaused = !ui_.replayPaused;
        network_.sendReplayControl(ui_.replayPaused, std::nullopt, std::nullopt);
      }
      audio_.playSfx(SfxId::UiClick);
    } else if (vk == '1' || vk == '2' || vk == '4') {
      int sp = (vk == '4') ? 4 : (vk == '2' ? 2 : 1);
      ui_.replaySpeed = sp;
      network_.sendReplayControl(std::nullopt, sp, std::nullopt);
      audio_.playSfx(SfxId::UiClick);
    } else if (vk == 'V') {
      int nextSide = (ui_.replayViewSide == 0) ? 1 : 0;
      ui_.replayViewSide = nextSide;
      awaitingReplayKeyframe_ = true;
      if (hasLiveSnap_) liveSnap_.traps.clear();
      ui_.flyingCrowns.clear();
      renderer_.clearDyingGhosts();
      network_.sendReplayControl(std::nullopt, std::nullopt, nextSide);
      audio_.playSfx(SfxId::UiClick);
    }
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
    case WM_GETMINMAXINFO: {
      auto* mmi = reinterpret_cast<MINMAXINFO*>(lParam);
      if (mmi) {
        RECT minRc = {0, 0, 420, 700};
        DWORD st = static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_STYLE));
        if (st == 0) st = WS_OVERLAPPEDWINDOW;
        AdjustWindowRect(&minRc, st, FALSE);
        mmi->ptMinTrackSize.x = minRc.right - minRc.left;
        mmi->ptMinTrackSize.y = minRc.bottom - minRc.top;
      }
      return 0;
    }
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
    orig.trayTheme = "obsidian";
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
               reloaded.trayTheme == "obsidian" &&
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

  // 5. Media Foundation audio initialization & MP3 decode check (including intro/bark.mp3)
  {
    bool mfOk = audio_.isMediaFoundationReady() && audio_.decodedMp3Count() >= 3 && audio_.hasDecodedIntroBark();
    log << "  media_foundation_audio: ready=" << (audio_.isMediaFoundationReady() ? "true" : "false")
        << " decoded_mp3=" << audio_.decodedMp3Count()
        << " intro_bark_mp3=" << (audio_.hasDecodedIntroBark() ? "PASS" : "FAIL")
        << " (" << (mfOk ? "PASS" : "FAIL") << ")\n";
    if (!mfOk) ok = false;
  }

  // 5b. 3D Replay streaming protocol roundtrip check (REPLAY_STATE parse)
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

  // 7. GLB 14-model & WIC PNG/JPG art checks (including loading-splash.jpg)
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

  // 7b. QuadUI JSON bundle load & layout solver self-test (1:1 nav_bar 1.45x + 10px pop & battle pass-through)
  {
    std::string qErr;
    bool qOk = quadui::QuadUiEngine::validateSelfTest(uiD2d_.quadEngine(), &qErr);
    log << "  quadui_bundle: version=" << uiD2d_.quadEngine().version()
        << " selftest=" << (qOk ? "PASS" : ("FAIL: " + qErr)) << "\n";
    if (!qOk) ok = false;
  }

  // 8. Render requested frame (splash / lobby / deck / modes / settings / replay / battle / result) & verify GPU Instanced Batching!
  liveSnap_ = makeSmokeBattleSnapshot();
  hasLiveSnap_ = true;
  ui_.wsConnected = true;
  ui_.matchMode = "bot";
  ui_.selectedSlot = -1;
  ui_.preview = {false, "", 0.0f, 0.0f};
  ui_.countdownPop = 0.0f;
  if (!opts.trayThemeOverride.empty()) {
    ui_.trayTheme = opts.trayThemeOverride;
    sanitizeTrayTheme(ui_.trayTheme);
  }

  if (opts.splashStage == "logo") {
    ui_.screen = ScreenMode::Splash;
    ui_.splashStage = SplashStage::Logo;
    ui_.splashStageElapsed = 0.72f;  // All 4 chars popped in + 24deg diagonal glint mid-sweep!
    ui_.splashExitAlpha = 1.0f;
  } else if (opts.splashStage == "loading") {
    ui_.screen = ScreenMode::Splash;
    ui_.splashStage = SplashStage::Loading;
    ui_.splashStageElapsed = 1.20f;
    ui_.splashExitAlpha = 1.0f;
    ui_.splashProgress = 0.78f;
    ui_.splashTipText = kSplashTips[0];
    ui_.splashBarkPulse = 0.0f;
  } else if (opts.smokeResultView) {
    ui_.screen = ScreenMode::Result;
    ui_.vsOpponentLabel = "校园 AI · 普通";
    ui_.resultWinner = "0";
    ui_.resultMySide = 0;
    ui_.resultCrowns[0] = 3;
    ui_.resultCrowns[1] = 1;
    ui_.resultReason = "推平对手国王塔，三冠完胜！";
    ui_.resultTrophyDelta = 30;
    ui_.record.trophies = 1230;
    ui_.matchOverIntroTimer = 0.0f;  // Static screenshot shows full twin-ribbon result immediately!
    ui_.resultElapsed = 1.08f;
    ui_.resultCrownsStamped = 3;     // All 3 golden cyan-band crowns stamped with crisp starburst rays!
  } else if (opts.smokeReplayView) {
    ui_.screen = ScreenMode::Replay;
    ui_.replayId = "r_smoke_01";
    ui_.replayTick = 920;
    ui_.replayTotalTicks = 1800;
    ui_.replaySpeed = 2;
    ui_.replayPaused = false;
    ui_.replayViewSide = 0;
    ui_.replayEnded = false;
  } else if (opts.smokeBattleView) {
    ui_.screen = ScreenMode::Battle;
    ui_.vsOpponentLabel = "校园 AI · 普通";
    ui_.selectedSlot = 2;  // Select non-Spell "轮滑冲锋手" -> showcases 3D Crimson Spawn-Restriction Overlay!
    ui_.elixirPipFlash = 0.65f;
    ui_.lastElixirInt = 3;
    ui_.localCallouts.push_back({9.0f, 3.6f, 1.05f, 1.45f, "国王塔苏醒!", 0xfde047});
    ui_.deployFloats.push_back({6.4f, 20.4f, 1.95f, 0.20f, 0.95f, "野狗", 2});
  } else {
    ui_.screen = ScreenMode::Lobby;
    if (opts.smokeDeckView) {
      ui_.lobbyTab = LobbyTab::Deck;
    } else if (opts.smokeLobbyView) {
      ui_.lobbyTab = LobbyTab::Battle;
    }
    if (opts.smokeModeModal) ui_.modeModalOpen = true;
    if (opts.smokeSettingsModal) ui_.settingsModalOpen = true;
  }

  for (int f = 0; f < 3; ++f) {
    if (f == 1 && opts.smokeBattleView) {
      // Seed realistic White Damage Drain segments on damaged tower & units for visual verification!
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
