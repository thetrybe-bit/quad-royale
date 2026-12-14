import { ALL_CARD_IDS, CARD_DEFS, DEFAULT_DECK } from '../../shared/cards.js';
import { TICK_DT } from '../../shared/constants.js';
import type { QuadScreenKey, QuadUiRepeatItem, QuadUiState } from '../../shared/ui/schema.js';
import { buildEncySpecItems, createShowcaseSnapshot, KIND_LABEL, RARITY_LABEL } from './sandbox.js';
import { DIFF_LABEL, type ClientAppState } from './stateStore.js';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function formatClockSec(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = String(Math.floor(s / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${m}:${sec}`;
}

export function getOpponentDisplayName(app: ClientAppState, mode: 'bot' | 'pvp' = app.currentMatchMode): string {
  if (mode !== 'bot') return '联机对手';
  return `校园 AI · ${DIFF_LABEL[app.botDifficulty]}`;
}

export function getActiveScreenKeys(app: ClientAppState, nowMs: number): QuadScreenKey[] {
  const keys: QuadScreenKey[] = [];
  if (app.waitingForMatch) {
    keys.push('waiting');
  } else if (app.previewMode) {
    keys.push('sandbox_hud');
  } else if (app.replayMode) {
    keys.push('replay_hud');
  } else if (app.inActiveMatch) {
    keys.push('battle_hud');
  } else if (!app.resultModalOpen) {
    if (app.lobbyTab === 'deck') keys.push('lobby_deck');
    else if (app.lobbyTab === 'ency') keys.push('lobby_ency');
    else if (app.lobbyTab === 'replays') keys.push('lobby_replays');
    else keys.push('lobby_battle');
  }

  if (app.resultModalOpen) {
    keys.push('result_overlay');
  }
  if (app.modeModalOpen) {
    keys.push('modal_modes');
  }
  if (app.settingsModalOpen) {
    keys.push('modal_settings');
  }
  if (app.toastText && nowMs < app.toastUntilMs) {
    keys.push('toast');
  }
  return keys;
}

/**
 * Pure projection from application state to QuadUI schema state (zero DOM or rendering dependencies).
 */
export function projectQuadUiState(app: ClientAppState, audioMuted: boolean, nowMs: number): QuadUiState {
  const s = app.profileStats;
  const level = Math.min(99, 1 + Math.floor(s.xp / 100));
  const xpWithin = s.xp % 100;
  const totalCost = app.deck.reduce((sum, id) => sum + CARD_DEFS[id].cost, 0);
  const avgCost = app.deck.length > 0 ? (totalCost / app.deck.length).toFixed(1) : '0.0';

  const totalGames = s.wins + s.losses + s.draws;
  const winRateRatio = totalGames > 0 ? clamp(s.wins / totalGames, 0, 1) : 0;
  const winRatePct = totalGames > 0 ? `${Math.round(winRateRatio * 100)}%` : '--';

  const chestCrowns = s.totalCrowns > 0 && s.totalCrowns % 10 === 0 ? 10 : s.totalCrowns % 10;
  const crownChestRatio = clamp(chestCrowns / 10, 0, 1);
  const crownChestText = `${chestCrowns} / 10 皇冠`;

  const deckItems: QuadUiRepeatItem[] = app.deck.map((id) => {
    const card = CARD_DEFS[id];
    return {
      id: card.id,
      label: card.name,
      artKey: card.id,
      cost: card.cost,
      rarity: card.rarity,
      action: 'toggle_deck_card',
      param: card.id
    };
  });

  const allCardItems: QuadUiRepeatItem[] = ALL_CARD_IDS.map((id) => {
    const card = CARD_DEFS[id];
    const inDeck = app.deck.includes(id);
    const selectedEncy = app.lobbyTab === 'ency' ? app.inspectedCard === id : inDeck;
    return {
      id: card.id,
      label: card.name,
      artKey: card.id,
      cost: card.cost,
      rarity: card.rarity,
      selected: selectedEncy,
      badge: app.lobbyTab === 'deck' && inDeck ? '出战' : '',
      action: app.lobbyTab === 'ency' ? 'select_ency_card' : 'toggle_deck_card',
      param: card.id
    };
  });

  const replayItems: QuadUiRepeatItem[] =
    app.replaySummaries.length > 0
      ? app.replaySummaries.map((r) => {
          const c0 = Math.trunc(Number(r.crowns?.[0]) || 0);
          const c1 = Math.trunc(Number(r.crowns?.[1]) || 0);
          const durSec = Math.round(r.durationTicks * TICK_DT);
          const durText = formatClockSec(durSec);
          const winnerStr = r.winner === 0 ? '蓝方胜' : r.winner === 1 ? '红方胜' : '平局';
          const modeStr =
            r.mode === 'bot' ? `人机·${DIFF_LABEL[r.botDifficulty ?? 'normal']}` : 'PVP联机';
          return {
            id: r.id,
            label: `${winnerStr} (${c0}:${c1}) · ${modeStr}`,
            sub: `${r.winReason || '对局结束'} · ${durText}`,
            action: 'watch_replay',
            param: r.id
          };
        })
      : [
          {
            id: 'empty',
            label: app.replaysLoading ? '正在加载 3D 战报…' : '暂无已完赛战报',
            sub: '完成一局人机或联机对战后可 1:1 3D 复盘',
            action: 'refresh_replays',
            param: ''
          }
        ];

  const inspCard = CARD_DEFS[app.inspectedCard];
  const encySpecs = buildEncySpecItems(inspCard);

  const snap = app.snapshot ?? createShowcaseSnapshot();
  const isInfinite = Boolean(snap.infiniteElixir);
  const secs = Math.max(0, Math.ceil(snap.timeRemaining));
  const timerText = formatClockSec(secs);
  const isOvertime = snap.phase === 'overtime';
  const isDouble = snap.doubleElixir || isOvertime;
  const myC = snap.crowns[snap.mySide] ?? 0;
  const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0] ?? 0;
  const elixirFloor = isInfinite ? '∞' : String(Math.floor(snap.elixir));
  const elixirRatio = isInfinite ? 1 : clamp(snap.elixir / Math.max(1, snap.maxElixir), 0, 1);
  const elixirFullPulse = !isInfinite && snap.elixir >= snap.maxElixir - 0.01;

  let showBanner = nowMs < app.centerBannerUntilMs && Boolean(app.centerBannerTitle);
  let bannerTitle = app.centerBannerTitle;
  let bannerSub = app.centerBannerSub;
  let bannerColor = app.centerBannerColor;

  if (app.vsBannerActive && app.inActiveMatch) {
    const dt = nowMs - app.vsBannerStartAtMs;
    if (dt < 380) {
      showBanner = true;
      bannerTitle = '摩登都市校园';
      bannerSub = '一阶竞技场';
      bannerColor = '#FFE885';
    } else if (dt < 900) {
      showBanner = true;
      bannerTitle = 'VS';
      bannerSub = `${app.playerName} vs ${getOpponentDisplayName(app, app.vsBannerMode)}`;
      bannerColor = '#FFE24D';
    } else if (dt < 1420) {
      showBanner = true;
      bannerTitle = '开战!';
      bannerSub = '部署卡牌推进防御塔';
      bannerColor = '#FFFFFF';
    } else {
      app.vsBannerActive = false;
    }
  }

  if (
    (app.inActiveMatch || app.replayMode) &&
    snap.phase !== 'ended' &&
    secs >= 1 &&
    secs <= 10 &&
    !app.vsBannerActive
  ) {
    showBanner = true;
    bannerTitle = String(secs);
    bannerSub = isOvertime ? '加时赛最后读秒!' : '倒计时';
    bannerColor =
      secs === 10 ? '#FFFFFF' : secs >= 7 ? '#FFE066' : secs >= 4 ? '#FF9130' : '#FF4545';
  }

  const handItems: QuadUiRepeatItem[] = snap.hand.map((cid, idx) => {
    const card = CARD_DEFS[cid];
    const affordable = isInfinite || snap.elixir + 1e-4 >= card.cost;
    const selected = app.selectedSlot === idx;
    const curtainRatio = affordable ? 0 : clamp(1 - snap.elixir / Math.max(1, card.cost), 0, 1);

    const cycleDt = nowMs - (app.handCycleSlideStartMs[idx] || 0);
    const cycleSlide = cycleDt >= 0 && cycleDt < 260 ? clamp(1 - cycleDt / 260, 0, 1) : 0;

    const dealDt = app.pendingOpeningCardDeal ? nowMs - app.openingDealStartMs - idx * 60 : 999;
    const dealDelay =
      app.pendingOpeningCardDeal && dealDt < 240 ? clamp(1 - Math.max(0, dealDt) / 240, 0, 1) : 0;

    const flashDt = nowMs - (app.handReadyFlashStartMs[idx] || 0);
    const readyFlash = flashDt >= 0 && flashDt < 340 ? Math.sin((flashDt / 340) * Math.PI) : 0;

    return {
      id: card.id,
      label: card.name,
      artKey: card.id,
      cost: card.cost,
      rarity: card.rarity,
      selected,
      disabled: !affordable,
      curtainRatio,
      cycleSlide,
      dealDelay,
      readyFlash,
      hotkey: String(idx + 1)
    };
  });

  if (app.pendingOpeningCardDeal && nowMs - app.openingDealStartMs > 600) {
    app.pendingOpeningCardDeal = false;
  }

  const nextCard = CARD_DEFS[snap.nextCard] ?? CARD_DEFS[DEFAULT_DECK[4]];

  const replayRatio = app.replayTotSec > 0 ? clamp(app.replayCurSec / app.replayTotSec, 0, 1) : 0;

  const resultElapsed = app.resultModalOpen ? Math.max(0, nowMs - app.resultStartMs) : 0;
  const showEnemyCrown = (idx: number): boolean =>
    app.resultModalOpen && app.resultEnemyCrowns > idx && resultElapsed >= 140 + idx * 200;
  const showMyCrown = (idx: number): boolean =>
    app.resultModalOpen && app.resultMyCrowns > idx && resultElapsed >= 220 + idx * 280;

  const gfx = app.graphicsConfig;
  const gScale = gfx.dprCap >= 2 ? 'high' : gfx.dprCap >= 1.5 ? 'med' : 'low';
  const pressAnim = app.pressedHitId ? clamp(1 - (nowMs - app.pressedAtMs) / 140, 0.72, 1) : 1;

  const originFallback =
    typeof globalThis.location !== 'undefined' && globalThis.location.origin
      ? globalThis.location.origin
      : 'http://127.0.0.1:3000';

  return {
    flags: {
      hasWaitingCode: Boolean(app.waitingRoomCode),
      modeModalOpen: app.modeModalOpen,
      settingsModalOpen: app.settingsModalOpen,
      inLobby: !app.inActiveMatch && !app.previewMode && !app.replayMode && !app.waitingForMatch,
      showServerConfig: app.showServerConfig,
      isBotMatch: app.currentMatchMode === 'bot',
      doubleElixir: isDouble,
      opponentDisconnected:
        app.inActiveMatch && !app.wsConnected && !app.replayMode && !app.previewMode,
      showCenterBanner: showBanner,
      showMidfieldCrownRow: nowMs < app.midfieldCrownUntilMs && app.midfieldCrownCount > 0,
      showResultRibbons: app.resultModalOpen,
      hasToast: Boolean(app.toastText && nowMs < app.toastUntilMs),
      elixirFullPulse,
      focusRoomCode: app.activeInputField === 'room_code',
      focusServer: app.activeInputField === 'server_addr',
      enemyCrown0: showEnemyCrown(0),
      enemyCrown1: showEnemyCrown(1),
      enemyCrown2: showEnemyCrown(2),
      myCrown0: showMyCrown(0),
      myCrown1: showMyCrown(1),
      myCrown2: showMyCrown(2),
      myCrownBurst0: showMyCrown(0),
      myCrownBurst1: showMyCrown(1),
      myCrownBurst2: showMyCrown(2),
      midCrown0: app.midfieldCrownCount >= 1,
      midCrown1: app.midfieldCrownCount >= 2,
      midCrown2: app.midfieldCrownCount >= 3
    },
    strings: {
      level: `Lv.${level}`,
      xpText: `${xpWithin}/100`,
      trophiesText: s.trophies.toLocaleString('en-US'),
      crownsTotalText: String(s.totalCrowns),
      playerName: app.playerName,
      onlineText: app.wsConnected ? '在线 · 就绪' : '重连中',
      muteIcon: audioMuted ? 'volume_off' : 'volume_on',
      recordSummary: `胜 ${s.wins} · 负 ${s.losses} · 胜率 ${winRatePct}`,
      crownChestText,
      deckAvgElixirText: avgCost,
      deckAvgElixir: avgCost,
      deckAvgElixirLabel: `均费 ${avgCost}`,
      battleModeSub: `人机 · ${DIFF_LABEL[app.botDifficulty]}`,
      allCardsCountText: `${ALL_CARD_IDS.length} 张`,
      encyCardId: inspCard.id,
      encyCardArt: inspCard.id,
      encyCardRarity: inspCard.rarity,
      encyCardName: `${inspCard.name} · ${inspCard.cost}圣水`,
      encyRarityLabel: RARITY_LABEL[inspCard.rarity],
      encyTypeLabel: KIND_LABEL[inspCard.kind],
      encySummary: inspCard.summary,
      encyCounterTip: inspCard.counterTip,
      waitingTitle: app.waitingMode === 'room' ? '好友房已创建 · 等待加入' : '正在匹配对手…',
      waitingCode: app.waitingRoomCode,
      waitingSub:
        app.waitingMode === 'room'
          ? `局域网访问: ${app.resolvedLanUrl || originFallback}`
          : '等待另一位玩家进入对局',
      waitingTip: app.waitingTipText,
      botDiffLabel: DIFF_LABEL[app.botDifficulty],
      diffEasyVariant: app.botDifficulty === 'easy' ? 'green' : 'steel',
      diffNormalVariant: app.botDifficulty === 'normal' ? 'gold' : 'steel',
      diffHardVariant: app.botDifficulty === 'hard' ? 'red' : 'steel',
      roomCodeInput: app.roomCodeInput,
      trayWoodVariant: app.trayTheme === 'wood' ? 'gold' : 'steel',
      trayRoyalVariant: app.trayTheme === 'royal' ? 'gold' : 'steel',
      trayObsidianVariant: app.trayTheme === 'obsidian' ? 'gold' : 'steel',
      gfxUltraVariant: gfx.preset === 'ultra' ? 'gold' : 'steel',
      gfxHighVariant: gfx.preset === 'high' ? 'gold' : 'steel',
      gfxMediumVariant: gfx.preset === 'medium' ? 'gold' : 'steel',
      gfxLowVariant: gfx.preset === 'low' ? 'gold' : 'steel',
      shHighVariant: gfx.shadowQuality === 'high' ? 'gold' : 'steel',
      shMedVariant: gfx.shadowQuality === 'medium' ? 'gold' : 'steel',
      shOffVariant: gfx.shadowQuality === 'off' ? 'gold' : 'steel',
      scHighVariant: gScale === 'high' ? 'gold' : 'steel',
      scMedVariant: gScale === 'med' ? 'gold' : 'steel',
      scLowVariant: gScale === 'low' ? 'gold' : 'steel',
      msaaVariant: gfx.antialias ? 'green' : 'steel',
      msaaLabel: `抗锯齿: ${gfx.antialias ? '开' : '关'}`,
      particlesVariant: gfx.particleDensity === 'full' ? 'green' : 'steel',
      particlesLabel: `粒子特效: ${gfx.particleDensity === 'full' ? '完整' : '精简'}`,
      infVariant: app.localInfiniteElixir ? 'green' : 'steel',
      infLabel: `无限圣水: ${app.localInfiniteElixir ? '开' : '关'}`,
      serverInput: app.serverInput,
      lanInfoText: `局域网: ${app.resolvedLanUrl || originFallback}`,
      enemyName: app.replayMode
        ? app.replayViewSide === 0
          ? '红方对手'
          : '蓝方对手'
        : getOpponentDisplayName(app, app.currentMatchMode),
      timerLabel: isOvertime ? '加时赛:' : '剩余时间:',
      timerLabelColor: isOvertime ? '#FDA4AF' : isDouble ? '#FFE24D' : '#CBD5E1',
      timerText,
      enemyCrowns: String(enemyC),
      myCrowns: String(myC),
      disconnectText: `连接中断 · 第 ${Math.max(1, app.reconnectAttempts)} 次重连中`,
      battleInfVariant: isInfinite ? 'green' : 'dark_pill',
      trayTheme: app.trayTheme,
      nextCardId: nextCard.id,
      nextCardArt: nextCard.id,
      nextCardRarity: nextCard.rarity,
      nextCardName: nextCard.name,
      elixirText: elixirFloor,
      elixirFullText: elixirFullPulse ? '圣水已满!' : '',
      centerBannerTitle: bannerTitle,
      centerBannerSub: bannerSub,
      centerBannerColor: bannerColor,
      midfieldCrownName: app.midfieldCrownName,
      replayPauseLabel: app.replayPaused ? '继续' : '暂停',
      replaySpeedLabel: `${app.replaySpeed}×`,
      replaySideLabel: app.replayViewSide === 0 ? '蓝方视角' : '红方视角',
      replayTimeText: `${formatClockSec(app.replayCurSec)} / ${formatClockSec(app.replayTotSec)}`,
      resultTitle: app.resultTitle,
      resultTitleColor: app.resultTitleColor,
      resultSub: app.resultSub,
      resultEnemyName: app.resultEnemyName,
      resultEnemySub: '摩登都市校园',
      resultMySub: app.resultMySub || '摩登都市校园',
      resultDeltaText: app.resultDeltaText,
      toastText: app.toastText
    },
    numbers: {
      xpRatio: xpWithin / 100,
      winRateRatio,
      crownChestRatio,
      encyCardCost: inspCard.cost,
      nextCardCost: nextCard.cost,
      elixirRatio,
      replayRatio
    },
    lists: {
      deck: deckItems,
      allCards: allCardItems,
      hand: handItems,
      replays: replayItems,
      encySpecs
    },
    scrollOffsets: app.scrollOffsets,
    pressedId: app.pressedHitId ?? undefined,
    pressAnim
  };
}
