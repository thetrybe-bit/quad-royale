#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "json.hpp"

namespace qr {

constexpr float ARENA_WIDTH = 18.0f;
constexpr float ARENA_HEIGHT = 32.0f;
constexpr float RIVER_MIN_Y = 15.0f;
constexpr float RIVER_MAX_Y = 17.0f;
constexpr float MAX_ELIXIR = 10.0f;
constexpr float TOWER_VISUAL_SCALE = 0.85f;

struct BridgeSpec {
  const char* id;
  float xMin;
  float xMax;
  float centerX;
};

constexpr std::array<BridgeSpec, 2> BRIDGES = {{
    {"left", 2.5f, 5.5f, 4.0f},
    {"right", 12.5f, 15.5f, 14.0f},
}};

// Exact terrain height in 3D world Y matching arched wooden bridges (0.21..0.38),
// stone walkways (0.048), and checkerboard campus lawn (0.042).
inline float getTerrainHeight(float wx, float wy) {
  float x = wx - 9.0f;
  float z = wy - 16.0f;

  // Check if on left or right arched wooden bridge (bw = 3.0, deck length = 2.54)
  for (const auto& b : BRIDGES) {
    if (wx >= b.xMin - 0.1f && wx <= b.xMax + 0.1f) {
      float absZ = std::fabs(z);
      if (absZ <= 1.27f) {
        float t = z / 2.54f;
        float archLift = (1.0f - 4.0f * t * t) * 0.17f;
        return 0.21f + std::max(0.0f, archLift);
      }
      if (absZ <= 1.65f) {
        float blend = (1.65f - absZ) / (1.65f - 1.27f);
        return 0.048f + blend * (0.21f - 0.048f);
      }
    }
  }

  // Cobblestone lane strips & cross plaza
  bool onLane = (std::fabs(std::fabs(x) - 5.0f) <= 1.06f && std::fabs(z) >= 1.05f && std::fabs(z) <= 10.05f);
  bool onPlaza = (std::fabs(x) <= 5.65f && std::fabs(std::fabs(z) - 9.0f) <= 1.04f);
  if (onLane || onPlaza) return 0.048f;

  return 0.042f;
}

inline const std::array<const char*, 14> ALL_MODEL_IDS = {
    "tower_king",
    "tower_princess",
    "campus_tesla",
    "disco_zombie",
    "pe_juggernaut",
    "archery_senior",
    "roller_charger",
    "wild_dog",
    "weak_wild_dog",
    "club_drone",
    "hidden_spikes",
    "emp_pulse",
    "buyi_kennel",
    "buyi_wild_dog",
};

inline const std::array<const char*, 10> ALL_CARD_IDS = {
    "wild_dog",
    "disco_zombie",
    "hidden_spikes",
    "roller_charger",
    "club_drone",
    "pe_juggernaut",
    "archery_senior",
    "emp_pulse",
    "campus_tesla",
    "buyi_kennel",
};

inline const std::array<const char*, 8> DEFAULT_DECK_IDS = {
    "wild_dog",
    "hidden_spikes",
    "roller_charger",
    "club_drone",
    "archery_senior",
    "emp_pulse",
    "pe_juggernaut",
    "disco_zombie",
};

enum class CardKind { Unit, Building, Trap, Spell };
enum class CardRarity { Common, Rare, Epic, Legendary };

struct CardDef {
  const char* id;
  const char* name;
  const char* miniTag;
  int cost;
  CardKind kind;
  CardRarity rarity;
  uint32_t accentHex;
  const char* summary;
  const char* counterTip;
  // Core stats for Deck/Encyclopedia display & deploy preview range
  int hp;
  int damage;
  float attackInterval;
  float range;
  float moveSpeed;
  float radius;
  float previewRadius;
  const char* targetLabel;
  const char* extraLine;
};

inline const std::vector<CardDef>& allCards() {
  static const std::vector<CardDef> kCards = {
      {
          "wild_dog", "野狗", "乱咬", 2, CardKind::Unit, CardRarity::Common, 0xf59e0b,
          "2费高速地面单位，低血量但攻速极快，见人就乱咬一通。",
          "适合低费切后排、补刀与拉扯；惧怕高伤范围伤害和电击塔。",
          260, 58, 0.55f, 0.9f, 2.5f, 0.42f, 0.9f, "仅地面单位", "DPS 105 · 高机动近战"
      },
      {
          "disco_zombie", "舞王僵尸", "召3狗", 6, CardKind::Unit, CardRarity::Legendary, 0x10b981,
          "6费召唤核心：双手举起足球跳舞，落地即召唤3只削弱版野狗并周期续召！",
          "召唤海压制力极强，可丢电磁脉冲弹清场+打断，或用远程定点收割。",
          920, 105, 1.2f, 3.8f, 1.25f, 0.62f, 3.8f, "地面与空中", "每8.5s召唤3只削弱野狗"
      },
      {
          "hidden_spikes", "隐形地刺", "真隐形", 2, CardKind::Trap, CardRarity::Rare, 0x06b6d4,
          "2费真隐形陷阱：对手完全看不见！踩中后弹出尖刺造成范围伤害与减速。",
          "【特殊克制】双倍暴击并打断正在冲锋的单位！怕社团侦察机反隐与电磁盲扫。",
          0, 150, 0.9f, 1.6f, 0.0f, 1.6f, 1.6f, "地面陷阱(2次)", "破冲锋300伤 · 减速45% · 28s"
      },
      {
          "roller_charger", "轮滑冲锋手", "冲锋", 3, CardKind::Unit, CardRarity::Epic, 0xec4899,
          "3费校园突击手：连续滑行2秒后进入冲锋状态，撞击造成双倍伤害！",
          "高速破塔利器，但冲锋遇到【隐形地刺】会被直接断冲并吃2倍伤害。",
          620, 115, 1.1f, 1.0f, 1.9f, 0.5f, 1.0f, "仅地面单位", "冲锋230伤 · 1.74×移速"
      },
      {
          "club_drone", "社团侦察机", "反隐", 3, CardKind::Unit, CardRarity::Rare, 0x38bdf8,
          "3费空中反隐单位：飞越河道无视地刺，雷达自动照出并摧毁敌方隐形地刺！",
          "【特殊克制】专治隐形地刺；本身属于机械单位，惧怕电磁脉冲与对空射手。",
          430, 62, 1.0f, 3.6f, 2.0f, 0.48f, 4.5f, "地面与空中", "空中机械 · 反隐半径4.5"
      },
      {
          "pe_juggernaut", "体院重装生", "拆塔", 5, CardKind::Unit, CardRarity::Epic, 0xf97316,
          "5费高血肉盾：只盯着防御塔与建筑推进，为后排射手和舞王僵尸扛伤害。",
          "经典推进前排；怕野狗/舞王犬海围咬与电击岗亭拉扯。",
          1950, 145, 1.4f, 1.1f, 1.15f, 0.68f, 1.1f, "仅建筑 / 防御塔", "高血推进前排肉盾"
      },
      {
          "archery_senior", "弓道社学姐", "防空", 3, CardKind::Unit, CardRarity::Common, 0xa855f7,
          "3费远程主力：超远射程且陆空兼顾，点杀无人机和清野狗的核心输出。",
          "躲在肉盾后面输出极高；自身偏脆，怕近身野狗和冲锋贴脸。",
          360, 88, 0.95f, 5.2f, 1.65f, 0.45f, 5.2f, "地面与空中", "DPS 93 · 5.2超远射程"
      },
      {
          "emp_pulse", "电磁脉冲弹", "盲排雷", 4, CardKind::Spell, CardRarity::Epic, 0x6366f1,
          "4费全图法术：范围轰炸+眩晕，【特殊克制】对机械/建筑1.6倍伤害并长晕！",
          "即使看不见敌方隐形地刺，也可预判丢在桥头直接“盲扫排雷”！",
          0, 210, 0.55f, 3.2f, 0.0f, 3.2f, 3.2f, "全图法术", "对塔85 · 机械336伤/晕1.2s"
      },
      {
          "campus_tesla", "校园电击岗亭", "电击塔", 4, CardKind::Building, CardRarity::Rare, 0x14b8a6,
          "4费电磁防御建筑：吸引体院重装生走位，对机械单位造成1.35倍电击伤害。",
          "中场拉扯核心，32秒寿命会随时间掉血；怕敌方电磁脉冲弹针对。",
          960, 92, 0.95f, 5.6f, 0.0f, 0.85f, 5.6f, "地面与空中", "存在32s · 对机械1.35×"
      },
      {
          "buyi_kennel", "布依狗窝", "召冲锋狗", 3, CardKind::Building, CardRarity::Rare, 0x2563eb,
          "3费民俗召唤建筑：落地即出并周期派出只拆建筑的【布依野狗】，过河进入敌方半场触发冲刺！",
          "既能中场拉扯拆塔单位，又能持续磨血；惧怕电磁脉冲弹与桥头隐形地刺。",
          640, 0, 5.8f, 0.0f, 0.0f, 0.85f, 1.2f, "建筑召唤", "存在28s · 每5.8s出布依野狗"
      },
  };
  return kCards;
}

inline const CardDef* findCard(std::string_view id) {
  for (const auto& c : allCards()) {
    if (id == c.id) return &c;
  }
  return nullptr;
}

inline float round2(float v) {
  return static_cast<float>(std::round(static_cast<double>(v) * 100.0) / 100.0);
}

struct TowerStaticTemplate {
  const char* name;
  float maxHp;
  float radius;
  float range;
};

inline TowerStaticTemplate findTowerTemplate(std::string_view role) {
  if (role == "king") return {"国王塔", 3400.0f, 1.55f, 7.2f};
  if (role == "princess_left" || role == "princess_right") return {"公主塔", 1850.0f, 1.2f, 7.5f};
  return {"防御塔", 1850.0f, 1.2f, 7.5f};
}

struct UnitStaticStats {
  const char* kind;
  const char* name;
  const char* layer;
  float hp;
  float radius;
  float deployTime;
  float detectRadius;
  std::vector<std::string> tags;
};

inline const UnitStaticStats* findUnitStaticStats(std::string_view kind) {
  static const std::vector<UnitStaticStats> kStats = {
      {"wild_dog", "野狗", "ground", 260.0f, 0.42f, 0.7f, 0.0f, {"ground"}},
      {"weak_wild_dog", "削弱野狗", "ground", 115.0f, 0.34f, 0.25f, 0.0f, {"ground"}},
      {"buyi_wild_dog", "布依野狗", "ground", 200.0f, 0.42f, 0.25f, 0.0f, {"ground", "charger"}},
      {"disco_zombie", "舞王僵尸", "ground", 920.0f, 0.62f, 1.0f, 0.0f, {"ground", "summoner"}},
      {"roller_charger", "轮滑冲锋手", "ground", 620.0f, 0.5f, 0.9f, 0.0f, {"ground", "charger"}},
      {"club_drone", "社团侦察机", "air", 430.0f, 0.48f, 0.9f, 4.5f, {"air", "detector", "mech"}},
      {"pe_juggernaut", "体院重装生", "ground", 1950.0f, 0.68f, 1.0f, 0.0f, {"ground"}},
      {"archery_senior", "弓道社学姐", "ground", 360.0f, 0.45f, 0.9f, 0.0f, {"ground"}},
      {"campus_tesla", "校园电击岗亭", "building", 960.0f, 0.85f, 1.0f, 0.0f, {"building", "emp", "mech"}},
      {"buyi_kennel", "布依狗窝", "building", 640.0f, 0.85f, 1.0f, 0.0f, {"building", "summoner"}},
  };
  for (const auto& s : kStats) {
    if (kind == s.kind) return &s;
  }
  return nullptr;
}

struct EncyclopediaEntry {
  std::string id;
  std::string title;
  std::string subtitle;
  std::string artRelPath;
  uint32_t accentHex;
  std::string statsLine;
  std::string desc;
  std::string tip;
};

inline const std::vector<EncyclopediaEntry>& allEncyclopediaEntries() {
  static const std::vector<EncyclopediaEntry> kEntries = [] {
    std::vector<EncyclopediaEntry> list;
    for (const auto& c : allCards()) {
      EncyclopediaEntry e;
      e.id = c.id;
      e.title = std::string(c.name) + " · " + std::to_string(c.cost) + " 圣水";
      e.subtitle = c.miniTag;
      e.artRelPath = std::string("art/cards/") + c.id + ".png";
      e.accentHex = c.accentHex;
      if (c.kind == CardKind::Spell) {
        e.statsLine = "伤害 " + std::to_string(c.damage) + " · 半径 3.2 · " + c.extraLine;
      } else if (c.kind == CardKind::Trap) {
        e.statsLine = "伤害 " + std::to_string(c.damage) + " · 半径 1.6 · " + c.extraLine;
      } else if (c.damage > 0) {
        e.statsLine = "HP " + std::to_string(c.hp) + " · 攻 " + std::to_string(c.damage) +
                      " · 射程 " + std::to_string(c.range).substr(0, 3) + " · " + c.extraLine;
      } else {
        e.statsLine = "HP " + std::to_string(c.hp) + " · " + c.extraLine;
      }
      e.desc = c.summary;
      e.tip = c.counterTip;
      list.push_back(std::move(e));
    }
    list.push_back({
        "weak_wild_dog", "削弱野狗（召唤物）", "舞王召唤", "art/sprites/weak_wild_dog.png", 0x34d399,
        "HP 115 · 攻 34 · 攻速 0.6s · 移速 2.4 · 仅地面",
        "由【舞王僵尸】落地立即召唤 3 只，存活期间每 8.5 秒再召唤 3 只。",
        "适合形成犬海压制与消耗防御塔火力。"
    });
    list.push_back({
        "buyi_wild_dog", "布依野狗（召唤物）", "过河冲刺", "art/sprites/buyi_wild_dog.png", 0x2563eb,
        "HP 200 · 攻 52 (冲锋 78) · 移速 2.15 (1.6×) · 仅建筑",
        "由【布依狗窝】每隔 5.8 秒派出 1 只；只攻击建筑与防御塔，越过河道立即冲刺。",
        "过河冲刺时会被桥头【隐形地刺】直接破冲锋并吃双倍伤害。"
    });
    list.push_back({
        "tower_princess", "公主塔（左右副塔）", "防线副塔", "art/sprites/tower_princess_blue.png", 0x38bdf8,
        "HP 1850 · 攻 78 · 攻速 0.85s · 射程 7.5",
        "兵种必先摧毁该分路【公主塔】后，才会推进攻击【国王塔】；推掉后可解锁敌方半场压境部署区。",
        "每摧毁 1 座公主塔获得 1 枚皇冠。"
    });
    list.push_back({
        "tower_king", "国王塔（核心主塔）", "3冠主塔", "art/sprites/tower_king_blue.png", 0xfacc15,
        "HP 3400 · 攻 98 · 攻速 1.0s · 射程 7.2",
        "开局处于休眠状态，受到伤害或任一己方【公主塔】被推掉后立即苏醒反击。",
        "摧毁敌方国王塔立即以 3 皇冠直接完胜！"
    });
    return list;
  }();
  return kEntries;
}

struct TowerSnapshot {
  std::string id;
  int owner = 0;
  std::string role;  // king, princess_left, princess_right
  std::string name;
  float x = 0.0f;
  float y = 0.0f;
  float hp = 0.0f;
  float maxHp = 1.0f;
  float radius = 1.2f;
  float range = 7.5f;
  bool awake = true;
  bool destroyed = false;
  float attackAnim = 0.0f;
  bool hasTarget = false;
  float targetX = 0.0f;
  float targetY = 0.0f;
};

struct UnitSnapshot {
  std::string id;
  int owner = 0;
  std::string kind;
  std::string name;
  std::string layer;  // ground, air, building
  float x = 0.0f;
  float y = 0.0f;
  float hp = 0.0f;
  float maxHp = 1.0f;
  float radius = 0.45f;
  float facing = 0.0f;
  bool charging = false;
  float chargeProgress = 0.0f;
  float attackAnim = 0.0f;
  float bitePhase = 0.0f;
  float dancePhase = 0.0f;
  float slowTimer = 0.0f;
  float stunTimer = 0.0f;
  float deployTimer = 0.0f;
  float maxDeployTime = 1.0f;
  float summonTimer = 0.0f;
  std::vector<std::string> tags;
  float detectRadius = 0.0f;
};

struct TrapSnapshot {
  std::string id;
  int owner = 0;
  std::string cardId;
  float x = 0.0f;
  float y = 0.0f;
  bool revealed = false;
  int charges = 0;
  int maxCharges = 2;
  float armTimer = 0.0f;
  float lifeTimer = 0.0f;
  float maxLife = 28.0f;
  float triggerRadius = 1.6f;
  float damageRadius = 1.9f;
  float triggeredFlash = 0.0f;
};

struct ProjectileSnapshot {
  std::string id;
  int owner = 0;
  std::string style;  // arrow, soccer, tower_shot, emp_bolt, emp_pulse
  float x = 0.0f;
  float y = 0.0f;
  float targetX = 0.0f;
  float targetY = 0.0f;
  float progress = 0.0f;
  float radius = 0.0f;
};

struct VfxEvent {
  std::string id;
  std::string kind;
  float x = 0.0f;
  float y = 0.0f;
  float radius = 0.0f;
  std::string text;
  std::string color;
  float ttl = 0.0f;
  float maxTtl = 1.0f;
};

struct DeployPreviewState {
  bool active = false;
  std::string cardId;
  float worldX = 9.0f;
  float worldY = 20.0f;
};

struct GameStateSnapshot {
  int tick = 0;
  float timeRemaining = 180.0f;
  float elapsed = 0.0f;
  std::string phase = "playing";  // playing, overtime, ended
  bool doubleElixir = false;
  bool infiniteElixir = false;
  int mySide = 0;
  float elixir = 5.0f;
  float maxElixir = 10.0f;
  std::vector<std::string> hand;
  std::string nextCard;
  int crowns[2] = {0, 0};
  std::string winner;  // "", "0", "1", "draw"
  std::string winReason;
  std::vector<TowerSnapshot> towers;
  std::vector<UnitSnapshot> units;
  std::vector<TrapSnapshot> traps;
  std::vector<ProjectileSnapshot> projectiles;
  std::vector<VfxEvent> vfx;
};

struct ReplaySummary {
  std::string id;
  std::string mode;           // "bot" or "pvp"
  std::string botDifficulty;  // "easy" | "normal" | "hard" | ""
  std::string startedAt;
  std::string endedAt;
  int durationTicks = 0;
  std::string winner;         // "0", "1", "draw"
  std::string winReason;
  int crowns[2] = {0, 0};
  std::vector<std::string> deck0;
  std::vector<std::string> deck1;
  int actionCount = 0;
};

inline std::vector<ReplaySummary> parseReplayList(const json::Value& root) {
  std::vector<ReplaySummary> out;
  const json::Value* arrVal = root.isObject() ? root.get("replays") : &root;
  if (!arrVal || !arrVal->isArray()) return out;
  for (const auto& rv : arrVal->asArray()) {
    if (!rv.isObject()) continue;
    ReplaySummary r;
    r.id = rv["id"].asString();
    r.mode = rv["mode"].asStringOr("bot");
    r.botDifficulty = rv["botDifficulty"].asString();
    r.startedAt = rv["startedAt"].asString();
    r.endedAt = rv["endedAt"].asString();
    r.durationTicks = rv["durationTicks"].asInt(0);
    if (const auto* w = rv.get("winner")) {
      if (w->isString()) r.winner = w->asString();
      else if (w->isNumber()) r.winner = std::to_string(w->asInt(0));
    }
    r.winReason = rv["winReason"].asString();
    const auto& cr = rv["crowns"].asArray();
    if (cr.size() >= 2) {
      r.crowns[0] = cr[0].asInt(0);
      r.crowns[1] = cr[1].asInt(0);
    }
    for (const auto& c : rv["deck0"].asArray()) r.deck0.push_back(c.asString());
    for (const auto& c : rv["deck1"].asArray()) r.deck1.push_back(c.asString());
    r.actionCount = rv["actionCount"].asInt(0);
    out.push_back(std::move(r));
  }
  return out;
}

struct DeployCheckResult {
  bool ok = false;
  std::string reason;
};

inline DeployCheckResult isValidDeployPosition(
    int side,
    float x,
    float y,
    const CardDef& card,
    const std::vector<TowerSnapshot>& towers,
    const std::vector<UnitSnapshot>* units = nullptr,
    const std::vector<TrapSnapshot>* traps = nullptr) {
  if (!std::isfinite(x) || !std::isfinite(y)) {
    return {false, "无效落点坐标"};
  }
  constexpr float margin = 0.7f;
  if (x < margin || x > ARENA_WIDTH - margin || y < 1.0f || y > ARENA_HEIGHT - 1.0f) {
    return {false, "超出竞技场边界"};
  }
  if (card.kind == CardKind::Spell) {
    return {true, ""};
  }
  if (y >= RIVER_MIN_Y - 0.15f && y <= RIVER_MAX_Y + 0.15f) {
    return {false, "不能直接部署在河道上"};
  }

  int enemySide = (side == 0) ? 1 : 0;
  bool leftDestroyed = false;
  bool rightDestroyed = false;
  for (const auto& t : towers) {
    if (t.owner == enemySide && t.destroyed && t.role != "king") {
      if (t.x < ARENA_WIDTH * 0.5f) leftDestroyed = true;
      if (t.x > ARENA_WIDTH * 0.5f) rightDestroyed = true;
    }
  }

  bool inValidZone = false;
  if (side == 0) {
    if (y >= RIVER_MAX_Y + 0.2f) {
      inValidZone = true;
    } else if (y >= 9.0f && y <= RIVER_MIN_Y - 0.2f) {
      if ((leftDestroyed && x <= ARENA_WIDTH * 0.5f) || (rightDestroyed && x >= ARENA_WIDTH * 0.5f)) {
        inValidZone = true;
      }
    }
  } else {
    if (y <= RIVER_MIN_Y - 0.2f) {
      inValidZone = true;
    } else if (y >= RIVER_MAX_Y + 0.2f && y <= 23.0f) {
      if ((leftDestroyed && x <= ARENA_WIDTH * 0.5f) || (rightDestroyed && x >= ARENA_WIDTH * 0.5f)) {
        inValidZone = true;
      }
    }
  }
  if (!inValidZone) {
    return {false, "只能部署在己方半场（推掉副塔后可压境）"};
  }

  // 1:1 parity with shared/constants.ts:195-225 — static building/trap overlap rules
  if (card.kind == CardKind::Building || card.kind == CardKind::Trap) {
    float itemRadius = (card.kind == CardKind::Building) ? card.radius : 0.65f;
    for (const auto& t : towers) {
      if (t.destroyed) continue;
      float towerRadius = (t.radius > 0.0f) ? t.radius : (t.role == "king" ? 1.55f : 1.2f);
      if (std::hypot(x - t.x, y - t.y) < towerRadius + itemRadius * 0.85f) {
        return {false, "不能与防御塔重叠部署"};
      }
    }

    if (card.kind == CardKind::Building && units != nullptr) {
      float buildingRadius = card.radius;
      for (const auto& u : *units) {
        if (u.layer != "building" || u.hp <= 0.0f) continue;
        if (std::hypot(x - u.x, y - u.y) < u.radius + buildingRadius - 0.05f) {
          return {false, "不能与其他建筑重叠部署"};
        }
      }
    }

    // Only check friendly traps so unrevealed enemy traps can never be probed
    if (card.kind == CardKind::Trap && traps != nullptr) {
      for (const auto& tr : *traps) {
        if (tr.owner != side || tr.charges <= 0) continue;
        if (std::hypot(x - tr.x, y - tr.y) < 1.2f) {
          return {false, "不能在己方陷阱上重复叠加部署"};
        }
      }
    }
  }

  return {true, ""};
}

inline GameStateSnapshot makeLobbyShowcaseSnapshot() {
  GameStateSnapshot snap;
  snap.mySide = 0;
  snap.elixir = 5.0f;
  snap.maxElixir = 10.0f;
  snap.timeRemaining = 180.0f;
  snap.hand = {"wild_dog", "archery_senior", "roller_charger", "emp_pulse"};
  snap.nextCard = "disco_zombie";
  snap.towers = {
      {"t0_king", 0, "king", "国王塔", 9.0f, 28.4f, 3400.0f, 3400.0f, 1.55f, 7.2f, false, false, 0.0f, false, 0, 0},
      {"t0_pl", 0, "princess_left", "公主塔", 4.0f, 25.0f, 1850.0f, 1850.0f, 1.2f, 7.5f, true, false, 0.0f, false, 0, 0},
      {"t0_pr", 0, "princess_right", "公主塔", 14.0f, 25.0f, 1850.0f, 1850.0f, 1.2f, 7.5f, true, false, 0.0f, false, 0, 0},
      {"t1_king", 1, "king", "国王塔", 9.0f, 3.6f, 3400.0f, 3400.0f, 1.55f, 7.2f, false, false, 0.0f, false, 0, 0},
      {"t1_pl", 1, "princess_left", "公主塔", 14.0f, 7.0f, 1850.0f, 1850.0f, 1.2f, 7.5f, true, false, 0.0f, false, 0, 0},
      {"t1_pr", 1, "princess_right", "公主塔", 4.0f, 7.0f, 1850.0f, 1850.0f, 1.2f, 7.5f, true, false, 0.0f, false, 0, 0},
  };
  return snap;
}

struct GameStateDelta {
  int baseTick = 0;
  int tick = 0;
  float elapsed = 0.0f;
  float timeRemaining = 0.0f;

  std::optional<std::string> phase;
  std::optional<bool> doubleElixir;
  std::optional<bool> infiniteElixir;
  std::optional<float> elixir;
  std::optional<std::vector<std::string>> hand;
  std::optional<std::string> nextCard;
  std::optional<std::array<int, 2>> crowns;
  bool hasWinner = false;
  std::string winner;
  std::optional<std::string> winReason;

  std::optional<std::vector<TowerSnapshot>> towers;
  std::optional<std::vector<UnitSnapshot>> units;
  std::vector<std::string> removedUnitIds;
  std::optional<std::vector<TrapSnapshot>> traps;
  std::vector<std::string> removedTrapIds;
  std::optional<std::vector<ProjectileSnapshot>> projectiles;
  std::vector<std::string> removedProjectileIds;
  std::optional<std::vector<VfxEvent>> vfx;
  bool vfxReplace = false;
};

inline TowerSnapshot hydrateTower(const json::Value& tv) {
  TowerSnapshot t;
  t.id = tv["id"].asString();
  t.owner = tv["owner"].asInt(0);
  t.role = tv["role"].asString();
  auto tpl = findTowerTemplate(t.role);
  t.name = tv.has("name") && tv["name"].isString() ? tv["name"].asString() : std::string(tpl.name);
  t.x = tv["x"].asFloat();
  t.y = tv["y"].asFloat();
  t.hp = tv["hp"].asFloat();
  t.maxHp = std::max(1.0f, tv.has("maxHp") && tv["maxHp"].isNumber() ? tv["maxHp"].asFloat(tpl.maxHp) : tpl.maxHp);
  t.radius = tv.has("radius") && tv["radius"].isNumber() ? tv["radius"].asFloat(tpl.radius) : tpl.radius;
  t.range = tv.has("range") && tv["range"].isNumber() ? tv["range"].asFloat(tpl.range) : tpl.range;
  // Protocol v2 omits false/0 dynamic fields, so awake defaults to false
  t.awake = tv["awake"].asBool(false);
  t.destroyed = tv["destroyed"].asBool(false);
  t.attackAnim = tv["attackAnim"].asFloat(0.0f);
  if (tv.has("targetX") && tv.has("targetY") && !tv["targetX"].isNull() && !tv["targetY"].isNull()) {
    t.hasTarget = true;
    t.targetX = tv["targetX"].asFloat();
    t.targetY = tv["targetY"].asFloat();
  }
  return t;
}

inline UnitSnapshot hydrateUnit(const json::Value& uv) {
  UnitSnapshot u;
  u.id = uv["id"].asString();
  u.owner = uv["owner"].asInt(0);
  u.kind = uv["kind"].asString();
  const UnitStaticStats* stats = findUnitStaticStats(u.kind);
  u.name = uv.has("name") && uv["name"].isString()
               ? uv["name"].asString()
               : (stats ? std::string(stats->name) : u.kind);
  u.layer = uv.has("layer") && uv["layer"].isString()
                ? uv["layer"].asString()
                : (stats ? std::string(stats->layer) : std::string("ground"));
  u.x = uv["x"].asFloat();
  u.y = uv["y"].asFloat();
  u.hp = uv["hp"].asFloat();
  float fallbackHp = stats ? stats->hp : u.hp;
  u.maxHp = std::max(1.0f, uv.has("maxHp") && uv["maxHp"].isNumber() ? uv["maxHp"].asFloat(fallbackHp) : fallbackHp);
  float fallbackRadius = stats ? stats->radius : 0.45f;
  u.radius = uv.has("radius") && uv["radius"].isNumber() ? uv["radius"].asFloat(fallbackRadius) : fallbackRadius;
  u.facing = uv["facing"].asFloat(0.0f);
  u.charging = uv["charging"].asBool(false);
  u.chargeProgress = uv["chargeProgress"].asFloat(0.0f);
  u.attackAnim = uv["attackAnim"].asFloat(0.0f);
  u.bitePhase = uv["bitePhase"].asFloat(0.0f);
  u.dancePhase = uv["dancePhase"].asFloat(0.0f);
  u.slowTimer = uv["slowTimer"].asFloat(0.0f);
  u.stunTimer = uv["stunTimer"].asFloat(0.0f);
  u.deployTimer = uv["deployTimer"].asFloat(0.0f);
  float fallbackMaxDeploy = std::max(0.1f, stats ? stats->deployTime : 0.5f);
  u.maxDeployTime = std::max(
      0.1f,
      uv.has("maxDeployTime") && uv["maxDeployTime"].isNumber()
          ? uv["maxDeployTime"].asFloat(fallbackMaxDeploy)
          : fallbackMaxDeploy);
  u.summonTimer = uv["summonTimer"].asFloat(0.0f);
  if (uv.has("tags") && uv["tags"].isArray()) {
    for (const auto& tg : uv["tags"].asArray()) {
      u.tags.push_back(tg.asString());
    }
  } else if (stats) {
    u.tags = stats->tags;
  }
  if (uv.has("detectRadius") && uv["detectRadius"].isNumber()) {
    u.detectRadius = uv["detectRadius"].asFloat(0.0f);
  } else {
    u.detectRadius = stats ? stats->detectRadius : 0.0f;
  }
  return u;
}

inline TrapSnapshot hydrateTrap(const json::Value& trv) {
  TrapSnapshot tr;
  tr.id = trv["id"].asString();
  tr.owner = trv["owner"].asInt(0);
  tr.cardId = trv.has("cardId") && trv["cardId"].isString() ? trv["cardId"].asString() : std::string("hidden_spikes");
  tr.x = trv["x"].asFloat();
  tr.y = trv["y"].asFloat();
  tr.revealed = trv["revealed"].asBool(false);
  tr.charges = trv["charges"].asInt(0);
  tr.maxCharges = trv.has("maxCharges") && trv["maxCharges"].isNumber() ? trv["maxCharges"].asInt(2) : 2;
  tr.armTimer = trv["armTimer"].asFloat(0.0f);
  tr.lifeTimer = trv["lifeTimer"].asFloat(0.0f);
  tr.maxLife = trv.has("maxLife") && trv["maxLife"].isNumber() ? trv["maxLife"].asFloat(28.0f) : 28.0f;
  tr.triggerRadius = trv.has("triggerRadius") && trv["triggerRadius"].isNumber() ? trv["triggerRadius"].asFloat(1.6f) : 1.6f;
  tr.damageRadius = trv.has("damageRadius") && trv["damageRadius"].isNumber() ? trv["damageRadius"].asFloat(1.9f) : 1.9f;
  tr.triggeredFlash = trv["triggeredFlash"].asFloat(0.0f);
  return tr;
}

inline ProjectileSnapshot hydrateProjectile(const json::Value& pv) {
  ProjectileSnapshot p;
  p.id = pv["id"].asString();
  p.owner = pv["owner"].asInt(0);
  p.style = pv["style"].asStringOr("arrow");
  p.x = pv["x"].asFloat();
  p.y = pv["y"].asFloat();
  p.targetX = pv["targetX"].asFloat();
  p.targetY = pv["targetY"].asFloat();
  p.progress = pv["progress"].asFloat(0.0f);
  if (pv.has("radius") && pv["radius"].isNumber()) {
    p.radius = pv["radius"].asFloat(0.0f);
  } else {
    p.radius = (p.style == "emp_pulse") ? 3.2f : 0.0f;
  }
  return p;
}

inline VfxEvent parseVfxEvent(const json::Value& vv) {
  VfxEvent e;
  e.id = vv["id"].asString();
  e.kind = vv["kind"].asString();
  e.x = vv["x"].asFloat();
  e.y = vv["y"].asFloat();
  e.radius = vv["radius"].asFloat(0.0f);
  e.text = vv["text"].asString();
  e.color = vv["color"].asString();
  e.ttl = vv["ttl"].asFloat(0.0f);
  e.maxTtl = std::max(0.05f, vv["maxTtl"].asFloat(1.0f));
  return e;
}

inline void decayLocalVfx(GameStateSnapshot& snap, float dt) {
  if (dt <= 0.0f || snap.vfx.empty()) return;
  std::vector<VfxEvent> kept;
  kept.reserve(snap.vfx.size());
  for (auto& v : snap.vfx) {
    float nextTtl = round2(v.ttl - dt);
    if (nextTtl > 0.0f) {
      v.ttl = nextTtl;
      kept.push_back(std::move(v));
    }
  }
  snap.vfx = std::move(kept);
}

inline void mergeOneShotVfxInto(GameStateSnapshot& nextSnap, const GameStateSnapshot& prevSnap) {
  float dt = std::max(0.0f, round2(nextSnap.elapsed - prevSnap.elapsed));
  std::unordered_set<std::string> seen;
  std::vector<VfxEvent> merged;
  merged.reserve(prevSnap.vfx.size() + nextSnap.vfx.size());
  for (const auto& pv : prevSnap.vfx) {
    float nextTtl = (dt > 0.0f) ? round2(pv.ttl - dt) : pv.ttl;
    if (nextTtl > 0.0f && seen.insert(pv.id).second) {
      VfxEvent copy = pv;
      copy.ttl = nextTtl;
      merged.push_back(std::move(copy));
    }
  }
  for (const auto& nv : nextSnap.vfx) {
    if (seen.insert(nv.id).second) {
      merged.push_back(nv);
    }
  }
  nextSnap.vfx = std::move(merged);
}

inline GameStateSnapshot hydrateSnapshot(
    const json::Value& v,
    const GameStateSnapshot* prev = nullptr,
    bool* outOneShotVfx = nullptr) {
  GameStateSnapshot s;
  s.tick = v["tick"].asInt(0);
  s.timeRemaining = v["timeRemaining"].asFloat(180.0f);
  s.elapsed = v["elapsed"].asFloat(0.0f);
  s.phase = v["phase"].asStringOr("playing");
  s.doubleElixir = v["doubleElixir"].asBool(false);
  s.infiniteElixir = v["infiniteElixir"].asBool(false);
  s.mySide = v["mySide"].asInt(0);
  s.elixir = v["elixir"].asFloat(5.0f);
  s.maxElixir = v.has("maxElixir") && v["maxElixir"].isNumber() ? v["maxElixir"].asFloat(MAX_ELIXIR) : MAX_ELIXIR;
  for (const auto& h : v["hand"].asArray()) {
    s.hand.push_back(h.asString());
  }
  s.nextCard = v["nextCard"].asString();
  const auto& cr = v["crowns"].asArray();
  if (cr.size() >= 2) {
    s.crowns[0] = cr[0].asInt(0);
    s.crowns[1] = cr[1].asInt(0);
  }
  if (const auto* w = v.get("winner")) {
    if (w->isString()) s.winner = w->asString();
    else if (w->isNumber()) s.winner = std::to_string(w->asInt(0));
  }
  s.winReason = v["winReason"].asString();

  for (const auto& tv : v["towers"].asArray()) s.towers.push_back(hydrateTower(tv));
  for (const auto& uv : v["units"].asArray()) s.units.push_back(hydrateUnit(uv));
  for (const auto& trv : v["traps"].asArray()) s.traps.push_back(hydrateTrap(trv));
  for (const auto& pv : v["projectiles"].asArray()) s.projectiles.push_back(hydrateProjectile(pv));
  for (const auto& vv : v["vfx"].asArray()) s.vfx.push_back(parseVfxEvent(vv));

  bool oneShot = v["oneShotVfx"].asBool(false);
  if (outOneShotVfx) *outOneShotVfx = oneShot;
  if (oneShot && prev != nullptr && !prev->vfx.empty()) {
    mergeOneShotVfxInto(s, *prev);
  }
  return s;
}

inline GameStateSnapshot parseSnapshot(const json::Value& v) {
  return hydrateSnapshot(v, nullptr, nullptr);
}

inline GameStateDelta parseStateDelta(const json::Value& v) {
  GameStateDelta d;
  d.baseTick = v["baseTick"].asInt(-1);
  d.tick = v["tick"].asInt(0);
  d.elapsed = v["elapsed"].asFloat(0.0f);
  d.timeRemaining = v["timeRemaining"].asFloat(0.0f);

  if (v.has("phase") && v["phase"].isString()) d.phase = v["phase"].asString();
  if (v.has("doubleElixir") && v["doubleElixir"].isBool()) d.doubleElixir = v["doubleElixir"].asBool();
  if (v.has("infiniteElixir") && v["infiniteElixir"].isBool()) d.infiniteElixir = v["infiniteElixir"].asBool();
  if (v.has("elixir") && v["elixir"].isNumber()) d.elixir = v["elixir"].asFloat();
  if (v.has("hand") && v["hand"].isArray()) {
    std::vector<std::string> h;
    for (const auto& item : v["hand"].asArray()) h.push_back(item.asString());
    d.hand = std::move(h);
  }
  if (v.has("nextCard") && v["nextCard"].isString()) d.nextCard = v["nextCard"].asString();
  if (v.has("crowns") && v["crowns"].isArray()) {
    const auto& cr = v["crowns"].asArray();
    if (cr.size() >= 2) d.crowns = std::array<int, 2>{cr[0].asInt(0), cr[1].asInt(0)};
  }
  if (const auto* w = v.get("winner")) {
    d.hasWinner = true;
    if (w->isString()) d.winner = w->asString();
    else if (w->isNumber()) d.winner = std::to_string(w->asInt(0));
    else d.winner.clear();
  }
  if (v.has("winReason") && v["winReason"].isString()) d.winReason = v["winReason"].asString();

  if (v.has("towers") && v["towers"].isArray()) {
    std::vector<TowerSnapshot> list;
    for (const auto& tv : v["towers"].asArray()) list.push_back(hydrateTower(tv));
    d.towers = std::move(list);
  }
  if (v.has("units") && v["units"].isArray()) {
    std::vector<UnitSnapshot> list;
    for (const auto& uv : v["units"].asArray()) list.push_back(hydrateUnit(uv));
    d.units = std::move(list);
  }
  if (v.has("removedUnitIds") && v["removedUnitIds"].isArray()) {
    for (const auto& id : v["removedUnitIds"].asArray()) d.removedUnitIds.push_back(id.asString());
  }
  if (v.has("traps") && v["traps"].isArray()) {
    std::vector<TrapSnapshot> list;
    for (const auto& trv : v["traps"].asArray()) list.push_back(hydrateTrap(trv));
    d.traps = std::move(list);
  }
  if (v.has("removedTrapIds") && v["removedTrapIds"].isArray()) {
    for (const auto& id : v["removedTrapIds"].asArray()) d.removedTrapIds.push_back(id.asString());
  }
  if (v.has("projectiles") && v["projectiles"].isArray()) {
    std::vector<ProjectileSnapshot> list;
    for (const auto& pv : v["projectiles"].asArray()) list.push_back(hydrateProjectile(pv));
    d.projectiles = std::move(list);
  }
  if (v.has("removedProjectileIds") && v["removedProjectileIds"].isArray()) {
    for (const auto& id : v["removedProjectileIds"].asArray()) d.removedProjectileIds.push_back(id.asString());
  }
  if (v.has("vfx") && v["vfx"].isArray()) {
    std::vector<VfxEvent> list;
    for (const auto& vv : v["vfx"].asArray()) list.push_back(parseVfxEvent(vv));
    d.vfx = std::move(list);
  }
  d.vfxReplace = v["vfxReplace"].asBool(false);
  return d;
}

template <typename T>
inline std::vector<T> mergeEntitiesById(
    const std::vector<T>& prev,
    const std::vector<std::string>& removedIds,
    const std::optional<std::vector<T>>& upserts) {
  const bool hasRem = !removedIds.empty();
  const bool hasUp = upserts.has_value() && !upserts->empty();
  if (!hasRem && !hasUp) return prev;

  std::unordered_set<std::string> removedSet(removedIds.begin(), removedIds.end());
  std::unordered_map<std::string, size_t> upsertIndex;
  if (hasUp) {
    for (size_t i = 0; i < upserts->size(); ++i) {
      upsertIndex[(*upserts)[i].id] = i;
    }
  }

  std::vector<T> out;
  out.reserve(prev.size() + (hasUp ? upserts->size() : 0));
  std::unordered_set<std::string> applied;
  for (const auto& item : prev) {
    if (hasRem && removedSet.count(item.id)) continue;
    if (hasUp) {
      auto it = upsertIndex.find(item.id);
      if (it != upsertIndex.end()) {
        out.push_back((*upserts)[it->second]);
        applied.insert(item.id);
        continue;
      }
    }
    out.push_back(item);
  }
  if (hasUp) {
    for (const auto& item : *upserts) {
      if (!applied.count(item.id)) {
        out.push_back(item);
      }
    }
  }
  return out;
}

inline GameStateSnapshot applyStateDelta(const GameStateSnapshot& prev, const GameStateDelta& delta) {
  GameStateSnapshot next;
  next.tick = delta.tick;
  next.timeRemaining = delta.timeRemaining;
  next.elapsed = delta.elapsed;
  next.phase = delta.phase.value_or(prev.phase);
  next.doubleElixir = delta.doubleElixir.value_or(prev.doubleElixir);
  next.infiniteElixir = delta.infiniteElixir.value_or(prev.infiniteElixir);
  next.mySide = prev.mySide;
  next.elixir = delta.elixir.value_or(prev.elixir);
  next.maxElixir = prev.maxElixir;
  next.hand = delta.hand.value_or(prev.hand);
  next.nextCard = delta.nextCard.value_or(prev.nextCard);
  if (delta.crowns.has_value()) {
    next.crowns[0] = (*delta.crowns)[0];
    next.crowns[1] = (*delta.crowns)[1];
  } else {
    next.crowns[0] = prev.crowns[0];
    next.crowns[1] = prev.crowns[1];
  }
  next.winner = delta.hasWinner ? delta.winner : prev.winner;
  next.winReason = delta.winReason.value_or(prev.winReason);

  static const std::vector<std::string> kNoRemoved;
  next.towers = mergeEntitiesById(prev.towers, kNoRemoved, delta.towers);
  next.units = mergeEntitiesById(prev.units, delta.removedUnitIds, delta.units);
  next.traps = mergeEntitiesById(prev.traps, delta.removedTrapIds, delta.traps);
  next.projectiles = mergeEntitiesById(prev.projectiles, delta.removedProjectileIds, delta.projectiles);

  if (delta.vfxReplace) {
    next.vfx = delta.vfx.value_or(std::vector<VfxEvent>{});
  } else {
    float dt = std::max(0.0f, round2(delta.elapsed - prev.elapsed));
    std::unordered_set<std::string> seen;
    next.vfx.reserve(prev.vfx.size() + (delta.vfx ? delta.vfx->size() : 0));
    for (const auto& pv : prev.vfx) {
      float nextTtl = round2(pv.ttl - dt);
      if (nextTtl > 0.0f && seen.insert(pv.id).second) {
        VfxEvent copy = pv;
        copy.ttl = nextTtl;
        next.vfx.push_back(std::move(copy));
      }
    }
    if (delta.vfx.has_value()) {
      for (const auto& nv : *delta.vfx) {
        if (seen.insert(nv.id).second) {
          next.vfx.push_back(nv);
        }
      }
    }
  }
  return next;
}

inline uint32_t parseHexColor(std::string_view str, uint32_t fallback = 0xf5f5f7) {
  if (str.empty()) return fallback;
  if (str[0] == '#') str.remove_prefix(1);
  if (str.size() != 6) return fallback;
  uint32_t val = 0;
  for (char c : str) {
    val <<= 4;
    if (c >= '0' && c <= '9') val |= static_cast<uint32_t>(c - '0');
    else if (c >= 'a' && c <= 'f') val |= static_cast<uint32_t>(c - 'a' + 10);
    else if (c >= 'A' && c <= 'F') val |= static_cast<uint32_t>(c - 'A' + 10);
    else return fallback;
  }
  return val;
}

}  // namespace qr
