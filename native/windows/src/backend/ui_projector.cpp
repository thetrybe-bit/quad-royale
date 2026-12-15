#include "ui_projector.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace qr::backend {

namespace {

inline float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

std::string formatFloatStr(float v, int decimals) {
  char buf[48] = {};
  std::snprintf(buf, sizeof(buf), "%.*f", decimals, static_cast<double>(v));
  return std::string(buf);
}

const char* rarityCnLabel(CardRarity r) {
  switch (r) {
    case CardRarity::Rare: return "稀有";
    case CardRarity::Epic: return "史诗";
    case CardRarity::Legendary: return "传奇";
    case CardRarity::Common:
    default: return "普通";
  }
}

const char* rarityKeyStr(CardRarity r) {
  switch (r) {
    case CardRarity::Rare: return "rare";
    case CardRarity::Epic: return "epic";
    case CardRarity::Legendary: return "legendary";
    case CardRarity::Common:
    default: return "common";
  }
}

const char* kindCnLabel(CardKind kind) {
  switch (kind) {
    case CardKind::Unit: return "部队卡";
    case CardKind::Spell: return "法术卡";
    case CardKind::Trap: return "陷阱卡";
    case CardKind::Building: return "建筑卡";
    default: return "卡牌";
  }
}

void pushRepeatCardItems(
    const std::vector<std::string>& cardIds,
    const std::string& actionName,
    const std::unordered_map<std::string, bool>* selectedMap,
    bool showInDeckBadge,
    std::vector<ProjectedRepeatItem>& out) {
  out.clear();
  out.reserve(cardIds.size());
  for (const auto& cid : cardIds) {
    const CardDef* card = findCard(cid);
    if (!card) continue;
    ProjectedRepeatItem it;
    it.id = card->id;
    it.label = card->name;
    it.artKey = card->id;
    it.cost = static_cast<float>(card->cost);
    it.rarity = rarityKeyStr(card->rarity);
    it.action = actionName;
    it.param = card->id;
    bool sel = selectedMap && selectedMap->count(card->id) > 0;
    it.selected = sel;
    if (showInDeckBadge && sel) it.badge = "已选";
    out.push_back(std::move(it));
  }
}

}  // namespace

ProjectedUiState projectUiState(const ClientViewState& ui, const GameStateSnapshot* snap) {
  ProjectedUiState st;

  const auto& rec = ui.record;
  int level = rec.level();
  int xp = rec.totalCrowns % 6;
  int xpNeeded = 6;
  int crownsCycle = rec.totalCrowns % 10;
  int totalGames = rec.wins + rec.losses + rec.draws;
  float winRate = (totalGames > 0) ? clampf(static_cast<float>(rec.wins) / static_cast<float>(totalGames), 0.0f, 1.0f) : 0.0f;

  float elixirSum = 0.0f;
  int elixirCnt = 0;
  for (const auto& cid : ui.deck) {
    if (const CardDef* cd = findCard(cid)) {
      elixirSum += static_cast<float>(cd->cost);
      ++elixirCnt;
    }
  }
  float avgElixir = (elixirCnt > 0) ? (elixirSum / static_cast<float>(elixirCnt)) : 0.0f;
  std::string avgElixirStr = formatFloatStr(avgElixir, 1);

  const char* diffCn = (ui.botDifficulty == "easy") ? "简单" : (ui.botDifficulty == "hard" ? "困难" : "普通");

  // Flags
  st.flags["inLobby"] = (ui.screen == ScreenMode::Lobby);
  st.flags["lobby3dActive"] = true;
  st.flags["modeModalOpen"] = ui.modeModalOpen;
  st.flags["settingsModalOpen"] = ui.settingsModalOpen;
  st.flags["showServerConfig"] = true;
  st.flags["hasWaitingCode"] = !ui.waitingCode.empty();
  st.flags["hasReplays"] = !ui.replays.empty();
  st.flags["hasToast"] = (ui.toastTimer > 0.0f && !ui.toastText.empty());
  st.flags["focusRoomCode"] = (ui.focusedField == FocusField::RoomCode);
  st.flags["focusServer"] = (ui.focusedField == FocusField::ServerAddress);

  // V1 + V2 Header & Lobby Strings & Numbers
  st.strings["level"] = std::to_string(level);
  st.strings["xpText"] = std::to_string(xp) + "/" + std::to_string(xpNeeded);
  st.numbers["xpRatio"] = clampf(static_cast<float>(xp) / static_cast<float>(std::max(1, xpNeeded)), 0.0f, 1.0f);
  st.strings["trophiesText"] = std::to_string(rec.trophies);
  st.strings["crownsTotalText"] = std::to_string(rec.totalCrowns);
  st.strings["playerName"] = "校内指挥官";
  st.strings["onlineText"] = ui.wsConnected ? "在线" : (ui.wsConnecting ? "连接中" : "离线");
  st.strings["muteIcon"] = ui.muted ? "volume_off" : "volume_on";
  st.strings["recordSummary"] = std::to_string(rec.wins) + "胜 " + std::to_string(rec.losses) +
                                "负 " + std::to_string(rec.draws) + "平";

  // V2 Required Bindings
  st.strings["crownChestText"] = std::to_string(crownsCycle) + " / 10 皇冠";
  st.numbers["winRateRatio"] = winRate;
  st.numbers["crownChestRatio"] = clampf(static_cast<float>(crownsCycle) / 10.0f, 0.0f, 1.0f);

  st.strings["deckAvgElixir"] = avgElixirStr;
  st.strings["deckAvgElixirLabel"] = "均费 " + avgElixirStr;
  st.strings["deckAvgElixirText"] = "均费 " + avgElixirStr;
  st.strings["battleModeSub"] = std::string("人机 · ") + diffCn;
  st.strings["botDiffLabel"] = std::string("AI 难度 · ") + diffCn;
  st.strings["allCardsCountText"] = std::to_string(allCards().size()) + " 张";

  // Scroll offsets
  st.scrollOffsets["deck_pool"] = ui.deckScroll;
  st.scrollOffsets["replays"] = ui.replayScroll;

  // Deck / AllCards lists
  std::unordered_map<std::string, bool> inDeckMap;
  for (const auto& cid : ui.deck) inDeckMap[cid] = true;
  pushRepeatCardItems(ui.deck, "toggle_deck_card", nullptr, false, st.lists[ProjectedRepeatKey::Deck]);

  std::vector<std::string> allCardIds;
  for (const auto& c : allCards()) allCardIds.push_back(c.id);
  if (ui.lobbyTab == LobbyTab::Encyclopedia) {
    std::unordered_map<std::string, bool> encySelMap;
    encySelMap[ui.inspectedCard] = true;
    pushRepeatCardItems(allCardIds, "select_ency_card", &encySelMap, false, st.lists[ProjectedRepeatKey::AllCards]);
  } else {
    pushRepeatCardItems(allCardIds, "toggle_deck_card", &inDeckMap, true, st.lists[ProjectedRepeatKey::AllCards]);
  }

  // Encyclopedia selection
  const CardDef* ency = findCard(ui.inspectedCard);
  if (!ency && !allCards().empty()) ency = &allCards().front();
  if (ency) {
    st.strings["encyCardId"] = ency->id;
    st.strings["encyCardArt"] = ency->id;
    st.numbers["encyCardCost"] = static_cast<float>(ency->cost);
    st.strings["encyCardRarity"] = rarityKeyStr(ency->rarity);
    st.strings["encyRarityLabel"] = rarityCnLabel(ency->rarity);
    st.strings["encyTypeLabel"] = kindCnLabel(ency->kind);
    st.strings["encyCardName"] = ency->name;
    st.strings["encySummary"] = ency->summary;
    st.strings["encyCounterTip"] = std::string("克制技巧：") + ency->counterTip;

    auto& specs = st.lists[ProjectedRepeatKey::EncySpecs];
    specs.clear();
    auto pushSpec = [&](const std::string& k, const std::string& v) {
      ProjectedRepeatItem sp;
      sp.id = k;
      sp.label = k;
      sp.sub = v;
      specs.push_back(std::move(sp));
    };
    pushSpec("目标", ency->targetLabel);
    pushSpec("生命 / 伤害", std::to_string(ency->hp) + " / " + std::to_string(ency->damage));
    pushSpec("攻击频率 / 射程", formatFloatStr(ency->attackInterval, 2) + "s / " + formatFloatStr(ency->range, 1));
    pushSpec("移速 / 特色", formatFloatStr(ency->moveSpeed, 1) + " · " + ency->extraLine);
  }

  // Replays list
  auto& repList = st.lists[ProjectedRepeatKey::Replays];
  repList.clear();
  for (const auto& rep : ui.replays) {
    ProjectedRepeatItem ri;
    ri.id = rep.id;
    std::string modeLabel = (rep.mode == "bot") ? "人机对战" : (rep.mode == "room" ? "好友房" : "快速匹配");
    std::string winStr = (rep.winner == "draw") ? "平局" : (rep.winner == "0" ? "蓝方胜" : "红方胜");
    ri.label = modeLabel + " · " + winStr + " (" + std::to_string(rep.crowns[0]) + ":" + std::to_string(rep.crowns[1]) + ")";
    int durSec = static_cast<int>(std::lround(rep.durationTicks / 20.0));
    ri.sub = "时长 " + std::to_string(durSec) + "s · " + (rep.startedAt.size() >= 16 ? rep.startedAt.substr(5, 11) : rep.id);
    ri.param = rep.id;
    repList.push_back(std::move(ri));
  }

  // Waiting Screen
  if (ui.waitingMode == "room") {
    st.strings["waitingTitle"] = "好友对战房间已创建";
    st.strings["waitingCode"] = ui.waitingCode;
    st.strings["waitingSub"] = "将下方 4 位房号发给校园好友即可加入对局";
    st.strings["waitingTip"] = ui.wsConnected ? "等待好友连接进入对战..." : "正在重连服务器...";
  } else {
    st.strings["waitingTitle"] = "正在匹配校园对手";
    st.strings["waitingCode"] = "";
    st.strings["waitingSub"] = "系统正在为您寻找同城在线玩家";
    st.strings["waitingTip"] = "提示：双倍圣水阶段可在最后 60 秒逆风翻盘";
  }

  // Modals: Modes & Settings
  st.strings["diffEasyVariant"] = (ui.botDifficulty == "easy") ? "gold" : "steel";
  st.strings["diffNormalVariant"] = (ui.botDifficulty == "normal") ? "gold" : "steel";
  st.strings["diffHardVariant"] = (ui.botDifficulty == "hard") ? "gold" : "steel";
  st.strings["roomCodeInput"] = ui.roomCodeInput;
  st.strings["serverInput"] = ui.serverInput;
  st.strings["lanInfoText"] = "服务器地址 " + ui.serverInput;

  st.strings["trayWoodVariant"] = (ui.trayTheme == "wood") ? "gold" : "steel";
  st.strings["trayRoyalVariant"] = (ui.trayTheme == "royal") ? "gold" : "steel";
  st.strings["trayObsidianVariant"] = (ui.trayTheme == "obsidian") ? "gold" : "steel";

  st.strings["gfxUltraVariant"] = (ui.graphics.preset == "ultra") ? "gold" : "steel";
  st.strings["gfxHighVariant"] = (ui.graphics.preset == "high") ? "gold" : "steel";
  st.strings["gfxMediumVariant"] = (ui.graphics.preset == "medium") ? "gold" : "steel";
  st.strings["gfxLowVariant"] = (ui.graphics.preset == "low") ? "gold" : "steel";

  st.strings["shHighVariant"] = (ui.graphics.shadowSize >= 2048) ? "gold" : "steel";
  st.strings["shMedVariant"] = (ui.graphics.shadowSize == 1024) ? "gold" : "steel";
  st.strings["shOffVariant"] = (ui.graphics.shadowSize <= 0) ? "gold" : "steel";

  st.strings["scHighVariant"] = (ui.graphics.renderScalePct >= 99) ? "gold" : "steel";
  st.strings["scMedVariant"] = (ui.graphics.renderScalePct < 99 && ui.graphics.renderScalePct > 72) ? "gold" : "steel";
  st.strings["scLowVariant"] = (ui.graphics.renderScalePct <= 72) ? "gold" : "steel";

  st.strings["msaaVariant"] = ui.graphics.msaaEnabled ? "green" : "steel";
  st.strings["msaaLabel"] = ui.graphics.msaaEnabled ? "MSAA 4x: 开" : "MSAA: 关";
  st.strings["particlesVariant"] = ui.graphics.fullParticles ? "green" : "steel";
  st.strings["particlesLabel"] = ui.graphics.fullParticles ? "粒子特效: 开" : "粒子特效: 关";

  st.strings["infVariant"] = ui.infiniteElixirPref ? "green" : "steel";
  st.strings["infLabel"] = ui.infiniteElixirPref ? "无限圣水(人机): 开" : "无限圣水(人机): 关";

  // Battle HUD
  st.strings["trayTheme"] = ui.trayTheme.empty() ? "wood" : ui.trayTheme;
  if (snap) {
    bool isBot = (ui.matchMode == "bot");
    bool isOvertime = (snap->phase == "overtime");
    st.flags["isBotMatch"] = isBot;
    st.flags["doubleElixir"] = snap->doubleElixir || isOvertime;
    st.flags["opponentDisconnected"] = ui.opponentDisconnected;
    st.flags["elixirFullPulse"] = (!snap->infiniteElixir && snap->elixir >= 9.95f);

    st.strings["enemyName"] = isBot ? (std::string("校园 AI · ") + diffCn) : "联机对手";
    st.strings["battleInfVariant"] = snap->infiniteElixir ? "green" : "dark_pill";

    int rem = std::max(0, static_cast<int>(std::ceil(snap->timeRemaining)));
    char tbuf[16] = {};
    std::snprintf(tbuf, sizeof(tbuf), "%d:%02d", rem / 60, rem % 60);
    st.strings["timerText"] = tbuf;
    if (isOvertime) {
      st.strings["timerLabel"] = "突然死亡加时";
      st.strings["timerLabelColor"] = "#FF6B6B";
    } else if (snap->doubleElixir) {
      st.strings["timerLabel"] = "双倍圣水 2×";
      st.strings["timerLabelColor"] = "#FACC15";
    } else {
      st.strings["timerLabel"] = "剩余时间";
      st.strings["timerLabelColor"] = "#FFFFFF";
    }

    int mySide = (snap->mySide == 1) ? 1 : 0;
    int enemySide = 1 - mySide;
    st.strings["myCrowns"] = std::to_string(snap->crowns[mySide]);
    st.strings["enemyCrowns"] = std::to_string(snap->crowns[enemySide]);
    st.strings["disconnectText"] = "对手已断线 · 保留倒计时 " + std::to_string(ui.opponentGraceSec) + "s";

    if (!snap->nextCard.empty()) {
      const CardDef* nc = findCard(snap->nextCard);
      st.strings["nextCardId"] = snap->nextCard;
      st.strings["nextCardArt"] = snap->nextCard;
      st.numbers["nextCardCost"] = nc ? static_cast<float>(nc->cost) : 0.0f;
      st.strings["nextCardRarity"] = nc ? rarityKeyStr(nc->rarity) : "common";
      st.strings["nextCardName"] = nc ? nc->name : snap->nextCard;
    }

    auto& handList = st.lists[ProjectedRepeatKey::Hand];
    handList.clear();
    for (int i = 0; i < 4; ++i) {
      ProjectedRepeatItem hi;
      std::string cid = (i < static_cast<int>(snap->hand.size())) ? snap->hand[static_cast<size_t>(i)] : "";
      const CardDef* cd = cid.empty() ? nullptr : findCard(cid);
      hi.id = cid;
      hi.label = cd ? cd->name : cid;
      hi.artKey = cid;
      float cost = cd ? static_cast<float>(cd->cost) : 0.0f;
      hi.cost = cost;
      hi.rarity = cd ? rarityKeyStr(cd->rarity) : "common";
      bool affordable = snap->infiniteElixir || (cost <= 0.0f) || (snap->elixir + 0.01f >= cost);
      hi.selected = (ui.selectedSlot == i);
      hi.disabled = !affordable;
      hi.curtainRatio = affordable ? 0.0f : clampf(1.0f - (snap->elixir / std::max(0.01f, cost)), 0.0f, 1.0f);
      hi.cycleSlide = ui.cardCycleSlide[static_cast<size_t>(i)];
      hi.dealDelay = ui.cardDealDelay[static_cast<size_t>(i)];
      hi.readyFlash = ui.cardReadyFlash[static_cast<size_t>(i)];
      hi.hotkey = std::to_string(i + 1);
      handList.push_back(std::move(hi));
    }

    if (snap->infiniteElixir) {
      st.strings["elixirText"] = "∞";
      st.numbers["elixirRatio"] = 1.0f;
      st.strings["elixirFullText"] = "无限圣水已开启!";
    } else {
      int elFloor = static_cast<int>(std::floor(snap->elixir + 1e-4f));
      st.strings["elixirText"] = std::to_string(elFloor);
      st.numbers["elixirRatio"] = clampf(snap->elixir / 10.0f, 0.0f, 1.0f);
      st.strings["elixirFullText"] = (snap->elixir >= 9.95f) ? "圣水已满!" : "";
    }

    bool showBanner = false;
    if (ui.screen == ScreenMode::Result && ui.matchOverIntroTimer > 0.0f) {
      showBanner = true;
      st.strings["centerBannerTitle"] = "比赛结束!";
      st.strings["centerBannerColor"] = "#FFE24D";
      st.strings["centerBannerSub"] = "MATCH OVER";
    } else if (ui.vsBannerTimer > 0.0f) {
      showBanner = true;
      float elapsed = 1.68f - clampf(ui.vsBannerTimer, 0.0f, 1.68f);
      if (elapsed < 0.48f) {
        st.strings["centerBannerTitle"] = "摩登都市校园";
        st.strings["centerBannerColor"] = "#FFE24D";
        st.strings["centerBannerSub"] = "一阶竞技场";
      } else if (elapsed < 1.16f) {
        st.strings["centerBannerTitle"] = "VS";
        st.strings["centerBannerColor"] = "#FFFFFF";
        st.strings["centerBannerSub"] = "校内指挥官 vs " + (ui.vsOpponentLabel.empty() ? std::string("校园 AI") : ui.vsOpponentLabel);
      } else {
        st.strings["centerBannerTitle"] = "开战!";
        st.strings["centerBannerColor"] = "#FFE24D";
        st.strings["centerBannerSub"] = "FIGHT!";
      }
    } else if (ui.centerBannerTimer > 0.0f && ui.centerBannerKind != CenterBannerKind::None) {
      showBanner = true;
      switch (ui.centerBannerKind) {
        case CenterBannerKind::SixtySec:
          st.strings["centerBannerTitle"] = (ui.centerBannerTimer > 1.25f) ? "60 秒剩余" : "双倍圣水 2×";
          st.strings["centerBannerColor"] = (ui.centerBannerTimer > 1.25f) ? "#F472B6" : "#FDE047";
          st.strings["centerBannerSub"] = (ui.centerBannerTimer > 1.25f) ? "最后决战时刻" : "圣水回复速度翻倍";
          break;
        case CenterBannerKind::ThirtySec:
          st.strings["centerBannerTitle"] = "30 秒剩余";
          st.strings["centerBannerColor"] = "#FDE047";
          st.strings["centerBannerSub"] = "";
          break;
        case CenterBannerKind::EndingSoon:
          st.strings["centerBannerTitle"] = "比赛即将结束...";
          st.strings["centerBannerColor"] = "#FFFFFF";
          st.strings["centerBannerSub"] = "";
          break;
        case CenterBannerKind::SuddenDeath:
          st.strings["centerBannerTitle"] = "突然死亡!";
          st.strings["centerBannerColor"] = "#FF5252";
          st.strings["centerBannerSub"] = "再拿一冠即获胜!";
          break;
        default:
          showBanner = false;
          break;
      }
    } else if (ui.screen == ScreenMode::Battle && rem >= 1 && rem <= 10) {
      showBanner = true;
      st.strings["centerBannerTitle"] = std::to_string(rem);
      st.strings["centerBannerColor"] = (rem <= 3) ? "#FF5252" : "#FFFFFF";
      st.strings["centerBannerSub"] = "";
    }
    st.flags["showCenterBanner"] = showBanner;

    bool showMid = (ui.crownRowTimer > 0.0f && ui.crownRowCount > 0);
    st.flags["showMidfieldCrownRow"] = showMid;
    if (showMid) {
      st.strings["midfieldCrownName"] = ui.crownRowName.empty() ? "夺得皇冠!" : ui.crownRowName;
      st.flags["midCrown0"] = ui.crownRowCount >= 1;
      st.flags["midCrown1"] = ui.crownRowCount >= 2;
      st.flags["midCrown2"] = ui.crownRowCount >= 3;
    }
  }

  // Replay HUD
  st.strings["replayPauseLabel"] = ui.replayPaused ? "继续" : "暂停";
  st.strings["replaySpeedLabel"] = std::to_string(std::max(1, ui.replaySpeed)) + "x";
  st.strings["replaySideLabel"] = (ui.replayViewSide == 0) ? "蓝方视角" : "红方视角";
  int curSec = static_cast<int>(std::lround(ui.replayTick * 0.05));
  int totSec = static_cast<int>(std::lround(ui.replayTotalTicks * 0.05));
  auto fmtMmSs = [](int s) -> std::string {
    char b[16] = {};
    std::snprintf(b, sizeof(b), "%d:%02d", s / 60, s % 60);
    return b;
  };
  st.strings["replayTimeText"] = fmtMmSs(curSec) + " / " + fmtMmSs(totSec);
  st.numbers["replayRatio"] = (ui.replayTotalTicks > 0)
                                   ? clampf(static_cast<float>(ui.replayTick) / static_cast<float>(ui.replayTotalTicks), 0.0f, 1.0f)
                                   : 0.0f;

  // Result Overlay
  if (ui.screen == ScreenMode::Result) {
    bool showRibs = (ui.matchOverIntroTimer <= 0.0f);
    st.flags["showResultRibbons"] = showRibs;
    bool isDraw = (ui.resultWinner == "draw");
    bool win = (!isDraw && ui.resultWinner == std::to_string(ui.resultMySide));
    st.strings["resultTitle"] = isDraw ? "势均力敌!" : (win ? "胜利!" : "惜败!");
    st.strings["resultTitleColor"] = isDraw ? "#93C5FD" : (win ? "#FFE24D" : "#F87171");
    st.strings["resultSub"] = ui.resultReason.empty() ? (win ? "攻陷敌方堡垒!" : "重整卡组再战一局") : ui.resultReason;

    int myIdx = (ui.resultMySide == 1) ? 1 : 0;
    int enIdx = 1 - myIdx;
    int enCrowns = std::clamp(ui.resultCrowns[enIdx], 0, 3);
    int myCrowns = std::clamp(ui.resultCrowns[myIdx], 0, 3);
    int stamped = std::max(0, ui.resultCrownsStamped);

    st.strings["resultEnemyName"] = (ui.matchMode == "bot") ? (std::string("校园 AI · ") + diffCn) : "联机对手";
    st.strings["resultEnemySub"] = std::to_string(enCrowns) + " 冠";
    st.strings["resultMySub"] = std::to_string(myCrowns) + " 冠";
    if (ui.resultTrophyDelta > 0) st.strings["resultDeltaText"] = "+" + std::to_string(ui.resultTrophyDelta) + " 奖杯";
    else if (ui.resultTrophyDelta < 0) st.strings["resultDeltaText"] = std::to_string(ui.resultTrophyDelta) + " 奖杯";
    else st.strings["resultDeltaText"] = "+0 奖杯";

    for (int i = 0; i < 3; ++i) {
      std::string ek = "enemyCrown" + std::to_string(i);
      std::string mk = "myCrown" + std::to_string(i);
      std::string bk = "myCrownBurst" + std::to_string(i);
      bool enEarned = (enCrowns > i) && (stamped > i);
      bool myEarned = (myCrowns > i) && (stamped > i);
      st.flags[ek] = enEarned;
      st.flags[mk] = myEarned;
      st.flags[bk] = myEarned && (stamped == i + 1 || win);
    }
  }

  // Toast & Press Animation
  st.strings["toastText"] = ui.toastText;
  st.pressedId = ui.quadPressedId;
  st.pressAnim = ui.pressAnim;

  return st;
}

}  // namespace qr::backend
