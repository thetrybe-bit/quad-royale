#pragma once

#include <array>
#include <filesystem>
#include <string>
#include <vector>

#include "game_data.hpp"
#include "settings.hpp"

namespace qr::backend {

enum class ScreenMode {
  Splash,
  Lobby,
  Waiting,
  Battle,
  Replay,
  Sandbox,
  Result
};

enum class SplashStage {
  None = 0,
  Logo,
  Loading,
  Exiting
};

enum class LobbyTab {
  Battle = 0,
  Deck = 1,
  Encyclopedia = 2,
  Replays = 3
};

enum class FocusField {
  None = 0,
  ServerAddress,
  RoomCode
};

enum class CenterBannerKind {
  None = 0,
  SixtySec,
  ThirtySec,
  EndingSoon,
  SuddenDeath
};

struct FlyingCrownAnim {
  float startX = 0.0f;
  float startY = 0.0f;
  bool forMine = true;
  float progress = 0.0f;  // 0..1 over ~0.72s
};

struct LocalCallout {
  float worldX = 9.0f;
  float worldY = 16.0f;
  float ttl = 1.4f;
  float maxTtl = 1.4f;
  std::string text;
  uint32_t colorHex = 0xfde047;
};

struct DeployFloat {
  float worldX = 9.0f;
  float worldY = 16.0f;
  float elev = 1.6f;
  float age = 0.0f;
  float maxAge = 0.95f;
  std::string cardName;
  int cost = 0;
};

struct LaunchOptions {
  std::string serverAddress;
  bool serverOverridden = false;
  std::filesystem::path assetsOverride;
  std::filesystem::path screenshotPath;
  bool smokeTest = false;
  bool smokeLobbyView = false;
  bool smokeDeckView = false;
  bool smokeEncyView = false;
  bool smokeReplaysView = false;
  bool smokeModeModal = false;
  bool smokeSettingsModal = false;
  bool smokeBattleView = false;
  bool smokeReplayView = false;
  bool smokeResultView = false;
  std::string trayThemeOverride;
  std::string splashStage;  // "logo" or "loading"
};

struct ClientViewState {
  ScreenMode screen = ScreenMode::Lobby;
  LobbyTab lobbyTab = LobbyTab::Battle;
  FocusField focusedField = FocusField::None;
  bool settingsModalOpen = false;
  bool modeModalOpen = false;
  bool gfxBlurOff = false;

  bool wsConnected = false;
  bool wsConnecting = false;
  std::string serverInput = "127.0.0.1:3000";
  std::string roomCodeInput;
  bool infiniteElixirPref = false;  // Strictly default OFF
  std::string botDifficulty = "normal";
  std::string trayTheme = "wood";  // wood | royal | obsidian
  bool muted = false;
  GraphicsSettings graphics = makeGraphicsPreset("high");
  PlayerRecord record;

  std::vector<std::string> deck;
  std::string inspectedCard = "wild_dog";
  float deckScroll = 0.0f;
  float encyScroll = 0.0f;
  float replayScroll = 0.0f;
  std::vector<ReplaySummary> replays;
  bool replaysLoading = false;
  std::string replaysError;

  // Waiting state
  std::string waitingMode;   // "quick" or "room"
  std::string waitingCode;

  // Match state
  std::string matchMode = "bot";  // "bot" or "pvp"
  bool opponentDisconnected = false;
  int opponentGraceSec = 0;
  int selectedSlot = -1;
  bool draggingCard = false;
  std::string dragCardId;
  float mouseX = 0.0f;
  float mouseY = 0.0f;
  DeployPreviewState preview;

  // Battle HUD animations
  std::array<float, 4> cardReadyFlash = {0, 0, 0, 0};
  std::array<float, 4> cardCycleSlide = {0, 0, 0, 0};
  std::array<float, 4> cardDealDelay = {0, 0, 0, 0};
  std::vector<FlyingCrownAnim> flyingCrowns;
  std::vector<LocalCallout> localCallouts;
  std::vector<DeployFloat> deployFloats;
  float myCrownBounce = 0.0f;
  float enemyCrownBounce = 0.0f;
  float countdownPop = 0.0f;
  int lastCountdownSec = -1;
  float elixirPipFlash = 0.0f;
  int lastElixirInt = 0;

  // Opening ceremony & phase callouts
  float vsBannerTimer = 0.0f;
  std::string vsOpponentLabel;
  CenterBannerKind centerBannerKind = CenterBannerKind::None;
  float centerBannerTimer = 0.0f;
  float crownRowTimer = 0.0f;
  bool crownRowForMine = true;
  int crownRowCount = 0;
  std::string crownRowName;

  // Button squash animation
  std::string quadPressedId;
  float pressAnim = 0.0f;

  // Result state
  std::string resultWinner;
  int resultCrowns[2] = {0, 0};
  std::string resultReason;
  int resultMySide = 0;
  float resultElapsed = 0.0f;
  float matchOverIntroTimer = 0.0f;
  int resultTrophyDelta = 0;
  int resultCrownsStamped = 0;

  // 2-Stage Opening Splash (strictly zero skip button)
  SplashStage splashStage = SplashStage::None;
  float splashStageElapsed = 0.0f;
  float splashExitAlpha = 1.0f;
  float splashProgress = 0.0f;
  std::string splashTipText;
  float splashBarkPulse = 0.0f;

  // 3D Replay state
  std::string replayId;
  int replayTick = 0;
  int replayTotalTicks = 0;
  int replaySpeed = 1;
  bool replayPaused = false;
  int replayViewSide = 0;
  bool replayEnded = false;

  // Toast
  std::string toastText;
  float toastTimer = 0.0f;
  float timeSec = 0.0f;
};

class IBackendHostSink {
 public:
  virtual ~IBackendHostSink() = default;
  virtual void onApplyGraphicsSettings(const GraphicsSettings& gfx) = 0;
  virtual void onResetMatchVisuals() = 0;
  virtual void onClearDyingGhosts() = 0;
  virtual void onTriggerMatchStartSwoop() = 0;
  virtual void onTriggerTowerDestroyedVfx(float wx, float wy, bool isKing) = 0;
  virtual bool queryTowerScreenPos(const std::string& towerId, float& outX, float& outY) = 0;
  virtual void onCopyTextToClipboard(const std::string& utf8) = 0;
};

}  // namespace qr::backend
