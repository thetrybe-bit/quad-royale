#pragma once

#include <windows.h>
#include <d2d1_1.h>
#include <dwrite_3.h>
#include <wincodec.h>
#include <dxgi.h>
#include <wrl/client.h>

#include <array>
#include <deque>
#include <filesystem>
#include <string>
#include <unordered_map>
#include <vector>

#include "game_data.hpp"
#include "quad_ui_engine.hpp"
#include "renderer3d.hpp"
#include "settings.hpp"

namespace qr {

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

enum class UiAction {
  None = 0,
  SwitchTab,
  FocusServer,
  ApplyServer,
  ToggleInfiniteLobby,
  SetBotDifficulty,
  StartBot,
  QuickMatch,
  CreateRoom,
  FocusRoomCode,
  JoinRoom,
  ToggleDeckCard,
  RefreshReplays,
  ReplaySplash,
  WatchReplay,
  ReplayTogglePause,
  ReplaySetSpeed,
  ReplayFlipSide,
  StopReplay,
  OpenSettings,
  CloseSettings,
  SetGfxPreset,
  SetGfxShadow,
  SetGfxScale,
  ToggleGfxMsaa,
  ToggleGfxParticles,
  SetTrayTheme,
  CancelWaiting,
  ToggleMute,
  ToggleInfiniteBattle,
  LeaveMatch,
  HandSlotDown,
  PlayAgain,
  BackToLobby,
  ModalBackdrop
};

struct HitRect {
  D2D1_RECT_F rect = {};
  UiAction action = UiAction::None;
  std::string param;
  int index = -1;
};

struct FlyingCrownAnim {
  float startX = 0.0f;
  float startY = 0.0f;
  bool forMine = true;
  float progress = 0.0f;  // 0..1 over ~0.75s
};

enum class CenterBannerKind {
  None = 0,
  SixtySec,
  ThirtySec,
  EndingSoon,
  SuddenDeath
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

struct LocalCallout {
  float worldX = 9.0f;
  float worldY = 16.0f;
  float ttl = 1.4f;
  float maxTtl = 1.4f;
  std::string text;
  uint32_t colorHex = 0xfde047;
};

struct UiViewState {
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
  bool infiniteElixirPref = false;  // Default OFF!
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

  // CR HUD juice states
  std::array<float, 4> cardReadyFlash = {0, 0, 0, 0};
  std::array<float, 4> cardCycleSlide = {0, 0, 0, 0};  // 1..0 over 0.24s from Next Card
  std::array<float, 4> cardDealDelay = {0, 0, 0, 0};   // Opening ceremony staggered 0.06s card deal
  std::vector<FlyingCrownAnim> flyingCrowns;
  std::vector<LocalCallout> localCallouts;
  std::vector<DeployFloat> deployFloats;
  float myCrownBounce = 0.0f;
  float enemyCrownBounce = 0.0f;
  float countdownPop = 0.0f;
  int lastCountdownSec = -1;
  float elixirPipFlash = 0.0f;
  int lastElixirInt = 0;

  // Non-blocking Match-Start VS banner (1.4s with FIGHT!), borderless center callouts & midfield 3-crown row
  float vsBannerTimer = 0.0f;
  std::string vsOpponentLabel;
  CenterBannerKind centerBannerKind = CenterBannerKind::None;
  float centerBannerTimer = 0.0f;
  float crownRowTimer = 0.0f;
  bool crownRowForMine = true;
  int crownRowCount = 0;
  std::string crownRowName;

  // Tactile Supercell button press squash (scale 0.955 -> 1.0)
  UiAction pressedAction = UiAction::None;
  int pressedIndex = -1;
  float pressAnim = 0.0f;
  std::string quadPressedId;

  // Result state (with 3-crown sequential stamp & trophy delta!)
  std::string resultWinner;
  int resultCrowns[2] = {0, 0};
  std::string resultReason;
  int resultMySide = 0;
  float resultElapsed = 0.0f;
  float matchOverIntroTimer = 0.0f;  // 0.65s "比赛结束!" punch before revealing twin ribbons
  int resultTrophyDelta = 0;
  int resultCrownsStamped = 0;

  // Opening splash state (strictly no skip button, 1:1 Web parity)
  SplashStage splashStage = SplashStage::None;
  float splashStageElapsed = 0.0f;
  float splashExitAlpha = 1.0f;
  float splashProgress = 0.0f;  // 0.0 .. 1.0
  std::string splashTipText;
  float splashBarkPulse = 0.0f;  // 0.0 .. 1.0 progress of 0.36s posterBarkPunch

  // 3D Match Replay state (matching REPLAY_STATE protocol)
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

class UiD2D {
 public:
  UiD2D() = default;
  ~UiD2D();

  UiD2D(const UiD2D&) = delete;
  UiD2D& operator=(const UiD2D&) = delete;

  bool init(
      ID3D11Device* d3dDevice,
      IDXGISwapChain* swapChain,
      const std::filesystem::path& assetsDir,
      std::string* outErr = nullptr,
      bool deferCardArt = false);
  void shutdown();

  void releaseBackBufferTarget();
  bool attachBackBufferTarget(IDXGISwapChain* swapChain);

  int stepProgressiveArtLoad(int maxPerFrame = 2);
  bool allArtReady() const { return pendingArtQueue_.empty(); }
  bool hasSplashArt() const { return hasSplashArt_; }
  bool hasArenaBannerArt() const { return hasArenaBannerArt_; }
  bool hasCustomDisplayFont() const { return customFontLoaded_; }
  int loadedArtCount() const { return uniqueArtCount_; }
  int totalArtExpected() const { return totalArtExpected_; }

  void render(
      const UiViewState& ui,
      const GameStateSnapshot* snap,
      const Renderer3D& renderer,
      float width,
      float height);

  HitRect hitTest(float x, float y) const;
  bool isPointOverBattleHud(float x, float y, float width, float height) const;

  const quadui::QuadUiEngine& quadEngine() const { return quadEngine_; }
  bool isQuadEngineLoaded() const { return quadEngine_.isLoaded(); }
  std::optional<quadui::QuadHitRect> hitTestQuad(float x, float y) const;
  bool isPointOverQuadHud(float x, float y) const;
  float quadScrollContentHeight(const std::string& key) const;
  float quadScrollViewportHeight(const std::string& key) const;

 private:
  struct PendingArtItem {
    std::filesystem::path path;
    std::string key;
    std::string aliasKey;
  };

  void queueAllArt(const std::filesystem::path& assetsDir);
  bool loadImageBitmap(const std::filesystem::path& path, const std::string& key, const std::string& aliasKey = {}, bool countTowardsDeckArt = true);
  bool loadCustomWoff2Font(const std::filesystem::path& woff2Path);
  ID2D1Bitmap1* getArt(const std::string& key) const;

  void addHit(const D2D1_RECT_F& r, UiAction action, std::string param = {}, int index = -1);
  D2D1_COLOR_F colorFromHex(uint32_t hex, float alpha = 1.0f) const;
  void fillRoundRect(const D2D1_RECT_F& r, float radius, D2D1_COLOR_F fill, D2D1_COLOR_F border = D2D1::ColorF(0, 0, 0, 0), float strokeW = 1.0f);
  void drawText(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_LEADING);
  void drawTextShadowed(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, D2D1_COLOR_F shadowCol, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_CENTER, float dy = 2.0f);
  void drawTextOutlined(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, D2D1_COLOR_F outlineCol, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_CENTER, float thickness = 2.0f);
  void drawGlassPill(float cx, float cy, const std::string& text, D2D1_COLOR_F textCol, D2D1_COLOR_F bg, D2D1_COLOR_F border, float fontSize = 11.0f, float height = 18.0f);
  void drawElixirDropBadge(float cx, float cy, float size, const std::string& label, bool active = true, bool goldenGlow = false);
  void drawElixirOrb(float cx, float cy, float radius, const std::string& label, bool infinite, bool fullPulse = false, bool doubleMode = false, float timeSec = 0.0f);
  void drawVectorCrown(float cx, float cy, float size, bool earned, float flashAlpha = 0.0f, bool blueBand = false);
  void drawSwallowtailRibbon(float cx, float cy, float bodyW, float bodyH, bool isBlue);
  void drawVelvetPillow(float cx, float cy, float w, float h, bool isBlue);
  void drawCrestShield(float cx, float cy, float size, bool isBlue);
  void drawCrossedSwordsIcon(float cx, float cy, float size, bool colored);
  void drawTrophyIcon(float cx, float cy, float size);
  void drawGearIcon(float cx, float cy, float radius, D2D1_COLOR_F col);
  void drawSpeakerIcon(float cx, float cy, float size, bool muted, D2D1_COLOR_F col);
  void drawNavIcon(int tabIndex, float cx, float cy, float size);
  void drawOuterPhoneRim(float W, float H);
  void drawHpBar(float cx, float y, float w, float h, float hp, float trailHp, float maxHp, bool isMine, bool showNumber, int badgeLevel = 1);
  void drawDeployClock(float cx, float cy, float radius, float progressRemaining, bool isMine = true);
  void drawWifiDisconnectIcon(float cx, float cy, float timeSec);

  void drawWorldHud(const UiViewState& ui, const GameStateSnapshot& snap, const Renderer3D& renderer);
  void drawBattleChrome(const UiViewState& ui, const GameStateSnapshot& snap, float W, float H);
  void drawVsIntroBanner(const UiViewState& ui, float W, float H);
  void drawPhaseBanner(const UiViewState& ui, float W, float H);
  void drawMidfieldCrownRow(const UiViewState& ui, float W, float H);
  void drawReplayHud(const UiViewState& ui, const GameStateSnapshot& snap, float W, float H);
  void drawSplashOverlay(const UiViewState& ui, float W, float H);
  void ensureEmblemMaskBitmap();
  void drawLobby(const UiViewState& ui, float W, float H);
  void drawLobbyBattleTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawLobbyDeckTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawLobbyEncyTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawLobbyReplaysTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawSettingsModal(const UiViewState& ui, float W, float H);
  void drawWaitingModal(const UiViewState& ui, float W, float H);
  void drawResultModal(const UiViewState& ui, float W, float H);
  void drawReconnectBanner(const UiViewState& ui, float W);
  void drawToast(const UiViewState& ui, float W);

  // QuadUI D2D renderer & state bridge (implemented in quad_ui_d2d.cpp)
  IDWriteTextFormat* getOrCreateQuadTextFormat(float fontSize, bool bold, bool displayFont, DWRITE_TEXT_ALIGNMENT align);
  void drawQuadTextString(const std::string& utf8, const D2D1_RECT_F& r, float fontSize,
                          D2D1_COLOR_F col, D2D1_COLOR_F strokeCol, float strokeW,
                          float shadowDy, DWRITE_TEXT_ALIGNMENT align, bool bold, bool shrinkToFit, bool wrap,
                          bool allowDisplayFont = true);
  void drawQuadIconByName(const std::string& iconName, float cx, float cy, float size, D2D1_COLOR_F col);
  void drawQuadDiamondBg(const D2D1_RECT_F& r, const quadui::QuadTokens& tokens);
  void drawQuadPanel(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadBevelBtn(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadLevelStar(const quadui::QuadDrawOp& op);
  void drawQuadElixirDrop(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadCrown(const quadui::QuadDrawOp& op, float timeSec);
  void drawQuadSwallowRibbon(const quadui::QuadDrawOp& op);
  void drawQuadVelvetCushion(const quadui::QuadDrawOp& op);
  void drawQuadProgressBar(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadArenaPedestal(const quadui::QuadDrawOp& op, float timeSec);
  void drawQuadNavBar(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens);
  void drawQuadCardTile(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadTextInput(const quadui::QuadDrawOp& op, float timeSec);
  void drawQuadDrawOp(const quadui::QuadDrawOp& op, const quadui::QuadTokens& tokens, float timeSec);
  void drawQuadDragGhost(const UiViewState& ui, float W, float H);
  quadui::QuadUiState buildQuadUiState(const UiViewState& ui, const GameStateSnapshot* snap) const;
  void renderQuadScreens(const UiViewState& ui, const GameStateSnapshot* snap, float W, float H);

  Microsoft::WRL::ComPtr<ID2D1Factory1> d2dFactory_;
  Microsoft::WRL::ComPtr<ID2D1Device> d2dDevice_;
  Microsoft::WRL::ComPtr<ID2D1DeviceContext> dc_;
  Microsoft::WRL::ComPtr<ID2D1Bitmap1> targetBitmap_;
  Microsoft::WRL::ComPtr<ID2D1SolidColorBrush> brush_;
  Microsoft::WRL::ComPtr<IDWriteFactory> dwrite_;
  Microsoft::WRL::ComPtr<IWICImagingFactory> wic_;

  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtTitle_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtHeading_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtBody_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtSmall_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtTiny_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtBigNum_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtGiantCountdown_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtSplashChar_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtHeroTitle_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtCtaTitle_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtDisplayNum_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtDisplayCost_;
  Microsoft::WRL::ComPtr<IDWriteTextFormat> fmtDisplayHp_;
  Microsoft::WRL::ComPtr<ID2D1Bitmap1> emblemMaskBmp_;

  std::vector<uint8_t> customFontTtfBytes_;
  Microsoft::WRL::ComPtr<IDWriteInMemoryFontFileLoader> memFontLoader_;
  Microsoft::WRL::ComPtr<IDWriteFontCollection1> customFontCollection_;
  std::wstring customFontFamily_ = L"Microsoft YaHei UI";
  bool customFontLoaded_ = false;

  std::unordered_map<std::string, Microsoft::WRL::ComPtr<ID2D1Bitmap1>> artCache_;
  std::deque<PendingArtItem> pendingArtQueue_;
  int uniqueArtCount_ = 0;
  int totalArtExpected_ = 14;
  bool hasSplashArt_ = false;
  bool hasArenaBannerArt_ = false;
  std::vector<HitRect> hitRects_;

  quadui::QuadUiEngine quadEngine_;
  std::unordered_map<uint64_t, Microsoft::WRL::ComPtr<IDWriteTextFormat>> quadFmtCache_;
  quadui::QuadLayoutResult lastQuadLayout_;
  float quadScale_ = 1.0f;
  float quadOffX_ = 0.0f;
  float quadOffY_ = 0.0f;
  std::filesystem::path assetsDir_;
};

}  // namespace qr
