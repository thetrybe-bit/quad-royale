#pragma once

#include <array>
#include <filesystem>
#include <string>
#include <unordered_map>
#include <unordered_set>

#include "../quad_ui_gen.hpp"
#include "audio.hpp"
#include "client_state.hpp"
#include "game_data.hpp"
#include "network.hpp"
#include "settings.hpp"
#include "ui_projector.hpp"

namespace qr::backend {

class ClientBackend {
 public:
  ClientBackend() = default;
  ~ClientBackend();

  ClientBackend(const ClientBackend&) = delete;
  ClientBackend& operator=(const ClientBackend&) = delete;

  void init(const std::filesystem::path& assetsDir, const LaunchOptions& opts, IBackendHostSink* sink);
  void startNetworking();
  void shutdown();

  void step(float dt, bool headless, int loadedModels, int totalModels, bool modelsReady,
            int loadedArt, int totalArt, bool artReady);

  void startSplashSequence(bool isReplay = false);
  void dispatchAction(quad_ui::gen::QuadActionId action, const std::string& param, int index);

  struct DeployAttemptResult {
    bool ok = false;
    std::string cardId;
    float previewRadius = 1.0f;
  };
  DeployAttemptResult tryDeploySelectedAtWorld(float wx, float wy);

  void onPointerPressed(const std::string& quadId);
  void onPointerReleased();
  void onRightClick();
  void onMouseWheel(int delta, float deckContentH, float deckViewH, float replaysContentH, float replaysViewH);
  void onBackspace();
  void onReturnKey();
  void onEscapeKey();
  void onChar(wchar_t ch);
  void onPasteText(const std::string& pasted);
  void onToggleMuteHotkey();
  void onReplayHotkey(char key);
  void onHandHotkey(int slotIndex);

  void showToast(const std::string& msg, float duration = 2.6f);
  void persistSettings();

  void configureSmokeState(const LaunchOptions& opts);
  static GameStateSnapshot makeSmokeBattleSnapshot();

  const ClientViewState& ui() const { return ui_; }
  ClientViewState& uiMutable() { return ui_; }
  const GameStateSnapshot* activeSnapshot() const;
  bool hasLiveSnap() const { return hasLiveSnap_; }
  const AudioEngine& audio() const { return audio_; }
  AudioEngine& audioMutable() { return audio_; }
  const NetworkClient& network() const { return network_; }

  ProjectedUiState buildProjectedUiState() const;

 private:
  void updateSplash(float dt, int loadedModels, int totalModels, bool modelsReady,
                    int loadedArt, int totalArt, bool artReady);
  void finishSplash();
  void resetBattleVisualFeedback();
  void exitReplayToLobby(bool notifyServer);
  void processNetworkEvents();
  void processSnapshotFeedback(const GameStateSnapshot& snap);
  void stepSandbox(float dt);

  bool headless_ = false;
  std::filesystem::path assetsDir_;
  AppSettings settings_;
  IBackendHostSink* sink_ = nullptr;

  NetworkClient network_;
  AudioEngine audio_;
  ClientViewState ui_;
  GameStateSnapshot showcaseSnap_;
  GameStateSnapshot liveSnap_;
  bool hasLiveSnap_ = false;
  int currentMySide_ = 0;
  std::string lastMode_ = "bot";

  // Edge detection for audio / CR animations
  std::unordered_map<std::string, float> prevTowerAtk_;
  std::unordered_map<std::string, bool> prevTowerDestroyed_;
  std::unordered_map<std::string, bool> prevTowerAwake_;
  std::unordered_set<std::string> playedVfxIds_;
  bool hasSeenInitialSnapshot_ = false;
  std::unordered_set<std::string> knownUnitIds_;
  std::unordered_set<std::string> knownTrapIds_;
  std::unordered_set<std::string> knownProjIds_;
  std::array<bool, 4> prevCardAffordable_ = {false, false, false, false};
  std::array<std::string, 4> prevHandIds_ = {"", "", "", ""};
  int prevCrownsTotal_ = 0;
  int prevElixirInt_ = 0;
  bool elixirFullSfxPlayed_ = false;
  bool prevDoubleElixir_ = false;
  bool thirtySecAnnounced_ = false;
  bool endingSoonAnnounced_ = false;
  bool overtimeBgmSwitched_ = false;
  bool pointerDownButton_ = false;
  bool splashIsReplay_ = false;
  bool splashBarkTriggered_ = false;
  size_t splashTipIndex_ = 0;
  bool replayEndToastShown_ = false;
  bool awaitingReplayKeyframe_ = false;
};

}  // namespace qr::backend
