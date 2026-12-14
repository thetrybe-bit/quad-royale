#pragma once

#include <windows.h>

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace qr {

inline std::wstring utf8ToWide(std::string_view utf8) {
  if (utf8.empty()) return {};
  int needed = MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (needed <= 0) return {};
  std::wstring out(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), needed);
  return out;
}

inline std::string wideToUtf8(std::wstring_view wide) {
  if (wide.empty()) return {};
  int needed = WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

inline bool isPublicAssetsDir(const std::filesystem::path& dir) {
  std::error_code ec;
  return std::filesystem::is_directory(dir / "models", ec) &&
         std::filesystem::is_directory(dir / "art" / "cards", ec);
}

inline std::filesystem::path discoverAssetsDir(const std::filesystem::path& overrideDir = {}) {
  std::error_code ec;
  if (!overrideDir.empty()) {
    if (isPublicAssetsDir(overrideDir)) return std::filesystem::weakly_canonical(overrideDir, ec);
    if (isPublicAssetsDir(overrideDir / "public")) {
      return std::filesystem::weakly_canonical(overrideDir / "public", ec);
    }
    return overrideDir;
  }

  auto searchUp = [&](std::filesystem::path cur) -> std::filesystem::path {
    for (int i = 0; i < 8 && !cur.empty(); ++i) {
      if (isPublicAssetsDir(cur / "public")) {
        return std::filesystem::weakly_canonical(cur / "public", ec);
      }
      if (isPublicAssetsDir(cur)) {
        return std::filesystem::weakly_canonical(cur, ec);
      }
      auto parent = cur.parent_path();
      if (parent == cur) break;
      cur = std::move(parent);
    }
    return {};
  };

  // Search from current working directory first
  if (auto found = searchUp(std::filesystem::current_path(ec)); !found.empty()) {
    return found;
  }

  // Search from executable directory upward
  wchar_t exeBuf[MAX_PATH] = {};
  DWORD len = GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
  if (len > 0 && len < MAX_PATH) {
    std::filesystem::path exeDir = std::filesystem::path(exeBuf).parent_path();
    if (auto found = searchUp(exeDir); !found.empty()) {
      return found;
    }
  }
  return std::filesystem::path("public");
}

// Read whole binary file with short retries to tolerate concurrent in-place asset compression.
inline bool readFileBytesWithRetry(
    const std::filesystem::path& path,
    std::vector<uint8_t>& outBytes,
    int maxAttempts = 6) {
  for (int attempt = 0; attempt < maxAttempts; ++attempt) {
    std::ifstream in(path, std::ios::binary | std::ios::ate);
    if (in.is_open()) {
      auto sz = in.tellg();
      if (sz > 0) {
        outBytes.resize(static_cast<size_t>(sz));
        in.seekg(0, std::ios::beg);
        if (in.read(reinterpret_cast<char*>(outBytes.data()), sz)) {
          return true;
        }
      }
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(40 * (attempt + 1)));
  }
  return false;
}

}  // namespace qr
