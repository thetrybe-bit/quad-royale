#include "client_backend.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace qr::backend {

namespace {

constexpr const char* kSplashTips[] = {
    "隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击",
    "布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺",
    "舞王僵尸落地就会召唤 3 只削弱野狗",
    "社团侦察机飞过河道可自动反隐排雷",
    "电磁脉冲弹即使看不见地刺也能盲扫排雷",
    "野狗血薄但攻速极快，适合低费拉扯与切后排",
};

void sanitizeTrayTheme(std::string& theme) {
  if (theme != "wood" && theme != "royal" && theme != "obsidian") {
    theme = "wood";
  }
}

}  // namespace

ClientBackend::~ClientBackend() { shutdown(); }

GameStateSnapshot ClientBackend::makeSmokeBattleSnapshot() {
  GameStateSnapshot s = makeLobbyShowcaseSnapshot();
  s.timeRemaining = 58.0f;
  s.doubleElixir = true;
  s.elixir = 3.5f;
  s.crowns[0] = 0;
  s.crowns[1] = 0;
  s.towers[0].awake = false;
  s.towers[0].hp = 3400.0f;
  s.towers[1].hp = 1850.0f;
  s.towers[1].attackAnim = 0.16f;
  s.towers[1].hasTarget = true;
  s.towers[1].targetX = 4.0f;
  s.towers[1].targetY = 16.0f;
  s.towers[3].awake = true;
  s.towers[3].hp = 2960.0f;
  s.towers[5].hp = 1220.0f;

  UnitSnapshot dog;
  dog.id = "u_buyi_dog"; dog.owner = 0; dog.kind = "buyi_wild_dog"; dog.name = "布依野狗";
  dog.layer = "ground"; dog.x = 4.0f; dog.y = 16.0f; dog.hp = 180; dog.maxHp = 200;
  dog.radius = 0.42f; dog.facing = -1.57f; dog.charging = true;
  s.units.push_back(dog);

  UnitSnapshot jug = dog;
  jug.id = "u_jug"; jug.owner = 0; jug.kind = "pe_juggernaut"; jug.name = "体院重装生";
  jug.x = 14.0f; jug.y = 16.3f; jug.hp = 1320; jug.maxHp = 1950; jug.radius = 0.68f; jug.charging = false;
  s.units.push_back(jug);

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

void ClientBackend::init(const std::filesystem::path& assetsDir, const LaunchOptions& opts, IBackendHostSink* sink) {
  headless_ = opts.smokeTest;
  assetsDir_ = assetsDir;
  sink_ = sink;

  settings_ = headless_ ? AppSettings{} : loadAppSettings();
  if (opts.serverOverridden && !opts.serverAddress.empty()) {
    settings_.serverAddress = opts.serverAddress;
  }

  ui_.serverInput = settings_.serverAddress;
  ui_.infiniteElixirPref = false;
  ui_.botDifficulty = settings_.botDifficulty;
  ui_.trayTheme = settings_.trayTheme;
  sanitizeTrayTheme(ui_.trayTheme);
  ui_.muted = settings_.muted;
  ui_.deck = settings_.deck;
  ui_.graphics = settings_.graphics;
  ui_.record = settings_.record;
  ui_.inspectedCard = "wild_dog";
  showcaseSnap_ = makeLobbyShowcaseSnapshot();

  audio_.init(assetsDir_, headless_);
  audio_.setMuted(ui_.muted);
}

void ClientBackend::startNetworking() {
  if (headless_) return;
  network_.start(ui_.serverInput);
}

void ClientBackend::shutdown() {
  network_.stop();
  audio_.shutdown();
}

void ClientBackend::persistSettings() {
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

void ClientBackend::showToast(const std::string& msg, float duration) {
  ui_.toastText = msg;
  ui_.toastTimer = duration;
}

void ClientBackend::startSplashSequence(bool isReplay) {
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
  ui_.modeModalOpen = false;
  ui_.focusedField = FocusField::None;

  audio_.setBgm(BgmMode::None);
  audio_.playSplashFanfare();
}

void ClientBackend::finishSplash() {
  audio_.stopSplashIntro();
  ui_.splashStage = SplashStage::None;
  ui_.splashExitAlpha = 1.0f;
  ui_.screen = ScreenMode::Lobby;
  audio_.setBgm(BgmMode::Lobby);
}

void ClientBackend::updateSplash(float dt, int loadedModels, int totalModels, bool modelsReady,
                                 int loadedArt, int totalArt, bool artReady) {
  ui_.splashStageElapsed += dt;
  if (ui_.splashBarkPulse > 0.0f) {
    ui_.splashBarkPulse = std::max(0.0f, ui_.splashBarkPulse - dt / 0.36f);
  }

  if (ui_.splashStage == SplashStage::Logo) {
    if (ui_.splashStageElapsed >= 2.10f) {
      ui_.splashStage = SplashStage::Loading;
      ui_.splashStageElapsed = 0.0f;
      ui_.splashProgress = 0.08f;
      splashBarkTriggered_ = false;
    }
    return;
  }

  if (ui_.splashStage == SplashStage::Loading) {
    if (!splashBarkTriggered_ && ui_.splashStageElapsed >= 0.05f) {
      splashBarkTriggered_ = true;
      ui_.splashBarkPulse = 1.0f;
      audio_.playSplashBark();
    }

    int tm = std::max(1, totalModels);
    int ta = std::max(1, totalArt);
    bool audioReady = audio_.isIntroAudioReady();
    bool realAssetsReady = modelsReady && artReady;

    float modelFrac = std::clamp(static_cast<float>(loadedModels) / static_cast<float>(tm), 0.0f, 1.0f);
    float artFrac = std::clamp(static_cast<float>(loadedArt) / static_cast<float>(ta), 0.0f, 1.0f);
    float rawProgress = 0.72f * modelFrac + 0.23f * artFrac + (audioReady ? 0.05f : 0.0f);

    float pacedCap = std::clamp(0.08f + (ui_.splashStageElapsed / 1.90f) * 0.92f, 0.08f, 1.0f);
    float targetProgress = std::min(rawProgress, pacedCap);
    ui_.splashProgress = std::max(ui_.splashProgress, targetProgress);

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

void ClientBackend::resetBattleVisualFeedback() {
  if (sink_) sink_->onResetMatchVisuals();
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

void ClientBackend::exitReplayToLobby(bool notifyServer) {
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

void ClientBackend::processSnapshotFeedback(const GameStateSnapshot& snap) {
  for (const auto& t : snap.towers) {
    float prevAtk = prevTowerAtk_[t.id];
    if (t.attackAnim > 0.14f && prevAtk <= 0.14f) {
      audio_.playSfxAtWorldX(t.role == "king" ? SfxId::KingFire : SfxId::TowerFire, t.x);
    }
    prevTowerAtk_[t.id] = t.attackAnim;

    auto itA = prevTowerAwake_.find(t.id);
    if (t.role == "king" && itA != prevTowerAwake_.end() && !itA->second && t.awake && !t.destroyed) {
      audio_.playSfxAtWorldX(SfxId::KingWake, t.x);
      ui_.localCallouts.push_back({t.x, t.y, 1.45f, 1.45f, "国王塔苏醒!", 0xfde047});
    }
    prevTowerAwake_[t.id] = t.awake;

    auto itD = prevTowerDestroyed_.find(t.id);
    if (itD != prevTowerDestroyed_.end() && !itD->second && t.destroyed) {
      bool isKing = (t.role == "king");
      if (sink_) sink_->onTriggerTowerDestroyedVfx(t.x, t.y, isKing);
      audio_.playSfxAtWorldX(isKing ? SfxId::TowerDestroyKing : SfxId::TowerDestroyPrincess, t.x);
      float sx = 250.0f, sy = 440.0f;
      if (sink_) sink_->queryTowerScreenPos(t.id, sx, sy);
      bool forMine = (t.owner != snap.mySide);
      ui_.flyingCrowns.push_back({sx, sy, forMine, 0.0f});
      int scorerSide = forMine ? snap.mySide : (1 - snap.mySide);
      int nextCrowns = std::clamp(std::max(snap.crowns[scorerSide], isKing ? 3 : 1), 1, 3);
      ui_.crownRowForMine = forMine;
      ui_.crownRowCount = nextCrowns;
      ui_.crownRowName = forMine ? "校园战术家" : (ui_.vsOpponentLabel.empty() ? "对手" : ui_.vsOpponentLabel);
      ui_.crownRowTimer = 1.50f;
    }
    prevTowerDestroyed_[t.id] = t.destroyed;
  }

  int totalCrowns = snap.crowns[0] + snap.crowns[1];
  if (totalCrowns > prevCrownsTotal_) {
    audio_.playSfx(SfxId::Crown);
  }
  prevCrownsTotal_ = totalCrowns;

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
    endingSoonAnnounced_ = false;
    audio_.setBgm(BgmMode::Overtime);
    audio_.playSfx(SfxId::DoubleElixirGong);
    if (ui_.screen == ScreenMode::Battle) {
      ui_.centerBannerKind = CenterBannerKind::SuddenDeath;
      ui_.centerBannerTimer = 2.00f;
    }
  }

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
    if (anyCycled) audio_.playSfx(SfxId::CardCycle);
    else if (anyBecameReady) audio_.playSfx(SfxId::CardReady);
  }

  for (const auto& v : snap.vfx) {
    if (playedVfxIds_.count(v.id)) continue;
    playedVfxIds_.insert(v.id);
    if (v.kind == "emp_blast") audio_.playSfxAtWorldX(SfxId::Emp, v.x);
    else if (v.kind == "spike_pop") audio_.playSfxAtWorldX(SfxId::SpikePop, v.x);
    else if (v.kind == "bite_slash") audio_.playSfxAtWorldX(SfxId::Hit, v.x);
  }
  if (playedVfxIds_.size() > 600) playedVfxIds_.clear();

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

void ClientBackend::processNetworkEvents() {
  ui_.wsConnected = network_.isConnected();
  ui_.wsConnecting = network_.isConnecting();
  ui_.replaysLoading = network_.isFetchingReplays();

  std::vector<ReplaySummary> fetchedReplays;
  std::string replayErr;
  if (network_.pollReplays(fetchedReplays, replayErr)) {
    ui_.replaysLoading = false;
    if (!replayErr.empty()) ui_.replaysError = replayErr;
    else {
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
        ui_.modeModalOpen = false;
        ui_.matchMode = ev.mode;
        currentMySide_ = ev.mySide;
        ui_.opponentDisconnected = false;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Battle;
        audio_.setBgm(BgmMode::Battle);
        if (!ev.resumed) {
          if (sink_) sink_->onTriggerMatchStartSwoop();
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
          break;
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
          awaitingReplayKeyframe_ = true;
          if (hasLiveSnap_) liveSnap_.traps.clear();
          ui_.flyingCrowns.clear();
          if (sink_) sink_->onClearDyingGhosts();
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
      case ServerEventType::MatchEnded: {
        ui_.resultWinner = ev.winner;
        ui_.resultCrowns[0] = ev.crowns[0];
        ui_.resultCrowns[1] = ev.crowns[1];
        ui_.resultReason = ev.message;
        ui_.resultMySide = hasLiveSnap_ ? liveSnap_.mySide : currentMySide_;
        ui_.matchOverIntroTimer = 0.65f;
        ui_.resultElapsed = 0.0f;
        ui_.resultCrownsStamped = 0;
        ui_.selectedSlot = -1;
        ui_.draggingCard = false;
        ui_.preview.active = false;
        ui_.screen = ScreenMode::Result;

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
        break;
      }
      case ServerEventType::ErrorMsg:
        if (ui_.screen == ScreenMode::Replay && !hasLiveSnap_) {
          exitReplayToLobby(false);
        }
        showToast(ev.message, 2.8f);
        break;
    }
  }
}

void ClientBackend::stepSandbox(float dt) {
  if (!hasLiveSnap_) return;
  for (auto& t : liveSnap_.towers) {
    if (t.attackAnim > 0.0f) t.attackAnim = std::max(0.0f, t.attackAnim - dt);
  }
  for (auto& u : liveSnap_.units) {
    if (u.deployTimer > 0.0f) u.deployTimer = std::max(0.0f, u.deployTimer - dt);
    if (u.kind == "buyi_wild_dog" || u.kind == "wild_dog") {
      float dir = (u.owner == 0) ? -1.0f : 1.0f;
      u.y += dir * dt * 1.1f;
      if (u.y < 10.0f) u.y = 20.4f;
      if (u.y > 22.0f) u.y = 11.5f;
    }
  }
  for (size_t i = 0; i < liveSnap_.projectiles.size();) {
    auto& p = liveSnap_.projectiles[i];
    p.progress += dt * 1.35f;
    if (p.progress >= 1.0f) {
      VfxEvent blast;
      blast.id = "sb_blast_" + p.id;
      blast.kind = "emp_blast";
      blast.x = p.targetX;
      blast.y = p.targetY;
      blast.radius = 2.6f;
      blast.color = "#6366f1";
      blast.ttl = 0.48f;
      blast.maxTtl = 0.48f;
      liveSnap_.vfx.push_back(std::move(blast));
      audio_.playSfxAtWorldX(SfxId::Emp, p.targetX);
      liveSnap_.projectiles.erase(liveSnap_.projectiles.begin() + static_cast<ptrdiff_t>(i));
    } else {
      ++i;
    }
  }
  for (size_t i = 0; i < liveSnap_.vfx.size();) {
    liveSnap_.vfx[i].ttl -= dt;
    if (liveSnap_.vfx[i].ttl <= 0.0f) {
      liveSnap_.vfx.erase(liveSnap_.vfx.begin() + static_cast<ptrdiff_t>(i));
    } else {
      ++i;
    }
  }
}

void ClientBackend::step(float dt, bool headless, int loadedModels, int totalModels, bool modelsReady,
                         int loadedArt, int totalArt, bool artReady) {
  ui_.timeSec += dt;
  if (!headless) processNetworkEvents();

  if (ui_.screen == ScreenMode::Splash && !headless) {
    updateSplash(dt, loadedModels, totalModels, modelsReady, loadedArt, totalArt, artReady);
  }
  if (ui_.screen == ScreenMode::Sandbox) {
    stepSandbox(dt);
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

  if (ui_.screen == ScreenMode::Result && !headless) {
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
}

void ClientBackend::dispatchAction(quad_ui::gen::QuadActionId action, const std::string& param, int index) {
  using QA = quad_ui::gen::QuadActionId;
  if (action == QA::None) return;
  if (action != QA::ModalBackdrop && action != QA::HandSlotDown) {
    audio_.playSfx(SfxId::UiClick);
  }

  auto applyGfx = [&]() {
    if (sink_) sink_->onApplyGraphicsSettings(ui_.graphics);
    persistSettings();
  };

  switch (action) {
    case QA::SwitchTab: {
      if (param == "deck") ui_.lobbyTab = LobbyTab::Deck;
      else if (param == "ency") ui_.lobbyTab = LobbyTab::Encyclopedia;
      else if (param == "replays") ui_.lobbyTab = LobbyTab::Replays;
      else if (param == "battle") ui_.lobbyTab = LobbyTab::Battle;
      else ui_.lobbyTab = static_cast<LobbyTab>(std::clamp(index, 0, 3));
      ui_.focusedField = FocusField::None;
      if (ui_.lobbyTab == LobbyTab::Replays) network_.fetchReplaysAsync();
      break;
    }
    case QA::OpenModeModal:
      ui_.modeModalOpen = true;
      ui_.focusedField = FocusField::None;
      break;
    case QA::CloseModeModal:
      ui_.modeModalOpen = false;
      ui_.focusedField = FocusField::None;
      break;
    case QA::OpenSettings:
      ui_.settingsModalOpen = true;
      ui_.focusedField = FocusField::None;
      break;
    case QA::CloseSettings:
      ui_.settingsModalOpen = false;
      ui_.focusedField = FocusField::None;
      break;
    case QA::ModalBackdrop:
      if (ui_.modeModalOpen) ui_.modeModalOpen = false;
      else if (ui_.settingsModalOpen) ui_.settingsModalOpen = false;
      ui_.focusedField = FocusField::None;
      break;
    case QA::CycleBotDifficulty:
      if (ui_.botDifficulty == "easy") ui_.botDifficulty = "normal";
      else if (ui_.botDifficulty == "normal") ui_.botDifficulty = "hard";
      else ui_.botDifficulty = "easy";
      persistSettings();
      showToast(std::string("人机难度已切换为：") +
                    ((ui_.botDifficulty == "easy") ? "简单" : (ui_.botDifficulty == "hard" ? "困难" : "普通")),
                1.6f);
      break;
    case QA::SetBotDifficulty:
      if (param == "easy" || param == "normal" || param == "hard") {
        ui_.botDifficulty = param;
        persistSettings();
        showToast(std::string("人机难度已切换为：") +
                      ((param == "easy") ? "简单" : (param == "hard" ? "困难" : "普通")),
                  1.6f);
      }
      break;
    case QA::ResetDeck:
      ui_.deck.assign(DEFAULT_DECK_IDS.begin(), DEFAULT_DECK_IDS.end());
      persistSettings();
      showToast("已恢复默认推荐 8 卡配置", 1.8f);
      break;
    case QA::SelectEncyCard:
      if (!param.empty()) ui_.inspectedCard = param;
      break;
    case QA::ToggleDeckCard: {
      ui_.inspectedCard = param;
      auto it = std::find(ui_.deck.begin(), ui_.deck.end(), param);
      if (it != ui_.deck.end()) {
        if (ui_.deck.size() > 1) ui_.deck.erase(it);
      } else if (ui_.deck.size() < 8) {
        ui_.deck.push_back(param);
      } else {
        showToast("卡组已满 8 张，先点掉一张再换入", 2.2f);
      }
      if (ui_.deck.size() == 8) persistSettings();
      break;
    }
    case QA::RefreshReplays:
      network_.fetchReplaysAsync();
      break;
    case QA::ReplaySplash:
      startSplashSequence(true);
      break;
    case QA::WatchReplay:
      if (!ui_.wsConnected) {
        showToast("尚未连接服务端，无法观看 3D 回放", 2.4f);
        break;
      }
      if (param.empty()) break;
      resetBattleVisualFeedback();
      hasLiveSnap_ = false;
      replayEndToastShown_ = false;
      awaitingReplayKeyframe_ = false;
      ui_.replayId = param;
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
      ui_.modeModalOpen = false;
      ui_.screen = ScreenMode::Replay;
      audio_.setBgm(BgmMode::Battle);
      network_.sendStartReplay(param, 0);
      showToast("正在载入 3D 战报回放...", 1.8f);
      break;
    case QA::ReplayTogglePause:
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
    case QA::ReplaySetSpeed:
      if (ui_.screen == ScreenMode::Replay) {
        int nextSp = (ui_.replaySpeed == 1) ? 2 : (ui_.replaySpeed == 2 ? 4 : 1);
        ui_.replaySpeed = nextSp;
        network_.sendReplayControl(std::nullopt, nextSp, std::nullopt);
      }
      break;
    case QA::ReplayFlipSide:
      if (ui_.screen == ScreenMode::Replay) {
        int nextSide = (ui_.replayViewSide == 0) ? 1 : 0;
        ui_.replayViewSide = nextSide;
        awaitingReplayKeyframe_ = true;
        if (hasLiveSnap_) liveSnap_.traps.clear();
        ui_.flyingCrowns.clear();
        if (sink_) sink_->onClearDyingGhosts();
        network_.sendReplayControl(std::nullopt, std::nullopt, nextSide);
      }
      break;
    case QA::StopReplay:
      exitReplayToLobby(true);
      break;
    case QA::SetGfxPreset:
      ui_.graphics = makeGraphicsPreset(param);
      applyGfx();
      showToast("画质预设已切换为：" + param, 1.8f);
      break;
    case QA::SetGfxShadow:
      ui_.graphics.shadowSize = (param == "off") ? 0 : (param == "medium" ? 1024 : 2048);
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case QA::SetGfxScale:
      ui_.graphics.renderScalePct = (param == "low") ? 70 : (param == "med" ? 85 : 100);
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case QA::ToggleGfxMsaa:
      ui_.graphics.msaaEnabled = !ui_.graphics.msaaEnabled;
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case QA::ToggleGfxParticles:
      ui_.graphics.fullParticles = !ui_.graphics.fullParticles;
      ui_.graphics.preset = "custom";
      applyGfx();
      break;
    case QA::ToggleGfxBlur:
      ui_.gfxBlurOff = !ui_.gfxBlurOff;
      showToast(ui_.gfxBlurOff ? "UI 动态模糊已关闭" : "UI 动态模糊已开启", 1.5f);
      break;
    case QA::SetTrayTheme:
      if (param == "wood" || param == "royal" || param == "obsidian") {
        ui_.trayTheme = param;
        persistSettings();
        const char* tName = (param == "wood") ? "经典橡木" : (param == "royal" ? "皇家钴蓝" : "曜石金边");
        showToast(std::string("底栏托盘已切换为：") + tName, 1.6f);
      }
      break;
    case QA::Preview3d:
      ui_.settingsModalOpen = false;
      ui_.modeModalOpen = false;
      liveSnap_ = makeSmokeBattleSnapshot();
      hasLiveSnap_ = true;
      ui_.screen = ScreenMode::Sandbox;
      audio_.setBgm(BgmMode::Battle);
      showToast("进入 3D 校园沙盘实景测试", 1.8f);
      break;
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
      p.progress = 0.05f;
      liveSnap_.projectiles.push_back(std::move(p));
      if (liveSnap_.projectiles.size() > 8) liveSnap_.projectiles.erase(liveSnap_.projectiles.begin());
      if (liveSnap_.towers.size() > 1) liveSnap_.towers[1].attackAnim = 0.28f;
      showToast("沙盘开火测试脉冲已发射", 1.2f);
      break;
    }
    case QA::PreviewReset:
      liveSnap_ = makeSmokeBattleSnapshot();
      hasLiveSnap_ = true;
      if (sink_) sink_->onResetMatchVisuals();
      showToast("3D 沙盘场景已重置", 1.4f);
      break;
    case QA::PreviewBack:
      hasLiveSnap_ = false;
      ui_.screen = ScreenMode::Lobby;
      ui_.settingsModalOpen = true;
      audio_.setBgm(BgmMode::Lobby);
      break;
    case QA::CopyLanUrl:
      if (sink_) sink_->onCopyTextToClipboard(ui_.serverInput);
      showToast("已复制服务器地址：" + ui_.serverInput, 1.8f);
      break;
    case QA::FocusServer:
      ui_.focusedField = FocusField::ServerAddress;
      break;
    case QA::ApplyServer:
      ui_.focusedField = FocusField::None;
      network_.setServerAddress(ui_.serverInput);
      persistSettings();
      showToast("正在连接 " + parseServerEndpoint(ui_.serverInput).normalizedDisplay + " ...", 2.0f);
      break;
    case QA::ToggleInfiniteLobby:
      ui_.infiniteElixirPref = !ui_.infiniteElixirPref;
      showToast(ui_.infiniteElixirPref ? "人机无限圣水：已开启" : "人机无限圣水：已关闭", 1.8f);
      break;
    case QA::StartBot:
      ui_.modeModalOpen = false;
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
    case QA::QuickMatch:
      ui_.modeModalOpen = false;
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
    case QA::CreateRoom:
      ui_.modeModalOpen = false;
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
    case QA::FocusRoomCode:
      ui_.focusedField = FocusField::RoomCode;
      break;
    case QA::JoinRoom:
      ui_.modeModalOpen = false;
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
    case QA::CancelWaiting:
      network_.sendCancelMatch();
      ui_.screen = ScreenMode::Lobby;
      showToast("已取消匹配", 1.8f);
      break;
    case QA::ToggleMute:
      audio_.toggleMute();
      ui_.muted = audio_.isMuted();
      persistSettings();
      showToast(ui_.muted ? "已静音" : "音效已开启", 1.5f);
      break;
    case QA::ToggleInfiniteBattle:
      if (ui_.matchMode == "bot" && hasLiveSnap_) {
        bool next = !liveSnap_.infiniteElixir;
        network_.sendSetInfiniteElixir(next);
        showToast(next ? "已开启无限圣水" : "已关闭无限圣水", 1.6f);
      }
      break;
    case QA::LeaveMatch:
      network_.sendLeaveRoom();
      ui_.screen = ScreenMode::Lobby;
      ui_.selectedSlot = -1;
      ui_.draggingCard = false;
      ui_.preview.active = false;
      hasLiveSnap_ = false;
      if (sink_) sink_->onResetMatchVisuals();
      audio_.setBgm(BgmMode::Lobby);
      break;
    case QA::PlayAgain:
      hasLiveSnap_ = false;
      if (lastMode_ == "quick") network_.sendQuickMatch(ui_.deck);
      else if (lastMode_ == "room") network_.sendCreateRoom(ui_.deck);
      else network_.sendStartBot(ui_.deck, ui_.infiniteElixirPref, ui_.botDifficulty);
      break;
    case QA::BackToLobby:
      network_.sendLeaveRoom();
      ui_.screen = ScreenMode::Lobby;
      hasLiveSnap_ = false;
      if (sink_) sink_->onResetMatchVisuals();
      audio_.setBgm(BgmMode::Lobby);
      break;
    default:
      break;
  }
}

ClientBackend::DeployAttemptResult ClientBackend::tryDeploySelectedAtWorld(float wx, float wy) {
  DeployAttemptResult out;
  if (ui_.screen != ScreenMode::Battle || !hasLiveSnap_ || ui_.selectedSlot < 0) return out;
  if (static_cast<size_t>(ui_.selectedSlot) >= liveSnap_.hand.size()) return out;

  const std::string& cid = liveSnap_.hand[static_cast<size_t>(ui_.selectedSlot)];
  const CardDef* c = findCard(cid);
  if (!c) return out;

  auto chk = isValidDeployPosition(
      liveSnap_.mySide, wx, wy, *c, liveSnap_.towers, &liveSnap_.units, &liveSnap_.traps);
  if (!chk.ok) {
    showToast(chk.reason, 2.0f);
    return out;
  }
  if (!liveSnap_.infiniteElixir && liveSnap_.elixir + 0.001f < static_cast<float>(c->cost)) {
    showToast("圣水不足！", 1.6f);
    return out;
  }

  network_.sendPlayCard(ui_.selectedSlot, wx, wy);
  audio_.playDeploySfxForCard(cid, wx);
  out.ok = true;
  out.cardId = cid;
  out.previewRadius = std::min(2.4f, c->previewRadius);
  ui_.selectedSlot = -1;
  ui_.preview.active = false;
  return out;
}

void ClientBackend::onPointerPressed(const std::string& quadId) {
  ui_.quadPressedId = quadId;
  ui_.pressAnim = 1.0f;
  pointerDownButton_ = true;
}

void ClientBackend::onPointerReleased() {
  pointerDownButton_ = false;
}

void ClientBackend::onRightClick() {
  ui_.selectedSlot = -1;
  ui_.draggingCard = false;
  ui_.dragCardId.clear();
  ui_.preview.active = false;
}

void ClientBackend::onMouseWheel(
    int delta, float deckContentH, float deckViewH, float replaysContentH, float replaysViewH) {
  if (ui_.screen == ScreenMode::Lobby && !ui_.settingsModalOpen && !ui_.modeModalOpen) {
    if (ui_.lobbyTab == LobbyTab::Deck) {
      float maxScroll = (deckContentH > 1.0f && deckViewH > 1.0f) ? std::max(0.0f, deckContentH - deckViewH) : 340.0f;
      ui_.deckScroll = std::clamp(ui_.deckScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    } else if (ui_.lobbyTab == LobbyTab::Replays) {
      float maxScroll = (replaysContentH > 1.0f && replaysViewH > 1.0f)
                            ? std::max(0.0f, replaysContentH - replaysViewH)
                            : std::max(0.0f, static_cast<float>(ui_.replays.size()) * 80.0f - 420.0f);
      ui_.replayScroll = std::clamp(ui_.replayScroll - static_cast<float>(delta) * 0.45f, 0.0f, maxScroll);
    }
  }
}

void ClientBackend::onBackspace() {
  if (ui_.focusedField == FocusField::None) return;
  auto& s = (ui_.focusedField == FocusField::ServerAddress) ? ui_.serverInput : ui_.roomCodeInput;
  if (!s.empty()) s.pop_back();
}

void ClientBackend::onReturnKey() {
  if (ui_.focusedField == FocusField::None) return;
  if (ui_.focusedField == FocusField::ServerAddress) {
    network_.setServerAddress(ui_.serverInput);
    persistSettings();
    showToast("已切换服务器：" + parseServerEndpoint(ui_.serverInput).normalizedDisplay, 2.0f);
  } else if (ui_.focusedField == FocusField::RoomCode && ui_.roomCodeInput.size() >= 4) {
    ui_.modeModalOpen = false;
    network_.sendJoinRoom(ui_.roomCodeInput, ui_.deck);
  }
  ui_.focusedField = FocusField::None;
}

void ClientBackend::onEscapeKey() {
  if (ui_.focusedField != FocusField::None) {
    ui_.focusedField = FocusField::None;
    return;
  }
  if (ui_.modeModalOpen) ui_.modeModalOpen = false;
  else if (ui_.settingsModalOpen) ui_.settingsModalOpen = false;
  else if (ui_.screen == ScreenMode::Sandbox) {
    hasLiveSnap_ = false;
    ui_.screen = ScreenMode::Lobby;
    ui_.settingsModalOpen = true;
    audio_.setBgm(BgmMode::Lobby);
  } else if (ui_.screen == ScreenMode::Replay) {
    exitReplayToLobby(true);
  } else {
    onRightClick();
  }
}

void ClientBackend::onChar(wchar_t ch) {
  if (ui_.focusedField == FocusField::None) return;
  if (ch < 32 || ch > 126) return;
  char c = static_cast<char>(ch);
  if (ui_.focusedField == FocusField::ServerAddress) {
    if (ui_.serverInput.size() < 64) ui_.serverInput.push_back(c);
  } else if (ui_.focusedField == FocusField::RoomCode) {
    if (c >= '0' && c <= '9' && ui_.roomCodeInput.size() < 4) ui_.roomCodeInput.push_back(c);
  }
}

void ClientBackend::onPasteText(const std::string& pasted) {
  for (char c : pasted) {
    if (c >= 32 && c < 127) onChar(static_cast<wchar_t>(c));
  }
}

void ClientBackend::onToggleMuteHotkey() {
  audio_.toggleMute();
  ui_.muted = audio_.isMuted();
  persistSettings();
}

void ClientBackend::onReplayHotkey(char key) {
  if (ui_.screen != ScreenMode::Replay || ui_.settingsModalOpen) return;
  if (key == ' ') {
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
  } else if (key == '1' || key == '2' || key == '4') {
    int sp = (key == '4') ? 4 : (key == '2' ? 2 : 1);
    ui_.replaySpeed = sp;
    network_.sendReplayControl(std::nullopt, sp, std::nullopt);
    audio_.playSfx(SfxId::UiClick);
  } else if (key == 'V') {
    int nextSide = (ui_.replayViewSide == 0) ? 1 : 0;
    ui_.replayViewSide = nextSide;
    awaitingReplayKeyframe_ = true;
    if (hasLiveSnap_) liveSnap_.traps.clear();
    ui_.flyingCrowns.clear();
    if (sink_) sink_->onClearDyingGhosts();
    network_.sendReplayControl(std::nullopt, std::nullopt, nextSide);
    audio_.playSfx(SfxId::UiClick);
  }
}

void ClientBackend::onHandHotkey(int slotIndex) {
  if (ui_.screen != ScreenMode::Battle || ui_.settingsModalOpen || ui_.modeModalOpen) return;
  if (slotIndex < 0 || slotIndex > 3) return;
  ui_.selectedSlot = (ui_.selectedSlot == slotIndex) ? -1 : slotIndex;
  audio_.playSfx(SfxId::UiClick);
}

void ClientBackend::configureSmokeState(const LaunchOptions& opts) {
  liveSnap_ = makeSmokeBattleSnapshot();
  hasLiveSnap_ = true;
  ui_.wsConnected = true;
  ui_.matchMode = "bot";
  ui_.selectedSlot = -1;
  ui_.preview = {false, "", 0.0f, 0.0f};
  ui_.countdownPop = 0.0f;
  ui_.record.wins = 3;
  ui_.record.losses = 1;
  ui_.record.draws = 0;
  ui_.record.totalCrowns = 4;
  ui_.record.trophies = 1230;

  if (!opts.trayThemeOverride.empty()) {
    ui_.trayTheme = opts.trayThemeOverride;
    sanitizeTrayTheme(ui_.trayTheme);
  }

  if (opts.splashStage == "logo") {
    ui_.screen = ScreenMode::Splash;
    ui_.splashStage = SplashStage::Logo;
    ui_.splashStageElapsed = 0.72f;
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
    ui_.matchOverIntroTimer = 0.0f;
    ui_.resultElapsed = 1.08f;
    ui_.resultCrownsStamped = 3;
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
    ui_.selectedSlot = 2;
    ui_.elixirPipFlash = 0.65f;
    ui_.lastElixirInt = 3;
    ui_.localCallouts.push_back({9.0f, 3.6f, 1.05f, 1.45f, "国王塔苏醒!", 0xfde047});
    ui_.deployFloats.push_back({6.4f, 20.4f, 1.95f, 0.20f, 0.95f, "野狗", 2});
  } else {
    ui_.screen = ScreenMode::Lobby;
    if (opts.smokeDeckView) ui_.lobbyTab = LobbyTab::Deck;
    else if (opts.smokeEncyView) ui_.lobbyTab = LobbyTab::Encyclopedia;
    else if (opts.smokeReplaysView) ui_.lobbyTab = LobbyTab::Replays;
    else if (opts.smokeLobbyView) ui_.lobbyTab = LobbyTab::Battle;
    if (opts.smokeModeModal) ui_.modeModalOpen = true;
    if (opts.smokeSettingsModal) ui_.settingsModalOpen = true;
  }
}

const GameStateSnapshot* ClientBackend::activeSnapshot() const {
  return (ui_.screen == ScreenMode::Battle || ui_.screen == ScreenMode::Replay ||
          ui_.screen == ScreenMode::Sandbox || ui_.screen == ScreenMode::Result) &&
                 hasLiveSnap_
             ? &liveSnap_
             : &showcaseSnap_;
}

ProjectedUiState ClientBackend::buildProjectedUiState() const {
  return projectUiState(ui_, activeSnapshot());
}

}  // namespace qr::backend
