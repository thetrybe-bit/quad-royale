#pragma once

#include <windows.h>
#include <shlobj.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "game_data.hpp"
#include "json.hpp"

namespace qr {

struct GraphicsSettings {
  std::string preset = "high";  // ultra | high | medium | low | custom
  int shadowSize = 2048;        // 2048 | 1024 | 0
  int renderScalePct = 100;     // 100 | 85 | 70
  bool msaaEnabled = true;      // 4x or off
  bool fullParticles = true;    // full or reduced

  bool operator==(const GraphicsSettings&) const = default;
};

inline GraphicsSettings makeGraphicsPreset(const std::string& preset) {
  GraphicsSettings g;
  if (preset == "ultra") {
    g.preset = "ultra";
    g.shadowSize = 2048;
    g.renderScalePct = 100;
    g.msaaEnabled = true;
    g.fullParticles = true;
  } else if (preset == "medium") {
    g.preset = "medium";
    g.shadowSize = 1024;
    g.renderScalePct = 85;
    g.msaaEnabled = true;
    g.fullParticles = true;
  } else if (preset == "low") {
    g.preset = "low";
    g.shadowSize = 0;
    g.renderScalePct = 70;
    g.msaaEnabled = false;
    g.fullParticles = false;
  } else {
    g.preset = "high";
    g.shadowSize = 2048;
    g.renderScalePct = 100;
    g.msaaEnabled = true;
    g.fullParticles = true;
  }
  return g;
}

inline void sanitizeGraphicsSettings(GraphicsSettings& g) {
  if (g.shadowSize != 2048 && g.shadowSize != 1024 && g.shadowSize != 0) g.shadowSize = 2048;
  if (g.renderScalePct != 100 && g.renderScalePct != 85 && g.renderScalePct != 70) g.renderScalePct = 100;
  if (g.preset != "ultra" && g.preset != "high" && g.preset != "medium" && g.preset != "low" && g.preset != "custom") {
    g.preset = "high";
  }
}

struct PlayerRecord {
  int wins = 0;
  int losses = 0;
  int draws = 0;
  int totalCrowns = 0;
  int trophies = 1200;

  int level() const { return std::max(1, 1 + totalCrowns / 6); }
};

struct AppSettings {
  std::string serverAddress = "127.0.0.1:3000";
  std::vector<std::string> deck = {
      DEFAULT_DECK_IDS.begin(), DEFAULT_DECK_IDS.end()};
  std::string botDifficulty = "normal";
  std::string trayTheme = "wood";  // wood (default classic walnut-oak) | royal | obsidian
  bool muted = false;
  GraphicsSettings graphics = makeGraphicsPreset("high");
  PlayerRecord record;
};

inline void sanitizeTrayTheme(std::string& theme) {
  if (theme != "wood" && theme != "royal" && theme != "obsidian") {
    theme = "wood";
  }
}

inline json::Value settingsToJson(const AppSettings& s) {
  json::Object root;
  root["version"] = 2;
  root["serverAddress"] = s.serverAddress;
  json::Array deckArr;
  for (const auto& c : s.deck) deckArr.emplace_back(c);
  root["deck"] = std::move(deckArr);
  root["botDifficulty"] = s.botDifficulty;
  root["trayTheme"] = s.trayTheme;
  root["muted"] = s.muted;

  json::Object gfx;
  gfx["preset"] = s.graphics.preset;
  gfx["shadowSize"] = s.graphics.shadowSize;
  gfx["renderScalePct"] = s.graphics.renderScalePct;
  gfx["msaaEnabled"] = s.graphics.msaaEnabled;
  gfx["fullParticles"] = s.graphics.fullParticles;
  root["graphics"] = std::move(gfx);

  json::Object rec;
  rec["wins"] = s.record.wins;
  rec["losses"] = s.record.losses;
  rec["draws"] = s.record.draws;
  rec["totalCrowns"] = s.record.totalCrowns;
  rec["trophies"] = s.record.trophies;
  root["record"] = std::move(rec);

  return json::Value(std::move(root));
}

inline AppSettings settingsFromJson(const json::Value& v) {
  AppSettings s;
  if (!v.isObject()) return s;

  if (v.has("serverAddress") && v["serverAddress"].isString() && !v["serverAddress"].asString().empty()) {
    s.serverAddress = v["serverAddress"].asString().substr(0, 64);
  }
  if (v.has("deck") && v["deck"].isArray()) {
    std::vector<std::string> valid;
    for (const auto& item : v["deck"].asArray()) {
      const std::string& cid = item.asString();
      if (findCard(cid) != nullptr && std::find(valid.begin(), valid.end(), cid) == valid.end()) {
        valid.push_back(cid);
      }
    }
    if (valid.size() == 8) s.deck = std::move(valid);
  }
  if (v.has("botDifficulty") && v["botDifficulty"].isString()) {
    const std::string& d = v["botDifficulty"].asString();
    if (d == "easy" || d == "normal" || d == "hard") s.botDifficulty = d;
  }
  if (v.has("trayTheme") && v["trayTheme"].isString()) {
    s.trayTheme = v["trayTheme"].asString();
    sanitizeTrayTheme(s.trayTheme);
  }
  if (v.has("muted") && v["muted"].isBool()) {
    s.muted = v["muted"].asBool();
  }
  if (v.has("graphics") && v["graphics"].isObject()) {
    const auto& g = v["graphics"];
    s.graphics.preset = g["preset"].asStringOr("high");
    s.graphics.shadowSize = g["shadowSize"].asInt(2048);
    s.graphics.renderScalePct = g["renderScalePct"].asInt(100);
    s.graphics.msaaEnabled = g["msaaEnabled"].asBool(true);
    s.graphics.fullParticles = g["fullParticles"].asBool(true);
    sanitizeGraphicsSettings(s.graphics);
  }
  if (v.has("record") && v["record"].isObject()) {
    const auto& r = v["record"];
    s.record.wins = std::max(0, r["wins"].asInt(0));
    s.record.losses = std::max(0, r["losses"].asInt(0));
    s.record.draws = std::max(0, r["draws"].asInt(0));
    s.record.totalCrowns = std::max(0, r["totalCrowns"].asInt(0));
    s.record.trophies = std::max(0, r["trophies"].asInt(1200));
  }
  return s;
}

inline std::filesystem::path getSettingsFilePath() {
  PWSTR appData = nullptr;
  std::filesystem::path base;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appData)) && appData) {
    base = std::filesystem::path(appData);
    CoTaskMemFree(appData);
  } else {
    wchar_t buf[MAX_PATH] = {};
    DWORD len = GetEnvironmentVariableW(L"APPDATA", buf, MAX_PATH);
    if (len > 0 && len < MAX_PATH) base = std::filesystem::path(buf);
    else base = std::filesystem::current_path();
  }
  return base / "QuadRoyale" / "settings.json";
}

inline AppSettings loadAppSettings(const std::filesystem::path& path = getSettingsFilePath()) {
  std::ifstream in(path, std::ios::binary);
  if (!in.is_open()) return AppSettings{};
  std::string content((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  json::Value v;
  if (!json::parse(content, v)) return AppSettings{};
  return settingsFromJson(v);
}

inline bool saveAppSettings(const AppSettings& s, const std::filesystem::path& path = getSettingsFilePath()) {
  std::error_code ec;
  if (path.has_parent_path()) {
    std::filesystem::create_directories(path.parent_path(), ec);
  }
  std::filesystem::path tmp = path;
  tmp += L".tmp";
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    if (!out.is_open()) return false;
    std::string payload = json::stringify(settingsToJson(s));
    out.write(payload.data(), static_cast<std::streamsize>(payload.size()));
    if (!out.good()) return false;
  }
  std::filesystem::rename(tmp, path, ec);
  if (ec) {
    std::filesystem::remove(path, ec);
    ec.clear();
    std::filesystem::rename(tmp, path, ec);
    return !ec;
  }
  return true;
}

}  // namespace qr
