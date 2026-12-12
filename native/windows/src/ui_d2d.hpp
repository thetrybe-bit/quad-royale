#pragma once

#include <windows.h>
#include <d2d1_1.h>
#include <dwrite.h>
#include <wincodec.h>
#include <dxgi.h>
#include <wrl/client.h>

#include <filesystem>
#include <string>
#include <unordered_map>
#include <vector>

#include "game_data.hpp"
#include "renderer3d.hpp"

namespace qr {

enum class ScreenMode {
  Lobby,
  Waiting,
  Battle,
  Result
};

enum class LobbyTab {
  Battle = 0,
  Deck = 1,
  Encyclopedia = 2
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

struct UiViewState {
  ScreenMode screen = ScreenMode::Lobby;
  LobbyTab lobbyTab = LobbyTab::Battle;
  FocusField focusedField = FocusField::None;

  bool wsConnected = false;
  bool wsConnecting = false;
  std::string serverInput = "127.0.0.1:3000";
  std::string roomCodeInput;
  bool infiniteElixirPref = false;  // Default OFF!
  std::string botDifficulty = "normal";  // easy | normal | hard
  bool muted = false;

  std::vector<std::string> deck;
  std::string inspectedCard = "wild_dog";
  float encyScroll = 0.0f;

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

  // Result state
  std::string resultWinner;
  int resultCrowns[2] = {0, 0};
  std::string resultReason;
  int resultMySide = 0;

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

  bool init(ID3D11Device* d3dDevice, IDXGISwapChain* swapChain, const std::filesystem::path& assetsDir, std::string* outErr = nullptr);
  void shutdown();

  void releaseBackBufferTarget();
  bool attachBackBufferTarget(IDXGISwapChain* swapChain);

  void render(
      const UiViewState& ui,
      const GameStateSnapshot* snap,
      const Renderer3D& renderer,
      float width,
      float height);

  HitRect hitTest(float x, float y) const;
  bool isPointOverBattleHud(float x, float y, float width, float height) const;
  int loadedArtCount() const { return uniqueArtCount_; }

 private:
  void loadAllArt(const std::filesystem::path& assetsDir);
  bool loadPngBitmap(const std::filesystem::path& path, const std::string& key, const std::string& aliasKey = {});
  ID2D1Bitmap1* getArt(const std::string& key) const;

  void addHit(const D2D1_RECT_F& r, UiAction action, std::string param = {}, int index = -1);
  D2D1_COLOR_F colorFromHex(uint32_t hex, float alpha = 1.0f) const;
  void fillRoundRect(const D2D1_RECT_F& r, float radius, D2D1_COLOR_F fill, D2D1_COLOR_F border = D2D1::ColorF(0, 0, 0, 0), float strokeW = 1.0f);
  void drawText(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_LEADING);
  void drawGlassPill(float cx, float cy, const std::string& text, D2D1_COLOR_F textCol, D2D1_COLOR_F bg, D2D1_COLOR_F border, float fontSize = 11.0f, float height = 18.0f);
  void drawHpBar(float cx, float y, float w, float h, float hp, float trailHp, float maxHp, bool isMine, bool showNumber);

  void drawWorldHud(const UiViewState& ui, const GameStateSnapshot& snap, const Renderer3D& renderer);
  void drawBattleChrome(const UiViewState& ui, const GameStateSnapshot& snap, float W, float H);
  void drawLobby(const UiViewState& ui, float W, float H);
  void drawLobbyBattleTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawLobbyDeckTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawLobbyEncyTab(const UiViewState& ui, const D2D1_RECT_F& area);
  void drawWaitingModal(const UiViewState& ui, float W, float H);
  void drawResultModal(const UiViewState& ui, float W, float H);
  void drawReconnectBanner(const UiViewState& ui, float W);
  void drawToast(const UiViewState& ui, float W);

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

  std::unordered_map<std::string, Microsoft::WRL::ComPtr<ID2D1Bitmap1>> artCache_;
  int uniqueArtCount_ = 0;
  std::vector<HitRect> hitRects_;
};

}  // namespace qr
