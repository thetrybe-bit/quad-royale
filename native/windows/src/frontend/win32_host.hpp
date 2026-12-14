#pragma once

#include <windows.h>

#include <cstdint>
#include <filesystem>
#include <string>

#include "../backend/client_backend.hpp"
#include "../backend/client_state.hpp"
#include "renderer3d.hpp"
#include "ui_d2d.hpp"

namespace qr::frontend {

class Win32Host : public backend::IBackendHostSink {
 public:
  Win32Host() = default;
  ~Win32Host() override;

  Win32Host(const Win32Host&) = delete;
  Win32Host& operator=(const Win32Host&) = delete;

  bool init(HINSTANCE hInstance, const backend::LaunchOptions& opts, std::string* outErr = nullptr);
  int run();
  int runSmokeTest(const backend::LaunchOptions& opts, std::string& outLog);
  void shutdown();

  LRESULT handleMessage(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);

  // IBackendHostSink overrides
  void onApplyGraphicsSettings(const GraphicsSettings& gfx) override;
  void onResetMatchVisuals() override;
  void onClearDyingGhosts() override;
  void onTriggerMatchStartSwoop() override;
  void onTriggerTowerDestroyedVfx(float wx, float wy, bool isKing) override;
  bool queryTowerScreenPos(const std::string& towerId, float& outX, float& outY) override;
  void onCopyTextToClipboard(const std::string& utf8) override;

 private:
  void updateAndRender(float dt);
  void handleResize(uint32_t w, uint32_t h);
  void deploySelectedAt(float screenX, float screenY);
  void onMouseDown(float x, float y);
  void onMouseMove(float x, float y);
  void onMouseUp(float x, float y);
  void onMouseWheel(int delta);
  void onKeyDown(WPARAM vk);

  HWND hwnd_ = nullptr;
  uint32_t width_ = 500;
  uint32_t height_ = 880;
  bool running_ = false;
  bool headless_ = false;
  std::filesystem::path assetsDir_;

  backend::ClientBackend backend_;
  Renderer3D renderer_;
  UiD2D uiD2d_;

  float mouseDownX_ = 0.0f;
  float mouseDownY_ = 0.0f;
  bool pointerDownOnHand_ = false;
};

}  // namespace qr::frontend
