#pragma once

#include <windows.h>

#include <array>
#include <filesystem>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "audio.hpp"
#include "game_data.hpp"
#include "network.hpp"
#include "renderer3d.hpp"
#include "settings.hpp"
#include "ui_d2d.hpp"

namespace qr {

struct LaunchOptions {
  std::string serverAddress;
  bool serverOverridden = false;
  std::filesystem::path assetsOverride;
  std::filesystem::path screenshotPath;
  bool smokeTest = false;
  bool smokeLobbyView = false;
  bool smokeDeckView = false;
  bool smokeModeModal = false;
  bool smokeSettingsModal = false;
  bool smokeBattleView = false;
  bool smokeReplayView = false;
  bool smokeResultView = false;
  std::string trayThemeOverride;
  std::string splashStage;  // "logo" or "loading" for --smoke-test --screenshot
};

class App {
 public:
  App() = default;
  ~App();

  App(const App&) = delete;
  App& operator=(const App&) = delete;

  bool init(HINSTANCE hInstance, const LaunchOptions& opts, std::string* outErr = nullptr);
  int run();
  int runSmokeTest(const LaunchOptions& opts, std::string& outLog);
  void shutdown();

  LRESULT handleMessage(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);

 private:
  void persistSettings();
  void showToast(const std::string& msg, float duration = 2.6f);
  void startSplashSequence(bool isReplay = false);
  void updateSplash(float dt);
  void finishSplash();
  void resetBattleVisualFeedback();
  void exitReplayToLobby(bool notifyServer);
  void processNetworkEvents();
  void processSnapshotFeedback(const GameStateSnapshot& snap);
  void updateAndRender(float dt);
  void handleResize(uint32_t w, uint32_t h);

  void onMouseDown(float x, float y);
  void onMouseMove(float x, float y);
  void onMouseUp(float x, float y);
  void onRightClick();
  void onMouseWheel(int delta);
  void onKeyDown(WPARAM vk);
  void onChar(wchar_t ch);
  void deploySelectedAt(float screenX, float screenY);
  void triggerAction(const HitRect& hit);
  void triggerQuadAction(const quadui::QuadHitRect& hit);

  HWND hwnd_ = nullptr;
  uint32_t width_ = 500;
  uint32_t height_ = 880;
  bool running_ = false;
  bool headless_ = false;
  std::filesystem::path assetsDir_;
  AppSettings settings_;

  Renderer3D renderer_;
  UiD2D uiD2d_;
  NetworkClient network_;
  AudioEngine audio_;

  UiViewState ui_;
  GameStateSnapshot showcaseSnap_;
  GameStateSnapshot liveSnap_;
  bool hasLiveSnap_ = false;
  int currentMySide_ = 0;
  std::string lastMode_ = "bot";

  // SFX & CR animation edge detection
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
  bool splashBarkTriggered_ = false;
  bool splashIsReplay_ = false;
  size_t splashTipIndex_ = 0;
  bool replayEndToastShown_ = false;
  bool awaitingReplayKeyframe_ = false;

  float mouseDownX_ = 0.0f;
  float mouseDownY_ = 0.0f;
  bool pointerDownOnHand_ = false;
  bool pointerDownButton_ = false;
};

}  // namespace qr
