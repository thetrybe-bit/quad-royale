#include "quad_ui_engine.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>

#include "../backend/json.hpp"

namespace qr::quadui {

namespace {

inline float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline float clampDim(float v, const std::optional<float>& minV, const std::optional<float>& maxV) {
  float out = std::max(0.0f, v);
  if (minV.has_value()) out = std::max(*minV, out);
  if (maxV.has_value()) out = std::min(*maxV, out);
  return out;
}

std::string formatJsNumber(float v) {
  if (!std::isfinite(v)) return "0";
  float rounded = std::round(v);
  if (std::fabs(v - rounded) < 1e-4f) {
    return std::to_string(static_cast<long long>(rounded));
  }
  char buf[48] = {};
  std::snprintf(buf, sizeof(buf), "%.4f", static_cast<double>(v));
  std::string s(buf);
  while (!s.empty() && s.back() == '0') s.pop_back();
  if (!s.empty() && s.back() == '.') s.pop_back();
  return s.empty() ? "0" : s;
}

std::optional<QuadRect> intersectRect(const std::optional<QuadRect>& a, const QuadRect& b) {
  if (!a.has_value()) return b;
  float x1 = std::max(a->x, b.x);
  float y1 = std::max(a->y, b.y);
  float x2 = std::min(a->x + a->w, b.x + b.w);
  float y2 = std::min(a->y + a->h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return std::nullopt;
  return QuadRect{x1, y1, x2 - x1, y2 - y1};
}

bool rectsOverlapClip(const QuadRect& rect, const std::optional<QuadRect>& clip) {
  if (!clip.has_value()) return true;
  return rect.x + rect.w > clip->x &&
         rect.x < clip->x + clip->w &&
         rect.y + rect.h > clip->y &&
         rect.y < clip->y + clip->h;
}

std::string trimCopy(const std::string& s) {
  size_t b = 0;
  while (b < s.size() && std::isspace(static_cast<unsigned char>(s[b]))) ++b;
  size_t e = s.size();
  while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) --e;
  return s.substr(b, e - b);
}

QuadNodeKind parseNodeKind(const std::string& s) {
  if (s == "vbox") return QuadNodeKind::VBox;
  if (s == "hbox") return QuadNodeKind::HBox;
  if (s == "zbox") return QuadNodeKind::ZBox;
  if (s == "grid") return QuadNodeKind::Grid;
  if (s == "diamond_bg") return QuadNodeKind::DiamondBg;
  if (s == "panel") return QuadNodeKind::Panel;
  if (s == "bevel_btn") return QuadNodeKind::BevelBtn;
  if (s == "text") return QuadNodeKind::Text;
  if (s == "image") return QuadNodeKind::Image;
  if (s == "level_star") return QuadNodeKind::LevelStar;
  if (s == "elixir_drop") return QuadNodeKind::ElixirDrop;
  if (s == "crown") return QuadNodeKind::Crown;
  if (s == "swallow_ribbon") return QuadNodeKind::SwallowRibbon;
  if (s == "velvet_cushion") return QuadNodeKind::VelvetCushion;
  if (s == "progress_bar") return QuadNodeKind::ProgressBar;
  if (s == "arena_pedestal") return QuadNodeKind::ArenaPedestal;
  if (s == "nav_bar") return QuadNodeKind::NavBar;
  if (s == "card_tile") return QuadNodeKind::CardTile;
  if (s == "icon") return QuadNodeKind::Icon;
  if (s == "text_input") return QuadNodeKind::TextInput;
  return QuadNodeKind::Unknown;
}

QuadSizeUnit parseSizeUnit(const std::string& s) {
  if (s == "px") return QuadSizeUnit::Px;
  if (s == "pct") return QuadSizeUnit::Pct;
  if (s == "fill") return QuadSizeUnit::Fill;
  if (s == "flex") return QuadSizeUnit::Flex;
  return QuadSizeUnit::Auto;
}

QuadAlign parseAlign(const std::string& s) {
  if (s == "center") return QuadAlign::Center;
  if (s == "end") return QuadAlign::End;
  if (s == "stretch") return QuadAlign::Stretch;
  return QuadAlign::Start;
}

QuadJustify parseJustify(const std::string& s) {
  if (s == "center") return QuadJustify::Center;
  if (s == "end") return QuadJustify::End;
  if (s == "between") return QuadJustify::Between;
  return QuadJustify::Start;
}

QuadRepeatKey parseRepeatKey(const std::string& s) {
  if (s == "deck") return QuadRepeatKey::Deck;
  if (s == "allCards") return QuadRepeatKey::AllCards;
  if (s == "hand") return QuadRepeatKey::Hand;
  if (s == "replays") return QuadRepeatKey::Replays;
  if (s == "encySpecs") return QuadRepeatKey::EncySpecs;
  return QuadRepeatKey::None;
}

bool isContainerKind(QuadNodeKind kind) {
  return kind == QuadNodeKind::VBox || kind == QuadNodeKind::HBox ||
         kind == QuadNodeKind::ZBox || kind == QuadNodeKind::Grid;
}

std::optional<float> optFloat(const json::Value& obj, const char* key) {
  if (!obj.has(key)) return std::nullopt;
  const json::Value& v = obj[key];
  if (v.isNumber()) return v.asFloat();
  return std::nullopt;
}

std::optional<int> optInt(const json::Value& obj, const char* key) {
  if (!obj.has(key)) return std::nullopt;
  const json::Value& v = obj[key];
  if (v.isNumber()) return static_cast<int>(std::llround(v.asNumber()));
  return std::nullopt;
}

bool parseNode(const json::Value& j, QuadNode& out) {
  if (!j.isObject()) return false;
  out.id = j.has("id") ? j["id"].asString() : "";
  out.kindStr = j.has("kind") ? j["kind"].asString() : "";
  out.kind = parseNodeKind(out.kindStr);
  if (j.has("wType")) out.wType = parseSizeUnit(j["wType"].asString());
  out.wVal = optFloat(j, "wVal");
  if (j.has("hType")) out.hType = parseSizeUnit(j["hType"].asString());
  out.hVal = optFloat(j, "hVal");
  out.minW = optFloat(j, "minW");
  out.maxW = optFloat(j, "maxW");
  out.minH = optFloat(j, "minH");
  out.maxH = optFloat(j, "maxH");
  out.aspect = optFloat(j, "aspect");
  out.flex = optFloat(j, "flex");
  out.gap = optFloat(j, "gap");
  if (j.has("pad") && j["pad"].isArray()) {
    const auto& arr = j["pad"].asArray();
    if (arr.size() >= 4) {
      out.hasPad = true;
      for (size_t i = 0; i < 4; ++i) {
        out.pad[i] = arr[i].asFloat();
      }
    }
  }
  out.cols = optInt(j, "cols");
  out.colGap = optFloat(j, "colGap");
  out.rowGap = optFloat(j, "rowGap");
  if (j.has("align")) out.align = parseAlign(j["align"].asString());
  if (j.has("justify")) out.justify = parseJustify(j["justify"].asString());
  if (j.has("pos") && j["pos"].asString() == "abs") out.pos = QuadPos::Abs;
  out.left = optFloat(j, "left");
  out.right = optFloat(j, "right");
  out.top = optFloat(j, "top");
  out.bottom = optFloat(j, "bottom");
  out.centerX = optFloat(j, "centerX");
  out.centerY = optFloat(j, "centerY");
  out.dx = optFloat(j, "dx");
  out.dy = optFloat(j, "dy");
  out.dxBind = j.has("dxBind") ? j["dxBind"].asString() : "";
  out.dyBind = j.has("dyBind") ? j["dyBind"].asString() : "";
  out.visibleWhen = j.has("visibleWhen") ? j["visibleWhen"].asString() : "";
  if (j.has("repeat")) out.repeat = parseRepeatKey(j["repeat"].asString());
  out.scrollKey = j.has("scrollKey") ? j["scrollKey"].asString() : "";
  out.clip = j.has("clip") ? j["clip"].asBool(false) : false;
  out.actionRaw = j.has("action") ? j["action"].asString() : "";
  out.param = j.has("param") ? j["param"].asString() : "";
  out.paramBind = j.has("paramBind") ? j["paramBind"].asString() : "";
  out.index = optInt(j, "index");
  out.blocksPointer = j.has("blocksPointer") ? j["blocksPointer"].asBool(false) : false;

  if (j.has("props") && j["props"].isObject()) {
    const auto& pObj = j["props"].asObject();
    for (const auto& [k, v] : pObj) {
      if (k == "tabs" && v.isArray()) {
        for (const auto& tj : v.asArray()) {
          if (!tj.isObject()) continue;
          QuadNavTabDef td;
          td.id = tj.has("id") ? tj["id"].asString() : "";
          td.label = tj.has("label") ? tj["label"].asString() : "";
          td.icon = tj.has("icon") ? tj["icon"].asString() : "";
          td.param = tj.has("param") ? tj["param"].asString() : "";
          out.props.tabs.push_back(std::move(td));
        }
      } else if (v.isString()) {
        out.props.strings[k] = v.asString();
      } else if (v.isNumber()) {
        out.props.numbers[k] = v.asFloat();
      } else if (v.isBool()) {
        out.props.bools[k] = v.asBool(false);
      }
    }
  }

  if (j.has("children") && j["children"].isArray()) {
    const auto& arr = j["children"].asArray();
    out.children.reserve(arr.size());
    for (const auto& cj : arr) {
      QuadNode child;
      if (parseNode(cj, child)) {
        out.children.push_back(std::move(child));
      }
    }
  }
  return true;
}

std::optional<std::string> lookupRepeatScalar(const std::string& key, const QuadUiRepeatItem& item, int itemIdx) {
  if (key == "itemId") return item.id;
  if (key == "itemLabel") return item.label;
  if (key == "itemSub") return item.sub;
  if (key == "itemMeta") return item.meta;
  if (key == "itemArt") return item.artKey;
  if (key == "itemCost") return item.cost.has_value() ? formatJsNumber(*item.cost) : "";
  if (key == "itemRarity") return item.rarity.empty() ? "common" : item.rarity;
  if (key == "itemTag") return item.tag;
  if (key == "itemAccent") return item.accentHex;
  if (key == "itemBadge") return item.badge;
  if (key == "itemHotkey") return item.hotkey;
  if (key == "itemAction") return item.action.empty() ? "none" : item.action;
  if (key == "itemParam") return item.param.empty() ? item.id : item.param;
  if (key == "itemIndex") return std::to_string(std::max(0, itemIdx));
  return std::nullopt;
}

bool resolveBoolBind(const std::string& bindKey, const QuadUiState& state, const QuadUiRepeatItem* item) {
  if (bindKey.empty()) return false;
  if (item != nullptr) {
    if (bindKey == "itemSelected") return item->selected;
    if (bindKey == "itemDisabled") return item->disabled;
    if (bindKey == "itemActive") return item->active;
  }
  return evalQuadCondition(bindKey, state);
}

float resolveNumBind(const std::string& bindKey, const QuadUiState& state, const QuadUiRepeatItem* item) {
  if (bindKey.empty()) return 0.0f;
  if (item != nullptr) {
    if (bindKey == "itemCurtain") return item->curtainRatio.value_or(0.0f);
    if (bindKey == "itemCycle") return item->cycleSlide.value_or(0.0f);
    if (bindKey == "itemDeal") return item->dealDelay.value_or(0.0f);
    if (bindKey == "itemFlash") return item->readyFlash.value_or(0.0f);
    if (bindKey == "itemCost") return item->cost.value_or(0.0f);
    if (bindKey == "itemRatio") return item->ratio.value_or(0.0f);
  }
  auto nit = state.numbers.find(bindKey);
  if (nit != state.numbers.end()) return nit->second;
  auto sit = state.strings.find(bindKey);
  if (sit != state.strings.end() && !sit->second.empty()) {
    char* endPtr = nullptr;
    double v = std::strtod(sit->second.c_str(), &endPtr);
    if (endPtr != sit->second.c_str() && std::isfinite(v)) return static_cast<float>(v);
  }
  return 0.0f;
}

std::string resolveStrBind(const std::string& bindKey, const QuadUiState& state,
                           const QuadUiRepeatItem* item, int itemIdx, bool literalFallback = false) {
  if (bindKey.empty()) return "";
  if (item != nullptr) {
    if (auto fromItem = lookupRepeatScalar(bindKey, *item, itemIdx >= 0 ? itemIdx : 0)) {
      return *fromItem;
    }
  }
  auto sit = state.strings.find(bindKey);
  if (sit != state.strings.end()) return sit->second;
  auto nit = state.numbers.find(bindKey);
  if (nit != state.numbers.end()) return formatJsNumber(nit->second);
  return literalFallback ? bindKey : "";
}

QuadResolvedProps resolveNodeProps(const QuadNode& node, const std::string& opId,
                                   const QuadUiState& state, const QuadUiRepeatItem* item, int itemIdx) {
  QuadResolvedProps out;
  const auto& src = node.props;

  // String props (resolving any $vars)
  for (const auto& [k, v] : src.strings) {
    if (k.size() > 4 && k.compare(k.size() - 4, 4, "Bind") == 0) {
      continue;  // Handled in bind pass below
    }
    out.strings[k] = resolveQuadString(v, state, item, itemIdx);
  }
  for (const auto& [k, v] : src.numbers) {
    out.numbers[k] = v;
  }
  for (const auto& [k, v] : src.bools) {
    out.bools[k] = v;
  }

  auto strBind = [&](const char* bindProp, const char* targetProp, const char* fallback, bool literalFallback) {
    auto it = src.strings.find(bindProp);
    if (it == src.strings.end() || it->second.empty()) return;
    std::string val = resolveStrBind(it->second, state, item, itemIdx, literalFallback);
    out.strings[targetProp] = val.empty() ? fallback : val;
  };
  auto numBind = [&](const char* bindProp, const char* targetProp, float minV, float maxV, bool doClamp) {
    auto it = src.strings.find(bindProp);
    if (it == src.strings.end() || it->second.empty()) return;
    float val = resolveNumBind(it->second, state, item);
    if (doClamp) val = clampf(val, minV, maxV);
    out.numbers[targetProp] = val;
  };
  auto boolBind = [&](const char* bindProp, const char* targetProp) {
    auto it = src.strings.find(bindProp);
    if (it == src.strings.end() || it->second.empty()) return;
    out.bools[targetProp] = resolveBoolBind(it->second, state, item);
  };

  strBind("themeBind", "theme", "wood", true);
  numBind("alphaBind", "alpha", 0.0f, 1.0f, false);
  boolBind("activeBind", "active");
  boolBind("grayscaleBind", "grayscale");
  numBind("curtainBind", "curtainRatio", 0.0f, 1.0f, false);
  strBind("cardIdBind", "cardId", "", false);
  numBind("costBind", "cost", 0.0f, 99.0f, false);
  strBind("rarityBind", "rarity", "common", false);
  boolBind("selectedBind", "selected");
  boolBind("disabledBind", "disabled");
  strBind("badgeBind", "badge", "", false);
  strBind("hotkeyBind", "hotkey", "", false);
  numBind("cycleSlideBind", "cycleSlide", -10.0f, 10.0f, false);
  numBind("dealDelayBind", "dealDelay", 0.0f, 10.0f, false);
  numBind("readyFlashBind", "readyFlash", 0.0f, 10.0f, false);
  boolBind("pulseBind", "pulse");
  boolBind("goldGlowBind", "goldGlow");
  boolBind("earnedBind", "earned");
  boolBind("starburstBind", "starburst");
  numBind("ratioBind", "ratio", 0.0f, 1.0f, true);
  boolBind("shimmerBind", "shimmer");
  boolBind("goldBorderBind", "goldBorder");
  strBind("centerTextBind", "centerText", "", false);
  strBind("activeTabBind", "activeTab", "", true);
  strBind("valueBind", "value", "", false);
  boolBind("focusedBind", "focused");

  if (!state.pressedId.empty() && state.pressedId == opId) {
    out.bools["pressed"] = true;
    out.numbers["pressAnim"] = state.pressAnim > 0.0f ? state.pressAnim : 1.0f;
  }

  return out;
}

struct ExpandedChild {
  const QuadNode* node = nullptr;
  const QuadUiRepeatItem* item = nullptr;
  int itemIdx = -1;
};

std::vector<ExpandedChild> expandChildren(const QuadNode& node, const QuadUiState& state,
                                          const QuadUiRepeatItem* inheritedItem = nullptr,
                                          int inheritedItemIdx = -1) {
  std::vector<ExpandedChild> out;
  if (node.children.empty()) return out;

  if (node.repeat != QuadRepeatKey::None) {
    auto listIt = state.lists.find(node.repeat);
    if (listIt == state.lists.end() || listIt->second.empty()) return out;
    const auto& list = listIt->second;
    const QuadNode& tpl = node.children[0];
    out.reserve(list.size());
    for (size_t i = 0; i < list.size(); ++i) {
      if (evalQuadCondition(tpl.visibleWhen, state)) {
        out.push_back(ExpandedChild{&tpl, &list[i], static_cast<int>(i)});
      }
    }
    return out;
  }

  out.reserve(node.children.size());
  for (const auto& child : node.children) {
    if (evalQuadCondition(child.visibleWhen, state)) {
      out.push_back(ExpandedChild{&child, inheritedItem, inheritedItemIdx});
    }
  }
  return out;
}

float resolveCrossSize(QuadSizeUnit unit, const std::optional<float>& val, float avail,
                       const std::optional<float>& minV, const std::optional<float>& maxV,
                       float fallbackPct = 100.0f) {
  float raw = avail;
  switch (unit) {
    case QuadSizeUnit::Px:
      raw = val.value_or(0.0f);
      break;
    case QuadSizeUnit::Pct:
      raw = avail * (val.value_or(fallbackPct) / 100.0f);
      break;
    case QuadSizeUnit::Fill:
    case QuadSizeUnit::Flex:
      raw = avail;
      break;
    case QuadSizeUnit::Auto:
    default:
      raw = val.value_or(avail);
      break;
  }
  return clampDim(raw, minV, maxV);
}

QuadRect resolveAbsRect(const QuadNode& node, const QuadRect& box) {
  float x = box.x;
  float w = box.w;
  if (node.left.has_value() && node.right.has_value()) {
    x = box.x + *node.left;
    w = clampDim(box.w - *node.left - *node.right, node.minW, node.maxW);
  } else {
    w = resolveCrossSize(node.wType, node.wVal, box.w, node.minW, node.maxW);
    if (node.left.has_value()) {
      x = box.x + *node.left;
    } else if (node.right.has_value()) {
      x = box.x + box.w - *node.right - w;
    } else {
      x = box.x + (box.w - w) * 0.5f;
    }
  }

  float y = box.y;
  float h = box.h;
  if (node.top.has_value() && node.bottom.has_value()) {
    y = box.y + *node.top;
    h = clampDim(box.h - *node.top - *node.bottom, node.minH, node.maxH);
  } else {
    h = resolveCrossSize(node.hType, node.hVal, box.h, node.minH, node.maxH);
    if (node.top.has_value()) {
      y = box.y + *node.top;
    } else if (node.bottom.has_value()) {
      y = box.y + box.h - *node.bottom - h;
    } else {
      y = box.y + (box.h - h) * 0.5f;
    }
  }
  return QuadRect{x, y, w, h};
}

quad_ui::gen::QuadActionId resolveActionId(const QuadNode& node, const QuadUiState& state,
                                            const QuadUiRepeatItem* item, int itemIdx) {
  if (node.actionRaw.empty()) return quad_ui::gen::QuadActionId::None;
  std::string resolved = (node.actionRaw.find('$') != std::string::npos)
                             ? resolveQuadString(node.actionRaw, state, item, itemIdx)
                             : node.actionRaw;
  return quad_ui::gen::parseQuadActionId(resolved);
}

struct NavTabComputed {
  const QuadNavTabDef* tab = nullptr;
  int index = 0;
  bool active = false;
  QuadRect rect;
};

std::vector<NavTabComputed> computeNavTabRects(const QuadRect& navRect, const std::vector<QuadNavTabDef>& tabs,
                                               const std::string& activeTab, const QuadTokens& tokens) {
  std::vector<NavTabComputed> out;
  int n = static_cast<int>(tabs.size());
  if (n == 0) return out;

  float ratio = tokens.navBar.activeRatio;
  float pop = tokens.navBar.activePop;
  int activeIdx = -1;
  for (int i = 0; i < n; ++i) {
    if (tabs[i].id == activeTab || tabs[i].param == activeTab) {
      activeIdx = i;
      break;
    }
  }
  if (activeIdx < 0) activeIdx = 0;

  float totalWeight = 0.0f;
  for (int i = 0; i < n; ++i) {
    totalWeight += (i == activeIdx) ? ratio : 1.0f;
  }

  out.reserve(tabs.size());
  float cursorX = navRect.x;
  for (int i = 0; i < n; ++i) {
    bool active = (i == activeIdx);
    float w = navRect.w * ((active ? ratio : 1.0f) / totalWeight);
    float y = active ? (navRect.y - pop) : navRect.y;
    float h = active ? (navRect.h + pop) : navRect.h;
    out.push_back(NavTabComputed{&tabs[i], i, active, QuadRect{cursorX, y, w, h}});
    cursorX += w;
  }
  return out;
}

struct WalkContext {
  const QuadUiState& state;
  const QuadTokens& tokens;
  std::vector<QuadDrawOp> ops;
  std::vector<QuadHitRect> hits;
  std::unordered_map<std::string, float> scrollContentHeights;
  std::unordered_map<std::string, float> scrollViewportHeights;
  int autoSeq = 0;
};

std::string nextOpId(const QuadNode& node, WalkContext& ctx, const QuadUiRepeatItem* item, int itemIdx) {
  if (!node.id.empty()) {
    return itemIdx >= 0 ? (node.id + "_" + std::to_string(itemIdx)) : node.id;
  }
  int seq = ctx.autoSeq++;
  if (item != nullptr) {
    return node.kindStr + "_" + item->id + "_" + std::to_string(itemIdx >= 0 ? itemIdx : seq);
  }
  return node.kindStr + "_" + std::to_string(seq);
}

void walkNode(const QuadNode& node, const QuadRect& rect, WalkContext& ctx,
              const QuadUiRepeatItem* item, int itemIdx,
              const std::optional<QuadRect>& clipRect, const std::string& activeScrollKey);

void layoutLinearChildren(const QuadRect& parentRect, const QuadRect& inner, const QuadNode& node,
                          const std::vector<ExpandedChild>& items, bool vertical, WalkContext& ctx,
                          const std::optional<QuadRect>& clipRect, const std::string& activeScrollKey) {
  size_t n = items.size();
  if (n == 0) return;

  float gap = node.gap.value_or(0.0f);
  float totalGap = gap * static_cast<float>(n > 0 ? n - 1 : 0);
  float mainAvail = vertical ? inner.h : inner.w;
  float crossAvail = vertical ? inner.w : inner.h;
  float mainUsable = std::max(0.0f, mainAvail - totalGap);

  std::vector<float> sizes(n, 0.0f);
  std::vector<float> flexWeights(n, 0.0f);
  float fixedSum = 0.0f;
  float totalFlex = 0.0f;

  for (size_t i = 0; i < n; ++i) {
    const QuadNode& c = *items[i].node;
    QuadSizeUnit mType = vertical ? c.hType : c.wType;
    const std::optional<float>& mVal = vertical ? c.hVal : c.wVal;
    const std::optional<float>& minM = vertical ? c.minH : c.minW;
    const std::optional<float>& maxM = vertical ? c.maxH : c.maxW;

    if (mType == QuadSizeUnit::Flex || mType == QuadSizeUnit::Fill) {
      float weight = (mType == QuadSizeUnit::Fill) ? 1.0f : std::max(0.01f, mVal.value_or(1.0f));
      flexWeights[i] = weight;
      totalFlex += weight;
    } else if (mType == QuadSizeUnit::Px) {
      float s = clampDim(mVal.value_or(0.0f), minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    } else if (mType == QuadSizeUnit::Pct) {
      float s = clampDim(mainAvail * (mVal.value_or(100.0f) / 100.0f), minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    } else {
      float s = clampDim(mVal.value_or(32.0f), minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    }
  }

  float flexRemain = std::max(0.0f, mainUsable - fixedSum);
  if (totalFlex > 0.0f) {
    std::vector<bool> resolvedFlex(n, false);
    float activeWeight = totalFlex;
    for (int pass = 0; pass < 3 && activeWeight > 0.0f; ++pass) {
      float clampedDelta = 0.0f;
      float nextWeight = 0.0f;
      for (size_t i = 0; i < n; ++i) {
        if (flexWeights[i] <= 0.0f || resolvedFlex[i]) continue;
        const QuadNode& c = *items[i].node;
        const std::optional<float>& minM = vertical ? c.minH : c.minW;
        const std::optional<float>& maxM = vertical ? c.maxH : c.maxW;
        float raw = flexRemain * (flexWeights[i] / activeWeight);
        float clamped = clampDim(raw, minM, maxM);
        sizes[i] = clamped;
        if (std::fabs(clamped - raw) > 0.01f) {
          resolvedFlex[i] = true;
          clampedDelta += clamped;
        } else {
          nextWeight += flexWeights[i];
        }
      }
      if (clampedDelta == 0.0f) break;
      flexRemain = std::max(0.0f, flexRemain - clampedDelta);
      activeWeight = nextWeight;
    }
  }

  float usedMain = totalGap;
  for (size_t i = 0; i < n; ++i) usedMain += sizes[i];
  float freeMain = std::max(0.0f, mainAvail - usedMain);

  float cursor = vertical ? inner.y : inner.x;
  float stepGap = gap;
  if (node.justify == QuadJustify::Center) {
    cursor += freeMain * 0.5f;
  } else if (node.justify == QuadJustify::End) {
    cursor += freeMain;
  } else if (node.justify == QuadJustify::Between && n > 1) {
    stepGap = gap + freeMain / static_cast<float>(n - 1);
  }

  float scrollOffset = 0.0f;
  std::optional<QuadRect> scrollClip = clipRect;
  std::string childScrollKey = activeScrollKey;
  if (vertical && !node.scrollKey.empty()) {
    const std::string& key = node.scrollKey;
    float padT = node.hasPad ? node.pad[0] : 0.0f;
    float padB = node.hasPad ? node.pad[2] : 0.0f;
    float contentH = padT + padB + usedMain;
    float viewportH = parentRect.h;
    ctx.scrollViewportHeights[key] = viewportH;
    ctx.scrollContentHeights[key] = contentH;
    float maxScroll = std::max(0.0f, contentH - viewportH);
    auto soIt = ctx.state.scrollOffsets.find(key);
    float rawScroll = (soIt != ctx.state.scrollOffsets.end()) ? soIt->second : 0.0f;
    scrollOffset = clampf(rawScroll, 0.0f, maxScroll);
    childScrollKey = key;
    if (node.clip) {
      scrollClip = intersectRect(clipRect, parentRect);
      if (!scrollClip.has_value()) return;
    }
  } else if (node.clip) {
    scrollClip = intersectRect(clipRect, parentRect);
    if (!scrollClip.has_value()) return;
  }

  for (size_t i = 0; i < n; ++i) {
    const QuadNode& c = *items[i].node;
    float mainSz = sizes[i];
    float crossSz = resolveCrossSize(
        vertical ? c.wType : c.hType,
        vertical ? c.wVal : c.hVal,
        crossAvail,
        vertical ? c.minW : c.minH,
        vertical ? c.maxW : c.maxH);
    float crossStart = vertical ? inner.x : inner.y;
    float crossOffset = 0.0f;
    if (node.align == QuadAlign::Center) crossOffset = (crossAvail - crossSz) * 0.5f;
    else if (node.align == QuadAlign::End) crossOffset = crossAvail - crossSz;

    QuadRect childRect = vertical
                             ? QuadRect{crossStart + crossOffset, cursor - scrollOffset, crossSz, mainSz}
                             : QuadRect{cursor, crossStart + crossOffset, mainSz, crossSz};

    walkNode(c, childRect, ctx, items[i].item, items[i].itemIdx, scrollClip, childScrollKey);
    cursor += mainSz + stepGap;
  }
}

void layoutGridChildren(const QuadRect& parentRect, const QuadRect& inner, const QuadNode& node,
                        const std::vector<ExpandedChild>& items, WalkContext& ctx,
                        const std::optional<QuadRect>& clipRect, const std::string& activeScrollKey) {
  int n = static_cast<int>(items.size());
  if (n == 0) return;

  int cols = std::max(1, node.cols.value_or(4));
  float colGap = node.gap.value_or(0.0f);
  float rowGap = node.rowGap.value_or(colGap);
  float cellW = std::max(0.0f, (inner.w - colGap * static_cast<float>(cols - 1)) / static_cast<float>(cols));
  int rows = (n + cols - 1) / cols;

  std::vector<float> rowHeights(static_cast<size_t>(rows), 0.0f);
  std::vector<float> itemHeights(static_cast<size_t>(n), 0.0f);
  std::vector<bool> rowIsFlex(static_cast<size_t>(rows), false);
  float fixedRowSum = 0.0f;
  int flexRowCount = 0;

  for (int r = 0; r < rows; ++r) {
    float maxH = 0.0f;
    bool anyFlex = false;
    for (int col = 0; col < cols; ++col) {
      int idx = r * cols + col;
      if (idx >= n) break;
      const QuadNode& c = *items[static_cast<size_t>(idx)].node;
      if (c.hType == QuadSizeUnit::Flex || c.hType == QuadSizeUnit::Fill) {
        anyFlex = true;
      } else if (c.hType == QuadSizeUnit::Px) {
        maxH = std::max(maxH, clampDim(c.hVal.value_or(0.0f), c.minH, c.maxH));
      } else if (c.hType == QuadSizeUnit::Pct) {
        maxH = std::max(maxH, clampDim(inner.h * (c.hVal.value_or(100.0f) / 100.0f), c.minH, c.maxH));
      } else {
        maxH = std::max(maxH, clampDim(c.hVal.value_or(80.0f), c.minH, c.maxH));
      }
    }
    if (anyFlex && maxH == 0.0f) {
      rowIsFlex[static_cast<size_t>(r)] = true;
      ++flexRowCount;
    } else {
      rowHeights[static_cast<size_t>(r)] = maxH;
      fixedRowSum += maxH;
    }
  }

  if (flexRowCount > 0) {
    float gapTotal = rowGap * static_cast<float>(std::max(0, rows - 1));
    float flexH = std::max(0.0f, (inner.h - gapTotal - fixedRowSum) / static_cast<float>(flexRowCount));
    for (int r = 0; r < rows; ++r) {
      if (rowIsFlex[static_cast<size_t>(r)]) rowHeights[static_cast<size_t>(r)] = flexH;
    }
  }

  for (int i = 0; i < n; ++i) {
    int r = i / cols;
    const QuadNode& c = *items[static_cast<size_t>(i)].node;
    if (c.hType == QuadSizeUnit::Px) {
      itemHeights[static_cast<size_t>(i)] = clampDim(c.hVal.value_or(rowHeights[static_cast<size_t>(r)]), c.minH, c.maxH);
    } else if (c.hType == QuadSizeUnit::Pct) {
      itemHeights[static_cast<size_t>(i)] = clampDim(inner.h * (c.hVal.value_or(100.0f) / 100.0f), c.minH, c.maxH);
    } else {
      itemHeights[static_cast<size_t>(i)] = clampDim(rowHeights[static_cast<size_t>(r)], c.minH, c.maxH);
    }
  }

  std::vector<float> rowY(static_cast<size_t>(rows), 0.0f);
  float accY = 0.0f;
  for (int r = 0; r < rows; ++r) {
    rowY[static_cast<size_t>(r)] = inner.y + accY;
    accY += rowHeights[static_cast<size_t>(r)] + (r + 1 < rows ? rowGap : 0.0f);
  }

  float scrollOffset = 0.0f;
  std::optional<QuadRect> scrollClip = clipRect;
  std::string childScrollKey = activeScrollKey;

  if (!node.scrollKey.empty()) {
    const std::string& key = node.scrollKey;
    float padT = node.hasPad ? node.pad[0] : 0.0f;
    float padB = node.hasPad ? node.pad[2] : 0.0f;
    float contentH = padT + padB + accY;
    float viewportH = parentRect.h;
    ctx.scrollViewportHeights[key] = viewportH;
    ctx.scrollContentHeights[key] = contentH;
    float maxScroll = std::max(0.0f, contentH - viewportH);
    auto soIt = ctx.state.scrollOffsets.find(key);
    float rawScroll = (soIt != ctx.state.scrollOffsets.end()) ? soIt->second : 0.0f;
    scrollOffset = clampf(rawScroll, 0.0f, maxScroll);
    childScrollKey = key;
    if (node.clip) {
      scrollClip = intersectRect(clipRect, parentRect);
      if (!scrollClip.has_value()) return;
    }
  } else if (node.clip) {
    scrollClip = intersectRect(clipRect, parentRect);
    if (!scrollClip.has_value()) return;
  }

  for (int i = 0; i < n; ++i) {
    int r = i / cols;
    int col = i % cols;
    const ExpandedChild& ch = items[static_cast<size_t>(i)];
    const QuadNode& c = *ch.node;
    float cw = resolveCrossSize(c.wType, c.wVal, cellW, c.minW, c.maxW);
    float x = inner.x + static_cast<float>(col) * (cellW + colGap) + (cellW - cw) * 0.5f;
    float y = rowY[static_cast<size_t>(r)] - scrollOffset;
    float h = itemHeights[static_cast<size_t>(i)];
    walkNode(c, QuadRect{x, y, cw, h}, ctx, ch.item, ch.itemIdx, scrollClip, childScrollKey);
  }
}

void walkNode(const QuadNode& node, const QuadRect& rect, WalkContext& ctx,
              const QuadUiRepeatItem* item, int itemIdx,
              const std::optional<QuadRect>& clipRect, const std::string& activeScrollKey) {
  if (!evalQuadCondition(node.visibleWhen, ctx.state)) return;

  float dx = node.dx.value_or(0.0f) + (!node.dxBind.empty() ? resolveNumBind(node.dxBind, ctx.state, item) : 0.0f);
  float dy = node.dy.value_or(0.0f) + (!node.dyBind.empty() ? resolveNumBind(node.dyBind, ctx.state, item) : 0.0f);
  QuadRect effectiveRect = (dx != 0.0f || dy != 0.0f)
                               ? QuadRect{rect.x + dx, rect.y + dy, rect.w, rect.h}
                               : rect;

  std::string opId = nextOpId(node, ctx, item, itemIdx);
  float padT = node.hasPad ? node.pad[0] : 0.0f;
  float padR = node.hasPad ? node.pad[1] : 0.0f;
  float padB = node.hasPad ? node.pad[2] : 0.0f;
  float padL = node.hasPad ? node.pad[3] : 0.0f;
  QuadRect inner{
      effectiveRect.x + padL,
      effectiveRect.y + padT,
      std::max(0.0f, effectiveRect.w - padL - padR),
      std::max(0.0f, effectiveRect.h - padT - padB)};

  bool isContainer = isContainerKind(node.kind);
  quad_ui::gen::QuadActionId action = resolveActionId(node, ctx.state, item, itemIdx);
  bool hasAction = (action != quad_ui::gen::QuadActionId::None);
  std::string param;
  if (!node.param.empty()) {
    param = resolveQuadString(node.param, ctx.state, item, itemIdx);
  } else if (!node.paramBind.empty()) {
    param = resolveStrBind(node.paramBind, ctx.state, item, itemIdx);
  }
  int hitIndex = 0;
  if (node.index.has_value()) {
    hitIndex = (*node.index == -1) ? (itemIdx >= 0 ? itemIdx : 0) : *node.index;
  } else {
    hitIndex = (itemIdx >= 0) ? itemIdx : 0;
  }

  if (!isContainer) {
    if (rectsOverlapClip(effectiveRect, clipRect)) {
      QuadResolvedProps resolved = resolveNodeProps(node, opId, ctx.state, item, itemIdx);
      if (node.kind == QuadNodeKind::NavBar) {
        resolved.numbers["activeRatio"] = ctx.tokens.navBar.activeRatio;
        resolved.numbers["activePop"] = ctx.tokens.navBar.activePop;
        resolved.numbers["tabCount"] = static_cast<float>(node.props.tabs.size());
      }
      QuadDrawOp op;
      op.id = opId;
      op.kind = node.kind;
      op.rect = effectiveRect;
      op.resolved = std::move(resolved);
      op.clipRect = clipRect;
      if (node.kind == QuadNodeKind::NavBar && !node.props.tabs.empty()) {
        op.tabs = node.props.tabs;
      }

      if (node.kind == QuadNodeKind::NavBar && !node.props.tabs.empty()) {
        std::string activeTab = op.resolved.str("activeTab", "");
        auto tabRects = computeNavTabRects(effectiveRect, node.props.tabs, activeTab, ctx.tokens);
        for (const auto& tr : tabRects) {
          auto clippedHit = intersectRect(clipRect, tr.rect);
          if (clippedHit.has_value()) {
            QuadHitRect hr;
            hr.id = "nav_tab_" + tr.tab->id;
            hr.rect = *clippedHit;
            hr.action = quad_ui::gen::QuadActionId::SwitchTab;
            hr.param = tr.tab->param;
            hr.index = tr.index;
            hr.scrollKey = activeScrollKey;
            hr.blocksPointer = true;
            ctx.hits.push_back(std::move(hr));
          }
        }
      } else if (hasAction || node.blocksPointer) {
        auto clippedHit = intersectRect(clipRect, effectiveRect);
        if (clippedHit.has_value()) {
          QuadHitRect hr;
          hr.id = opId;
          hr.rect = *clippedHit;
          hr.action = action;
          hr.param = param;
          hr.index = hitIndex;
          hr.scrollKey = activeScrollKey;
          hr.blocksPointer = node.blocksPointer || hasAction;
          ctx.hits.push_back(std::move(hr));
        }
      }

      ctx.ops.push_back(std::move(op));
    }
  } else if (hasAction || node.blocksPointer) {
    auto clippedHit = intersectRect(clipRect, effectiveRect);
    if (clippedHit.has_value()) {
      QuadHitRect hr;
      hr.id = opId;
      hr.rect = *clippedHit;
      hr.action = action;
      hr.param = param;
      hr.index = hitIndex;
      hr.scrollKey = activeScrollKey;
      hr.blocksPointer = node.blocksPointer || hasAction;
      ctx.hits.push_back(std::move(hr));
    }
  }

  auto expanded = expandChildren(node, ctx.state, item, itemIdx);
  if (expanded.empty()) return;

  std::optional<QuadRect> childClip = node.clip ? intersectRect(clipRect, effectiveRect) : clipRect;
  if (node.clip && !childClip.has_value()) return;

  if (node.kind == QuadNodeKind::VBox) {
    layoutLinearChildren(effectiveRect, inner, node, expanded, true, ctx, clipRect, activeScrollKey);
  } else if (node.kind == QuadNodeKind::HBox) {
    layoutLinearChildren(effectiveRect, inner, node, expanded, false, ctx, clipRect, activeScrollKey);
  } else if (node.kind == QuadNodeKind::Grid) {
    layoutGridChildren(effectiveRect, inner, node, expanded, ctx, clipRect, activeScrollKey);
  } else if (node.kind == QuadNodeKind::ZBox) {
    for (const auto& ch : expanded) {
      QuadRect childRect =
          (ch.node->pos == QuadPos::Abs)
              ? resolveAbsRect(*ch.node, inner)
              : QuadRect{
                    inner.x,
                    inner.y,
                    resolveCrossSize(ch.node->wType, ch.node->wVal, inner.w, ch.node->minW, ch.node->maxW),
                    resolveCrossSize(ch.node->hType, ch.node->hVal, inner.h, ch.node->minH, ch.node->maxH)};
      walkNode(*ch.node, childRect, ctx, ch.item, ch.itemIdx, childClip, activeScrollKey);
    }
  } else {
    if (expanded.size() == 1) {
      const auto& ch = expanded[0];
      float cw = resolveCrossSize(ch.node->wType, ch.node->wVal, inner.w, ch.node->minW, ch.node->maxW);
      float chH = resolveCrossSize(ch.node->hType, ch.node->hVal, inner.h, ch.node->minH, ch.node->maxH);
      float cx = inner.x;
      float cy = inner.y;
      if (node.align == QuadAlign::Center) cx += (inner.w - cw) * 0.5f;
      else if (node.align == QuadAlign::End) cx += inner.w - cw;
      if (node.justify == QuadJustify::Center) cy += (inner.h - chH) * 0.5f;
      else if (node.justify == QuadJustify::End) cy += inner.h - chH;
      walkNode(*ch.node, QuadRect{cx, cy, cw, chH}, ctx, ch.item, ch.itemIdx, childClip, activeScrollKey);
    } else {
      layoutLinearChildren(effectiveRect, inner, node, expanded, true, ctx, childClip, activeScrollKey);
    }
  }
}

void parseTokens(const json::Value& tj, QuadTokens& out) {
  if (!tj.isObject()) return;
  if (tj.has("diamondBg") && tj["diamondBg"].isObject()) {
    const auto& d = tj["diamondBg"];
    out.diamondBg.tileLight = d.has("tileLight") ? d["tileLight"].asString() : out.diamondBg.tileLight;
    out.diamondBg.tileDark = d.has("tileDark") ? d["tileDark"].asString() : out.diamondBg.tileDark;
    out.diamondBg.topGlow = d.has("topGlow") ? d["topGlow"].asString() : out.diamondBg.topGlow;
    out.diamondBg.vignette = d.has("vignette") ? d["vignette"].asString() : out.diamondBg.vignette;
    if (d.has("tileSize")) out.diamondBg.tileSize = d["tileSize"].asFloat(out.diamondBg.tileSize);
  }
  if (tj.has("buttons") && tj["buttons"].isObject()) {
    for (const auto& [name, bj] : tj["buttons"].asObject()) {
      if (!bj.isObject()) continue;
      QuadButtonToken bt;
      bt.top = bj.has("top") ? bj["top"].asString() : "";
      bt.bot = bj.has("bot") ? bj["bot"].asString() : "";
      bt.lip = bj.has("lip") ? bj["lip"].asString() : "";
      bt.stroke = bj.has("stroke") ? bj["stroke"].asString() : "";
      bt.gloss = bj.has("gloss") ? bj["gloss"].asFloat(0.0f) : 0.0f;
      bt.text = bj.has("text") ? bj["text"].asString() : "#FFFFFF";
      out.buttons[name] = std::move(bt);
    }
  }
  if (tj.has("trays") && tj["trays"].isObject()) {
    for (const auto& [name, trj] : tj["trays"].asObject()) {
      if (!trj.isObject()) continue;
      QuadTrayToken tt;
      tt.top = trj.has("top") ? trj["top"].asString() : "";
      tt.bot = trj.has("bot") ? trj["bot"].asString() : "";
      tt.bevel = trj.has("bevel") ? trj["bevel"].asString() : "";
      tt.slotWell = trj.has("slotWell") ? trj["slotWell"].asString() : "";
      tt.nextBg = trj.has("nextBg") ? trj["nextBg"].asString() : "";
      tt.stroke = trj.has("stroke") ? trj["stroke"].asString() : "";
      tt.grainAlpha = trj.has("grainAlpha") ? trj["grainAlpha"].asFloat(0.0f) : 0.0f;
      out.trays[name] = std::move(tt);
    }
  }
  if (tj.has("navBar") && tj["navBar"].isObject()) {
    const auto& nb = tj["navBar"];
    if (nb.has("top")) out.navBar.top = nb["top"].asString();
    if (nb.has("bot")) out.navBar.bot = nb["bot"].asString();
    if (nb.has("rim")) out.navBar.rim = nb["rim"].asString();
    if (nb.has("seam")) out.navBar.seam = nb["seam"].asString();
    if (nb.has("activeTop")) out.navBar.activeTop = nb["activeTop"].asString();
    if (nb.has("activeBot")) out.navBar.activeBot = nb["activeBot"].asString();
    if (nb.has("arrow")) out.navBar.arrow = nb["arrow"].asString();
    if (nb.has("height")) out.navBar.height = nb["height"].asFloat(out.navBar.height);
    if (nb.has("activePop")) out.navBar.activePop = nb["activePop"].asFloat(out.navBar.activePop);
    if (nb.has("activeRatio")) out.navBar.activeRatio = nb["activeRatio"].asFloat(out.navBar.activeRatio);
  }
  if (tj.has("rarity") && tj["rarity"].isObject()) {
    for (const auto& [k, v] : tj["rarity"].asObject()) {
      if (v.isString()) out.rarity[k] = v.asString();
    }
  }
  if (tj.has("elixir") && tj["elixir"].isObject()) {
    const auto& el = tj["elixir"];
    if (el.has("fillTop")) out.elixir.fillTop = el["fillTop"].asString();
    if (el.has("fillMid")) out.elixir.fillMid = el["fillMid"].asString();
    if (el.has("fillBot")) out.elixir.fillBot = el["fillBot"].asString();
    if (el.has("track")) out.elixir.track = el["track"].asString();
    if (el.has("goldRim")) out.elixir.goldRim = el["goldRim"].asString();
  }
}

}  // namespace

std::string QuadResolvedProps::str(const char* key, const char* fallback) const {
  auto it = strings.find(key);
  if (it != strings.end()) return it->second;
  return fallback ? std::string(fallback) : std::string();
}

float QuadResolvedProps::num(const char* key, float fallback) const {
  auto it = numbers.find(key);
  return (it != numbers.end()) ? it->second : fallback;
}

bool QuadResolvedProps::flag(const char* key, bool fallback) const {
  auto it = bools.find(key);
  return (it != bools.end()) ? it->second : fallback;
}

bool QuadResolvedProps::hasStr(const char* key) const {
  return strings.find(key) != strings.end();
}

bool QuadResolvedProps::hasNum(const char* key) const {
  return numbers.find(key) != numbers.end();
}

bool QuadResolvedProps::hasBool(const char* key) const {
  return bools.find(key) != bools.end();
}

bool evalQuadCondition(const std::string& expr, const QuadUiState& state) {
  if (expr.empty()) return true;
  std::string trimmed = trimCopy(expr);
  if (trimmed.empty() || trimmed == "true") return true;
  if (trimmed == "false") return false;
  if (trimmed.front() == '!') {
    return !evalQuadCondition(trimmed.substr(1), state);
  }
  auto it = state.flags.find(trimmed);
  return it != state.flags.end() && it->second;
}

std::string resolveQuadString(const std::string& raw, const QuadUiState& state,
                              const QuadUiRepeatItem* item, int itemIdx) {
  if (raw.empty()) return "";
  if (raw.find('$') == std::string::npos) return raw;

  std::string out;
  out.reserve(raw.size() + 16);
  for (size_t i = 0; i < raw.size();) {
    if (raw[i] == '$' && i + 1 < raw.size()) {
      unsigned char ch = static_cast<unsigned char>(raw[i + 1]);
      if (std::isalnum(ch) || ch == '_') {
        size_t j = i + 1;
        while (j < raw.size()) {
          unsigned char c = static_cast<unsigned char>(raw[j]);
          if (std::isalnum(c) || c == '_') ++j;
          else break;
        }
        std::string key = raw.substr(i + 1, j - (i + 1));
        bool replaced = false;
        if (item != nullptr) {
          if (auto fromItem = lookupRepeatScalar(key, *item, itemIdx >= 0 ? itemIdx : 0)) {
            out += *fromItem;
            replaced = true;
          }
        }
        if (!replaced) {
          auto sit = state.strings.find(key);
          if (sit != state.strings.end()) {
            out += sit->second;
            replaced = true;
          }
        }
        if (!replaced) {
          auto nit = state.numbers.find(key);
          if (nit != state.numbers.end()) {
            out += formatJsNumber(nit->second);
          }
        }
        i = j;
        continue;
      }
    }
    out.push_back(raw[i]);
    ++i;
  }
  return out;
}

bool QuadUiEngine::loadFromFile(const std::filesystem::path& bundlePath, std::string* outErr) {
  loaded_ = false;
  screens_.clear();

  std::ifstream in(bundlePath, std::ios::binary);
  if (!in) {
    if (outErr) *outErr = "Failed to open QuadUI bundle: " + bundlePath.string();
    return false;
  }
  std::ostringstream ss;
  ss << in.rdbuf();
  std::string text = ss.str();

  json::Value root;
  std::string parseErr;
  if (!json::parse(text, root, &parseErr) || !root.isObject()) {
    if (outErr) *outErr = "Failed to parse QuadUI bundle JSON: " + parseErr;
    return false;
  }

  int ver = root.has("version") ? static_cast<int>(root["version"].asInt(0)) : 0;
  if (ver != quad_ui::gen::kBundleVersion) {
    if (outErr) {
      *outErr = "QuadUI bundle version mismatch: got " + std::to_string(ver) +
                ", expected " + std::to_string(quad_ui::gen::kBundleVersion);
    }
    return false;
  }

  version_ = ver;
  designWidth_ = root.has("designWidth") ? root["designWidth"].asFloat(quad_ui::gen::kDesignWidth)
                                         : quad_ui::gen::kDesignWidth;
  designHeight_ = root.has("designHeight") ? root["designHeight"].asFloat(quad_ui::gen::kDesignHeight)
                                           : quad_ui::gen::kDesignHeight;

  if (root.has("tokens")) {
    parseTokens(root["tokens"], tokens_);
  }

  if (!root.has("screens") || !root["screens"].isObject()) {
    if (outErr) *outErr = "QuadUI bundle missing screens object";
    return false;
  }
  for (const auto& [name, sj] : root["screens"].asObject()) {
    QuadNode node;
    if (parseNode(sj, node)) {
      screens_[name] = std::move(node);
    }
  }

  if (screens_.empty()) {
    if (outErr) *outErr = "QuadUI bundle parsed 0 screens";
    return false;
  }

  loaded_ = true;
  return true;
}

const QuadNode* QuadUiEngine::findScreen(quad_ui::gen::QuadScreenKey key) const {
  return findScreen(quad_ui::gen::quadScreenKeyName(key));
}

const QuadNode* QuadUiEngine::findScreen(const std::string& keyName) const {
  auto it = screens_.find(keyName);
  return (it != screens_.end()) ? &it->second : nullptr;
}

QuadLayoutResult QuadUiEngine::evaluate(quad_ui::gen::QuadScreenKey key, float viewportW, float viewportH,
                                        const QuadUiState& state) const {
  const QuadNode* root = findScreen(key);
  if (!root) return {};
  return evaluateNode(*root, viewportW, viewportH, state);
}

QuadLayoutResult QuadUiEngine::evaluateNode(const QuadNode& root, float viewportW, float viewportH,
                                            const QuadUiState& state) const {
  WalkContext ctx{state, tokens_, {}, {}, {}, {}, 0};
  walkNode(root, QuadRect{0.0f, 0.0f, viewportW, viewportH}, ctx, nullptr, -1, std::nullopt, "");
  QuadLayoutResult res;
  res.ops = std::move(ctx.ops);
  res.hits = std::move(ctx.hits);
  res.scrollContentHeights = std::move(ctx.scrollContentHeights);
  res.scrollViewportHeights = std::move(ctx.scrollViewportHeights);
  return res;
}

std::optional<QuadHitRect> QuadUiEngine::hitTest(const QuadLayoutResult& layout, float x, float y) {
  for (size_t i = layout.hits.size(); i-- > 0;) {
    const QuadHitRect& h = layout.hits[i];
    const QuadRect& r = h.rect;
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return h;
    }
  }
  return std::nullopt;
}

bool QuadUiEngine::validateSelfTest(const QuadUiEngine& engine, std::string* outErr) {
  if (!engine.isLoaded()) {
    if (outErr) *outErr = "QuadUiEngine not loaded";
    return false;
  }

  // Ensure all 12 screens exist
  const quad_ui::gen::QuadScreenKey kAllScreens[] = {
      quad_ui::gen::QuadScreenKey::LobbyBattle,
      quad_ui::gen::QuadScreenKey::LobbyDeck,
      quad_ui::gen::QuadScreenKey::LobbyEncy,
      quad_ui::gen::QuadScreenKey::LobbyReplays,
      quad_ui::gen::QuadScreenKey::Waiting,
      quad_ui::gen::QuadScreenKey::ModalModes,
      quad_ui::gen::QuadScreenKey::ModalSettings,
      quad_ui::gen::QuadScreenKey::BattleHud,
      quad_ui::gen::QuadScreenKey::SandboxHud,
      quad_ui::gen::QuadScreenKey::ReplayHud,
      quad_ui::gen::QuadScreenKey::ResultOverlay,
      quad_ui::gen::QuadScreenKey::Toast,
  };
  for (auto sk : kAllScreens) {
    if (!engine.findScreen(sk)) {
      if (outErr) *outErr = std::string("Missing screen: ") + quad_ui::gen::quadScreenKeyName(sk);
      return false;
    }
  }

  // Verify nav_bar 1.45x + 10px upward pop and V2 lobby controls
  {
    QuadUiState st;
    st.strings["playerName"] = "Tester";
    st.strings["muteIcon"] = "volume_on";
    st.strings["crownChestText"] = "0 / 10 皇冠";
    st.numbers["winRateRatio"] = 0.5f;
    st.numbers["crownChestRatio"] = 0.3f;
    QuadLayoutResult layout = engine.evaluate(quad_ui::gen::QuadScreenKey::LobbyBattle, 500.0f, 880.0f, st);
    const QuadDrawOp* navOp = nullptr;
    bool hasQuest = false;
    bool hasDock = false;
    bool hasChest = false;
    for (const auto& op : layout.ops) {
      if (op.kind == QuadNodeKind::NavBar) navOp = &op;
      if (op.resolved.str("slotStyle") == "quest_card") hasQuest = true;
      if (op.resolved.str("dockStyle") == "clash_battle_dock") hasDock = true;
      if (op.resolved.str("slotStyle") == "chest_bay") hasChest = true;
    }
    const QuadHitRect* tabDeck = nullptr;
    const QuadHitRect* tabBattle = nullptr;
    for (const auto& h : layout.hits) {
      if (h.id == "nav_tab_deck") tabDeck = &h;
      if (h.id == "nav_tab_battle") tabBattle = &h;
    }
    if (!navOp || !tabDeck || !tabBattle || !hasQuest || !hasDock || !hasChest) {
      if (outErr) *outErr = "nav_bar or V2 lobby components missing in lobby_battle";
      return false;
    }
    float ratio = tabBattle->rect.w / std::max(1.0f, tabDeck->rect.w);
    if (std::fabs(ratio - 1.45f) > 0.02f) {
      if (outErr) *outErr = "nav_bar active width ratio mismatch";
      return false;
    }
    if (std::fabs(tabBattle->rect.y - (navOp->rect.y - 10.0f)) > 0.1f) {
      if (outErr) *outErr = "nav_bar upward 10px pop mismatch";
      return false;
    }
  }

  // Verify battle_hud center pass-through & tray blocking & 4 hand slots
  {
    QuadUiState st;
    st.flags["isBotMatch"] = true;
    st.strings["trayTheme"] = "wood";
    for (int i = 0; i < 4; ++i) {
      QuadUiRepeatItem hi;
      hi.id = "card_" + std::to_string(i);
      hi.label = hi.id;
      hi.cost = 3.0f;
      hi.rarity = "common";
      hi.hotkey = std::to_string(i + 1);
      st.lists[QuadRepeatKey::Hand].push_back(std::move(hi));
    }
    QuadLayoutResult layout = engine.evaluate(quad_ui::gen::QuadScreenKey::BattleHud, 500.0f, 880.0f, st);
    if (hitTest(layout, 250.0f, 400.0f).has_value()) {
      if (outErr) *outErr = "battle_hud center arena should pass through";
      return false;
    }
    auto trayHit = hitTest(layout, 32.0f, 810.0f);
    if (!trayHit.has_value() || trayHit->action != quad_ui::gen::QuadActionId::None) {
      if (outErr) *outErr = "battle_hud tray should block pointer with Action::None";
      return false;
    }
    int handCount = 0;
    for (const auto& h : layout.hits) {
      if (h.action == quad_ui::gen::QuadActionId::HandSlotDown) ++handCount;
    }
    if (handCount != 4) {
      if (outErr) *outErr = "battle_hud expected 4 hand slot hits";
      return false;
    }
  }

  return true;
}

}  // namespace qr::quadui
