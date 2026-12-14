import './styles.css';
import type { BotAI } from '../server/botAI.js';
import type { GameEngine } from '../server/gameEngine.js';
import {
  ALL_CARD_IDS,
  BUYI_WILD_DOG_STATS,
  CARD_DEFS,
  DEFAULT_DECK,
  validateDeck,
  WEAK_WILD_DOG_STATS
} from '../shared/cards.js';
import {
  ARENA_WIDTH,
  getTowerTemplates,
  isValidDeployPosition,
  MAX_ELIXIR,
  REGULAR_DURATION,
  START_ELIXIR,
  TICK_DT,
  TOWER_TEMPLATES_SIDE_0
} from '../shared/constants.js';
import {
  applyStateDelta,
  decayLocalVfx,
  hydrateSnapshot
} from '../shared/snapshotCodec.js';
import type {
  BotDifficulty,
  CardDef,
  CardId,
  ClientMessage,
  GameStateSnapshot,
  ServerMessage,
  Side,
  TowerRole
} from '../shared/types.js';
import type {
  QuadHitRect,
  QuadScreenKey,
  QuadUiRepeatItem,
  QuadUiState
} from '../shared/ui/schema.js';
import { SoundEngine } from './audio.js';
import { ArenaInput } from './input.js';
import {
  loadGraphicsSettings,
  QUALITY_PRESETS,
  saveGraphicsSettings,
  type GraphicsSettings,
  type QualityPreset
} from './scene3d/graphicsSettings.js';
import { preloadAllCustomModelsWithProgress } from './scene3d/modelLoader.js';
import { ArenaRenderer3D, type DeployPreview } from './scene3d/renderer3d.js';
import {
  QuadUiCanvasRenderer,
  type QuadUiInputRect,
  type QuadUiLayerEval
} from './ui_pipeline/quadUiCanvas.js';

interface ReplayActionItem {
  tick: number;
  type?: 'play' | 'infinite_elixir';
  side: Side;
  slotIndex?: number;
  x?: number;
  y?: number;
  enabled?: boolean;
}

interface ReplaySummaryItem {
  replayVersion: 1;
  id: string;
  seed: number;
  mode: 'bot' | 'pvp';
  botDifficulty?: BotDifficulty;
  startedAt: string;
  endedAt: string;
  durationTicks: number;
  winner: Side | 'draw';
  winReason: string;
  crowns: [number, number];
  deck0: CardId[];
  deck1: CardId[];
  actionCount: number;
}

interface MatchReplayItem extends Omit<ReplaySummaryItem, 'actionCount'> {
  infiniteElixirSides?: Side[];
  actions: ReplayActionItem[];
}

interface PlayerProfileStats {
  wins: number;
  losses: number;
  draws: number;
  totalCrowns: number;
  trophies: number;
  xp: number;
}

type LobbyTabKey = 'battle' | 'deck' | 'ency' | 'replays';
type TrayTheme = 'wood' | 'royal' | 'obsidian';

function createShowcaseSnapshot(): GameStateSnapshot {
  const towers = ([0, 1] as Side[]).flatMap((side) =>
    getTowerTemplates(side).map((tpl) => ({
      id: `tower_${side}_${tpl.role}`,
      owner: side,
      role: tpl.role,
      name: tpl.name,
      x: tpl.x,
      y: tpl.y,
      hp: tpl.maxHp,
      maxHp: tpl.maxHp,
      radius: tpl.radius,
      range: tpl.range,
      awake: tpl.role !== 'king',
      destroyed: false,
      attackAnim: 0
    }))
  );
  return {
    tick: 0,
    timeRemaining: REGULAR_DURATION,
    elapsed: 0,
    phase: 'playing',
    doubleElixir: false,
    infiniteElixir: false,
    mySide: 0,
    elixir: START_ELIXIR,
    maxElixir: MAX_ELIXIR,
    hand: DEFAULT_DECK.slice(0, 4),
    nextCard: DEFAULT_DECK[4],
    crowns: [0, 0],
    winner: null,
    winReason: '',
    towers,
    units: [],
    traps: [],
    projectiles: [],
    vfx: []
  };
}

const HEAVY_DEPLOY_CARDS = new Set<CardId>(['pe_juggernaut', 'disco_zombie', 'buyi_kennel']);

const SPLASH_TIPS: string[] = [
  '隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击',
  '布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺',
  '舞王僵尸落地就会召唤 3 只削弱野狗',
  '社团侦察机飞过河道可自动反隐排雷',
  '电磁脉冲弹即使看不见地刺也能盲扫排雷',
  '野狗血薄但攻速极快，适合低费拉扯与切后排'
];

const RARITY_LABEL: Record<CardDef['rarity'], string> = {
  common: '普通卡',
  rare: '稀有卡',
  epic: '史诗卡',
  legendary: '传奇卡'
};

const KIND_LABEL: Record<CardDef['kind'], string> = {
  unit: '部队单位',
  building: '防御/召唤建筑',
  trap: '隐形陷阱',
  spell: '战局法术'
};

const DIFF_LABEL: Record<BotDifficulty, string> = {
  easy: '简单',
  normal: '普通',
  hard: '困难'
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function buildEncySpecItems(card: CardDef): QuadUiRepeatItem[] {
  const out: QuadUiRepeatItem[] = [];
  const push = (label: string, sub: string): void => {
    out.push({ id: `spec_${out.length}`, label, sub });
  };
  if (card.unit) {
    const u = card.unit;
    const targetLabel =
      u.targets === 'buildings' ? '仅建筑 / 塔' : u.targets === 'both' ? '地面与空中' : '仅地面';
    push('生命值', String(u.hp));
    if (u.damage > 0) {
      const dps = Math.round(u.damage / u.attackInterval);
      push('单次伤害 / DPS', `${u.damage} / ${dps}`);
      push('攻击间隔', `${u.attackInterval}s`);
      push('射程', String(u.range));
      push('攻击目标', targetLabel);
    } else if (u.summonInterval) {
      push('召唤间隔', `${u.summonInterval}s / ${u.summonCount ?? 1}只`);
      push('存在时长', `${u.lifetime ?? 28}s`);
      push('布依野狗', `HP ${BUYI_WILD_DOG_STATS.hp} · 攻 ${BUYI_WILD_DOG_STATS.damage}`);
    }
    if (u.moveSpeed > 0) {
      push('移速', String(u.moveSpeed));
    }
    if (u.chargeDamageMultiplier) {
      push('冲锋伤害', String(Math.round(u.damage * u.chargeDamageMultiplier)));
    } else if (u.detectRadius) {
      push('反隐半径', String(u.detectRadius));
    } else if (u.lifetime && u.damage > 0) {
      push('存在时长', `${u.lifetime}s`);
    } else if (u.summonCount && u.summonInterval) {
      push(
        '伴随召唤',
        `${u.summonCount}只削弱野狗 (HP ${WEAK_WILD_DOG_STATS.hp}/每${u.summonInterval}s)`
      );
    }
  } else if (card.trap) {
    const t = card.trap;
    push('触发次数', `${t.charges} 次`);
    push('存在时长', `${t.lifetime}s`);
    push('基础伤害', String(t.damage));
    push('破冲锋伤害', String(Math.round(t.damage * t.counterChargerMultiplier)));
    push('触发半径', String(t.triggerRadius));
    push('减速效果', `${Math.round((1 - t.slowFactor) * 100)}%`);
  } else if (card.spell) {
    const s = card.spell;
    push('范围伤害', String(s.damage));
    push('对塔伤害', String(s.towerDamage));
    push('机械/建筑', `${Math.round(s.damage * s.empMechMultiplier)} (1.6×)`);
    push('作用半径', String(s.radius));
    push('眩晕时长', `${s.stunDuration}s / 机械 ${s.empStunDuration}s`);
  }
  const king = TOWER_TEMPLATES_SIDE_0.find((t) => t.role === 'king');
  if (out.length < 6 && king) {
    push('卡牌类型', KIND_LABEL[card.kind]);
  }
  return out.slice(0, 6);
}

class GameClient {
  private ws: WebSocket | null = null;
  private sound = new SoundEngine();
  private graphicsSettings: GraphicsSettings = loadGraphicsSettings();
  private renderer: ArenaRenderer3D;
  private input: ArenaInput;
  private quadUi: QuadUiCanvasRenderer;

  private profileStats: PlayerProfileStats = this.loadProfileStats();
  private deck: CardId[] = this.loadDeckPref();
  private inspectedCard: CardId = 'wild_dog';
  private snapshot: GameStateSnapshot | null = null;
  private authoritativeSnapshot: GameStateSnapshot | null = null;
  private selectedSlot: number | null = null;
  private preview: DeployPreview | null = null;
  private pendingDeploySlot: number | null = null;
  private pendingDeployUntilMs = 0;

  private seenVfxIds = new Set<string>();
  private prevTowerAttackAnim = new Map<string, number>();
  private prevDestroyedTowerIds = new Set<string>();
  private prevAwakeKingIds = new Set<string>();
  private trackedTowerShots = new Map<
    string,
    { role: TowerRole; owner: Side; lastProgress: number; targetX: number }
  >();

  private lastMode: 'bot' | 'quick' | 'room' = 'bot';
  private currentMatchMode: 'bot' | 'pvp' = 'bot';
  private mySide: Side = 0;
  private botDifficulty: BotDifficulty = this.loadBotDifficultyPref();
  private localInfiniteElixir = this.loadInfiniteElixirPref();
  private trayTheme: TrayTheme = this.loadTrayThemePref();

  private lanUrls: string[] = [];
  private resolvedLanUrl = '';
  private wsConnected = false;
  private sessionId = this.loadOrCreateSessionId();
  private resumeToken: string | undefined = this.loadResumeToken();

  // High-level UI mode & modal state driven into QuadUI
  private lobbyTab: LobbyTabKey = 'battle';
  private inActiveMatch = false;
  private waitingForMatch = false;
  private waitingMode: 'quick' | 'room' = 'quick';
  private waitingRoomCode = '';
  private waitingTipText = SPLASH_TIPS[0];
  private modeModalOpen = false;
  private settingsModalOpen = false;
  private resultModalOpen = false;
  private awaitingResumedSnapshot = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  // Room & Server text inputs
  private roomCodeInput = '';
  private serverInput = window.location.host || '127.0.0.1:3000';
  private activeInputField: 'room_code' | 'server_addr' | null = null;

  // Offline 3D Map Showcase & Replay
  private engineModPromise: Promise<typeof import('../server/gameEngine.js')> | null = null;
  private botModPromise: Promise<typeof import('../server/botAI.js')> | null = null;
  private previewMode = false;
  private previewEngine: GameEngine | null = null;
  private previewTickTimer: ReturnType<typeof setInterval> | null = null;
  private previewToggleIdx = 0;

  private replayMode = false;
  private replayData: MatchReplayItem | null = null;
  private replayEngine: GameEngine | null = null;
  private replayBot: BotAI | null = null;
  private replayActionCursor = 0;
  private replayTimer: ReturnType<typeof setInterval> | null = null;
  private replayPaused = false;
  private replaySpeed: 1 | 2 | 4 = 1;
  private replayViewSide: Side = 0;
  private replaysLoading = false;
  private replaySummaries: ReplaySummaryItem[] = [];

  // Battle & Result HUD animation timelines rendered inside QuadUI
  private prevMyCrowns = 0;
  private prevEnemyCrowns = 0;
  private prevElixirFloor = -1;
  private announcedDouble = false;
  private announced30s = false;
  private announcedOvertime = false;
  private announcedEndingSoonPhase: '' | 'playing' | 'overtime' = '';
  private lastCountdownSec = -1;
  private elixirFullSoundArmed = true;

  private vsBannerStartAtMs = 0;
  private vsBannerMode: 'bot' | 'pvp' = 'bot';
  private vsBannerActive = false;

  private centerBannerTitle = '';
  private centerBannerSub = '';
  private centerBannerColor = '#FFE24D';
  private centerBannerUntilMs = 0;

  private midfieldCrownName = '';
  private midfieldCrownCount = 0;
  private midfieldCrownUntilMs = 0;

  // Hand animation states
  private prevHandCardIds: Array<CardId | null> = [null, null, null, null];
  private prevHandAffordable: boolean[] = [false, false, false, false];
  private handCycleSlideStartMs: number[] = [0, 0, 0, 0];
  private handReadyFlashStartMs: number[] = [0, 0, 0, 0];
  private pendingOpeningCardDeal = false;
  private openingDealStartMs = 0;

  // Post-match result state
  private resultTitle = '对局结束';
  private resultTitleColor = '#FFE24D';
  private resultSub = '';
  private resultEnemyName = '校园 AI · 普通';
  private resultMySub = '';
  private resultDeltaText = '';
  private resultMyCrowns = 0;
  private resultEnemyCrowns = 0;
  private resultStartMs = 0;
  private resultCanRematch = true;
  private resultTimers: ReturnType<typeof setTimeout>[] = [];

  // Toast state
  private toastText = '';
  private toastUntilMs = 0;

  // Scroll & Pointer state for QuadUI Canvas
  private scrollOffsets: Record<string, number> = { deck_pool: 0, replays: 0 };
  private lastLayers: QuadUiLayerEval[] = [];
  private pressedHitId: string | null = null;
  private pressedAtMs = 0;
  private activeQuadPointerId: number | null = null;
  private scrollDragKey: string | null = null;
  private scrollDragStartY = 0;
  private scrollDragStartOffset = 0;
  private scrollDragMoved = false;

  // Hand slot drag state started from QuadUI hand card tile
  private handPointerDownSlot: number | null = null;
  private handPointerStartClient = { x: 0, y: 0 };
  private handPointerDragging = false;
  private dragDesignPos: { x: number; y: number } | null = null;
  private dragCardMeta: {
    id: CardId;
    cost: number;
    rarity: 'common' | 'rare' | 'epic' | 'legendary';
  } | null = null;

  // Splash ceremony state (preserved intact)
  private splashTimers: ReturnType<typeof setTimeout>[] = [];
  private splashExitTimer: ReturnType<typeof setTimeout> | null = null;
  private splashActive = false;
  private splashRunId = 0;
  private animRafMap = new WeakMap<HTMLElement, Map<string, number>>();
  private rafId: number | null = null;

  // Minimal DOM refs
  private gameShellEl = document.getElementById('game-shell')!;
  private glCanvas = document.getElementById('arena-canvas') as HTMLCanvasElement;
  private hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
  private quadUiCanvas = document.getElementById('quad-ui-canvas') as HTMLCanvasElement;
  private nativeInputEl = document.getElementById('quad-ui-input-overlay') as HTMLInputElement;
  private crownFlightLayerEl = document.getElementById('crown-flight-layer')!;

  private splashOverlayEl = document.getElementById('splash-overlay')!;
  private splashGateEl = document.getElementById('splash-gate')!;
  private splashStageLogoEl = document.getElementById('splash-stage-logo')!;
  private splashStageLoadingEl = document.getElementById('splash-stage-loading')!;
  private splashProgressFillEl = document.getElementById('splash-progress-fill')!;
  private splashProgressPctEl = document.getElementById('splash-progress-pct')!;
  private splashTipEl = document.getElementById('splash-tip')!;

  constructor() {
    document.body.classList.toggle('no-glass-blur', !this.graphicsSettings.glassBlur);
    this.renderer = new ArenaRenderer3D(this.glCanvas, this.hudCanvas, this.graphicsSettings);
    this.quadUi = new QuadUiCanvasRenderer(this.quadUiCanvas);

    this.input = new ArenaInput(this.glCanvas, this.renderer, {
      getSelectedSlot: () => this.selectedSlot,
      getSelectedCardId: () =>
        this.selectedSlot !== null && this.snapshot
          ? this.snapshot.hand[this.selectedSlot] ?? null
          : null,
      isPreviewOrbit: () => this.previewMode,
      isMatchActive: () =>
        this.inActiveMatch &&
        !this.previewMode &&
        !this.replayMode &&
        !this.resultModalOpen &&
        !this.settingsModalOpen &&
        !this.modeModalOpen &&
        !this.waitingForMatch,
      selectSlot: (slot) => {
        this.selectedSlot = slot;
      },
      onDeployCard: (slot, wx, wy) => {
        this.playCard(slot, wx, wy);
      },
      onPreviewChange: (preview) => {
        this.preview = preview;
      },
      onDragGhostMove: (cardId, cx, cy) => {
        if (!cardId) {
          this.dragDesignPos = null;
          this.dragCardMeta = null;
          return;
        }
        const def = CARD_DEFS[cardId];
        this.dragCardMeta = { id: cardId, cost: def.cost, rarity: def.rarity };
        this.dragDesignPos = this.quadUi.clientToDesign(cx, cy);
      }
    });

    this.snapshot = createShowcaseSnapshot();
    this.bindQuadUiEvents();
    this.bindGlobalEvents();
    void this.initSplash();
    void this.fetchLanInfo();
    void this.fetchAndRenderReplays(false);
    this.connectWs();

    this.ensureRenderLoop();
  }

  private getOpponentDisplayName(mode: 'bot' | 'pvp' = this.currentMatchMode): string {
    if (mode !== 'bot') return '联机对手';
    return `校园 AI · ${DIFF_LABEL[this.botDifficulty]}`;
  }

  private shouldRenderLoop(): boolean {
    if (this.disposed || document.hidden) return false;
    return true;
  }

  private ensureRenderLoop(): void {
    if (this.rafId !== null || !this.shouldRenderLoop()) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private loop(ts: number): void {
    this.rafId = null;
    if (!this.shouldRenderLoop()) return;

    const showSplash = !this.splashOverlayEl.classList.contains('hidden');
    if (!showSplash) {
      const render3D = this.inActiveMatch || this.previewMode || this.replayMode;
      if (render3D) {
        this.renderer.render(this.snapshot, this.inputCardId(), this.preview, ts / 1000);
      }
      this.renderQuadUiFrame(ts);
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private inputCardId(): CardId | null {
    if (this.selectedSlot === null || !this.snapshot) return null;
    return this.snapshot.hand[this.selectedSlot] ?? null;
  }

  private getActiveScreenKeys(): QuadScreenKey[] {
    const keys: QuadScreenKey[] = [];
    if (this.waitingForMatch) {
      keys.push('waiting');
    } else if (this.previewMode) {
      keys.push('sandbox_hud');
    } else if (this.replayMode) {
      keys.push('replay_hud');
    } else if (this.inActiveMatch) {
      keys.push('battle_hud');
    } else if (!this.resultModalOpen) {
      if (this.lobbyTab === 'deck') keys.push('lobby_deck');
      else if (this.lobbyTab === 'ency') keys.push('lobby_ency');
      else if (this.lobbyTab === 'replays') keys.push('lobby_replays');
      else keys.push('lobby_battle');
    }

    if (this.resultModalOpen) {
      keys.push('result_overlay');
    }
    if (this.modeModalOpen) {
      keys.push('modal_modes');
    }
    if (this.settingsModalOpen) {
      keys.push('modal_settings');
    }
    if (this.toastText && performance.now() < this.toastUntilMs) {
      keys.push('toast');
    }
    return keys;
  }

  private buildQuadUiState(nowMs: number): QuadUiState {
    const s = this.profileStats;
    const level = Math.min(99, 1 + Math.floor(s.xp / 100));
    const xpWithin = s.xp % 100;
    const totalCost = this.deck.reduce((sum, id) => sum + CARD_DEFS[id].cost, 0);
    const avgCost = this.deck.length > 0 ? (totalCost / this.deck.length).toFixed(1) : '0.0';

    const deckItems: QuadUiRepeatItem[] = this.deck.map((id) => {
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
      const inDeck = this.deck.includes(id);
      const selectedEncy = this.lobbyTab === 'ency' ? this.inspectedCard === id : inDeck;
      return {
        id: card.id,
        label: card.name,
        artKey: card.id,
        cost: card.cost,
        rarity: card.rarity,
        selected: selectedEncy,
        badge: this.lobbyTab === 'deck' && inDeck ? '出战' : '',
        action: this.lobbyTab === 'ency' ? 'select_ency_card' : 'toggle_deck_card',
        param: card.id
      };
    });

    const replayItems: QuadUiRepeatItem[] =
      this.replaySummaries.length > 0
        ? this.replaySummaries.map((r) => {
            const c0 = Math.trunc(Number(r.crowns?.[0]) || 0);
            const c1 = Math.trunc(Number(r.crowns?.[1]) || 0);
            const durSec = Math.round(r.durationTicks * TICK_DT);
            const durText = this.formatClockSec(durSec);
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
              label: this.replaysLoading ? '正在加载 3D 战报…' : '暂无已完赛战报',
              sub: '完成一局人机或联机对战后可 1:1 3D 复盘',
              action: 'refresh_replays',
              param: ''
            }
          ];

    const inspCard = CARD_DEFS[this.inspectedCard];
    const encySpecs = buildEncySpecItems(inspCard);

    // Live Battle Snapshot state
    const snap = this.snapshot ?? createShowcaseSnapshot();
    const isInfinite = Boolean(snap.infiniteElixir);
    const secs = Math.max(0, Math.ceil(snap.timeRemaining));
    const timerText = this.formatClockSec(secs);
    const isOvertime = snap.phase === 'overtime';
    const isDouble = snap.doubleElixir || isOvertime;
    const myC = snap.crowns[snap.mySide] ?? 0;
    const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0] ?? 0;
    const elixirFloor = isInfinite ? '∞' : String(Math.floor(snap.elixir));
    const elixirRatio = isInfinite ? 1 : clamp(snap.elixir / Math.max(1, snap.maxElixir), 0, 1);
    const elixirFullPulse = !isInfinite && snap.elixir >= snap.maxElixir - 0.01;

    // VS Intro 3-beat banner overlay text calculation
    let showBanner = nowMs < this.centerBannerUntilMs && Boolean(this.centerBannerTitle);
    let bannerTitle = this.centerBannerTitle;
    let bannerSub = this.centerBannerSub;
    let bannerColor = this.centerBannerColor;

    if (this.vsBannerActive && this.inActiveMatch) {
      const dt = nowMs - this.vsBannerStartAtMs;
      if (dt < 380) {
        showBanner = true;
        bannerTitle = '摩登都市校园';
        bannerSub = '⚔ 一阶竞技场';
        bannerColor = '#FFE885';
      } else if (dt < 900) {
        showBanner = true;
        bannerTitle = 'VS';
        bannerSub = `校园战术家 vs ${this.getOpponentDisplayName(this.vsBannerMode)}`;
        bannerColor = '#FFE24D';
      } else if (dt < 1420) {
        showBanner = true;
        bannerTitle = '开战!';
        bannerSub = '部署卡牌推进防御塔';
        bannerColor = '#FFFFFF';
      } else {
        this.vsBannerActive = false;
      }
    }

    // Countdown 10..1 heat override when active inside match
    if (
      (this.inActiveMatch || this.replayMode) &&
      snap.phase !== 'ended' &&
      secs >= 1 &&
      secs <= 10 &&
      !this.vsBannerActive
    ) {
      showBanner = true;
      bannerTitle = String(secs);
      bannerSub = isOvertime ? '加时赛最后读秒!' : '倒计时';
      bannerColor =
        secs === 10
          ? '#FFFFFF'
          : secs >= 7
            ? '#FFE066'
            : secs >= 4
              ? '#FF9130'
              : '#FF4545';
    }

    // Card hand items + charging curtain + cycle slide + deal stagger + ready flash
    const handItems: QuadUiRepeatItem[] = snap.hand.map((cid, idx) => {
      const card = CARD_DEFS[cid];
      const affordable = isInfinite || snap.elixir + 1e-4 >= card.cost;
      const selected = this.selectedSlot === idx;
      const curtainRatio = affordable ? 0 : clamp(1 - snap.elixir / Math.max(1, card.cost), 0, 1);

      const cycleDt = nowMs - (this.handCycleSlideStartMs[idx] || 0);
      const cycleSlide = cycleDt >= 0 && cycleDt < 260 ? clamp(1 - cycleDt / 260, 0, 1) : 0;

      const dealDt = this.pendingOpeningCardDeal ? nowMs - this.openingDealStartMs - idx * 60 : 999;
      const dealDelay =
        this.pendingOpeningCardDeal && dealDt < 240 ? clamp(1 - Math.max(0, dealDt) / 240, 0, 1) : 0;

      const flashDt = nowMs - (this.handReadyFlashStartMs[idx] || 0);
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

    if (this.pendingOpeningCardDeal && nowMs - this.openingDealStartMs > 600) {
      this.pendingOpeningCardDeal = false;
    }

    const nextCard = CARD_DEFS[snap.nextCard] ?? CARD_DEFS[DEFAULT_DECK[4]];

    // Replay HUD metrics
    const repCurSec = this.replayEngine ? this.replayEngine.tick * TICK_DT : 0;
    const repTotSec = this.replayData ? Math.max(repCurSec, this.replayData.durationTicks * TICK_DT) : 180;
    const replayRatio = repTotSec > 0 ? clamp(repCurSec / repTotSec, 0, 1) : 0;

    // Result screen animated 3-crown stamping timeline
    const resultElapsed = this.resultModalOpen ? Math.max(0, nowMs - this.resultStartMs) : 0;
    const showEnemyCrown = (idx: number): boolean =>
      this.resultModalOpen && this.resultEnemyCrowns > idx && resultElapsed >= 140 + idx * 200;
    const showMyCrown = (idx: number): boolean =>
      this.resultModalOpen && this.resultMyCrowns > idx && resultElapsed >= 220 + idx * 280;

    const gfx = this.graphicsSettings;
    const gScale = gfx.dprCap >= 2 ? 'high' : gfx.dprCap >= 1.5 ? 'med' : 'low';
    const pressAnim = this.pressedHitId ? clamp(1 - (nowMs - this.pressedAtMs) / 140, 0.72, 1) : 1;

    const winRate =
      s.wins + s.losses + s.draws > 0
        ? `${Math.round((s.wins / (s.wins + s.losses + s.draws)) * 100)}%`
        : '--';

    const state: QuadUiState = {
      flags: {
        hasWaitingCode: Boolean(this.waitingRoomCode),
        modeModalOpen: this.modeModalOpen,
        settingsModalOpen: this.settingsModalOpen,
        inLobby: !this.inActiveMatch && !this.previewMode && !this.replayMode && !this.waitingForMatch,
        showServerConfig: false,
        isBotMatch: this.currentMatchMode === 'bot',
        doubleElixir: isDouble,
        opponentDisconnected: this.inActiveMatch && !this.wsConnected && !this.replayMode && !this.previewMode,
        showCenterBanner: showBanner,
        showMidfieldCrownRow: nowMs < this.midfieldCrownUntilMs && this.midfieldCrownCount > 0,
        showResultRibbons: this.resultModalOpen,
        hasToast: Boolean(this.toastText && nowMs < this.toastUntilMs),
        elixirFullPulse,
        focusRoomCode: this.activeInputField === 'room_code',
        focusServer: this.activeInputField === 'server_addr',
        enemyCrown0: showEnemyCrown(0),
        enemyCrown1: showEnemyCrown(1),
        enemyCrown2: showEnemyCrown(2),
        myCrown0: showMyCrown(0),
        myCrown1: showMyCrown(1),
        myCrown2: showMyCrown(2),
        myCrownBurst0: showMyCrown(0),
        myCrownBurst1: showMyCrown(1),
        myCrownBurst2: showMyCrown(2),
        midCrown0: this.midfieldCrownCount >= 1,
        midCrown1: this.midfieldCrownCount >= 2,
        midCrown2: this.midfieldCrownCount >= 3
      },
      strings: {
        level: `Lv.${level}`,
        xpText: `${xpWithin}/100`,
        trophiesText: s.trophies.toLocaleString('en-US'),
        crownsTotalText: String(s.totalCrowns),
        playerName: '校园战术家',
        onlineText: this.wsConnected ? '在线 · 就绪' : '重连中',
        muteIcon: this.sound.muted ? 'volume_off' : 'volume_on',
        recordSummary: `胜 ${s.wins} · 负 ${s.losses} · 胜率 ${winRate}`,
        deckAvgElixirText: avgCost,
        deckAvgElixir: avgCost,
        deckAvgElixirLabel: `均费 ${avgCost}`,
        battleModeSub: `人机 · ${DIFF_LABEL[this.botDifficulty]}`,
        allCardsCountText: `${ALL_CARD_IDS.length} 张`,
        encyCardId: inspCard.id,
        encyCardArt: inspCard.id,
        encyCardRarity: inspCard.rarity,
        encyCardName: `${inspCard.name} · ${inspCard.cost}圣水`,
        encyRarityLabel: RARITY_LABEL[inspCard.rarity],
        encyTypeLabel: KIND_LABEL[inspCard.kind],
        encySummary: inspCard.summary,
        encyCounterTip: inspCard.counterTip,
        waitingTitle: this.waitingMode === 'room' ? '好友房已创建 · 等待加入' : '正在匹配对手…',
        waitingCode: this.waitingRoomCode,
        waitingSub:
          this.waitingMode === 'room'
            ? `局域网访问: ${this.resolvedLanUrl || window.location.origin}`
            : '等待另一位玩家进入对局',
        waitingTip: this.waitingTipText,
        botDiffLabel: DIFF_LABEL[this.botDifficulty],
        diffEasyVariant: this.botDifficulty === 'easy' ? 'green' : 'steel',
        diffNormalVariant: this.botDifficulty === 'normal' ? 'gold' : 'steel',
        diffHardVariant: this.botDifficulty === 'hard' ? 'red' : 'steel',
        roomCodeInput: this.roomCodeInput,
        trayWoodVariant: this.trayTheme === 'wood' ? 'gold' : 'steel',
        trayRoyalVariant: this.trayTheme === 'royal' ? 'gold' : 'steel',
        trayObsidianVariant: this.trayTheme === 'obsidian' ? 'gold' : 'steel',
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
        infVariant: this.localInfiniteElixir ? 'green' : 'steel',
        infLabel: `无限圣水: ${this.localInfiniteElixir ? '开' : '关'}`,
        serverInput: this.serverInput,
        lanInfoText: `局域网: ${this.resolvedLanUrl || window.location.origin}`,
        enemyName: this.replayMode
          ? this.replayViewSide === 0
            ? '红方对手'
            : '蓝方对手'
          : this.getOpponentDisplayName(this.currentMatchMode),
        timerLabel: isOvertime ? '加时赛:' : '剩余时间:',
        timerLabelColor: isOvertime ? '#FDA4AF' : isDouble ? '#FFE24D' : '#CBD5E1',
        timerText,
        enemyCrowns: String(enemyC),
        myCrowns: String(myC),
        disconnectText: `连接中断 · 第 ${Math.max(1, this.reconnectAttempts)} 次重连中`,
        battleInfVariant: isInfinite ? 'green' : 'dark_pill',
        trayTheme: this.trayTheme,
        nextCardId: nextCard.id,
        nextCardArt: nextCard.id,
        nextCardRarity: nextCard.rarity,
        nextCardName: nextCard.name,
        elixirText: elixirFloor,
        elixirFullText: elixirFullPulse ? '圣水已满!' : '',
        centerBannerTitle: bannerTitle,
        centerBannerSub: bannerSub,
        centerBannerColor: bannerColor,
        midfieldCrownName: this.midfieldCrownName,
        replayPauseLabel: this.replayPaused ? '继续' : '暂停',
        replaySpeedLabel: `${this.replaySpeed}×`,
        replaySideLabel: this.replayViewSide === 0 ? '蓝方视角' : '红方视角',
        replayTimeText: `${this.formatClockSec(repCurSec)} / ${this.formatClockSec(repTotSec)}`,
        resultTitle: this.resultTitle,
        resultTitleColor: this.resultTitleColor,
        resultSub: this.resultSub,
        resultEnemyName: this.resultEnemyName,
        resultEnemySub: '摩登都市校园',
        resultMySub: this.resultMySub || '摩登都市校园',
        resultDeltaText: this.resultDeltaText,
        toastText: this.toastText
      },
      numbers: {
        xpRatio: xpWithin / 100,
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
      scrollOffsets: this.scrollOffsets,
      pressedId: this.pressedHitId ?? undefined,
      pressAnim
    };

    return state;
  }

  private renderQuadUiFrame(nowMs: number): void {
    const screens = this.getActiveScreenKeys();
    const state = this.buildQuadUiState(nowMs);
    const layers = this.quadUi.evaluateLayers(screens, state);
    this.lastLayers = layers;

    // Clamp scroll offsets to true evaluated heights
    for (const layer of layers) {
      for (const [k, contentH] of Object.entries(layer.layout.scrollContentHeights)) {
        const viewH = layer.layout.scrollViewportHeights[k] ?? 0;
        const maxScroll = Math.max(0, contentH - viewH);
        this.scrollOffsets[k] = clamp(this.scrollOffsets[k] ?? 0, 0, maxScroll);
      }
    }

    this.quadUi.renderLayers(layers, state, nowMs / 1000, {
      dragSlot: this.handPointerDragging ? this.handPointerDownSlot : null,
      dragDesignPos: this.dragDesignPos,
      dragCard: this.dragCardMeta
    });

    this.syncNativeInputOverlay(layers);
  }

  private syncNativeInputOverlay(layers: readonly QuadUiLayerEval[]): void {
    if (!this.activeInputField) {
      if (!this.nativeInputEl.classList.contains('hidden')) {
        this.nativeInputEl.classList.add('hidden');
        this.nativeInputEl.blur();
      }
      return;
    }

    const inputs = this.quadUi.findActiveInputs(layers);
    const target: QuadUiInputRect | undefined = inputs.find(
      (i) => i.fieldKey === this.activeInputField
    );
    if (!target) {
      this.closeNativeInputOverlay();
      return;
    }

    const clientRect = this.quadUi.designToClientRect(target.rect);
    if (!clientRect) return;

    this.nativeInputEl.style.left = `${clientRect.left.toFixed(1)}px`;
    this.nativeInputEl.style.top = `${clientRect.top.toFixed(1)}px`;
    this.nativeInputEl.style.width = `${clientRect.width.toFixed(1)}px`;
    this.nativeInputEl.style.height = `${clientRect.height.toFixed(1)}px`;
    this.nativeInputEl.maxLength = target.maxLen;
    this.nativeInputEl.placeholder = target.placeholder;
    this.nativeInputEl.inputMode = target.fieldKey === 'room_code' ? 'numeric' : 'text';

    if (this.nativeInputEl.classList.contains('hidden')) {
      this.nativeInputEl.value =
        target.fieldKey === 'room_code' ? this.roomCodeInput : this.serverInput;
      this.nativeInputEl.classList.remove('hidden');
      this.nativeInputEl.focus({ preventScroll: true });
      this.nativeInputEl.select();
    }
  }

  private openNativeInputOverlay(fieldKey: 'room_code' | 'server_addr'): void {
    this.activeInputField = fieldKey;
    const layers = this.lastLayers;
    this.syncNativeInputOverlay(layers);
    if (!this.nativeInputEl.classList.contains('hidden')) {
      this.nativeInputEl.focus({ preventScroll: true });
    }
  }

  private closeNativeInputOverlay(): void {
    this.activeInputField = null;
    if (!this.nativeInputEl.classList.contains('hidden')) {
      this.nativeInputEl.classList.add('hidden');
      this.nativeInputEl.blur();
    }
  }

  // --------------------------------------------------------------------------
  // Pointer, Wheel & 3D Pass-Through Integration on #quad-ui-canvas
  // --------------------------------------------------------------------------
  private forwardPointerToGlCanvas(type: 'pointerdown' | 'pointermove', src: PointerEvent): void {
    // Cancel any open input focus before touching the 3D field
    if (type === 'pointerdown' && this.activeInputField) {
      this.closeNativeInputOverlay();
    }
    const cloned = new PointerEvent(type, {
      bubbles: false,
      cancelable: true,
      pointerId: src.pointerId,
      pointerType: src.pointerType,
      isPrimary: src.isPrimary,
      button: src.button,
      buttons: src.buttons,
      clientX: src.clientX,
      clientY: src.clientY,
      screenX: src.screenX,
      screenY: src.screenY
    });
    this.glCanvas.dispatchEvent(cloned);
  }

  private handleQuadPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!this.splashOverlayEl.classList.contains('hidden')) return;

    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    if (!pt) return;

    const found = this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y);

    // 3D Arena Pass-Through when hitTestQuadUi returns undefined!
    if (!found) {
      if (this.activeInputField) {
        this.closeNativeInputOverlay();
      }
      if (this.inActiveMatch || this.previewMode) {
        e.preventDefault();
        this.forwardPointerToGlCanvas('pointerdown', e);
      }
      return;
    }

    e.preventDefault();
    const hit = found.hit;

    // Close text overlay if clicking elsewhere
    if (this.activeInputField && hit.action !== 'focus_room_code' && hit.action !== 'focus_server') {
      this.closeNativeInputOverlay();
    }

    // Special handling for hand card slots: short click toggles selection; >6px drag deploys onto 3D arena
    if (hit.action === 'hand_slot_down') {
      const slotIdx = hit.index;
      if (!this.inActiveMatch || !this.snapshot || slotIdx < 0 || slotIdx > 3) return;
      const cardId = this.snapshot.hand[slotIdx];
      if (!cardId) return;
      const card = CARD_DEFS[cardId];
      const affordable =
        Boolean(this.snapshot.infiniteElixir) || this.snapshot.elixir + 1e-4 >= card.cost;
      if (!affordable) {
        this.pressedHitId = hit.id;
        this.pressedAtMs = performance.now();
        this.showToast('圣水不足');
        return;
      }
      this.pressedHitId = hit.id;
      this.pressedAtMs = performance.now();
      this.activeQuadPointerId = e.pointerId;
      this.handPointerDownSlot = slotIdx;
      this.handPointerStartClient = { x: e.clientX, y: e.clientY };
      this.handPointerDragging = false;
      this.dragCardMeta = null;
      this.dragDesignPos = null;
      return;
    }

    this.activeQuadPointerId = e.pointerId;
    this.pressedHitId = hit.id;
    this.pressedAtMs = performance.now();

    if (hit.scrollKey) {
      this.scrollDragKey = hit.scrollKey;
      this.scrollDragStartY = pt.y;
      this.scrollDragStartOffset = this.scrollOffsets[hit.scrollKey] ?? 0;
      this.scrollDragMoved = false;
    } else {
      this.scrollDragKey = null;
      this.scrollDragMoved = false;
    }
  };

  private handleQuadPointerMove = (e: PointerEvent): void => {
    if (!e.isTrusted) return;

    if (
      this.handPointerDownSlot !== null &&
      (this.activeQuadPointerId === null || e.pointerId === this.activeQuadPointerId)
    ) {
      if (!this.handPointerDragging) {
        const dist = Math.hypot(
          e.clientX - this.handPointerStartClient.x,
          e.clientY - this.handPointerStartClient.y
        );
        if (dist > 6 && this.snapshot) {
          const cardId = this.snapshot.hand[this.handPointerDownSlot];
          if (cardId) {
            this.handPointerDragging = true;
            this.input.refreshRect();
            this.input.startCardDrag(
              this.handPointerDownSlot,
              cardId,
              e.clientX,
              e.clientY,
              e.pointerId
            );
          }
        }
      }
      if (this.handPointerDragging && this.snapshot) {
        const cardId = this.snapshot.hand[this.handPointerDownSlot];
        const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
        const overUi = pt ? Boolean(this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y)) : false;
        if (cardId && pt && overUi) {
          const def = CARD_DEFS[cardId];
          this.dragCardMeta = { id: cardId, cost: def.cost, rarity: def.rarity };
          this.dragDesignPos = pt;
          this.preview = null;
        }
      }
      return;
    }

    if (this.scrollDragKey && e.pointerId === this.activeQuadPointerId) {
      const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
      if (pt) {
        const dy = pt.y - this.scrollDragStartY;
        if (Math.abs(dy) > 5) {
          this.scrollDragMoved = true;
          this.pressedHitId = null;
        }
        this.applyScrollDelta(this.scrollDragKey, this.scrollDragStartOffset - dy, true);
      }
      return;
    }

    if (
      (this.inActiveMatch || this.previewMode) &&
      !this.modeModalOpen &&
      !this.settingsModalOpen &&
      !this.resultModalOpen
    ) {
      const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
      const hit = pt ? this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y) : undefined;
      if (!hit) {
        this.forwardPointerToGlCanvas('pointermove', e);
      } else if (this.preview) {
        this.preview = null;
      }
    }
  };

  private handleQuadPointerUp = (e: PointerEvent): void => {
    if (!e.isTrusted) return;

    if (
      this.handPointerDownSlot !== null &&
      (this.activeQuadPointerId === null || e.pointerId === this.activeQuadPointerId)
    ) {
      const slot = this.handPointerDownSlot;
      const wasDragged = this.handPointerDragging;
      this.handPointerDownSlot = null;
      this.handPointerDragging = false;
      this.activeQuadPointerId = null;
      this.pressedHitId = null;
      this.dragDesignPos = null;
      this.dragCardMeta = null;

      if (!wasDragged) {
        // Short tap on card slot: toggle selection state cleanly
        this.selectedSlot = this.selectedSlot === slot ? null : slot;
      } else {
        // Capture phase: cancel drag if released back over a blocking UI element (e.g. tray)
        const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
        const overUi = pt ? Boolean(this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y)) : false;
        if (overUi) {
          this.input.cancelDrag();
          this.selectedSlot = null;
        }
      }
      return;
    }

    if (this.activeQuadPointerId !== null && e.pointerId !== this.activeQuadPointerId) {
      return;
    }

    const wasScrollMoved = this.scrollDragMoved;
    const pressedId = this.pressedHitId;
    this.activeQuadPointerId = null;
    this.pressedHitId = null;
    this.scrollDragKey = null;
    this.scrollDragMoved = false;

    if (wasScrollMoved) return;

    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    if (!pt) return;

    const found = this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y);
    if (!found) return;

    if (pressedId && found.hit.id === pressedId) {
      this.dispatchQuadAction(found.hit);
    }
  };

  private handleQuadPointerCancel = (e: PointerEvent): void => {
    if (!e.isTrusted) return;

    if (this.handPointerDownSlot !== null) {
      this.handPointerDownSlot = null;
      this.handPointerDragging = false;
      this.dragDesignPos = null;
      this.dragCardMeta = null;
      this.input.cancelDrag();
    }
    if (this.activeQuadPointerId === e.pointerId) {
      this.activeQuadPointerId = null;
      this.pressedHitId = null;
      this.scrollDragKey = null;
      this.scrollDragMoved = false;
    }
  };

  private handleQuadWheel = (e: WheelEvent): void => {
    if (!this.splashOverlayEl.classList.contains('hidden')) return;
    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    const found = pt ? this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y) : undefined;

    if (this.previewMode && !found) {
      e.preventDefault();
      this.renderer.adjustPreviewOrbit(0, 0, e.deltaY);
      return;
    }

    const scrollKey =
      found?.hit.scrollKey ??
      (!this.inActiveMatch && !this.waitingForMatch && !this.modeModalOpen && !this.settingsModalOpen
        ? this.lobbyTab === 'deck'
          ? 'deck_pool'
          : this.lobbyTab === 'replays'
            ? 'replays'
            : null
        : null);

    if (scrollKey) {
      e.preventDefault();
      this.applyScrollDelta(scrollKey, (this.scrollOffsets[scrollKey] ?? 0) + e.deltaY * 0.65, true);
    }
  };

  private applyScrollDelta(key: string, targetOffset: number, absolute = false): void {
    let maxScroll = 0;
    for (const layer of this.lastLayers) {
      const contentH = layer.layout.scrollContentHeights[key];
      const viewH = layer.layout.scrollViewportHeights[key];
      if (contentH !== undefined && viewH !== undefined) {
        maxScroll = Math.max(maxScroll, contentH - viewH);
      }
    }
    const base = absolute ? targetOffset : (this.scrollOffsets[key] ?? 0) + targetOffset;
    this.scrollOffsets[key] = clamp(base, 0, Math.max(0, maxScroll));
  }

  private bindQuadUiEvents(): void {
    this.quadUiCanvas.addEventListener('pointerdown', this.handleQuadPointerDown);
    window.addEventListener('pointermove', this.handleQuadPointerMove);
    window.addEventListener('pointerup', this.handleQuadPointerUp, true);
    window.addEventListener('pointercancel', this.handleQuadPointerCancel, true);
    this.quadUiCanvas.addEventListener('wheel', this.handleQuadWheel, { passive: false });
    this.quadUiCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.nativeInputEl.addEventListener('input', () => {
      if (this.activeInputField === 'room_code') {
        const cleaned = this.nativeInputEl.value.replace(/\D/g, '').slice(0, 4);
        this.nativeInputEl.value = cleaned;
        this.roomCodeInput = cleaned;
      } else if (this.activeInputField === 'server_addr') {
        this.serverInput = this.nativeInputEl.value.slice(0, 64);
      }
    });

    this.nativeInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (this.activeInputField === 'room_code') {
          this.closeNativeInputOverlay();
          this.attemptJoinRoom();
        } else if (this.activeInputField === 'server_addr') {
          this.closeNativeInputOverlay();
          this.applyServerAddress();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeNativeInputOverlay();
      }
    });

    this.nativeInputEl.addEventListener('blur', () => {
      this.closeNativeInputOverlay();
    });
  }

  private bindGlobalEvents(): void {
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('online', this.onNetworkOnline);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageUnload);
    window.addEventListener('beforeunload', this.onPageUnload);
    window.addEventListener('keydown', this.onGlobalKeyDown);
  }

  private readonly onWindowResize = (): void => {
    this.renderer.resize();
    this.input.refreshRect();
    this.quadUi.resize();
    this.syncNativeInputOverlay(this.lastLayers);
  };

  private readonly onNetworkOnline = (): void => {
    if (this.disposed || this.wsConnected) return;
    this.reconnectAttempts = 0;
    this.connectWs();
  };

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (!document.hidden) {
      this.ensureRenderLoop();
      if (!this.wsConnected && !this.reconnectTimer) {
        this.connectWs();
      }
    }
  };

  private readonly onPageUnload = (): void => {
    this.dispose();
  };

  private readonly onGlobalKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    const isTyping =
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (e.key === 'Escape') {
      if (this.activeInputField) {
        this.closeNativeInputOverlay();
        return;
      }
      if (this.settingsModalOpen) {
        this.settingsModalOpen = false;
        return;
      }
      if (this.modeModalOpen) {
        this.modeModalOpen = false;
        return;
      }
      if (this.inActiveMatch && !this.previewMode && !this.replayMode) {
        this.selectedSlot = null;
        this.preview = null;
        this.input.cancelDrag();
      }
      return;
    }

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'm' || e.key === 'M') {
      this.toggleSoundMute();
      return;
    }

    if (
      (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') &&
      this.inActiveMatch &&
      !this.previewMode &&
      !this.replayMode &&
      this.snapshot
    ) {
      const idx = Number(e.key) - 1;
      const cid = this.snapshot.hand[idx];
      if (!cid) return;
      const affordable =
        Boolean(this.snapshot.infiniteElixir) || this.snapshot.elixir + 1e-4 >= CARD_DEFS[cid].cost;
      if (!affordable) {
        this.showToast('圣水不足');
        return;
      }
      this.selectedSlot = this.selectedSlot === idx ? null : idx;
    }
  };

  private dispatchQuadAction(hit: QuadHitRect): void {
    const action = hit.action;
    const param = hit.param;

    switch (action) {
      case 'none':
      case 'modal_backdrop':
        return;
      case 'switch_tab': {
        const nextTab = param as LobbyTabKey;
        if (
          nextTab === 'battle' ||
          nextTab === 'deck' ||
          nextTab === 'ency' ||
          nextTab === 'replays'
        ) {
          this.switchLobbyTab(nextTab);
        }
        return;
      }
      case 'start_bot': {
        if (!this.ensureDeckReady()) return;
        this.modeModalOpen = false;
        this.stopPreviewMode();
        this.lastMode = 'bot';
        this.send({
          type: 'START_BOT',
          deck: this.deck,
          infiniteElixir: this.localInfiniteElixir,
          difficulty: this.botDifficulty
        });
        return;
      }
      case 'quick_match': {
        if (!this.ensureDeckReady()) return;
        this.modeModalOpen = false;
        this.stopPreviewMode();
        this.lastMode = 'quick';
        this.send({ type: 'QUICK_MATCH', deck: this.deck });
        return;
      }
      case 'cycle_bot_difficulty': {
        const order: BotDifficulty[] = ['easy', 'normal', 'hard'];
        const next = order[(order.indexOf(this.botDifficulty) + 1) % order.length];
        this.botDifficulty = next;
        this.saveBotDifficultyPref(next);
        this.showToast(`AI 难度: ${DIFF_LABEL[next]}`);
        return;
      }
      case 'set_bot_difficulty': {
        if (param === 'easy' || param === 'normal' || param === 'hard') {
          this.botDifficulty = param;
          this.saveBotDifficultyPref(param);
        }
        return;
      }
      case 'open_mode_modal':
        this.modeModalOpen = true;
        return;
      case 'close_mode_modal':
        this.modeModalOpen = false;
        this.closeNativeInputOverlay();
        return;
      case 'create_room': {
        if (!this.ensureDeckReady()) return;
        this.modeModalOpen = false;
        this.stopPreviewMode();
        this.lastMode = 'room';
        this.send({ type: 'CREATE_ROOM', deck: this.deck });
        return;
      }
      case 'join_room':
        this.attemptJoinRoom();
        return;
      case 'focus_room_code':
        this.openNativeInputOverlay('room_code');
        return;
      case 'focus_server':
        this.openNativeInputOverlay('server_addr');
        return;
      case 'apply_server':
        this.applyServerAddress();
        return;
      case 'toggle_infinite_lobby':
        this.localInfiniteElixir = !this.localInfiniteElixir;
        this.saveInfiniteElixirPref(this.localInfiniteElixir);
        this.showToast(
          this.localInfiniteElixir ? '本地无限圣水已开启（人机生效）' : '本地无限圣水已关闭'
        );
        return;
      case 'toggle_deck_card': {
        const cid = param as CardId;
        if (!ALL_CARD_IDS.includes(cid)) return;
        this.inspectedCard = cid;
        if (this.deck.includes(cid)) {
          if (this.deck.length > 1) {
            this.deck = this.deck.filter((x) => x !== cid);
          } else {
            this.showToast('卡组至少保留 1 张卡牌');
          }
        } else if (this.deck.length < 8) {
          this.deck.push(cid);
        } else {
          this.showToast('卡组已满 8 张，先点掉一张再换入');
        }
        this.saveDeckPref(this.deck);
        return;
      }
      case 'reset_deck':
        this.deck = [...DEFAULT_DECK];
        this.saveDeckPref(this.deck);
        this.showToast('已重置为默认出战卡组');
        return;
      case 'select_ency_card': {
        const cid = param as CardId;
        if (ALL_CARD_IDS.includes(cid)) {
          this.inspectedCard = cid;
        }
        return;
      }
      case 'refresh_replays':
        void this.fetchAndRenderReplays(true);
        return;
      case 'watch_replay':
        if (param) {
          void this.fetchAndStartReplay(param);
        }
        return;
      case 'replay_splash':
        void this.sound.unlockAudio(250);
        void this.startSplashSequence(true);
        return;
      case 'open_settings':
        this.settingsModalOpen = true;
        return;
      case 'close_settings':
        this.settingsModalOpen = false;
        this.closeNativeInputOverlay();
        return;
      case 'set_gfx_preset': {
        const key = param as Exclude<QualityPreset, 'custom'>;
        if (key in QUALITY_PRESETS) {
          this.applyGraphicsUpdate({ ...QUALITY_PRESETS[key] }, key);
        }
        return;
      }
      case 'set_gfx_shadow': {
        if (param === 'high' || param === 'medium' || param === 'off') {
          this.applyGraphicsUpdate({ ...this.graphicsSettings, shadowQuality: param });
        }
        return;
      }
      case 'set_gfx_scale': {
        const nextDpr = param === 'low' ? 1 : param === 'med' ? 1.5 : 2;
        this.applyGraphicsUpdate({ ...this.graphicsSettings, dprCap: nextDpr });
        return;
      }
      case 'toggle_gfx_msaa':
        this.applyGraphicsUpdate({
          ...this.graphicsSettings,
          antialias: !this.graphicsSettings.antialias
        });
        return;
      case 'toggle_gfx_particles':
        this.applyGraphicsUpdate({
          ...this.graphicsSettings,
          particleDensity:
            this.graphicsSettings.particleDensity === 'full' ? 'reduced' : 'full'
        });
        return;
      case 'toggle_gfx_blur':
        this.applyGraphicsUpdate({
          ...this.graphicsSettings,
          glassBlur: !this.graphicsSettings.glassBlur
        });
        return;
      case 'set_tray_theme': {
        if (param === 'wood' || param === 'royal' || param === 'obsidian') {
          this.applyTrayTheme(param, true);
          const names: Record<TrayTheme, string> = {
            wood: '经典橡木',
            royal: '皇家钴蓝',
            obsidian: '曜石金边'
          };
          this.showToast(`已切换 ${names[param]} 托盘样式`);
        }
        return;
      }
      case 'preview_3d':
        this.settingsModalOpen = false;
        this.modeModalOpen = false;
        void this.startPreviewMode();
        return;
      case 'copy_lan_url': {
        const targetUrl = this.resolvedLanUrl || window.location.origin;
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(targetUrl)
            .then(() => this.showToast('已复制局域网地址'))
            .catch(() => this.showToast(`请手动复制：${targetUrl}`));
        } else {
          this.showToast(`局域网地址：${targetUrl}`);
        }
        return;
      }
      case 'preview_fire':
        void this.spawnPreviewTestTarget();
        return;
      case 'preview_reset':
        void this.resetPreviewSandbox();
        return;
      case 'preview_back':
        this.stopPreviewMode();
        this.returnToLobby();
        return;
      case 'cancel_waiting':
        this.waitingForMatch = false;
        this.waitingRoomCode = '';
        this.send({ type: 'CANCEL_MATCH' });
        return;
      case 'toggle_mute':
        this.toggleSoundMute();
        return;
      case 'toggle_infinite_battle':
        if (this.currentMatchMode !== 'bot') return;
        this.localInfiniteElixir = !this.localInfiniteElixir;
        this.saveInfiniteElixirPref(this.localInfiniteElixir);
        this.send({ type: 'SET_INFINITE_ELIXIR', enabled: this.localInfiniteElixir });
        this.showToast(this.localInfiniteElixir ? '无限圣水已开启' : '无限圣水已关闭');
        return;
      case 'leave_match':
        if (this.replayMode) {
          this.stopReplayMode();
          this.returnToLobby();
          this.switchLobbyTab('replays');
          return;
        }
        this.send({ type: 'LEAVE_ROOM' });
        this.returnToLobby();
        return;
      case 'replay_toggle_pause':
        if (!this.replayMode || !this.replayData) return;
        if (
          this.replayEngine &&
          (this.replayEngine.phase === 'ended' ||
            this.replayEngine.tick >= this.replayData.durationTicks)
        ) {
          void this.startReplayMode(this.replayData);
          return;
        }
        this.replayPaused = !this.replayPaused;
        return;
      case 'replay_set_speed':
        if (!this.replayMode) return;
        this.replaySpeed = this.replaySpeed === 1 ? 2 : this.replaySpeed === 2 ? 4 : 1;
        return;
      case 'replay_flip_side':
        if (!this.replayMode || !this.replayEngine) return;
        this.replayViewSide = this.replayViewSide === 0 ? 1 : 0;
        this.renderer.resetMatchState();
        this.renderer.setMySide(this.replayViewSide);
        this.snapshot = this.replayEngine.getSnapshot(this.replayViewSide);
        return;
      case 'stop_replay':
        this.stopReplayMode();
        this.returnToLobby();
        this.switchLobbyTab('replays');
        return;
      case 'play_again': {
        if (!this.wsConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.showToast('正在连接服务器...');
          return;
        }
        this.clearResultTimers();
        this.resultModalOpen = false;
        if (!this.resultCanRematch || this.lastMode === 'room') {
          this.returnToLobby();
          return;
        }
        if (this.lastMode === 'bot') {
          this.send({
            type: 'START_BOT',
            deck: this.deck,
            infiniteElixir: this.localInfiniteElixir,
            difficulty: this.botDifficulty
          });
        } else {
          this.send({ type: 'QUICK_MATCH', deck: this.deck });
        }
        return;
      }
      case 'back_to_lobby':
        this.send({ type: 'LEAVE_ROOM' });
        this.returnToLobby();
        return;
      default:
        return;
    }
  }

  private attemptJoinRoom(): void {
    if (!this.ensureDeckReady()) return;
    const code = this.roomCodeInput.replace(/\D/g, '').trim();
    this.roomCodeInput = code;
    if (code.length < 4) {
      this.showToast('请输入4位房间号');
      return;
    }
    this.modeModalOpen = false;
    this.stopPreviewMode();
    this.lastMode = 'room';
    this.send({ type: 'JOIN_ROOM', roomCode: code, deck: this.deck });
  }

  private applyServerAddress(): void {
    const clean = this.serverInput.trim();
    if (!clean) {
      this.showToast('请输入服务器地址');
      return;
    }
    this.serverInput = clean;
    this.reconnectAttempts = 0;
    this.connectWs();
    this.showToast(`尝试重连 ${clean}`);
  }

  private toggleSoundMute(): void {
    const nextMuted = !this.sound.muted;
    this.sound.setMuted(nextMuted);
    if (!nextMuted && this.sound.bgmMuted) {
      this.sound.setBgmMuted(false);
    }
    this.showToast(nextMuted ? '音效已静音' : '音效已开启');
  }

  private switchLobbyTab(tab: LobbyTabKey): void {
    this.lobbyTab = tab;
    if (tab === 'replays') {
      void this.fetchAndRenderReplays(false);
    }
  }

  private ensureDeckReady(): boolean {
    if (this.deck.length !== 8) {
      this.showToast(`请选择满 8 张卡牌（当前 ${this.deck.length}/8）`);
      this.switchLobbyTab('deck');
      return false;
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // Persistence & Profile Helpers
  // --------------------------------------------------------------------------
  private loadProfileStats(): PlayerProfileStats {
    const fallback: PlayerProfileStats = {
      wins: 0,
      losses: 0,
      draws: 0,
      totalCrowns: 0,
      trophies: 0,
      xp: 0
    };
    try {
      const raw = window.localStorage.getItem('quad_royale_profile_v1');
      if (!raw) return fallback;
      const p = JSON.parse(raw) as Partial<PlayerProfileStats>;
      return {
        wins: Math.max(0, Math.trunc(Number(p.wins) || 0)),
        losses: Math.max(0, Math.trunc(Number(p.losses) || 0)),
        draws: Math.max(0, Math.trunc(Number(p.draws) || 0)),
        totalCrowns: Math.max(0, Math.trunc(Number(p.totalCrowns) || 0)),
        trophies: Math.max(0, Math.trunc(Number(p.trophies) || 0)),
        xp: Math.max(0, Math.trunc(Number(p.xp) || 0))
      };
    } catch {
      return fallback;
    }
  }

  private saveProfileStats(): void {
    try {
      window.localStorage.setItem('quad_royale_profile_v1', JSON.stringify(this.profileStats));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  private recordMatchResult(outcome: 'win' | 'lose' | 'draw', myCrowns: number): number {
    const crowns = Math.max(0, Math.trunc(myCrowns));
    let trophyDelta = 0;
    if (outcome === 'win') {
      this.profileStats.wins += 1;
      trophyDelta = 30;
      this.profileStats.trophies += trophyDelta;
      this.profileStats.xp += 45 + crowns * 15;
    } else if (outcome === 'draw') {
      this.profileStats.draws += 1;
      trophyDelta = 0;
      this.profileStats.xp += 25 + crowns * 10;
    } else {
      this.profileStats.losses += 1;
      const before = this.profileStats.trophies;
      this.profileStats.trophies = Math.max(0, before - 18);
      trophyDelta = this.profileStats.trophies - before;
      this.profileStats.xp += 18 + crowns * 10;
    }
    this.profileStats.totalCrowns += crowns;
    this.saveProfileStats();
    return trophyDelta;
  }

  private loadTrayThemePref(): TrayTheme {
    try {
      const saved = window.localStorage.getItem('qr_tray_theme');
      if (saved === 'wood' || saved === 'royal' || saved === 'obsidian') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'wood';
  }

  private applyTrayTheme(theme: TrayTheme, persist = true): void {
    this.trayTheme = theme;
    if (persist) {
      try {
        window.localStorage.setItem('qr_tray_theme', theme);
      } catch {
        // Ignore storage errors
      }
    }
  }

  private matchesQualityPreset(cfg: GraphicsSettings, preset: GraphicsSettings): boolean {
    return (
      preset.shadowQuality === cfg.shadowQuality &&
      preset.dprCap === cfg.dprCap &&
      preset.antialias === cfg.antialias &&
      preset.glassBlur === cfg.glassBlur &&
      preset.particleDensity === cfg.particleDensity
    );
  }

  private detectQualityPreset(
    cfg: GraphicsSettings,
    preferredPreset?: QualityPreset
  ): QualityPreset {
    if (
      preferredPreset &&
      preferredPreset !== 'custom' &&
      this.matchesQualityPreset(cfg, QUALITY_PRESETS[preferredPreset])
    ) {
      return preferredPreset;
    }
    const presetNames: Array<Exclude<QualityPreset, 'custom'>> = ['high', 'ultra', 'medium', 'low'];
    for (const name of presetNames) {
      if (this.matchesQualityPreset(cfg, QUALITY_PRESETS[name])) return name;
    }
    return 'custom';
  }

  private applyGraphicsUpdate(
    next: GraphicsSettings,
    explicitPreset?: Exclude<QualityPreset, 'custom'>
  ): void {
    const preferredPreset =
      explicitPreset ?? (next.preset !== 'custom' ? next.preset : this.graphicsSettings.preset);
    const normalized: GraphicsSettings = {
      ...next,
      preset: this.detectQualityPreset(next, preferredPreset)
    };
    this.graphicsSettings = normalized;
    saveGraphicsSettings(normalized);
    document.body.classList.toggle('no-glass-blur', !normalized.glassBlur);
    const { requiresReloadForAA } = this.renderer.applyGraphicsSettings(normalized);
    this.input.refreshRect();
    if (requiresReloadForAA) {
      this.showToast('抗锯齿设置已保存，刷新页面后生效');
    }
  }

  private loadDeckPref(): CardId[] {
    try {
      const raw = window.localStorage.getItem('campus_royale_deck');
      if (!raw) return [...DEFAULT_DECK];
      return validateDeck(JSON.parse(raw));
    } catch {
      return [...DEFAULT_DECK];
    }
  }

  private saveDeckPref(deck: CardId[]): void {
    if (deck.length !== 8) return;
    try {
      window.localStorage.setItem('campus_royale_deck', JSON.stringify(deck));
    } catch {
      // Ignore storage errors
    }
  }

  private loadBotDifficultyPref(): BotDifficulty {
    try {
      const saved = window.localStorage.getItem('campus_royale_bot_difficulty');
      if (saved === 'easy' || saved === 'normal' || saved === 'hard') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'normal';
  }

  private saveBotDifficultyPref(difficulty: BotDifficulty): void {
    try {
      window.localStorage.setItem('campus_royale_bot_difficulty', difficulty);
    } catch {
      // Ignore storage errors
    }
  }

  private loadInfiniteElixirPref(): boolean {
    try {
      return window.localStorage.getItem('campus_royale_infinite_elixir') === 'true';
    } catch {
      return false;
    }
  }

  private saveInfiniteElixirPref(enabled: boolean): void {
    try {
      window.localStorage.setItem('campus_royale_infinite_elixir', String(enabled));
    } catch {
      // Ignore storage errors
    }
  }

  // --------------------------------------------------------------------------
  // Original Two-Stage Opening Splash Ceremony (0 Skip Buttons, Preserved Intact)
  // --------------------------------------------------------------------------
  private restartCssAnimation(el: HTMLElement, cls: string): void {
    let map = this.animRafMap.get(el);
    if (!map) {
      map = new Map<string, number>();
      this.animRafMap.set(el, map);
    }
    const prevRaf = map.get(cls);
    if (prevRaf !== undefined) {
      cancelAnimationFrame(prevRaf);
      map.delete(cls);
    }
    el.classList.remove(cls);
    const id = requestAnimationFrame(() => {
      map?.delete(cls);
      el.classList.add(cls);
    });
    map.set(cls, id);
  }

  private clearSplashTimers(): void {
    for (const timer of this.splashTimers) clearTimeout(timer);
    this.splashTimers = [];
  }

  private scheduleSplashTimer(fn: () => void, ms: number): void {
    this.splashTimers.push(setTimeout(fn, ms));
  }

  private async initSplash(): Promise<void> {
    this.splashOverlayEl.classList.remove('hidden', 'exiting');
    this.splashStageLogoEl.classList.add('hidden');
    this.splashStageLoadingEl.classList.add('hidden');

    const unlocked = this.sound.isAudioUnlocked() || (await this.sound.unlockAudio(120));
    if (this.disposed) return;
    if (this.inActiveMatch) {
      this.finishSplash(false);
      return;
    }
    if (unlocked) {
      void this.startSplashSequence(false);
      return;
    }

    this.splashGateEl.classList.remove('hidden');
    let launched = false;
    const cleanup = (): void => {
      this.splashGateEl.removeEventListener('pointerdown', onTap);
      this.splashGateEl.removeEventListener('touchend', onTap);
      this.splashGateEl.removeEventListener('click', onTap);
      this.splashGateEl.removeEventListener('keydown', onKey);
    };
    const launch = (): void => {
      if (launched || this.disposed) return;
      launched = true;
      cleanup();
      void this.sound.unlockAudio(250);
      if (this.inActiveMatch) {
        this.finishSplash(false);
        return;
      }
      void this.startSplashSequence(false);
    };
    const onTap = (): void => launch();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        launch();
      }
    };
    this.splashGateEl.addEventListener('pointerdown', onTap);
    this.splashGateEl.addEventListener('touchend', onTap);
    this.splashGateEl.addEventListener('click', onTap);
    this.splashGateEl.addEventListener('keydown', onKey);
  }

  private async startSplashSequence(forceReload: boolean): Promise<void> {
    const runId = ++this.splashRunId;
    this.clearSplashTimers();
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    this.splashActive = true;
    this.sound.stopBgm(220, true);

    this.splashGateEl.classList.add('hidden');
    this.splashOverlayEl.classList.remove('hidden', 'exiting');
    this.splashStageLoadingEl.classList.add('hidden');
    this.splashStageLoadingEl.classList.remove('active', 'bark-accent');
    this.splashProgressFillEl.style.width = '0%';
    this.splashProgressPctEl.textContent = '0%';
    this.splashTipEl.textContent = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
    this.splashStageLogoEl.classList.remove('hidden', 'active', 'blackout');

    let glbLoaded = 0;
    let glbTotal = 14;
    let sfxDone = false;
    let assetsReady = false;
    let minDurationDone = false;
    let loadingStageShown = false;
    let displayedPct = 0;

    const computeRealPct = (): number => {
      const glbFrac = glbTotal > 0 ? Math.min(1, glbLoaded / glbTotal) : 1;
      const pct = Math.round(glbFrac * 85 + (sfxDone ? 15 : 0));
      return assetsReady ? 100 : Math.min(99, pct);
    };

    const pushProgressUi = (minFloor = 0): void => {
      if (this.splashRunId !== runId || !this.splashActive || !loadingStageShown) return;
      const target = assetsReady
        ? 100
        : Math.max(displayedPct, Math.min(99, Math.max(minFloor, computeRealPct())));
      if (target !== displayedPct) {
        displayedPct = target;
        this.splashProgressFillEl.style.width = `${target}%`;
        this.splashProgressPctEl.textContent = `${target}%`;
      }
    };

    const tryFinishSplash = (): void => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      if (minDurationDone && assetsReady) {
        pushProgressUi(100);
        this.finishSplash(false);
      }
    };

    const glbWarmup = preloadAllCustomModelsWithProgress((loaded, total) => {
      glbLoaded = loaded;
      glbTotal = Math.max(1, total);
      pushProgressUi();
    }).catch(() => {});

    const sfxWarmup = this.sound
      .preloadSfx(forceReload)
      .then(() => {
        sfxDone = true;
        pushProgressUi();
      })
      .catch(() => {
        sfxDone = true;
        pushProgressUi();
      });

    void Promise.all([glbWarmup, sfxWarmup]).then(() => {
      assetsReady = true;
      pushProgressUi(100);
      tryFinishSplash();
    });

    const info = await this.sound.playSplashIntro({
      forceReload,
      onBarkTrigger: () => {
        if (this.splashRunId !== runId || !this.splashActive) return;
        this.splashStageLoadingEl.classList.add('bark-accent');
      }
    });

    if (this.splashRunId !== runId || !this.splashActive) return;

    this.splashStageLogoEl.style.setProperty('--beat-scale', String(info.beatScale));
    this.restartCssAnimation(this.splashStageLogoEl, 'active');

    const blackoutMs = Math.max(900, info.stage1CutMs - 260);
    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.splashStageLogoEl.classList.add('blackout');
    }, blackoutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      loadingStageShown = true;
      this.splashStageLogoEl.classList.add('hidden');
      this.splashStageLoadingEl.classList.remove('hidden');
      this.restartCssAnimation(this.splashStageLoadingEl, 'active');
      pushProgressUi(8);
    }, info.stage1CutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      minDurationDone = true;
      tryFinishSplash();
    }, info.totalDurationMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      assetsReady = true;
      minDurationDone = true;
      tryFinishSplash();
    }, info.totalDurationMs + 4000);
  }

  private finishSplash(stopAudio = false): void {
    if (!this.splashActive && this.splashOverlayEl.classList.contains('hidden')) return;
    this.splashRunId++;
    this.splashActive = false;
    this.clearSplashTimers();
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    if (stopAudio) {
      this.sound.stopSplashIntro();
    }
    this.splashGateEl.classList.add('hidden');
    if (!this.inActiveMatch) {
      void this.sound.playBgm('lobby', { fadeInMs: 900 });
    }
    void this.sound.preloadSfx();

    if (stopAudio && this.inActiveMatch) {
      this.splashOverlayEl.classList.add('hidden');
      this.splashOverlayEl.classList.remove('exiting');
      this.ensureRenderLoop();
      return;
    }

    this.splashOverlayEl.classList.add('exiting');
    this.splashExitTimer = setTimeout(() => {
      this.splashExitTimer = null;
      if (this.splashActive) return;
      this.splashOverlayEl.classList.add('hidden');
      this.splashOverlayEl.classList.remove('exiting');
      this.ensureRenderLoop();
    }, 360);
  }

  // --------------------------------------------------------------------------
  // Sandbox Preview & Deterministic 3D Replay
  // --------------------------------------------------------------------------
  private loadGameEngineModule(): Promise<typeof import('../server/gameEngine.js')> {
    if (!this.engineModPromise) {
      this.engineModPromise = import('../server/gameEngine.js');
    }
    return this.engineModPromise;
  }

  private loadBotAIModule(): Promise<typeof import('../server/botAI.js')> {
    if (!this.botModPromise) {
      this.botModPromise = import('../server/botAI.js');
    }
    return this.botModPromise;
  }

  private async startPreviewMode(): Promise<void> {
    this.stopReplayMode();
    this.previewMode = true;
    this.authoritativeSnapshot = null;
    this.selectedSlot = null;
    this.preview = null;
    this.input.cancelDrag();
    this.resetCombatAudioState();
    void this.sound.preloadSfx();
    this.renderer.resetMatchState();
    this.renderer.setMySide(0);
    this.renderer.setPreviewOrbit(true);

    this.clearResultTimers();
    this.resultModalOpen = false;
    this.renderer.resize();
    this.input.refreshRect();
    this.ensureRenderLoop();

    const { GameEngine } = await this.loadGameEngineModule();
    if (!this.previewMode || this.disposed) return;

    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = this.previewEngine.getSnapshot(0);
    await this.spawnPreviewTestTarget();

    if (this.previewTickTimer) clearInterval(this.previewTickTimer);
    this.previewTickTimer = setInterval(() => {
      if (!this.previewEngine || document.hidden) return;
      this.previewEngine.step(TICK_DT);
      this.snapshot = this.previewEngine.getSnapshot(0);
      this.triggerVfxAudio(this.snapshot);
    }, 50);

    this.ensureRenderLoop();
  }

  private async resetPreviewSandbox(): Promise<void> {
    this.renderer.resetPreviewCamera();
    if (!this.previewMode) return;
    const { GameEngine } = await this.loadGameEngineModule();
    if (!this.previewMode || this.disposed) return;
    this.resetCombatAudioState();
    this.renderer.resetMatchState();
    this.renderer.setMySide(0);
    this.previewToggleIdx = 0;
    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = this.previewEngine.getSnapshot(0);
    await this.spawnPreviewTestTarget();
  }

  private async spawnPreviewTestTarget(): Promise<void> {
    if (!this.previewEngine) return;
    if (this.previewEngine.phase === 'ended') {
      const { GameEngine } = await this.loadGameEngineModule();
      if (!this.previewMode || this.disposed) return;
      this.resetCombatAudioState();
      this.renderer.resetMatchState();
      this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    }
    const laneX = this.previewToggleIdx % 2 === 0 ? 4.0 : 14.0;
    const showcaseCards: CardId[] = [
      'wild_dog',
      'buyi_kennel',
      'pe_juggernaut',
      'disco_zombie',
      'roller_charger',
      'archery_senior',
      'club_drone'
    ];
    const card = showcaseCards[this.previewToggleIdx % showcaseCards.length];
    this.previewToggleIdx++;
    this.previewEngine.forceHandForTest(1, [card, 'wild_dog', 'pe_juggernaut', 'roller_charger']);
    this.previewEngine.setElixirForTest(1, 10);
    this.previewEngine.playCard(1, 0, laneX, 14.5);
    this.snapshot = this.previewEngine.getSnapshot(0);
  }

  private stopPreviewMode(): void {
    this.previewMode = false;
    this.previewEngine = null;
    this.resetCombatAudioState();
    if (this.previewTickTimer) {
      clearInterval(this.previewTickTimer);
      this.previewTickTimer = null;
    }
    this.renderer.setPreviewOrbit(false);
  }

  private formatClockSec(totalSeconds: number): string {
    const s = Math.max(0, Math.floor(totalSeconds));
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const sec = String(s % 60).padStart(2, '0');
    return `${m}:${sec}`;
  }

  private async fetchAndRenderReplays(showFeedback = false): Promise<void> {
    if (this.replaysLoading) return;
    this.replaysLoading = true;
    try {
      const res = await fetch('/api/replays', { cache: 'no-store' });
      if (!res.ok) {
        this.replaySummaries = [];
        return;
      }
      const payload = (await res.json()) as { replays?: ReplaySummaryItem[] };
      const list = Array.isArray(payload.replays) ? payload.replays : [];
      this.replaySummaries = list;
      if (showFeedback) {
        this.showToast(`已更新 ${list.length} 条战报`);
      }
    } catch {
      this.replaySummaries = [];
    } finally {
      this.replaysLoading = false;
    }
  }

  private async fetchAndStartReplay(replayId: string): Promise<void> {
    try {
      this.showToast('正在加载 3D 战报…');
      const res = await fetch(`/api/replays/${encodeURIComponent(replayId)}`, { cache: 'no-store' });
      if (!res.ok) {
        this.showToast('未找到该条战报记录');
        return;
      }
      const replay = (await res.json()) as MatchReplayItem;
      await this.startReplayMode(replay);
    } catch {
      this.showToast('加载战报失败，请检查网络连接');
    }
  }

  private async startReplayMode(replay: MatchReplayItem): Promise<void> {
    this.stopPreviewMode();
    this.stopReplayMode();
    this.settingsModalOpen = false;
    this.modeModalOpen = false;
    this.input.cancelDrag();
    this.authoritativeSnapshot = null;
    this.inActiveMatch = false;
    this.replayMode = true;
    this.replayData = replay;
    this.replayActionCursor = 0;
    this.replayPaused = false;
    this.replaySpeed = 1;
    this.replayViewSide = 0;

    this.resetCombatAudioState();
    this.prevMyCrowns = 0;
    this.prevEnemyCrowns = 0;
    this.prevElixirFloor = -1;
    this.announcedDouble = false;
    this.announced30s = false;
    this.announcedOvertime = false;
    void this.sound.preloadSfx();

    this.clearResultTimers();
    this.resultModalOpen = false;
    this.renderer.resetMatchState();
    this.renderer.setMySide(this.replayViewSide);
    this.renderer.setPreviewOrbit(false);
    this.renderer.resize();
    this.input.refreshRect();
    this.ensureRenderLoop();

    const [{ GameEngine }, { BotAI }] = await Promise.all([
      this.loadGameEngineModule(),
      this.loadBotAIModule()
    ]);
    if (!this.replayMode || this.disposed) return;

    this.replayEngine = new GameEngine(replay.deck0, replay.deck1, {
      seed: replay.seed,
      infiniteElixirSides: replay.infiniteElixirSides
    });
    this.replayBot =
      replay.mode === 'bot'
        ? new BotAI(1, replay.botDifficulty ?? 'normal', (replay.seed ^ 0x9e3779b9) >>> 0)
        : null;

    this.snapshot = this.replayEngine.getSnapshot(this.replayViewSide);
    this.processSnapshotFeedback(this.snapshot);
    this.showBannerCallout('3D 确定性战报回放', '', '#FFE24D', 1500);
    void this.sound.playBgm('battle', { fadeInMs: 450, fadeOutMs: 350, restart: true });

    if (this.replayTimer) clearInterval(this.replayTimer);
    this.replayTimer = setInterval(() => {
      this.stepReplayPlayback();
    }, 50);
  }

  private stepReplayPlayback(): void {
    if (
      !this.replayMode ||
      this.replayPaused ||
      document.hidden ||
      !this.replayEngine ||
      !this.replayData
    ) {
      return;
    }

    const actions = this.replayData.actions ?? [];
    const applyActionsAtTick = (tick: number): void => {
      while (
        this.replayActionCursor < actions.length &&
        actions[this.replayActionCursor].tick <= tick
      ) {
        const act = actions[this.replayActionCursor++];
        if (act.type === 'infinite_elixir') {
          this.replayEngine?.setInfiniteElixir(act.side, Boolean(act.enabled));
        } else if (
          typeof act.slotIndex === 'number' &&
          typeof act.x === 'number' &&
          typeof act.y === 'number'
        ) {
          this.replayEngine?.playCard(act.side, act.slotIndex, act.x, act.y);
        }
      }
    };

    for (let i = 0; i < this.replaySpeed; i++) {
      if (
        this.replayEngine.phase === 'ended' ||
        this.replayEngine.tick >= this.replayData.durationTicks
      ) {
        applyActionsAtTick(this.replayEngine.tick);
        this.replayPaused = true;
        this.snapshot = this.replayEngine.getSnapshot(this.replayViewSide);
        this.processSnapshotFeedback(this.snapshot);
        this.showBannerCallout('回放结束', this.replayData.winReason || '对局结束', '#FFE24D', 1800);
        return;
      }
      applyActionsAtTick(this.replayEngine.tick);
      this.replayBot?.update(this.replayEngine, TICK_DT);
      this.replayEngine.step(TICK_DT);
    }

    const snap = this.replayEngine.getSnapshot(this.replayViewSide);
    this.snapshot = snap;
    this.triggerVfxAudio(snap);
    this.processSnapshotFeedback(snap);
  }

  private stopReplayMode(): void {
    this.replayMode = false;
    this.replayData = null;
    this.replayEngine = null;
    this.replayBot = null;
    this.replayActionCursor = 0;
    this.replayPaused = false;
    if (this.replayTimer) {
      clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
  }

  // --------------------------------------------------------------------------
  // Networking & Match Lifecycle
  // --------------------------------------------------------------------------
  private async fetchLanInfo(): Promise<void> {
    try {
      const res = await fetch('/api/info');
      if (!res.ok) return;
      const data = (await res.json()) as { lanUrls: string[]; port: number };
      this.lanUrls = data.lanUrls ?? [];
      this.resolvedLanUrl =
        this.lanUrls.length > 0 ? this.lanUrls[0] : `http://localhost:${data.port}`;
    } catch {
      this.resolvedLanUrl = window.location.origin;
    }
  }

  private loadOrCreateSessionId(): string {
    const key = 'campus_royale_session_id';
    try {
      const existing = window.sessionStorage.getItem(key);
      if (existing && existing.trim()) return existing;
      const generated =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(key, generated);
      return generated;
    } catch {
      return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  private loadResumeToken(): string | undefined {
    try {
      const trimmed = window.sessionStorage.getItem('campus_royale_resume_token')?.trim();
      return trimmed ? trimmed : undefined;
    } catch {
      return undefined;
    }
  }

  private saveSessionCredentials(sessionId: string, resumeToken?: string): void {
    try {
      window.sessionStorage.setItem('campus_royale_session_id', sessionId);
      if (resumeToken) {
        window.sessionStorage.setItem('campus_royale_resume_token', resumeToken);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private connectWs(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try {
        prev.close();
      } catch {
        // Ignore stale close
      }
    }

    const rawHost = (this.serverInput || window.location.host).trim();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = /^wss?:\/\//i.test(rawHost)
      ? rawHost.endsWith('/ws')
        ? rawHost
        : `${rawHost.replace(/\/+$/, '')}/ws`
      : `${proto}//${rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.wsConnected = true;
      this.send({
        type: 'HELLO',
        sessionId: this.sessionId,
        ...(this.resumeToken ? { resumeToken: this.resumeToken } : {})
      });
    };

    ws.onmessage = (ev) => {
      if (this.disposed || this.ws !== ws) return;
      if (typeof ev.data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
        return;
      }
      this.handleServerMessage(parsed as ServerMessage);
    };

    ws.onerror = () => {
      // Handled by onclose
    };

    ws.onclose = () => {
      if (this.disposed || this.ws !== ws) return;
      this.ws = null;
      this.wsConnected = false;
      this.authoritativeSnapshot = null;
      this.input.cancelDrag();

      if (this.inActiveMatch) {
        this.showToast('网络断开，正在尝试重连对局…');
      } else if (this.waitingForMatch) {
        this.waitingForMatch = false;
        this.waitingRoomCode = '';
        this.showToast('网络连接已断开，匹配/房间已取消');
      }

      if (!this.reconnectTimer) {
        const delayMs = Math.min(10_000, Math.round(1000 * Math.pow(1.5, this.reconnectAttempts)));
        this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 8);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectWs();
        }, delayMs);
      }
    };
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.showToast('正在连接服务器...');
    }
  }

  private seedResumedMatchState(snap: GameStateSnapshot): void {
    this.prevMyCrowns = snap.crowns[snap.mySide];
    this.prevEnemyCrowns = snap.crowns[snap.mySide === 0 ? 1 : 0];
    this.prevElixirFloor = Math.floor(snap.elixir);
    this.elixirFullSoundArmed = snap.elixir < snap.maxElixir - 0.15;
    this.announcedDouble = snap.doubleElixir;
    this.announced30s = snap.phase !== 'playing' || Math.ceil(snap.timeRemaining) <= 30;
    this.announcedOvertime = snap.phase === 'overtime';
    this.announcedEndingSoonPhase =
      snap.phase !== 'ended' && Math.ceil(snap.timeRemaining) <= 12 ? snap.phase : '';
    this.pendingOpeningCardDeal = false;
    this.prevHandCardIds = [...snap.hand];
    this.prevHandAffordable = snap.hand.map(
      (cid) => Boolean(snap.infiniteElixir) || snap.elixir + 1e-4 >= CARD_DEFS[cid].cost
    );

    this.seenVfxIds.clear();
    for (const v of snap.vfx) this.seenVfxIds.add(v.id);
    this.prevTowerAttackAnim.clear();
    this.prevDestroyedTowerIds.clear();
    this.prevAwakeKingIds.clear();
    for (const t of snap.towers) {
      this.prevTowerAttackAnim.set(t.id, t.attackAnim);
      if (t.destroyed) this.prevDestroyedTowerIds.add(t.id);
      if (t.role === 'king' && t.awake) this.prevAwakeKingIds.add(t.id);
    }
    this.trackedTowerShots.clear();

    if (snap.phase === 'overtime' || snap.doubleElixir) {
      void this.sound
        .playBgm('overtime', { fadeInMs: 350, keepCurrentIfMissing: true })
        .then((played) => {
          if (!played && this.inActiveMatch) {
            void this.sound.playBgm('battle', { fadeInMs: 350, resumeCurrent: true });
          }
        });
    } else {
      void this.sound.playBgm('battle', { fadeInMs: 350, resumeCurrent: true });
    }
  }

  private consumeAuthoritativeSnapshot(snap: GameStateSnapshot): void {
    this.authoritativeSnapshot = snap;
    this.snapshot = snap;
    if (this.awaitingResumedSnapshot) {
      this.awaitingResumedSnapshot = false;
      this.seedResumedMatchState(snap);
    } else {
      this.triggerVfxAudio(snap);
    }
    this.processSnapshotFeedback(snap);
    this.ensureRenderLoop();
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'SESSION_READY': {
        this.sessionId = msg.sessionId;
        if (typeof msg.resumeToken === 'string' && msg.resumeToken.trim()) {
          this.resumeToken = msg.resumeToken.trim();
        }
        this.saveSessionCredentials(this.sessionId, this.resumeToken);
        if (!msg.resumed) {
          if (this.inActiveMatch) {
            this.inActiveMatch = false;
            this.returnToLobby();
            this.showToast('对局已结束，已返回大厅');
          } else if (this.waitingForMatch) {
            this.waitingForMatch = false;
            this.waitingRoomCode = '';
            this.showToast('匹配连接已重置，请重新发起');
          }
        }
        break;
      }
      case 'OPPONENT_STATUS': {
        if (!msg.connected) {
          this.showBannerCallout(
            '对手网络波动',
            `等待重连（${msg.graceSeconds ?? 18}秒）`,
            '#FFE24D',
            2200
          );
        } else {
          this.showToast('对手已重新连接');
        }
        break;
      }
      case 'ROOM_CREATED': {
        this.waitingForMatch = true;
        this.waitingMode = 'room';
        this.waitingRoomCode = msg.roomCode;
        this.waitingTipText = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
        break;
      }
      case 'MATCH_WAITING': {
        this.waitingForMatch = true;
        this.settingsModalOpen = false;
        this.modeModalOpen = false;
        this.closeNativeInputOverlay();
        this.waitingTipText = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
        if (msg.mode === 'room' && msg.roomCode) {
          this.waitingMode = 'room';
          this.waitingRoomCode = msg.roomCode;
        } else {
          this.waitingMode = 'quick';
          this.waitingRoomCode = '';
        }
        this.ensureRenderLoop();
        break;
      }
      case 'MATCH_STARTED': {
        this.settingsModalOpen = false;
        this.modeModalOpen = false;
        this.closeNativeInputOverlay();
        this.stopPreviewMode();
        this.stopReplayMode();
        this.input.cancelDrag();
        this.waitingForMatch = false;
        this.waitingRoomCode = '';
        this.inActiveMatch = true;
        this.mySide = msg.mySide;
        this.currentMatchMode = msg.mode;
        this.lastMode = msg.mode === 'bot' ? 'bot' : msg.roomCode ? 'room' : 'quick';
        this.finishSplash(true);
        void this.sound.preloadSfx();

        this.authoritativeSnapshot = null;
        this.snapshot = null;
        this.selectedSlot = null;
        this.preview = null;
        this.pendingDeploySlot = null;
        this.pendingDeployUntilMs = 0;
        this.resetCombatAudioState();
        this.prevHandCardIds = [null, null, null, null];
        this.prevHandAffordable = [false, false, false, false];
        this.handCycleSlideStartMs = [0, 0, 0, 0];
        this.handReadyFlashStartMs = [0, 0, 0, 0];
        this.renderer.resetMatchState();
        this.renderer.setMySide(msg.mySide);

        this.gameShellEl.classList.add('in-match');
        this.clearResultTimers();
        this.resultModalOpen = false;
        this.renderer.resize();
        this.input.refreshRect();
        this.ensureRenderLoop();

        if (msg.resumed) {
          this.awaitingResumedSnapshot = true;
          this.showToast('已恢复对局连接');
          break;
        }

        this.awaitingResumedSnapshot = false;
        this.prevMyCrowns = 0;
        this.prevEnemyCrowns = 0;
        this.prevElixirFloor = -1;
        this.announcedDouble = false;
        this.announced30s = false;
        this.announcedOvertime = false;
        this.announcedEndingSoonPhase = '';
        this.pendingOpeningCardDeal = true;
        this.openingDealStartMs = performance.now();
        this.vsBannerActive = true;
        this.vsBannerMode = msg.mode;
        this.vsBannerStartAtMs = performance.now();

        this.renderer.triggerMatchStartSwoop();
        this.sound.playMatchStartHorn();
        if (msg.mode === 'bot' && this.localInfiniteElixir) {
          this.showToast('无限圣水模式已启用');
        }
        void this.sound.playBgm('battle', { fadeInMs: 500, fadeOutMs: 450, restart: true });
        break;
      }
      case 'STATE_SNAPSHOT': {
        if (!this.inActiveMatch) break;
        if (
          this.authoritativeSnapshot &&
          'oneShotVfx' in msg.snapshot &&
          msg.snapshot.oneShotVfx
        ) {
          const dt = Math.max(
            0,
            Math.round((msg.snapshot.elapsed - this.authoritativeSnapshot.elapsed) * 100) / 100
          );
          decayLocalVfx(this.authoritativeSnapshot, dt);
        }
        const hydrated = hydrateSnapshot(msg.snapshot, this.authoritativeSnapshot?.vfx);
        this.consumeAuthoritativeSnapshot(hydrated);
        break;
      }
      case 'STATE_DELTA': {
        if (!this.inActiveMatch || !this.authoritativeSnapshot) break;
        if (msg.delta.baseTick !== this.authoritativeSnapshot.tick) {
          break;
        }
        const nextSnap = applyStateDelta(this.authoritativeSnapshot, msg.delta);
        this.consumeAuthoritativeSnapshot(nextSnap);
        break;
      }
      case 'PLAY_REJECTED': {
        this.pendingDeploySlot = null;
        this.pendingDeployUntilMs = 0;
        this.showToast(msg.reason);
        break;
      }
      case 'MATCH_ENDED': {
        const mySide = this.authoritativeSnapshot?.mySide ?? this.snapshot?.mySide ?? this.mySide;
        this.inActiveMatch = false;
        this.waitingForMatch = false;
        this.awaitingResumedSnapshot = false;
        this.authoritativeSnapshot = null;
        this.selectedSlot = null;
        this.preview = null;
        this.pendingDeploySlot = null;
        this.pendingDeployUntilMs = 0;
        this.vsBannerActive = false;
        this.input.cancelDrag();

        const myC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide]) || 0));
        const enemyC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide === 0 ? 1 : 0]) || 0));
        this.resultMyCrowns = myC;
        this.resultEnemyCrowns = enemyC;
        this.resultEnemyName = this.getOpponentDisplayName(this.currentMatchMode);
        this.resultCanRematch = this.lastMode !== 'room';

        let outcome: 'win' | 'lose' | 'draw' = 'lose';
        let trophyDelta = 0;
        if (msg.winner === 'draw') {
          outcome = 'draw';
          trophyDelta = this.recordMatchResult('draw', myC);
          this.resultTitle = '平局!';
          this.resultTitleColor = '#E2E8F0';
          this.resultSub = msg.reason || '势均力敌 · 平局收场';
          this.resultDeltaText = '+0';
          void this.sound
            .playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(false);
            });
        } else if (msg.winner === mySide) {
          outcome = 'win';
          trophyDelta = this.recordMatchResult('win', myC);
          this.resultTitle = '胜利!';
          this.resultTitleColor = '#FFE24D';
          this.resultSub = `${msg.reason || '对局胜利'} · 奖杯 +${trophyDelta}`;
          this.resultDeltaText = `+${trophyDelta}`;
          void this.sound
            .playBgm('win', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(true);
            });
        } else {
          outcome = 'lose';
          trophyDelta = this.recordMatchResult('lose', myC);
          this.resultTitle = '惜败';
          this.resultTitleColor = '#FDA4AF';
          this.resultSub =
            enemyC >= 3 || msg.reason.includes('国王塔') || msg.reason.includes('主塔')
              ? '我方国王塔被摧毁'
              : msg.reason.includes('皇冠')
                ? '皇冠数量落后 · 对局结束'
                : msg.reason;
          this.resultDeltaText = trophyDelta < 0 ? `${trophyDelta}` : '0';
          void this.sound
            .playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(false);
            });
        }

        this.resultMySub = `当前奖杯 ${this.profileStats.trophies}`;

        // Flash "比赛结束!" (0.65s) then reveal QuadUI result_overlay with 3-crown slam sounds
        this.clearResultTimers();
        this.showBannerCallout('比赛结束!', `${myC} : ${enemyC}`, '#FFFFFF', 680);
        const revealTimer = setTimeout(() => {
          if (this.disposed || this.inActiveMatch) return;
          this.resultModalOpen = true;
          this.resultStartMs = performance.now();
          for (let i = 0; i < Math.min(3, myC); i++) {
            const stampTimer = setTimeout(() => {
              if (!this.disposed && this.resultModalOpen) {
                this.sound.playCrownStamp(i);
              }
            }, 220 + i * 280);
            this.resultTimers.push(stampTimer);
          }
          void outcome;
        }, 650);
        this.resultTimers.push(revealTimer);
        break;
      }
      case 'ERROR': {
        this.showToast(msg.message);
        break;
      }
    }
  }

  private processSnapshotFeedback(snap: GameStateSnapshot): void {
    const nowMs = performance.now();
    const secs = Math.max(0, Math.ceil(snap.timeRemaining));

    if (
      snap.phase !== 'ended' &&
      secs <= 12 &&
      secs > 10 &&
      this.announcedEndingSoonPhase !== snap.phase
    ) {
      this.announcedEndingSoonPhase = snap.phase;
      this.showBannerCallout('比赛即将结束...', '', '#FFFFFF', 1450);
    }

    if (snap.phase !== 'ended' && secs >= 1 && secs <= 10) {
      if (secs !== this.lastCountdownSec) {
        this.lastCountdownSec = secs;
        this.sound.playCountdownTick(secs <= 3);
      }
    } else if (this.lastCountdownSec !== -1) {
      this.lastCountdownSec = -1;
    }

    if (snap.phase === 'overtime' && !this.announcedOvertime) {
      this.announcedOvertime = true;
      this.showBannerCallout('突然死亡!', '再拿一冠即获胜!', '#FFE24D', 1650);
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    } else if (snap.doubleElixir && !this.announcedDouble && snap.phase !== 'overtime') {
      this.announcedDouble = true;
      this.sound.playDoubleElixirGong();
      this.showBannerCallout('60 秒剩余', '双倍圣水 2× 已开启!', '#FF88F7', 1800);
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    } else if (snap.phase === 'playing' && secs <= 30 && secs > 10 && !this.announced30s) {
      this.announced30s = true;
      this.showBannerCallout('30 秒剩余', '', '#FFE24D', 1100);
    }

    const myC = snap.crowns[snap.mySide];
    const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0];
    for (const t of snap.towers) {
      if (t.destroyed && !this.prevDestroyedTowerIds.has(t.id)) {
        this.prevDestroyedTowerIds.add(t.id);
        const isMyCrown = t.owner !== snap.mySide;
        this.launchFlyingCrown(t.id, isMyCrown);
        this.midfieldCrownName = isMyCrown ? '校园战术家' : this.getOpponentDisplayName();
        this.midfieldCrownCount = Math.max(1, Math.min(3, isMyCrown ? myC : enemyC));
        this.midfieldCrownUntilMs = nowMs + 1450;
      }
      if (t.role === 'king' && !t.destroyed && t.awake && !this.prevAwakeKingIds.has(t.id)) {
        this.prevAwakeKingIds.add(t.id);
        this.sound.playKingWake();
      }
    }
    this.prevMyCrowns = myC;
    this.prevEnemyCrowns = enemyC;

    if (this.replayMode) return;

    const isInfinite = Boolean(snap.infiniteElixir);
    const floorElixir = Math.floor(snap.elixir);
    const isOverflowFull = !isInfinite && snap.elixir >= snap.maxElixir - 0.01;
    if (isOverflowFull && this.elixirFullSoundArmed && this.prevElixirFloor >= 0) {
      this.elixirFullSoundArmed = false;
      this.sound.playElixirFull();
    }
    if (snap.elixir < snap.maxElixir - 0.15) {
      this.elixirFullSoundArmed = true;
    }
    this.prevElixirFloor = floorElixir;

    // Detect card cycling & ready flash
    let cycledAny = false;
    let initialDeal = false;
    snap.hand.forEach((cid, idx) => {
      const card = CARD_DEFS[cid];
      const affordable = isInfinite || snap.elixir + 1e-4 >= card.cost;
      const prevCid = this.prevHandCardIds[idx];
      if (prevCid !== cid) {
        if (prevCid === null) {
          initialDeal = true;
        } else {
          this.handCycleSlideStartMs[idx] = nowMs;
          cycledAny = true;
        }
        if (this.pendingDeploySlot === idx) {
          this.pendingDeploySlot = null;
          this.pendingDeployUntilMs = 0;
        }
        this.prevHandCardIds[idx] = cid;
      } else if (!this.prevHandAffordable[idx] && affordable) {
        this.handReadyFlashStartMs[idx] = nowMs;
        if (this.inActiveMatch && !this.replayMode && !this.previewMode) {
          this.sound.playCardReady();
        }
      }
      this.prevHandAffordable[idx] = affordable;
    });

    if (initialDeal && this.pendingOpeningCardDeal && this.inActiveMatch) {
      this.sound.playCardCycle();
    } else if (cycledAny && this.inActiveMatch) {
      this.sound.playCardCycle();
    }
  }

  private arenaXToPan(x: number, mySide: Side): number {
    const norm = ((x / ARENA_WIDTH) * 2 - 1) * (mySide === 0 ? 1 : -1);
    return Math.max(-0.42, Math.min(0.42, norm * 0.42));
  }

  private triggerVfxAudio(snap: GameStateSnapshot): void {
    for (const v of snap.vfx) {
      if (this.seenVfxIds.has(v.id)) continue;
      this.seenVfxIds.add(v.id);
      if (v.kind === 'spike_pop') this.sound.playTrapPop();
      else if (v.kind === 'emp_blast') this.sound.playEmpBlast();
      else if (v.kind === 'summon_burst') this.sound.playSummon();
      else if (v.kind === 'bite_slash') this.sound.playBite();
      else if (v.kind === 'crown_explosion') this.sound.playCrown();
    }
    if (this.seenVfxIds.size > 200) {
      const liveIds = new Set<string>();
      for (const v of snap.vfx) liveIds.add(v.id);
      for (const id of this.seenVfxIds) {
        if (!liveIds.has(id)) this.seenVfxIds.delete(id);
      }
    }

    for (const t of snap.towers) {
      const prev = this.prevTowerAttackAnim.get(t.id) ?? 0;
      if (!t.destroyed && t.attackAnim > prev + 0.05) {
        this.sound.playTowerFire(t.role, {
          pan: this.arenaXToPan(t.x, snap.mySide),
          isMine: t.owner === snap.mySide
        });
      }
      this.prevTowerAttackAnim.set(t.id, t.attackAnim);
    }

    const activeShotIds = new Set<string>();
    for (const p of snap.projectiles) {
      if (p.style !== 'tower_shot') continue;
      activeShotIds.add(p.id);
      const tracked = this.trackedTowerShots.get(p.id);
      if (!tracked) {
        let role: TowerRole = 'princess_left';
        let bestDist = Infinity;
        for (const t of snap.towers) {
          if (t.owner !== p.owner || t.destroyed) continue;
          const d = Math.hypot(t.x - p.x, t.y - p.y);
          if (d < bestDist) {
            bestDist = d;
            role = t.role;
          }
        }
        this.trackedTowerShots.set(p.id, {
          role,
          owner: p.owner,
          lastProgress: p.progress,
          targetX: p.targetX
        });
      } else {
        tracked.lastProgress = p.progress;
        tracked.targetX = p.targetX;
      }
    }
    for (const [id, shot] of this.trackedTowerShots.entries()) {
      if (!activeShotIds.has(id)) {
        this.trackedTowerShots.delete(id);
        if (shot.lastProgress >= 0.4) {
          this.sound.playTowerHit(shot.role, {
            pan: this.arenaXToPan(shot.targetX, snap.mySide),
            isMine: shot.owner === snap.mySide
          });
        }
      }
    }
  }

  private playCard(slot: number, wx: number, wy: number): void {
    if (!this.inActiveMatch || this.previewMode || this.replayMode || !this.snapshot) return;
    if (!this.wsConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.showToast('正在连接服务器...');
      return;
    }

    const nowMs = performance.now();
    if (this.pendingDeploySlot === slot && nowMs < this.pendingDeployUntilMs) return;

    const cardId = this.snapshot.hand[slot];
    if (!cardId) return;
    const card = CARD_DEFS[cardId];
    if (!this.snapshot.infiniteElixir && this.snapshot.elixir + 1e-4 < card.cost) {
      this.showToast('圣水不足');
      return;
    }

    const check = isValidDeployPosition(
      this.snapshot.mySide,
      wx,
      wy,
      card,
      this.snapshot.towers,
      { units: this.snapshot.units, traps: this.snapshot.traps }
    );
    if (!check.ok) {
      this.showToast(check.reason ?? '该位置不可部署');
      return;
    }

    const optimisticRadius =
      card.spell?.radius ??
      card.trap?.triggerRadius ??
      (card.unit ? Math.max(0.75, card.unit.radius + 0.35) : 1.0);
    this.renderer.addOptimisticDeployRing(wx, wy, optimisticRadius, true);

    this.pendingDeploySlot = slot;
    this.pendingDeployUntilMs = nowMs + 280;
    const deployWeight: 'heavy' | 'light' | 'spell' =
      card.kind === 'spell' || card.kind === 'trap'
        ? 'spell'
        : HEAVY_DEPLOY_CARDS.has(cardId)
          ? 'heavy'
          : 'light';
    this.sound.playDeploy(deployWeight);
    this.send({ type: 'PLAY_CARD', slotIndex: slot, x: wx, y: wy });
    this.selectedSlot = null;
  }

  private launchFlyingCrown(towerId: string, isMyCrown: boolean): void {
    const layerRect = this.crownFlightLayerEl.getBoundingClientRect();
    if (layerRect.width <= 0 || layerRect.height <= 0) return;

    const towerPos = this.renderer.getTowerScreenPos(towerId);
    const fromX = towerPos ? towerPos.x : layerRect.width * 0.5;
    const fromY = towerPos ? towerPos.y : layerRect.height * (isMyCrown ? 0.3 : 0.7);

    // River crown dock target inside QuadUI viewport (right-edge dock around design X=469, Y=352 / Y=406)
    const uiRect = this.quadUiCanvas.getBoundingClientRect();
    const toDesignY = isMyCrown ? 406 : 352;
    const toX =
      uiRect.width > 0
        ? uiRect.left + (469 / 500) * uiRect.width - layerRect.left
        : layerRect.width - 34;
    const toY =
      uiRect.height > 0
        ? uiRect.top + (toDesignY / 880) * uiRect.height - layerRect.top
        : layerRect.height * 0.44;

    const crown = document.createElement('div');
    crown.className = 'flying-crown';
    crown.style.setProperty('--from-x', `${fromX.toFixed(1)}px`);
    crown.style.setProperty('--from-y', `${fromY.toFixed(1)}px`);
    crown.style.setProperty('--to-x', `${toX.toFixed(1)}px`);
    crown.style.setProperty('--to-y', `${toY.toFixed(1)}px`);

    const fill = isMyCrown ? '#FFD02B' : '#FF5A67';
    const stroke = isMyCrown ? '#7A3800' : '#5E0B14';
    const band = isMyCrown ? '#FF9A1F' : '#DC2626';
    crown.innerHTML = `
      <svg viewBox="0 0 64 48" fill="none">
        <path d="M6 38h52l-4.5-24-12.5 11L32 8l-9 17L10.5 14 6 38Z" fill="${fill}" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/>
        <rect x="8" y="40" width="48" height="4.8" rx="2.4" fill="${band}"/>
      </svg>
    `;
    this.crownFlightLayerEl.appendChild(crown);
    setTimeout(() => {
      crown.remove();
      if (!this.disposed) {
        this.sound.playCrownLand();
      }
    }, 680);
  }

  private resetCombatAudioState(): void {
    this.seenVfxIds.clear();
    this.prevTowerAttackAnim.clear();
    this.prevDestroyedTowerIds.clear();
    this.prevAwakeKingIds.clear();
    this.trackedTowerShots.clear();
    this.lastCountdownSec = -1;
    this.announcedEndingSoonPhase = '';
    this.pendingOpeningCardDeal = false;
    this.vsBannerActive = false;
    this.centerBannerUntilMs = 0;
    this.midfieldCrownUntilMs = 0;
    this.crownFlightLayerEl.replaceChildren();
  }

  private clearResultTimers(): void {
    for (const timer of this.resultTimers) clearTimeout(timer);
    this.resultTimers = [];
  }

  private showBannerCallout(
    title: string,
    sub: string,
    color: string,
    durationMs: number
  ): void {
    this.centerBannerTitle = title;
    this.centerBannerSub = sub;
    this.centerBannerColor = color;
    this.centerBannerUntilMs = performance.now() + durationMs;
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    this.toastUntilMs = performance.now() + 1850;
  }

  private returnToLobby(): void {
    this.inActiveMatch = false;
    this.waitingForMatch = false;
    this.waitingRoomCode = '';
    this.awaitingResumedSnapshot = false;
    this.authoritativeSnapshot = null;
    this.pendingDeploySlot = null;
    this.pendingDeployUntilMs = 0;
    this.stopPreviewMode();
    this.stopReplayMode();
    this.input.cancelDrag();
    this.resetCombatAudioState();
    this.snapshot = createShowcaseSnapshot();
    this.selectedSlot = null;
    this.preview = null;
    this.gameShellEl.classList.remove('in-match');
    this.clearResultTimers();
    this.resultModalOpen = false;
    this.settingsModalOpen = false;
    this.modeModalOpen = false;
    this.quadUi.clearEphemeralAnimations();
    this.renderer.resetMatchState();
    this.renderer.resize();
    this.input.refreshRect();
    void this.fetchAndRenderReplays(false);
    void this.sound.playBgm('lobby', { fadeInMs: 700, fadeOutMs: 350 });
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    this.clearResultTimers();
    this.clearSplashTimers();
    this.stopPreviewMode();
    this.stopReplayMode();

    this.quadUiCanvas.removeEventListener('pointerdown', this.handleQuadPointerDown);
    this.quadUiCanvas.removeEventListener('wheel', this.handleQuadWheel);
    window.removeEventListener('pointermove', this.handleQuadPointerMove);
    window.removeEventListener('pointerup', this.handleQuadPointerUp, true);
    window.removeEventListener('pointercancel', this.handleQuadPointerCancel, true);
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('online', this.onNetworkOnline);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pagehide', this.onPageUnload);
    window.removeEventListener('beforeunload', this.onPageUnload);
    window.removeEventListener('keydown', this.onGlobalKeyDown);

    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.close();
      } catch {
        // Ignore close errors
      }
    }
    this.input.dispose();
    this.sound.dispose();
    (this.renderer as { dispose?: () => void }).dispose?.();
  }
}

new GameClient();
