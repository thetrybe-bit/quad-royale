#pragma once

#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "client_state.hpp"
#include "game_data.hpp"

namespace qr::backend {

enum class ProjectedRepeatKey {
  Deck,
  AllCards,
  Hand,
  Replays,
  EncySpecs
};

struct ProjectedRepeatItem {
  std::string id;
  std::string label;
  std::string sub;
  std::string meta;
  std::string artKey;
  std::optional<float> cost;
  std::string rarity;
  std::string tag;
  std::string accentHex;
  std::string badge;
  std::string hotkey;
  bool selected = false;
  bool disabled = false;
  bool active = false;
  std::optional<float> ratio;
  std::optional<float> curtainRatio;
  std::optional<float> cycleSlide;
  std::optional<float> dealDelay;
  std::optional<float> readyFlash;
  std::string action;
  std::string param;
};

struct ProjectedUiState {
  std::unordered_map<std::string, bool> flags;
  std::unordered_map<std::string, std::string> strings;
  std::unordered_map<std::string, float> numbers;
  std::unordered_map<ProjectedRepeatKey, std::vector<ProjectedRepeatItem>> lists;
  std::unordered_map<std::string, float> scrollOffsets;
  std::string pressedId;
  float pressAnim = 0.0f;
};

ProjectedUiState projectUiState(const ClientViewState& ui, const GameStateSnapshot* snap);

}  // namespace qr::backend
