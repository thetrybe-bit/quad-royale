#include <windows.h>
#include <objbase.h>
#include <shellapi.h>

#include <string>

#include "backend/assets.hpp"
#include "backend/client_state.hpp"
#include "frontend/win32_host.hpp"

namespace {

void writeStdoutLine(const std::string& text) {
  AttachConsole(ATTACH_PARENT_PROCESS);
  HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
  if (hOut != nullptr && hOut != INVALID_HANDLE_VALUE) {
    DWORD written = 0;
    WriteFile(hOut, text.data(), static_cast<DWORD>(text.size()), &written, nullptr);
  }
}

qr::backend::LaunchOptions parseArgs() {
  qr::backend::LaunchOptions opts;
  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv) return opts;

  for (int i = 1; i < argc; ++i) {
    std::wstring arg = argv[i];
    if (arg == L"--server" && i + 1 < argc) {
      opts.serverAddress = qr::wideToUtf8(argv[++i]);
      opts.serverOverridden = true;
    } else if (arg == L"--assets" && i + 1 < argc) {
      opts.assetsOverride = std::filesystem::path(argv[++i]);
    } else if (arg == L"--screenshot" && i + 1 < argc) {
      opts.screenshotPath = std::filesystem::path(argv[++i]);
    } else if (arg == L"--smoke-test") {
      opts.smokeTest = true;
    } else if (arg == L"--lobby") {
      opts.smokeLobbyView = true;
    } else if (arg == L"--deck-view") {
      opts.smokeDeckView = true;
    } else if (arg == L"--ency-view") {
      opts.smokeEncyView = true;
    } else if (arg == L"--replays-view") {
      opts.smokeReplaysView = true;
    } else if (arg == L"--mode-modal") {
      opts.smokeModeModal = true;
    } else if (arg == L"--settings-modal") {
      opts.smokeSettingsModal = true;
    } else if (arg == L"--battle" || arg == L"--battle-view") {
      opts.smokeBattleView = true;
    } else if (arg == L"--replay-view") {
      opts.smokeReplayView = true;
    } else if (arg == L"--result" || arg == L"--result-view") {
      opts.smokeResultView = true;
    } else if (arg == L"--tray-theme" && i + 1 < argc) {
      opts.trayThemeOverride = qr::wideToUtf8(argv[++i]);
    } else if (arg == L"--splash-stage" && i + 1 < argc) {
      opts.splashStage = qr::wideToUtf8(argv[++i]);
    }
  }
  LocalFree(argv);
  return opts;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

  qr::backend::LaunchOptions opts = parseArgs();
  qr::frontend::Win32Host host;
  std::string err;
  if (!host.init(hInstance, opts, &err)) {
    std::string msg = "Quad Royale Native Client failed to initialize: " + err + "\n";
    if (opts.smokeTest) {
      writeStdoutLine(msg);
    } else {
      MessageBoxW(nullptr, qr::utf8ToWide(msg).c_str(), L"野狗战争 · Quad Royale 启动失败", MB_ICONERROR | MB_OK);
    }
    CoUninitialize();
    return 1;
  }

  int exitCode = 0;
  if (opts.smokeTest) {
    std::string log;
    exitCode = host.runSmokeTest(opts, log);
    writeStdoutLine(log);
  } else {
    exitCode = host.run();
  }

  host.shutdown();
  CoUninitialize();
  return exitCode;
}
