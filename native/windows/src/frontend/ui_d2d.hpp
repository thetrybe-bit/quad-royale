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
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "../backend/client_state.hpp"
#include "../backend/game_data.hpp"
#include "../backend/settings.hpp"
#include "../backend/ui_projector.hpp"
#include "quad_ui_engine.hpp"
#include "renderer3d.hpp"

namespace qr {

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
      const backend::ClientViewState& ui,
      const backend::ProjectedUiState& projected,
      const GameStateSnapshot* snap,
      const Renderer3D& renderer,
      float width,
      float height);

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

  D2D1_COLOR_F colorFromHex(uint32_t hex, float alpha = 1.0f) const;
  void fillRoundRect(const D2D1_RECT_F& r, float radius, D2D1_COLOR_F fill, D2D1_COLOR_F border = D2D1::ColorF(0, 0, 0, 0), float strokeW = 1.0f);
  void drawText(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_LEADING);
  void drawTextShadowed(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, D2D1_COLOR_F shadowCol, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_CENTER, float dy = 2.0f);
  void drawTextOutlined(const std::string& utf8, const D2D1_RECT_F& r, IDWriteTextFormat* fmt, D2D1_COLOR_F col, D2D1_COLOR_F outlineCol, DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_CENTER, float thickness = 2.0f);
  void drawGlassPill(float cx, float cy, const std::string& text, D2D1_COLOR_F textCol, D2D1_COLOR_F bg, D2D1_COLOR_F border, float fontSize = 11.0f, float height = 18.0f);
  void drawElixirDropBadge(float cx, float cy, float size, const std::string& label, bool active = true, bool goldenGlow = false);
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

  void drawWorldHud(const backend::ClientViewState& ui, const GameStateSnapshot& snap, const Renderer3D& renderer);
  void drawSplashOverlay(const backend::ClientViewState& ui, float W, float H);
  void ensureEmblemMaskBitmap();
  void drawReconnectBanner(const backend::ClientViewState& ui, float W);
  void drawToast(const backend::ClientViewState& ui, float W);

  // QuadUI V2 D2D Renderer (implemented in frontend/quad_ui_d2d.cpp)
  IDWriteTextFormat* getOrCreateQuadTextFormat(float fontSize, bool bold, bool displayFont, DWRITE_TEXT_ALIGNMENT align);
  void drawQuadTextString(const std::string& utf8, const D2D1_RECT_F& r, float fontSize,
                          D2D1_COLOR_F col, D2D1_COLOR_F strokeCol, float strokeW,
                          float shadowDy, DWRITE_TEXT_ALIGNMENT align, bool bold, bool shrinkToFit, bool wrap,
                          bool allowDisplayFont = true);
  void drawQuadIconByName(const std::string& iconName, float cx, float cy, float size, D2D1_COLOR_F col, bool borderless = false);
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
  void drawQuadDragGhost(const backend::ClientViewState& ui, float W, float H);
  void renderQuadScreens(const backend::ClientViewState& ui, const backend::ProjectedUiState& projected,
                         const GameStateSnapshot* snap, float W, float H);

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

  quadui::QuadUiEngine quadEngine_;
  std::unordered_map<uint64_t, Microsoft::WRL::ComPtr<IDWriteTextFormat>> quadFmtCache_;
  quadui::QuadLayoutResult lastQuadLayout_;
  float quadScale_ = 1.0f;
  float quadOffX_ = 0.0f;
  float quadOffY_ = 0.0f;
  std::filesystem::path assetsDir_;
};

}  // namespace qr
