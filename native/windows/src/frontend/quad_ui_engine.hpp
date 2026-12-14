#pragma once

#include <array>
#include <filesystem>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "../quad_ui_gen.hpp"

namespace qr::quadui {

struct QuadRect {
  float x = 0.0f;
  float y = 0.0f;
  float w = 0.0f;
  float h = 0.0f;
};

enum class QuadNodeKind {
  Unknown = 0,
  // Containers
  VBox,
  HBox,
  ZBox,
  Grid,
  // Visual Primitives (16)
  DiamondBg,
  Panel,
  BevelBtn,
  Text,
  Image,
  LevelStar,
  ElixirDrop,
  Crown,
  SwallowRibbon,
  VelvetCushion,
  ProgressBar,
  ArenaPedestal,
  NavBar,
  CardTile,
  Icon,
  TextInput
};

enum class QuadSizeUnit {
  Px,
  Pct,
  Fill,
  Flex,
  Auto
};

enum class QuadAlign {
  Start,
  Center,
  End,
  Stretch
};

enum class QuadJustify {
  Start,
  Center,
  End,
  Between
};

enum class QuadPos {
  Flow,
  Abs
};

enum class QuadRepeatKey {
  None,
  Deck,
  AllCards,
  Hand,
  Replays,
  EncySpecs
};

struct QuadNavTabDef {
  std::string id;
  std::string label;
  std::string icon;
  std::string param;
};

struct QuadButtonToken {
  std::string top;
  std::string bot;
  std::string lip;
  std::string stroke;
  float gloss = 0.0f;
  std::string text;
};

struct QuadTrayToken {
  std::string top;
  std::string bot;
  std::string bevel;
  std::string slotWell;
  std::string nextBg;
  std::string stroke;
  float grainAlpha = 0.0f;
};

struct QuadTokens {
  struct DiamondBg {
    std::string tileLight = "#2576CC";
    std::string tileDark = "#1C62B5";
    std::string topGlow = "#43A3FF";
    std::string vignette = "#0A2E61";
    float tileSize = 44.0f;
  } diamondBg;

  std::unordered_map<std::string, QuadButtonToken> buttons;
  std::unordered_map<std::string, QuadTrayToken> trays;

  struct NavBar {
    std::string top = "#3D4F69";
    std::string bot = "#233042";
    std::string rim = "#6C86AD";
    std::string seam = "#192230";
    std::string activeTop = "#64BEFF";
    std::string activeBot = "#246CD0";
    std::string arrow = "#80EBFF";
    float height = 80.0f;
    float activePop = 10.0f;
    float activeRatio = 1.45f;
  } navBar;

  std::unordered_map<std::string, std::string> rarity;

  struct Elixir {
    std::string fillTop = "#FF7AFC";
    std::string fillMid = "#EC3AE8";
    std::string fillBot = "#9B11AB";
    std::string track = "#271134";
    std::string goldRim = "#FACC15";
  } elixir;
};

struct QuadRawProps {
  std::unordered_map<std::string, std::string> strings;
  std::unordered_map<std::string, float> numbers;
  std::unordered_map<std::string, bool> bools;
  std::vector<QuadNavTabDef> tabs;
};

struct QuadResolvedProps {
  std::unordered_map<std::string, std::string> strings;
  std::unordered_map<std::string, float> numbers;
  std::unordered_map<std::string, bool> bools;

  std::string str(const char* key, const char* fallback = "") const;
  float num(const char* key, float fallback = 0.0f) const;
  bool flag(const char* key, bool fallback = false) const;
  bool hasStr(const char* key) const;
  bool hasNum(const char* key) const;
  bool hasBool(const char* key) const;
};

struct QuadNode {
  std::string id;
  QuadNodeKind kind = QuadNodeKind::Unknown;
  std::string kindStr;
  QuadSizeUnit wType = QuadSizeUnit::Auto;
  std::optional<float> wVal;
  QuadSizeUnit hType = QuadSizeUnit::Auto;
  std::optional<float> hVal;
  std::optional<float> minW;
  std::optional<float> maxW;
  std::optional<float> minH;
  std::optional<float> maxH;
  std::optional<float> aspect;
  std::optional<float> flex;
  std::optional<float> gap;
  std::array<float, 4> pad{0.0f, 0.0f, 0.0f, 0.0f};
  bool hasPad = false;
  std::optional<int> cols;
  std::optional<float> colGap;
  std::optional<float> rowGap;
  QuadAlign align = QuadAlign::Start;
  QuadJustify justify = QuadJustify::Start;
  QuadPos pos = QuadPos::Flow;
  std::optional<float> left;
  std::optional<float> right;
  std::optional<float> top;
  std::optional<float> bottom;
  std::optional<float> centerX;
  std::optional<float> centerY;
  std::optional<float> dx;
  std::optional<float> dy;
  std::string dxBind;
  std::string dyBind;
  std::string visibleWhen;
  QuadRepeatKey repeat = QuadRepeatKey::None;
  std::string scrollKey;
  bool clip = false;
  std::string actionRaw;
  std::string param;
  std::string paramBind;
  std::optional<int> index;
  bool blocksPointer = false;
  QuadRawProps props;
  std::vector<QuadNode> children;
};

struct QuadUiRepeatItem {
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

struct QuadUiState {
  std::unordered_map<std::string, bool> flags;
  std::unordered_map<std::string, std::string> strings;
  std::unordered_map<std::string, float> numbers;
  std::unordered_map<QuadRepeatKey, std::vector<QuadUiRepeatItem>> lists;
  std::unordered_map<std::string, float> scrollOffsets;
  std::string pressedId;
  float pressAnim = 0.0f;
};

struct QuadDrawOp {
  std::string id;
  QuadNodeKind kind = QuadNodeKind::Unknown;
  QuadRect rect;
  QuadResolvedProps resolved;
  std::optional<QuadRect> clipRect;
  std::vector<QuadNavTabDef> tabs;
};

struct QuadHitRect {
  std::string id;
  QuadRect rect;
  quad_ui::gen::QuadActionId action = quad_ui::gen::QuadActionId::None;
  std::string param;
  int index = 0;
  std::string scrollKey;
  bool blocksPointer = false;
};

struct QuadLayoutResult {
  std::vector<QuadDrawOp> ops;
  std::vector<QuadHitRect> hits;
  std::unordered_map<std::string, float> scrollContentHeights;
  std::unordered_map<std::string, float> scrollViewportHeights;
};

bool evalQuadCondition(const std::string& expr, const QuadUiState& state);
std::string resolveQuadString(const std::string& raw, const QuadUiState& state,
                              const QuadUiRepeatItem* item = nullptr, int itemIdx = -1);

class QuadUiEngine {
public:
  bool loadFromFile(const std::filesystem::path& bundlePath, std::string* outErr = nullptr);
  bool isLoaded() const { return loaded_; }
  int version() const { return version_; }
  float designWidth() const { return designWidth_; }
  float designHeight() const { return designHeight_; }
  const QuadTokens& tokens() const { return tokens_; }
  const QuadNode* findScreen(quad_ui::gen::QuadScreenKey key) const;
  const QuadNode* findScreen(const std::string& keyName) const;

  QuadLayoutResult evaluate(quad_ui::gen::QuadScreenKey key, float viewportW, float viewportH,
                            const QuadUiState& state) const;
  QuadLayoutResult evaluateNode(const QuadNode& root, float viewportW, float viewportH,
                                const QuadUiState& state) const;

  static std::optional<QuadHitRect> hitTest(const QuadLayoutResult& layout, float x, float y);
  static bool validateSelfTest(const QuadUiEngine& engine, std::string* outErr = nullptr);

private:
  bool loaded_ = false;
  int version_ = 0;
  float designWidth_ = quad_ui::gen::kDesignWidth;
  float designHeight_ = quad_ui::gen::kDesignHeight;
  QuadTokens tokens_;
  std::unordered_map<std::string, QuadNode> screens_;
};

}  // namespace qr::quadui
