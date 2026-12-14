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
import { SoundEngine } from './audio.js';
import { svgIcon } from './icons.js';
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

const CARD_MINI_TAG: Record<CardId, string> = {
  wild_dog: '乱咬',
  disco_zombie: '召3狗',
  hidden_spikes: '真隐形',
  roller_charger: '冲锋',
  club_drone: '反隐',
  pe_juggernaut: '拆塔',
  archery_senior: '防空',
  emp_pulse: '盲排雷',
  campus_tesla: '电击塔',
  buyi_kennel: '召冲锋狗'
};

type TrayTheme = 'wood' | 'royal' | 'obsidian';

const HEAVY_DEPLOY_CARDS = new Set<CardId>(['pe_juggernaut', 'disco_zombie', 'buyi_kennel']);

const SPLASH_TIPS: string[] = [
  '隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击',
  '布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺',
  '舞王僵尸落地就会召唤 3 只削弱野狗',
  '社团侦察机飞过河道可自动反隐排雷',
  '电磁脉冲弹即使看不见地刺也能盲扫排雷',
  '野狗血薄但攻速极快，适合低费拉扯与切后排'
];

interface HandSlotDom {
  btn: HTMLButtonElement;
  costEl: HTMLSpanElement;
  imgEl: HTMLImageElement;
  veilEl: HTMLDivElement;
  nameEl: HTMLDivElement;
  tagEl: HTMLDivElement;
  cardId: CardId | null;
  affordable: boolean;
  lastUnfilledRatio: number;
}

function cardArtUrl(id: CardId): string {
  return `/art/cards/${id}.png`;
}

function formatMiniStat(card: CardDef): string {
  if (card.unit) {
    if (card.unit.damage <= 0 && card.unit.summonInterval) {
      return `生命 ${card.unit.hp} · 每${card.unit.summonInterval}s出狗`;
    }
    return `生命 ${card.unit.hp} · 攻 ${card.unit.damage}`;
  }
  if (card.trap) {
    return `触发 ${card.trap.charges}次 · 伤 ${card.trap.damage}`;
  }
  if (card.spell) {
    return `伤害 ${card.spell.damage} · 塔 ${card.spell.towerDamage}`;
  }
  return '';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function specCell(label: string, value: string, wide = false): string {
  return `<div class="spec-cell${wide ? ' wide' : ''}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function buildSpecGridHtml(card: CardDef): string {
  const cells: string[] = [];
  if (card.unit) {
    const u = card.unit;
    const targetLabel =
      u.targets === 'buildings' ? '仅建筑 / 防御塔' : u.targets === 'both' ? '地面与空中' : '仅地面单位';
    cells.push(specCell('生命值', String(u.hp)));
    if (u.damage > 0) {
      const dps = Math.round(u.damage / u.attackInterval);
      cells.push(specCell('单次伤害 / DPS', `${u.damage} / ${dps}`));
      cells.push(specCell('攻击间隔', `${u.attackInterval}s`));
      cells.push(specCell('射程', String(u.range)));
      cells.push(specCell('攻击目标', targetLabel));
    }
    if (u.moveSpeed > 0) {
      cells.push(specCell('移速', String(u.moveSpeed)));
    }
    if (u.lifetime) {
      cells.push(specCell('存在时长', `${u.lifetime}s`));
    }
    if (u.chargeDamageMultiplier) {
      cells.push(specCell('冲锋伤害', String(Math.round(u.damage * u.chargeDamageMultiplier))));
    }
    if (u.detectRadius) {
      cells.push(specCell('反隐半径', String(u.detectRadius)));
    }
    if (u.summonCount && u.summonInterval) {
      if (u.summonUnitKind === 'buyi_wild_dog') {
        cells.push(
          specCell(
            '召唤布依野狗',
            `每${u.summonInterval}s出${u.summonCount}只 (HP ${BUYI_WILD_DOG_STATS.hp}/攻 ${BUYI_WILD_DOG_STATS.damage}/过半场${BUYI_WILD_DOG_STATS.chargeSpeedMultiplier}×冲刺)`,
            true
          )
        );
      } else {
        cells.push(
          specCell(
            '伴随召唤',
            `${u.summonCount}只削弱野狗 (HP ${WEAK_WILD_DOG_STATS.hp}/攻 ${WEAK_WILD_DOG_STATS.damage}/每${u.summonInterval}s)`,
            true
          )
        );
      }
    }
  } else if (card.trap) {
    const t = card.trap;
    cells.push(specCell('触发次数', `${t.charges} 次`));
    cells.push(specCell('存在时长', `${t.lifetime}s`));
    cells.push(specCell('基础伤害', String(t.damage)));
    cells.push(specCell('破冲锋伤害', String(Math.round(t.damage * t.counterChargerMultiplier))));
    cells.push(specCell('触发半径', String(t.triggerRadius)));
    cells.push(specCell('减速效果', `${Math.round((1 - t.slowFactor) * 100)}%`));
  } else if (card.spell) {
    const s = card.spell;
    cells.push(specCell('范围伤害', String(s.damage)));
    cells.push(specCell('对防御塔伤害', String(s.towerDamage)));
    cells.push(specCell('对机械 / 建筑', String(Math.round(s.damage * s.empMechMultiplier))));
    cells.push(specCell('作用半径', String(s.radius)));
    cells.push(specCell('眩晕时长', `${s.stunDuration}s / 机械 ${s.empStunDuration}s`, true));
  }
  return `<div class="spec-grid">${cells.join('')}</div>`;
}

class GameClient {
  private ws: WebSocket | null = null;
  private sound = new SoundEngine();
  private graphicsSettings: GraphicsSettings = loadGraphicsSettings();
  private renderer: ArenaRenderer3D;
  private input: ArenaInput;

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
  private lanUrls: string[] = [];
  private resolvedLanUrl = '';
  private wsConnected = false;
  private sessionId = this.loadOrCreateSessionId();
  private resumeToken: string | undefined = this.loadResumeToken();
  private inActiveMatch = false;
  private waitingForMatch = false;
  private awaitingResumedSnapshot = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  // Lazy dynamic imports for offline sandbox & 3D replay (zero bytes in initial bundle)
  private engineModPromise: Promise<typeof import('../server/gameEngine.js')> | null = null;
  private botModPromise: Promise<typeof import('../server/botAI.js')> | null = null;

  // Offline 3D Map Showcase / Turret Attack Preview Sandbox
  private previewMode = false;
  private previewEngine: GameEngine | null = null;
  private previewTickTimer: ReturnType<typeof setInterval> | null = null;
  private previewToggleIdx = 0;

  // Deterministic 3D Battle Replay Player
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

  private handSlotDoms: HandSlotDom[] = [];
  private prevMyCrowns = 0;
  private prevEnemyCrowns = 0;
  private currentLobbyTabIndex = 0;
  private prevElixirFloor = -1;
  private prevNextCard: CardId | null = null;
  private announcedDouble = false;
  private announced30s = false;
  private announcedOvertime = false;
  private announcedEndingSoonPhase: '' | 'playing' | 'overtime' = '';
  private pendingOpeningCardDeal = false;
  private lastCountdownSec = -1;
  private trayTheme: TrayTheme = this.loadTrayThemePref();

  // HUD dirty-check cache (eliminates redundant 20Hz DOM writes)
  private lastTimerText = '';
  private lastPhaseKey: 'normal' | 'double' | 'overtime' | '' = '';
  private lastMyCrownsText = '';
  private lastEnemyCrownsText = '';
  private lastElixirNumText = '';
  private lastElixirRatio = -1;
  private lastInfiniteUi: boolean | null = null;
  private lastFullElixirUi: boolean | null = null;
  private lastElixirFullPulse: boolean | null = null;
  private lastDoubleElixirRow: boolean | null = null;
  private elixirFullSoundArmed = true;
  private lastNextCardId: CardId | null = null;
  private animRafMap = new WeakMap<HTMLElement, Map<string, number>>();
  private rafId: number | null = null;

  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private vsBannerTimers: ReturnType<typeof setTimeout>[] = [];
  private arenaCrownTimers: ReturnType<typeof setTimeout>[] = [];
  private calloutTimers: ReturnType<typeof setTimeout>[] = [];
  private resultTimers: ReturnType<typeof setTimeout>[] = [];
  private splashTimers: ReturnType<typeof setTimeout>[] = [];
  private splashExitTimer: ReturnType<typeof setTimeout> | null = null;
  private splashActive = false;
  private splashRunId = 0;

  // DOM refs
  private gameShellEl = document.getElementById('game-shell')!;
  private hudTop = document.getElementById('hud-top')!;
  private hudBottom = document.getElementById('hud-bottom')!;
  private lobbyOverlay = document.getElementById('lobby-overlay')!;
  private lobbyNavEl = document.querySelector<HTMLElement>('.lobby-nav')!;
  private waitingOverlay = document.getElementById('waiting-overlay')!;
  private resultOverlay = document.getElementById('result-overlay')!;
  private encyListEl = document.getElementById('encyclopedia-list')!;
  private replayListEl = document.getElementById('replay-list')!;
  private profileStatsBarEl = document.getElementById('profile-stats-bar')!;
  private playerLevelBadgeEl = document.getElementById('player-level-badge')!;
  private playerTrophyCountEl = document.getElementById('player-trophy-count')!;
  private previewControlsEl = document.getElementById('preview-controls')!;
  private replayControlsEl = document.getElementById('replay-controls')!;
  private replayToggleBtn = document.getElementById('btn-replay-toggle') as HTMLButtonElement;
  private replaySpeedBtn = document.getElementById('btn-replay-speed') as HTMLButtonElement;
  private replayProgressEl = document.getElementById('replay-progress')!;
  private replaySideBtn = document.getElementById('btn-replay-side') as HTMLButtonElement;
  private overtimeFrameEl = document.getElementById('overtime-frame')!;
  private finalCountdownEl = document.getElementById('final-countdown')!;
  private disconnectWifiEl = document.getElementById('disconnect-wifi')!;
  private disconnectWifiTextEl = document.getElementById('disconnect-wifi-text')!;
  private crownFlightLayerEl = document.getElementById('crown-flight-layer')!;
  private riverCrownDockEl = document.getElementById('river-crown-dock')!;
  private arenaCrownBannerEl = document.getElementById('arena-crown-banner')!;
  private arenaCrownNameEl = document.getElementById('arena-crown-name')!;
  private arenaCrownPipEls = Array.from(
    document.querySelectorAll<HTMLElement>('#arena-crown-row .arena-crown-pip')
  );
  private matchVsBannerEl = document.getElementById('match-vs-banner')!;
  private vsRedNameEl = document.getElementById('vs-red-name')!;
  private vsBlueTrophiesEl = document.getElementById('vs-blue-trophies')!;
  private hudOpponentNameEl = document.getElementById('hud-opponent-name')!;
  private timerCardEl = document.getElementById('cr-timer-card')!;
  private timerCaptionEl = document.getElementById('timer-caption')!;
  private resultConfettiEl = document.getElementById('result-confetti')!;
  private resultEnemyNameEl = document.getElementById('result-enemy-name')!;
  private resultEnemyCrownSlotEls = Array.from(
    document.querySelectorAll<HTMLElement>('#result-enemy-crown-slots .cr-cushion-slot')
  );
  private resultCrownSlotEls = Array.from(
    document.querySelectorAll<HTMLElement>('#result-crown-slots .result-crown-slot')
  );
  private resultTrophyDeltaEl = document.getElementById('result-trophy-delta')!;
  private eventBannerEl = document.getElementById('event-banner')!;
  private toastEl = document.getElementById('toast')!;
  private timerEl = document.getElementById('match-timer')!;
  private phasePill = document.getElementById('phase-pill')!;
  private myCrownsEl = document.getElementById('my-crowns')!;
  private enemyCrownsEl = document.getElementById('enemy-crowns')!;
  private elixirRowEl = document.getElementById('elixir-row')!;
  private elixirDropBadge = document.getElementById('elixir-drop-badge')!;
  private elixirFillEl = document.getElementById('elixir-bar-fill')!;
  private elixirTickEls = Array.from(document.querySelectorAll<HTMLElement>('#elixir-ticks i'));
  private elixirNumEl = document.getElementById('elixir-num')!;
  private elixirMaxTagEl = document.getElementById('elixir-max-tag')!;
  private elixirFullTextEl = document.getElementById('elixir-full-text')!;
  private infiniteToggleBtn = document.getElementById('btn-infinite-toggle') as HTMLButtonElement;
  private matchInfiniteBtn = document.getElementById('btn-match-infinite') as HTMLButtonElement;
  private handSlotsEl = document.getElementById('hand-slots')!;
  private nextCardBoxEl = document.getElementById('next-card-box')!;
  private nextCardImgEl = document.getElementById('next-card-img') as HTMLImageElement;
  private nextCardNameEl = document.getElementById('next-card-name')!;
  private dragGhostEl = document.getElementById('drag-ghost')!;
  private dragGhostImgEl = document.getElementById('drag-ghost-img') as HTMLImageElement;
  private dragGhostCostEl = document.getElementById('drag-ghost-cost')!;
  private deckGridEl = document.getElementById('deck-grid')!;
  private deckCountEl = document.getElementById('deck-count')!;
  private deckAvgCostEl = document.getElementById('deck-avg-cost')!;
  private battleAvgCostEl = document.getElementById('battle-avg-cost')!;
  private battleDeckStripEl = document.getElementById('battle-deck-strip')!;
  private inspectorEl = document.getElementById('card-inspector')!;
  private onlineStatusPillEl = document.getElementById('online-status-pill')!;
  private onlineStatusTextEl = document.getElementById('online-status-text')!;
  private arenaTitleEl = document.getElementById('arena-title')!;
  private devPanelOverlayEl = document.getElementById('dev-panel-overlay')!;
  private devPanelBtn = document.getElementById('btn-dev-panel') as HTMLButtonElement;
  private closeDevPanelBtn = document.getElementById('btn-close-dev-panel') as HTMLButtonElement;
  private devAdvancedDetailsEl = document.getElementById('dev-advanced-details') as HTMLDetailsElement;
  private gfxCustomBadgeEl = document.getElementById('gfx-custom-badge')!;
  private gfxBlurBtn = document.getElementById('btn-gfx-blur') as HTMLButtonElement;
  private gfxAaBtn = document.getElementById('btn-gfx-aa') as HTMLButtonElement;
  private gfxAaHintEl = document.getElementById('gfx-aa-hint')!;
  private devLanStatusEl = document.getElementById('dev-lan-status')!;
  private devLanUrlEl = document.getElementById('dev-lan-url')!;
  private copyLanBtn = document.getElementById('btn-copy-lan') as HTMLButtonElement;
  private splashOverlayEl = document.getElementById('splash-overlay')!;
  private splashGateEl = document.getElementById('splash-gate')!;
  private splashStageLogoEl = document.getElementById('splash-stage-logo')!;
  private splashStageLoadingEl = document.getElementById('splash-stage-loading')!;
  private splashProgressFillEl = document.getElementById('splash-progress-fill')!;
  private splashProgressPctEl = document.getElementById('splash-progress-pct')!;
  private splashTipEl = document.getElementById('splash-tip')!;
  private lobbyBgmBtn = document.getElementById('btn-lobby-bgm') as HTMLButtonElement;
  private replaySplashBtn = document.getElementById('btn-replay-splash') as HTMLButtonElement;
  private botCtaTagEl = document.getElementById('bot-cta-tag');

  constructor() {
    document.body.classList.toggle('no-glass-blur', !this.graphicsSettings.glassBlur);
    const glCanvas = document.getElementById('arena-canvas') as HTMLCanvasElement;
    const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
    this.renderer = new ArenaRenderer3D(glCanvas, hudCanvas, this.graphicsSettings);
    this.input = new ArenaInput(glCanvas, this.renderer, {
      getSelectedSlot: () => this.selectedSlot,
      getSelectedCardId: () =>
        this.selectedSlot !== null && this.snapshot
          ? this.snapshot.hand[this.selectedSlot] ?? null
          : null,
      isPreviewOrbit: () => this.previewMode,
      isMatchActive: () => this.inActiveMatch && !this.previewMode && !this.replayMode,
      selectSlot: (slot) => {
        this.selectedSlot = slot;
        this.syncHandDom();
      },
      onDeployCard: (slot, wx, wy) => {
        this.playCard(slot, wx, wy);
      },
      onPreviewChange: (preview) => {
        this.preview = preview;
      },
      onDragGhostMove: (cardId, cx, cy) => {
        if (!cardId) {
          this.dragGhostEl.classList.add('hidden');
          return;
        }
        const art = cardArtUrl(cardId);
        if (this.dragGhostImgEl.getAttribute('src') !== art) {
          this.dragGhostImgEl.src = art;
        }
        this.dragGhostCostEl.textContent = String(CARD_DEFS[cardId].cost);
        this.dragGhostEl.style.transform = `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -50%) scale(1.06)`;
        this.dragGhostEl.classList.remove('hidden');
      }
    });

    this.initHandSlots();
    this.syncInfiniteToggleUi();
    this.syncBotDifficultyUi();
    this.syncGraphicsSettingsUi();
    this.applyTrayTheme(this.trayTheme, false);
    this.syncProfileStatsUi();
    this.syncOnlineStatus();
    this.bindUI();
    void this.initSplash();
    this.renderDeckBuilder();
    this.renderEncyclopedia();
    void this.fetchLanInfo();
    this.connectWs();

    // Pure lightweight static showcase snapshot (zero server GameEngine bundled on startup)
    this.snapshot = createShowcaseSnapshot();

    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('online', this.onNetworkOnline);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageUnload);
    window.addEventListener('beforeunload', this.onPageUnload);
    this.ensureRenderLoop();
  }

  private readonly onWindowResize = (): void => {
    this.renderer.resize();
    this.input.refreshRect();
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
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    this.clearMatchVsBanner();
    this.clearArenaCrownBanner();
    this.clearCalloutTimers();
    this.clearResultTimers();
    this.clearSplashTimers();
    this.stopPreviewMode();
    this.stopReplayMode();

    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('online', this.onNetworkOnline);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pagehide', this.onPageUnload);
    window.removeEventListener('beforeunload', this.onPageUnload);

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

  private shouldRender3D(): boolean {
    if (this.disposed || document.hidden) return false;
    if (!this.splashOverlayEl.classList.contains('hidden')) return false;
    if (!this.lobbyOverlay.classList.contains('hidden') && !this.previewMode && !this.replayMode) {
      return false;
    }
    return true;
  }

  private ensureRenderLoop(): void {
    if (this.rafId !== null || !this.shouldRender3D()) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private initHandSlots(): void {
    this.handSlotsEl.innerHTML = '';
    this.handSlotDoms = [];

    for (let idx = 0; idx < 4; idx++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hand-card';
      btn.dataset.slot = String(idx);

      const artWrap = document.createElement('div');
      artWrap.className = 'card-art-wrap';
      const imgEl = document.createElement('img');
      imgEl.className = 'card-art-img';
      imgEl.alt = '';
      const veilEl = document.createElement('div');
      veilEl.className = 'card-charge-veil';
      const shineEl = document.createElement('div');
      shineEl.className = 'card-art-shine';
      const hotkeyEl = document.createElement('span');
      hotkeyEl.className = 'card-hotkey';
      hotkeyEl.textContent = String(idx + 1);
      const nameEl = document.createElement('div');
      nameEl.className = 'card-name';
      artWrap.append(imgEl, veilEl, shineEl, hotkeyEl, nameEl);

      const costDropEl = document.createElement('div');
      costDropEl.className = 'card-cost-drop';
      costDropEl.innerHTML = `
        <svg viewBox="0 0 24 30" aria-hidden="true">
          <path d="M12 1.5C12 1.5 2.5 12.2 2.5 19a9.5 9.5 0 0 0 19 0C21.5 12.2 12 1.5 12 1.5Z" fill="url(#elixir-drop-grad)" stroke="#3D055E" stroke-width="2.1" stroke-linejoin="round"/>
          <path d="M8.4 15.6c-.9 1.6-1 3.7-.1 5.2" stroke="rgba(255,255,255,0.8)" stroke-width="2" stroke-linecap="round" fill="none"/>
        </svg>
      `;
      const costEl = document.createElement('span');
      costEl.className = 'card-cost-num';
      costDropEl.appendChild(costEl);

      const tagEl = document.createElement('div');
      tagEl.className = 'card-tag-mini';

      btn.append(artWrap, costDropEl, tagEl);

      const resetCardTilt = (): void => {
        btn.classList.remove('tilting');
        btn.style.removeProperty('--tilt-x');
        btn.style.removeProperty('--tilt-y');
        btn.style.removeProperty('--mx');
        btn.style.removeProperty('--my');
      };

      btn.addEventListener('pointermove', (e) => {
        const slotObj = this.handSlotDoms[idx];
        if (!slotObj.affordable) {
          resetCardTilt();
          return;
        }
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const tiltX = (0.5 - ny) * 13;
        const tiltY = (nx - 0.5) * 15;
        btn.classList.add('tilting');
        btn.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
        btn.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
        btn.style.setProperty('--mx', `${(nx * 100).toFixed(1)}%`);
        btn.style.setProperty('--my', `${(ny * 100).toFixed(1)}%`);
      });

      btn.addEventListener('pointerleave', resetCardTilt);
      btn.addEventListener('pointerup', resetCardTilt);
      btn.addEventListener('pointercancel', resetCardTilt);

      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        resetCardTilt();
        if (!this.inActiveMatch || !this.snapshot) return;
        const slotObj = this.handSlotDoms[idx];
        const cardId = slotObj.cardId;
        if (!cardId) return;
        if (!slotObj.affordable) {
          this.showToast('圣水不足');
          return;
        }
        if (this.selectedSlot === idx) {
          this.selectedSlot = null;
          this.syncHandDom();
          return;
        }
        this.input.startCardDrag(idx, cardId, e.clientX, e.clientY, e.pointerId);
      });

      this.handSlotsEl.appendChild(btn);
      this.handSlotDoms.push({
        btn,
        costEl,
        imgEl,
        veilEl,
        nameEl,
        tagEl,
        cardId: null,
        affordable: false,
        lastUnfilledRatio: -1
      });
    }
  }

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
    this.syncProfileStatsUi();
    return trophyDelta;
  }

  private syncProfileStatsUi(): void {
    const s = this.profileStats;
    const level = Math.min(99, 1 + Math.floor(s.xp / 100));
    this.playerLevelBadgeEl.textContent = `Lv.${level}`;
    this.playerTrophyCountEl.textContent = s.trophies.toLocaleString('en-US');

    const totalGames = s.wins + s.losses + s.draws;
    const winRate = totalGames > 0 ? `${Math.round((s.wins / totalGames) * 100)}%` : '--';
    this.profileStatsBarEl.innerHTML = `
      <div class="stat-tile"><strong>${s.trophies}</strong><span>奖杯</span></div>
      <div class="stat-tile"><strong>${s.wins}</strong><span>胜场</span></div>
      <div class="stat-tile"><strong>${winRate}</strong><span>胜率</span></div>
      <div class="stat-tile"><strong>${s.totalCrowns}</strong><span>累计皇冠</span></div>
    `;
  }

  private loadTrayThemePref(): TrayTheme {
    try {
      const saved = window.localStorage.getItem('qr_tray_theme');
      if (saved === 'wood' || saved === 'royal' || saved === 'obsidian') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'wood';
  }

  private applyTrayTheme(theme: TrayTheme, persist = true): void {
    this.trayTheme = theme;
    this.hudBottom.dataset.trayTheme = theme;
    document.querySelectorAll<HTMLButtonElement>('[data-tray-theme]').forEach((btn) => {
      const active = btn.dataset.trayTheme === theme;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
    if (persist) {
      try {
        window.localStorage.setItem('qr_tray_theme', theme);
      } catch {
        // Ignore storage quota or private-mode errors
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

  private detectQualityPreset(cfg: GraphicsSettings, preferredPreset?: QualityPreset): QualityPreset {
    if (
      preferredPreset &&
      preferredPreset !== 'custom' &&
      this.matchesQualityPreset(cfg, QUALITY_PRESETS[preferredPreset])
    ) {
      return preferredPreset;
    }
    const presetNames: Array<Exclude<QualityPreset, 'custom'>> = ['high', 'ultra', 'medium', 'low'];
    for (const name of presetNames) {
      if (this.matchesQualityPreset(cfg, QUALITY_PRESETS[name])) {
        return name;
      }
    }
    return 'custom';
  }

  private syncGraphicsSettingsUi(): void {
    const g = this.graphicsSettings;
    this.gfxCustomBadgeEl.classList.toggle('hidden', g.preset !== 'custom');

    document.querySelectorAll<HTMLButtonElement>('[data-gfx-preset]').forEach((btn) => {
      const active = btn.dataset.gfxPreset === g.preset;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
    document.querySelectorAll<HTMLButtonElement>('[data-gfx-shadow]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gfxShadow === g.shadowQuality);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-gfx-dpr]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.gfxDpr) === g.dprCap);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-gfx-particles]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gfxParticles === g.particleDensity);
    });
    this.gfxBlurBtn.classList.toggle('on', g.glassBlur);
    this.gfxBlurBtn.setAttribute('aria-checked', String(g.glassBlur));
    this.gfxAaBtn.classList.toggle('on', g.antialias);
    this.gfxAaBtn.setAttribute('aria-checked', String(g.antialias));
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
    this.syncGraphicsSettingsUi();
    if (requiresReloadForAA) {
      this.gfxAaHintEl.textContent = '抗锯齿设置已保存，刷新页面后生效';
      this.showToast('抗锯齿设置将在刷新页面后生效');
    } else {
      this.gfxAaHintEl.textContent = '平滑 3D 边缘，修改后刷新页面生效';
    }
  }

  private loadDeckPref(): CardId[] {
    try {
      const raw = window.localStorage.getItem('campus_royale_deck');
      if (!raw) return [...DEFAULT_DECK];
      const parsed: unknown = JSON.parse(raw);
      return validateDeck(parsed);
    } catch {
      return [...DEFAULT_DECK];
    }
  }

  private saveDeckPref(deck: CardId[]): void {
    if (deck.length !== 8) return;
    try {
      window.localStorage.setItem('campus_royale_deck', JSON.stringify(deck));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  private loadBotDifficultyPref(): BotDifficulty {
    try {
      const saved = window.localStorage.getItem('campus_royale_bot_difficulty');
      if (saved === 'easy' || saved === 'normal' || saved === 'hard') {
        return saved;
      }
      return 'normal';
    } catch {
      return 'normal';
    }
  }

  private saveBotDifficultyPref(difficulty: BotDifficulty): void {
    try {
      window.localStorage.setItem('campus_royale_bot_difficulty', difficulty);
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  private syncBotDifficultyUi(): void {
    const labels: Record<BotDifficulty, string> = {
      easy: '简单',
      normal: '普通',
      hard: '困难'
    };
    if (this.botCtaTagEl) {
      this.botCtaTagEl.textContent = `人机 · ${labels[this.botDifficulty]}`;
    }
    document.querySelectorAll<HTMLButtonElement>('.bot-diff-btn[data-bot-diff]').forEach((btn) => {
      const active = btn.dataset.botDiff === this.botDifficulty;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  private loadInfiniteElixirPref(): boolean {
    try {
      const saved = window.localStorage.getItem('campus_royale_infinite_elixir');
      return saved === 'true';
    } catch {
      return false;
    }
  }

  private saveInfiniteElixirPref(enabled: boolean): void {
    try {
      window.localStorage.setItem('campus_royale_infinite_elixir', String(enabled));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  private syncInfiniteToggleUi(): void {
    this.infiniteToggleBtn.classList.toggle('on', this.localInfiniteElixir);
    this.infiniteToggleBtn.setAttribute('aria-checked', String(this.localInfiniteElixir));
    this.matchInfiniteBtn.classList.toggle('on', this.localInfiniteElixir);
    this.matchInfiniteBtn.textContent = '∞';
  }

  private bindUI(): void {
    document.getElementById('btn-bot')!.addEventListener('click', () => {
      if (!this.ensureDeckReady()) return;
      this.stopPreviewMode();
      this.lastMode = 'bot';
      this.send({
        type: 'START_BOT',
        deck: this.deck,
        infiniteElixir: this.localInfiniteElixir,
        difficulty: this.botDifficulty
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.bot-diff-btn[data-bot-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.botDiff;
        if (diff !== 'easy' && diff !== 'normal' && diff !== 'hard') return;
        this.botDifficulty = diff;
        this.saveBotDifficultyPref(diff);
        this.syncBotDifficultyUi();
      });
    });

    this.infiniteToggleBtn.addEventListener('click', () => {
      this.localInfiniteElixir = !this.localInfiniteElixir;
      this.saveInfiniteElixirPref(this.localInfiniteElixir);
      this.syncInfiniteToggleUi();
      this.showToast(
        this.localInfiniteElixir ? '本地无限圣水已开启（人机生效）' : '本地无限圣水已关闭'
      );
    });

    this.matchInfiniteBtn.addEventListener('click', () => {
      if (this.currentMatchMode !== 'bot') return;
      this.localInfiniteElixir = !this.localInfiniteElixir;
      this.saveInfiniteElixirPref(this.localInfiniteElixir);
      this.syncInfiniteToggleUi();
      this.send({ type: 'SET_INFINITE_ELIXIR', enabled: this.localInfiniteElixir });
      this.showToast(this.localInfiniteElixir ? '无限圣水已开启' : '无限圣水已关闭');
    });

    document.getElementById('btn-preview-3d')!.addEventListener('click', () => {
      this.closeDevPanel();
      void this.startPreviewMode();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-gfx-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.gfxPreset as Exclude<QualityPreset, 'custom'> | undefined;
        if (!key || !(key in QUALITY_PRESETS)) return;
        this.applyGraphicsUpdate({ ...QUALITY_PRESETS[key] }, key);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-gfx-shadow]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.gfxShadow as GraphicsSettings['shadowQuality'] | undefined;
        if (val !== 'high' && val !== 'medium' && val !== 'off') return;
        this.applyGraphicsUpdate({ ...this.graphicsSettings, shadowQuality: val });
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-gfx-dpr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.dataset.gfxDpr);
        if (num !== 2 && num !== 1.5 && num !== 1) return;
        this.applyGraphicsUpdate({ ...this.graphicsSettings, dprCap: num });
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-gfx-particles]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.gfxParticles as GraphicsSettings['particleDensity'] | undefined;
        if (val !== 'full' && val !== 'reduced') return;
        this.applyGraphicsUpdate({ ...this.graphicsSettings, particleDensity: val });
      });
    });

    this.gfxBlurBtn.addEventListener('click', () => {
      this.applyGraphicsUpdate({
        ...this.graphicsSettings,
        glassBlur: !this.graphicsSettings.glassBlur
      });
    });

    this.gfxAaBtn.addEventListener('click', () => {
      this.applyGraphicsUpdate({
        ...this.graphicsSettings,
        antialias: !this.graphicsSettings.antialias
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-tray-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.trayTheme as TrayTheme | undefined;
        if (val !== 'wood' && val !== 'royal' && val !== 'obsidian') return;
        this.applyTrayTheme(val, true);
      });
    });

    document.getElementById('btn-match-settings')?.addEventListener('click', () => {
      this.openDevPanel(false);
    });

    this.devPanelBtn.addEventListener('click', () => {
      this.openDevPanel(false);
    });

    this.closeDevPanelBtn.addEventListener('click', () => {
      this.closeDevPanel();
    });

    this.devPanelOverlayEl.addEventListener('click', (e) => {
      if (e.target === this.devPanelOverlayEl) {
        this.closeDevPanel();
      }
    });

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (!this.devPanelOverlayEl.classList.contains('hidden')) {
          this.closeDevPanel();
          return;
        }
        if (this.inActiveMatch && !this.previewMode && !this.replayMode) {
          this.selectedSlot = null;
          this.preview = null;
          this.input.cancelDrag();
          this.syncHandDom();
        }
        return;
      }

      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'm' || e.key === 'M') {
        const nextMuted = !this.sound.muted;
        this.sound.setMuted(nextMuted);
        if (!nextMuted && this.sound.bgmMuted) {
          this.sound.setBgmMuted(false);
        }
        this.syncAudioButtons();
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
        const dom = this.handSlotDoms[idx];
        if (!dom || !dom.cardId) return;
        if (!dom.affordable) {
          this.showToast('圣水不足');
          return;
        }
        this.selectedSlot = this.selectedSlot === idx ? null : idx;
        this.syncHandDom();
      }
    });

    this.bindArenaTitleLongPress();

    this.copyLanBtn.addEventListener('click', () => {
      const targetUrl = this.resolvedLanUrl || window.location.origin;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard
          .writeText(targetUrl)
          .then(() => this.showToast('已复制局域网地址'))
          .catch(() => this.showToast(`请手动复制：${targetUrl}`));
      } else {
        this.showToast(`局域网地址：${targetUrl}`);
      }
    });

    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.deck-card')) {
        this.clearBattleCardLift();
      }
    });

    document.getElementById('btn-preview-fire')!.addEventListener('click', () => {
      void this.spawnPreviewTestTarget();
    });

    document.getElementById('btn-preview-reset')!.addEventListener('click', () => {
      void this.resetPreviewSandbox();
    });

    document.getElementById('btn-refresh-replays')?.addEventListener('click', () => {
      void this.fetchAndRenderReplays(true);
    });

    this.replayToggleBtn.addEventListener('click', () => {
      if (!this.replayMode || !this.replayData) return;
      if (this.replayToggleBtn.textContent === '重播') {
        void this.startReplayMode(this.replayData);
        return;
      }
      this.replayPaused = !this.replayPaused;
      this.replayToggleBtn.textContent = this.replayPaused ? '继续' : '暂停';
    });

    this.replaySpeedBtn.addEventListener('click', () => {
      if (!this.replayMode) return;
      this.replaySpeed = this.replaySpeed === 1 ? 2 : this.replaySpeed === 2 ? 4 : 1;
      this.replaySpeedBtn.textContent = `${this.replaySpeed}×`;
    });

    this.replaySideBtn.addEventListener('click', () => {
      if (!this.replayMode || !this.replayEngine) return;
      this.replayViewSide = this.replayViewSide === 0 ? 1 : 0;
      this.replaySideBtn.textContent = this.replayViewSide === 0 ? '蓝方视角' : '红方视角';
      this.hudOpponentNameEl.textContent = this.replayViewSide === 0 ? '红方对手' : '蓝方对手';
      this.renderer.resetMatchState();
      this.renderer.setMySide(this.replayViewSide);
      this.snapshot = this.replayEngine.getSnapshot(this.replayViewSide);
      this.resetHudDirtyCache();
      this.updateHud();
    });

    document.getElementById('btn-replay-exit')!.addEventListener('click', () => {
      this.stopReplayMode();
      this.returnToLobby();
      this.switchLobbyTab('replays');
    });

    document.querySelector<HTMLImageElement>('.arena-hero-art')?.addEventListener('error', (e) => {
      (e.currentTarget as HTMLImageElement).classList.add('hidden');
    });

    document.getElementById('btn-preview-back')!.addEventListener('click', () => {
      this.stopPreviewMode();
      this.returnToLobby();
    });

    document.getElementById('btn-quick')!.addEventListener('click', () => {
      if (!this.ensureDeckReady()) return;
      this.stopPreviewMode();
      this.lastMode = 'quick';
      this.send({ type: 'QUICK_MATCH', deck: this.deck });
    });

    document.getElementById('btn-create-room')!.addEventListener('click', () => {
      if (!this.ensureDeckReady()) return;
      this.stopPreviewMode();
      this.lastMode = 'room';
      this.send({ type: 'CREATE_ROOM', deck: this.deck });
    });

    const roomCodeInput = document.getElementById('room-code-input') as HTMLInputElement;
    const joinRoom = (): void => {
      if (!this.ensureDeckReady()) return;
      const code = roomCodeInput.value.replace(/\D/g, '').trim();
      roomCodeInput.value = code;
      if (code.length < 4) {
        this.showToast('请输入4位房间号');
        return;
      }
      this.stopPreviewMode();
      this.lastMode = 'room';
      this.send({ type: 'JOIN_ROOM', roomCode: code, deck: this.deck });
    };

    document.getElementById('btn-join-room')!.addEventListener('click', joinRoom);
    roomCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        joinRoom();
      }
    });

    document.getElementById('btn-cancel-wait')!.addEventListener('click', () => {
      this.waitingForMatch = false;
      this.send({ type: 'CANCEL_MATCH' });
      this.waitingOverlay.classList.add('hidden');
      this.lobbyOverlay.classList.remove('hidden');
    });

    document.getElementById('btn-reset-deck')!.addEventListener('click', () => {
      this.deck = [...DEFAULT_DECK];
      this.saveDeckPref(this.deck);
      this.renderDeckBuilder();
      this.showToast('已重置为默认出战卡组');
    });

    document.querySelectorAll<HTMLButtonElement>('.lobby-tab[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as 'battle' | 'deck' | 'ency' | 'replays' | undefined;
        if (tab) this.switchLobbyTab(tab);
      });
    });

    document.getElementById('btn-go-deck')?.addEventListener('click', () => {
      this.switchLobbyTab('deck');
    });

    document.getElementById('mute-btn')!.addEventListener('click', () => {
      const nextMuted = !this.sound.muted;
      this.sound.setMuted(nextMuted);
      if (!nextMuted && this.sound.bgmMuted) {
        this.sound.setBgmMuted(false);
      }
      this.syncAudioButtons();
    });

    this.lobbyBgmBtn.addEventListener('click', () => {
      if (this.sound.muted) {
        this.sound.setMuted(false);
        this.sound.setBgmMuted(false);
      } else {
        this.sound.setBgmMuted(!this.sound.bgmMuted);
      }
      this.syncAudioButtons();
    });

    this.syncAudioButtons();

    document.getElementById('leave-btn')!.addEventListener('click', () => {
      if (this.replayMode) {
        this.stopReplayMode();
        this.returnToLobby();
        this.switchLobbyTab('replays');
        return;
      }
      this.send({ type: 'LEAVE_ROOM' });
      this.returnToLobby();
    });

    document.getElementById('btn-back-lobby')!.addEventListener('click', () => {
      this.send({ type: 'LEAVE_ROOM' });
      this.returnToLobby();
    });

    this.replaySplashBtn.addEventListener('click', () => {
      void this.sound.unlockAudio(250);
      void this.startSplashSequence(true);
    });

    document.getElementById('btn-rematch')!.addEventListener('click', () => {
      if (!this.wsConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.showToast('正在连接服务器...');
        return;
      }
      this.clearResultTimers();
      this.resultOverlay.classList.add('hidden');
      if (this.lastMode === 'bot') {
        this.send({
          type: 'START_BOT',
          deck: this.deck,
          infiniteElixir: this.localInfiniteElixir,
          difficulty: this.botDifficulty
        });
      } else if (this.lastMode === 'quick') {
        this.send({ type: 'QUICK_MATCH', deck: this.deck });
      } else {
        this.returnToLobby();
      }
    });
  }

  private syncAudioButtons(): void {
    const muteBtn = document.getElementById('mute-btn');
    if (muteBtn) {
      muteBtn.innerHTML = svgIcon(this.sound.muted ? 'volumeOff' : 'volumeOn');
    }
    const bgmOff = this.sound.muted || this.sound.bgmMuted;
    this.lobbyBgmBtn.classList.toggle('is-muted', bgmOff);
    this.lobbyBgmBtn.setAttribute('aria-pressed', String(!bgmOff));
    const label = this.sound.muted ? '已静音' : bgmOff ? '音乐关' : '音乐';
    this.lobbyBgmBtn.innerHTML = `${svgIcon(bgmOff ? 'volumeOff' : 'volumeOn')}<span>${label}</span>`;
  }

  private clearSplashTimers(): void {
    for (const timer of this.splashTimers) {
      clearTimeout(timer);
    }
    this.splashTimers = [];
  }

  private scheduleSplashTimer(fn: () => void, ms: number): void {
    const t = setTimeout(fn, ms);
    this.splashTimers.push(t);
  }

  private async initSplash(): Promise<void> {
    this.splashOverlayEl.classList.remove('hidden', 'exiting');
    this.splashStageLogoEl.classList.add('hidden');
    this.splashStageLoadingEl.classList.add('hidden');

    // Never hang indefinitely on browsers whose autoplay policy keeps AudioContext.resume() pending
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
    const onTap = (): void => {
      launch();
    };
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

    // Bind splash loading bar to real 14-GLB + SFX warm-up progress (full ceremony, no skip)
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
      const target = assetsReady ? 100 : Math.max(displayedPct, Math.min(99, Math.max(minFloor, computeRealPct())));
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

    const cutMs = info.stage1CutMs;
    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      loadingStageShown = true;
      this.splashStageLogoEl.classList.add('hidden');
      this.splashStageLoadingEl.classList.remove('hidden');
      this.restartCssAnimation(this.splashStageLoadingEl, 'active');
      pushProgressUi(8);
    }, cutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      minDurationDone = true;
      tryFinishSplash();
    }, info.totalDurationMs);

    // Safety cap in case a slow/offline asset fetch stalls beyond ceremony length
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
    if (!this.lobbyOverlay.classList.contains('hidden') && !this.inActiveMatch) {
      void this.sound.playBgm('lobby', { fadeInMs: 900 });
    }
    void this.sound.preloadSfx();

    if (stopAudio && this.inActiveMatch) {
      // Immediate hide when jumping straight into an active or resumed match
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

  private getOpponentDisplayName(mode: 'bot' | 'pvp' = this.currentMatchMode): string {
    if (mode !== 'bot') return '联机对手';
    const diffNames: Record<BotDifficulty, string> = {
      easy: '简单',
      normal: '普通',
      hard: '困难'
    };
    return `校园 AI · ${diffNames[this.botDifficulty]}`;
  }

  private clearMatchVsBanner(): void {
    for (const timer of this.vsBannerTimers) {
      clearTimeout(timer);
    }
    this.vsBannerTimers = [];
    this.matchVsBannerEl.classList.add('hidden');
    this.matchVsBannerEl.classList.remove('anim-in', 'stage-arena', 'stage-ribbons', 'exiting');
  }

  private showMatchVsBanner(mode: 'bot' | 'pvp'): void {
    this.clearMatchVsBanner();
    this.vsRedNameEl.textContent = this.getOpponentDisplayName(mode);
    this.vsBlueTrophiesEl.textContent = `🏆 ${this.profileStats.trophies.toLocaleString('en-US')}`;

    // Beat 1 (0ms -> 360ms): Arena crest ("⚔ 摩登都市校园 · 一阶竞技场")
    this.matchVsBannerEl.classList.remove('hidden', 'exiting', 'stage-ribbons', 'anim-in');
    this.restartCssAnimation(this.matchVsBannerEl, 'stage-arena');

    // Beat 2 (360ms -> 840ms): Red & Blue dual ribbons + VS shield
    const ribbonsTimer = setTimeout(() => {
      if (this.disposed) return;
      this.matchVsBannerEl.classList.remove('stage-arena');
      this.matchVsBannerEl.classList.add('stage-ribbons');
    }, 360);

    // Beat 3 (840ms): Ribbons exit + punchy "开战!" (FIGHT!)
    const exitTimer = setTimeout(() => {
      if (this.disposed) return;
      this.matchVsBannerEl.classList.remove('stage-ribbons');
      this.matchVsBannerEl.classList.add('exiting');
      if (this.inActiveMatch) {
        this.showCalloutHtml('<span class="callout-fight-text">开战!</span>', 'normal', 760);
      }
    }, 840);

    const hideTimer = setTimeout(() => {
      if (this.disposed) return;
      this.clearMatchVsBanner();
    }, 1140);
    this.vsBannerTimers.push(ribbonsTimer, exitTimer, hideTimer);
  }

  private clearArenaCrownBanner(): void {
    for (const timer of this.arenaCrownTimers) {
      clearTimeout(timer);
    }
    this.arenaCrownTimers = [];
    this.arenaCrownBannerEl.classList.add('hidden');
    this.arenaCrownBannerEl.classList.remove('anim-in', 'exiting', 'my-half', 'enemy-half');
    for (const pip of this.arenaCrownPipEls) {
      pip.classList.remove('lit', 'newly-earned');
    }
  }

  private showArenaCrownBanner(isMyCrown: boolean, totalCrowns: number): void {
    this.clearArenaCrownBanner();
    const clamped = Math.max(1, Math.min(3, totalCrowns));
    const scorerName = this.replayMode
      ? isMyCrown
        ? this.replayViewSide === 0
          ? '蓝方'
          : '红方'
        : this.replayViewSide === 0
          ? '红方'
          : '蓝方'
      : isMyCrown
        ? '校园战术家'
        : this.getOpponentDisplayName();

    this.arenaCrownNameEl.textContent = scorerName;
    this.arenaCrownBannerEl.classList.add(isMyCrown ? 'my-half' : 'enemy-half');
    this.arenaCrownPipEls.forEach((pip, idx) => {
      const lit = idx < clamped;
      pip.classList.toggle('lit', lit);
      pip.classList.toggle('newly-earned', idx === clamped - 1);
    });

    this.arenaCrownBannerEl.classList.remove('hidden', 'exiting');
    this.restartCssAnimation(this.arenaCrownBannerEl, 'anim-in');

    const exitTimer = setTimeout(() => {
      if (this.disposed) return;
      this.arenaCrownBannerEl.classList.remove('anim-in');
      this.arenaCrownBannerEl.classList.add('exiting');
    }, 1180);
    const hideTimer = setTimeout(() => {
      if (this.disposed) return;
      this.clearArenaCrownBanner();
    }, 1460);
    this.arenaCrownTimers.push(exitTimer, hideTimer);
  }

  private clearCalloutTimers(): void {
    for (const timer of this.calloutTimers) {
      clearTimeout(timer);
    }
    this.calloutTimers = [];
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.eventBannerEl.classList.add('hidden');
  }

  private clearResultTimers(): void {
    for (const timer of this.resultTimers) {
      clearTimeout(timer);
    }
    this.resultTimers = [];
    this.resultConfettiEl.replaceChildren();
  }

  private populateResultConfetti(outcome: 'win' | 'lose' | 'draw'): void {
    this.resultConfettiEl.replaceChildren();
    const palettes: Record<'win' | 'lose' | 'draw', string[]> = {
      win: ['#38BDF8', '#22D3EE', '#FFD23F', '#60A5FA', '#FFF0A8'],
      lose: ['#FB7185', '#F43F5E', '#FDA4AF', '#F59E0B'],
      draw: ['#E2E8F0', '#FCD34D', '#93C5FD', '#CBD5E1']
    };
    const colors = palettes[outcome];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 26; i++) {
      const strip = document.createElement('i');
      const leftPct = (i * 3.85 + ((i * 17) % 5)) % 98;
      const w = 7 + (i % 4) * 2;
      const h = 12 + (i % 5) * 3;
      const dur = (2.6 + (i % 7) * 0.34).toFixed(2);
      const del = (-((i * 0.27) % 3.2)).toFixed(2);
      const drift = (i % 2 === 0 ? 1 : -1) * (14 + (i % 5) * 9);
      strip.style.setProperty('--cx', `${leftPct.toFixed(1)}%`);
      strip.style.setProperty('--cw', `${w}px`);
      strip.style.setProperty('--ch', `${h}px`);
      strip.style.setProperty('--cc', colors[i % colors.length]);
      strip.style.setProperty('--cdur', `${dur}s`);
      strip.style.setProperty('--cdel', `${del}s`);
      strip.style.setProperty('--cdrift', `${drift}px`);
      frag.appendChild(strip);
    }
    this.resultConfettiEl.appendChild(frag);
  }

  private playResultCeremony(
    myCrowns: number,
    enemyCrowns: number,
    outcome: 'win' | 'lose' | 'draw',
    trophyDelta: number
  ): void {
    this.clearResultTimers();
    this.populateResultConfetti(outcome);
    for (const slotEl of this.resultCrownSlotEls) {
      slotEl.classList.remove('stamped');
    }
    for (const slotEl of this.resultEnemyCrownSlotEls) {
      slotEl.classList.remove('stamped');
    }
    this.resultTrophyDeltaEl.classList.add('hidden');
    this.resultTrophyDeltaEl.classList.remove('gain', 'loss', 'neutral', 'delta-pop');

    const enemyCount = Math.min(this.resultEnemyCrownSlotEls.length, Math.max(0, enemyCrowns));
    for (let i = 0; i < enemyCount; i++) {
      const slotEl = this.resultEnemyCrownSlotEls[i];
      const timer = setTimeout(() => {
        if (this.disposed || this.resultOverlay.classList.contains('hidden')) return;
        slotEl.classList.add('stamped');
      }, 140 + i * 200);
      this.resultTimers.push(timer);
    }

    const earnedCount = Math.min(this.resultCrownSlotEls.length, Math.max(0, myCrowns));
    const startDelayMs = 220;
    const stepMs = 280;
    for (let i = 0; i < earnedCount; i++) {
      const slotEl = this.resultCrownSlotEls[i];
      const timer = setTimeout(() => {
        if (this.disposed || this.resultOverlay.classList.contains('hidden')) return;
        slotEl.classList.add('stamped');
        this.sound.playCrownStamp(i);
      }, startDelayMs + i * stepMs);
      this.resultTimers.push(timer);
    }

    const deltaDelayMs = startDelayMs + Math.max(1, earnedCount) * stepMs + 100;
    const deltaTimer = setTimeout(() => {
      if (this.disposed || this.resultOverlay.classList.contains('hidden')) return;
      if (outcome === 'win') {
        this.resultTrophyDeltaEl.textContent = `🏆 +${trophyDelta}`;
        this.resultTrophyDeltaEl.classList.add('gain');
      } else if (outcome === 'draw') {
        this.resultTrophyDeltaEl.textContent = '🏆 +0';
        this.resultTrophyDeltaEl.classList.add('neutral');
      } else {
        this.resultTrophyDeltaEl.textContent =
          trophyDelta < 0 ? `🏆 ${trophyDelta}` : '🏆 0';
        this.resultTrophyDeltaEl.classList.add('loss');
      }
      this.resultTrophyDeltaEl.classList.remove('hidden');
      this.restartCssAnimation(this.resultTrophyDeltaEl, 'delta-pop');
    }, deltaDelayMs);
    this.resultTimers.push(deltaTimer);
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
    this.finalCountdownEl.classList.add('hidden');
    this.finalCountdownEl.classList.remove('urgent', 'heat-10', 'heat-gold', 'heat-orange', 'heat-red');
    this.overtimeFrameEl.classList.add('hidden');
    this.crownFlightLayerEl.replaceChildren();
    this.clearMatchVsBanner();
    this.clearArenaCrownBanner();
    this.clearCalloutTimers();
  }

  private arenaXToPan(x: number, mySide: Side): number {
    const norm = ((x / ARENA_WIDTH) * 2 - 1) * (mySide === 0 ? 1 : -1);
    return Math.max(-0.42, Math.min(0.42, norm * 0.42));
  }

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

    this.gameShellEl.classList.remove('in-match');
    this.lobbyOverlay.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
    this.clearResultTimers();
    this.resultOverlay.classList.add('hidden');
    this.hudTop.classList.add('hidden');
    this.riverCrownDockEl.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.replayControlsEl.classList.add('hidden');
    this.previewControlsEl.classList.remove('hidden');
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
    this.previewControlsEl.classList.add('hidden');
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
    this.syncProfileStatsUi();
    if (this.replayListEl.children.length === 0) {
      this.replayListEl.innerHTML = '<div class="replay-empty">正在拉取服务器对战记录…</div>';
    }
    try {
      const res = await fetch('/api/replays', { cache: 'no-store' });
      if (!res.ok) {
        this.replayListEl.innerHTML =
          '<div class="replay-empty">对战服务暂未开放战报接口或连接离线。</div>';
        return;
      }
      const payload = (await res.json()) as { replays?: ReplaySummaryItem[] };
      const list = Array.isArray(payload.replays) ? payload.replays : [];
      this.renderReplayList(list);
      if (showFeedback) {
        this.showToast(`已更新 ${list.length} 条战报`);
      }
    } catch {
      this.replayListEl.innerHTML =
        '<div class="replay-empty">无法连接服务端获取战报，请检查网络或本地对战服务状态。</div>';
    } finally {
      this.replaysLoading = false;
    }
  }

  private renderReplayList(replays: ReplaySummaryItem[]): void {
    this.replayListEl.innerHTML = '';
    if (replays.length === 0) {
      this.replayListEl.innerHTML =
        '<div class="replay-empty">暂无已完赛战报。<br/>完成一局人机或联机对战后，将自动生成可 3D 复盘的确定性战报！</div>';
      return;
    }

    const diffNames: Record<BotDifficulty, string> = {
      easy: '简单',
      normal: '普通',
      hard: '困难'
    };

    for (const r of replays) {
      const card = document.createElement('div');
      const winClass = r.winner === 0 ? 'win-blue' : r.winner === 1 ? 'win-red' : 'win-draw';
      card.className = `replay-card ${winClass}`;

      const badgeClass = r.winner === 0 ? 'blue' : r.winner === 1 ? 'red' : 'draw';
      const badgeLabel = r.winner === 0 ? '蓝方胜' : r.winner === 1 ? '红方胜' : '平局';
      const modeText =
        r.mode === 'bot'
          ? `人机 · ${diffNames[r.botDifficulty ?? 'normal']}`
          : 'PVP 联机';
      const durationStr = this.formatClockSec(Math.round(r.durationTicks * TICK_DT));
      const endedDate = new Date(r.endedAt);
      const timeStr = Number.isNaN(endedDate.getTime())
        ? ''
        : endedDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

      const buildThumbRow = (cards: CardId[]): string =>
        cards
          .slice(0, 8)
          .map((cid) => {
            const def = CARD_DEFS[cid];
            const name = def ? escapeHtml(def.name) : escapeHtml(String(cid));
            return `<img src="${cardArtUrl(cid)}" alt="${name}" title="${name}" loading="lazy" />`;
          })
          .join('');

      card.innerHTML = `
        <div class="replay-card-head">
          <div class="replay-card-left">
            <span class="replay-badge ${badgeClass}">${badgeLabel}</span>
            <span class="replay-crowns">${Math.trunc(Number(r.crowns?.[0]) || 0)} : ${Math.trunc(Number(r.crowns?.[1]) || 0)}</span>
          </div>
          <span class="replay-meta">${escapeHtml(modeText)} · ${durationStr}${timeStr ? ` · ${escapeHtml(timeStr)}` : ''}</span>
        </div>
        <div class="replay-reason">${escapeHtml(r.winReason || '对局结束')}</div>
        <div class="replay-decks-row">
          <div class="replay-deck-line">
            <span class="replay-side-tag blue">蓝</span>
            <div class="replay-deck-thumbs">${buildThumbRow(r.deck0 ?? [])}</div>
          </div>
          <div class="replay-deck-line">
            <span class="replay-side-tag red">红</span>
            <div class="replay-deck-thumbs">${buildThumbRow(r.deck1 ?? [])}</div>
          </div>
        </div>
        <div class="replay-card-foot">
          <span class="replay-meta">共 ${Math.trunc(Number(r.actionCount) || 0)} 次操作记录</span>
          <button class="btn-watch-replay" type="button">观看 3D 回放</button>
        </div>
      `;

      card.querySelector<HTMLButtonElement>('.btn-watch-replay')?.addEventListener('click', () => {
        void this.fetchAndStartReplay(r.id);
      });
      this.replayListEl.appendChild(card);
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
    this.closeDevPanel();
    this.input.cancelDrag();
    this.authoritativeSnapshot = null;
    this.inActiveMatch = false;
    this.replayMode = true;
    this.replayData = replay;
    this.replayActionCursor = 0;
    this.replayPaused = false;
    this.replaySpeed = 1;
    this.replayViewSide = 0;

    this.replayToggleBtn.textContent = '暂停';
    this.replaySpeedBtn.textContent = '1×';
    this.replaySideBtn.textContent = '蓝方视角';

    this.resetCombatAudioState();
    this.resetHudDirtyCache();
    this.prevMyCrowns = 0;
    this.prevEnemyCrowns = 0;
    this.prevElixirFloor = -1;
    this.prevNextCard = null;
    this.announcedDouble = false;
    this.announced30s = false;
    this.announcedOvertime = false;
    void this.sound.preloadSfx();

    this.gameShellEl.classList.remove('in-match');
    this.lobbyOverlay.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
    this.clearResultTimers();
    this.resultOverlay.classList.add('hidden');
    this.previewControlsEl.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.matchInfiniteBtn.classList.add('hidden');
    this.hudOpponentNameEl.textContent = '红方对手';
    this.hudTop.classList.remove('hidden');
    this.riverCrownDockEl.classList.remove('hidden');
    this.replayControlsEl.classList.remove('hidden');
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
    this.updateReplayProgressUi();
    this.updateHud();
    this.showEventBanner('3D 确定性战报回放开始', 'normal');
    void this.sound.playBgm('battle', { fadeInMs: 450, fadeOutMs: 350, restart: true });

    if (this.replayTimer) clearInterval(this.replayTimer);
    this.replayTimer = setInterval(() => {
      this.stepReplayPlayback();
    }, 50);
  }

  private updateReplayProgressUi(): void {
    if (!this.replayData || !this.replayEngine) return;
    const curSec = this.replayEngine.tick * TICK_DT;
    const totSec = Math.max(curSec, this.replayData.durationTicks * TICK_DT);
    this.replayProgressEl.textContent = `${this.formatClockSec(curSec)} / ${this.formatClockSec(totSec)}`;
  }

  private stepReplayPlayback(): void {
    if (!this.replayMode || this.replayPaused || document.hidden || !this.replayEngine || !this.replayData) {
      return;
    }

    const actions = this.replayData.actions ?? [];
    const applyActionsAtTick = (tick: number): void => {
      while (this.replayActionCursor < actions.length && actions[this.replayActionCursor].tick <= tick) {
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
      if (this.replayEngine.phase === 'ended' || this.replayEngine.tick >= this.replayData.durationTicks) {
        applyActionsAtTick(this.replayEngine.tick);
        this.replayPaused = true;
        this.replayToggleBtn.textContent = '重播';
        this.snapshot = this.replayEngine.getSnapshot(this.replayViewSide);
        this.updateReplayProgressUi();
        this.updateHud();
        this.showEventBanner(`回放结束 · ${this.replayData.winReason || '对局结束'}`, 'normal');
        return;
      }
      applyActionsAtTick(this.replayEngine.tick);
      this.replayBot?.update(this.replayEngine, TICK_DT);
      this.replayEngine.step(TICK_DT);
    }

    const snap = this.replayEngine.getSnapshot(this.replayViewSide);
    this.snapshot = snap;
    this.triggerVfxAudio(snap);
    this.updateReplayProgressUi();
    this.updateHud();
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
    this.replayControlsEl.classList.add('hidden');
    if (!this.inActiveMatch) {
      this.riverCrownDockEl.classList.add('hidden');
    }
  }

  private ensureDeckReady(): boolean {
    if (this.deck.length !== 8) {
      this.showToast(`请选择满 8 张卡牌（当前 ${this.deck.length}/8）`);
      return false;
    }
    return true;
  }

  private switchLobbyTab(tab: 'battle' | 'deck' | 'ency' | 'replays'): void {
    const tabIndices: Record<'battle' | 'deck' | 'ency' | 'replays', number> = {
      battle: 0,
      deck: 1,
      ency: 2,
      replays: 3
    };
    const nextIdx = tabIndices[tab];
    const dirClass = nextIdx >= this.currentLobbyTabIndex ? 'slide-from-right' : 'slide-from-left';
    this.lobbyNavEl.dataset.activeIndex = String(nextIdx);
    this.currentLobbyTabIndex = nextIdx;

    document.querySelectorAll<HTMLButtonElement>('.lobby-tab[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    const panes: Record<'battle' | 'deck' | 'ency' | 'replays', string> = {
      battle: 'tab-battle',
      deck: 'tab-deck',
      ency: 'tab-ency',
      replays: 'tab-replays'
    };
    for (const [key, id] of Object.entries(panes)) {
      const paneEl = document.getElementById(id);
      if (!paneEl) continue;
      paneEl.classList.remove('slide-from-right', 'slide-from-left');
      const isTarget = key === tab;
      paneEl.classList.toggle('active', isTarget);
      if (isTarget) {
        this.restartCssAnimation(paneEl, dirClass);
      }
    }
    if (tab === 'replays') {
      void this.fetchAndRenderReplays(false);
    }
  }

  private renderCardInspector(animate = false): void {
    const insp = CARD_DEFS[this.inspectedCard];
    this.inspectorEl.innerHTML = `
      <img class="insp-thumb" src="${cardArtUrl(insp.id)}" alt="${escapeHtml(insp.name)}" />
      <div class="insp-body">
        <div class="insp-title">${escapeHtml(insp.name)} · ${insp.cost} 圣水（${escapeHtml(CARD_MINI_TAG[insp.id])}）</div>
        ${buildSpecGridHtml(insp)}
        <div>${escapeHtml(insp.summary)}</div>
        <div class="counter-note">${escapeHtml(insp.counterTip)}</div>
      </div>
    `;
    if (animate) {
      this.restartCssAnimation(this.inspectorEl, 'swap-in');
    }
  }

  private renderDeckBuilder(): void {
    this.deckCountEl.textContent = `${this.deck.length}/8`;
    const totalCost = this.deck.reduce((sum, id) => sum + CARD_DEFS[id].cost, 0);
    const avgCost = this.deck.length > 0 ? (totalCost / this.deck.length).toFixed(1) : '0.0';
    this.deckAvgCostEl.textContent = `均费 ${avgCost}`;
    this.battleAvgCostEl.textContent = `均费 ${avgCost}`;

    this.battleDeckStripEl.innerHTML = '';
    for (const id of this.deck) {
      const card = CARD_DEFS[id];
      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = `deck-card rarity-${card.rarity}`;
      cardBtn.dataset.cardId = card.id;
      cardBtn.setAttribute('aria-label', `${card.name}，${card.cost}圣水`);
      cardBtn.innerHTML = `
        ${this.buildElixirDropBadgeHtml(card.cost)}
        <div class="deck-card-frame">
          <div class="deck-card-art">
            <img src="${cardArtUrl(id)}" alt="${escapeHtml(card.name)}" />
          </div>
          <div class="deck-card-footer">
            <span class="deck-card-name">${escapeHtml(card.name)}</span>
          </div>
        </div>
      `;
      cardBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const alreadyLifted = cardBtn.classList.contains('card-lifted');
        this.clearBattleCardLift();
        if (!alreadyLifted) {
          cardBtn.classList.add('card-lifted');
        }
      });
      this.battleDeckStripEl.appendChild(cardBtn);
    }

    this.deckGridEl.innerHTML = '';

    for (const id of ALL_CARD_IDS) {
      const card = CARD_DEFS[id];
      const active = this.deck.includes(id);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `deck-item rarity-${card.rarity}${active ? ' selected' : ''}`;
      item.dataset.kind = card.kind;
      item.innerHTML = `
        <div class="deck-item-thumb">
          <span class="deck-item-cost">${card.cost}</span>
          <span class="deck-item-check" aria-hidden="true">✓</span>
          <img src="${cardArtUrl(id)}" alt="${escapeHtml(card.name)}" />
        </div>
        <div class="deck-item-name">${escapeHtml(card.name)}</div>
        <div class="deck-item-mini-stat">${escapeHtml(formatMiniStat(card))}</div>
      `;

      let pressTimer: ReturnType<typeof setTimeout> | null = null;
      let longPressed = false;
      const clearPress = (): void => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      item.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        longPressed = false;
        clearPress();
        pressTimer = setTimeout(() => {
          pressTimer = null;
          longPressed = true;
          const changed = this.inspectedCard !== id;
          this.inspectedCard = id;
          this.renderCardInspector(changed);
        }, 420);
      });
      item.addEventListener('pointerup', clearPress);
      item.addEventListener('pointercancel', clearPress);
      item.addEventListener('pointerleave', clearPress);
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const changed = this.inspectedCard !== id;
        this.inspectedCard = id;
        this.renderCardInspector(changed);
      });

      item.addEventListener('click', () => {
        if (longPressed) {
          longPressed = false;
          return;
        }
        const changedInspected = this.inspectedCard !== id;
        this.inspectedCard = id;
        if (active) {
          if (this.deck.length > 1) {
            this.deck = this.deck.filter((x) => x !== id);
          }
        } else if (this.deck.length < 8) {
          this.deck.push(id);
        } else {
          this.showToast('卡组已满 8 张，先点掉一张再换入');
        }
        this.saveDeckPref(this.deck);
        this.renderDeckBuilder();
        if (changedInspected) {
          this.restartCssAnimation(this.inspectorEl, 'swap-in');
        }
      });
      this.deckGridEl.appendChild(item);
    }

    this.renderCardInspector(false);
  }

  private renderEncyclopedia(): void {
    this.encyListEl.innerHTML = '';

    for (const id of ALL_CARD_IDS) {
      const card = CARD_DEFS[id];
      const row = document.createElement('div');
      row.className = `ency-item rarity-${card.rarity}`;
      row.innerHTML = `
        <img src="${cardArtUrl(id)}" alt="${escapeHtml(card.name)}" />
        <div class="ency-item-body">
          <div class="ency-item-title">${escapeHtml(card.name)} · ${card.cost} 圣水（${escapeHtml(CARD_MINI_TAG[id])}）</div>
          ${buildSpecGridHtml(card)}
          <div>${escapeHtml(card.summary)}</div>
          <div class="counter-note">${escapeHtml(card.counterTip)}</div>
        </div>
      `;
      this.encyListEl.appendChild(row);
    }

    const weakRow = document.createElement('div');
    weakRow.className = 'ency-item';
    weakRow.innerHTML = `
      <img src="/art/sprites/weak_wild_dog.png" alt="削弱野狗" />
      <div class="ency-item-body">
        <div class="ency-item-title">削弱野狗（舞王僵尸召唤物）</div>
        <div class="spec-grid">
          ${specCell('生命值', String(WEAK_WILD_DOG_STATS.hp))}
          ${specCell('攻击伤害', String(WEAK_WILD_DOG_STATS.damage))}
          ${specCell('攻击间隔', `${WEAK_WILD_DOG_STATS.attackInterval}s`)}
          ${specCell('移速', String(WEAK_WILD_DOG_STATS.moveSpeed))}
        </div>
        <div>由【舞王僵尸】落地立即召唤 3 只，存活期间每 8.5 秒再召唤 3 只。</div>
      </div>
    `;
    this.encyListEl.appendChild(weakRow);

    const buyiRow = document.createElement('div');
    buyiRow.className = 'ency-item';
    buyiRow.innerHTML = `
      <img src="/art/sprites/buyi_wild_dog.png" alt="布依野狗" />
      <div class="ency-item-body">
        <div class="ency-item-title">布依野狗（布依狗窝召唤物）</div>
        <div class="spec-grid">
          ${specCell('生命值', String(BUYI_WILD_DOG_STATS.hp))}
          ${specCell('攻击伤害', `${BUYI_WILD_DOG_STATS.damage} (冲锋 ${Math.round(BUYI_WILD_DOG_STATS.damage * (BUYI_WILD_DOG_STATS.chargeDamageMultiplier ?? 1.5))})`)}
          ${specCell('攻击间隔', `${BUYI_WILD_DOG_STATS.attackInterval}s`)}
          ${specCell('移速 / 过河冲刺', `${BUYI_WILD_DOG_STATS.moveSpeed} / ${BUYI_WILD_DOG_STATS.chargeSpeedMultiplier}×`)}
        </div>
        <div>由【布依狗窝】每隔 ${escapeHtml(String(CARD_DEFS.buyi_kennel.unit?.summonInterval ?? 5.8))} 秒派出 1 只；只攻击建筑与防御塔，越过河道进入敌方半场立即高速冲刺。</div>
      </div>
    `;
    this.encyListEl.appendChild(buyiRow);

    const princessTpl = TOWER_TEMPLATES_SIDE_0.find((t) => t.role === 'princess_left')!;
    const kingTpl = TOWER_TEMPLATES_SIDE_0.find((t) => t.role === 'king')!;
    const towersInfo = [
      {
        title: `${princessTpl.name}（左右副塔）`,
        img: '/art/sprites/tower_princess_blue.png',
        tpl: princessTpl,
        desc: '兵种必先摧毁该分路【公主塔】后，才会推进攻击【国王塔】；推掉后可解锁敌方半场压境部署区。'
      },
      {
        title: `${kingTpl.name}（主塔）`,
        img: '/art/sprites/tower_king_blue.png',
        tpl: kingTpl,
        desc: '开局处于休眠状态，受到伤害或任一己方【公主塔】被推掉后立即苏醒反击；推平直接 3 冠完胜。'
      }
    ];
    for (const tw of towersInfo) {
      const row = document.createElement('div');
      row.className = 'ency-item';
      row.innerHTML = `
        <img src="${tw.img}" alt="${escapeHtml(tw.title)}" />
        <div class="ency-item-body">
          <div class="ency-item-title">${escapeHtml(tw.title)}</div>
          <div class="spec-grid">
            ${specCell('防御塔血量', String(tw.tpl.maxHp))}
            ${specCell('单次伤害', String(tw.tpl.damage))}
            ${specCell('攻击间隔', `${tw.tpl.attackInterval}s`)}
            ${specCell('射程', String(tw.tpl.range))}
          </div>
          <div>${escapeHtml(tw.desc)}</div>
        </div>
      `;
      this.encyListEl.appendChild(row);
    }
  }

  private async fetchLanInfo(): Promise<void> {
    try {
      const res = await fetch('/api/info');
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as { lanUrls: string[]; port: number };
      this.lanUrls = data.lanUrls ?? [];
      this.resolvedLanUrl =
        this.lanUrls.length > 0 ? this.lanUrls[0] : `http://localhost:${data.port}`;
      this.devLanStatusEl.textContent =
        this.lanUrls.length > 0 ? '局域网联机就绪' : '本机服务运行中';
      this.devLanUrlEl.textContent = this.resolvedLanUrl;
    } catch {
      this.resolvedLanUrl = window.location.origin;
      this.devLanStatusEl.textContent = '本地开发模式（等待服务端连接）';
      this.devLanUrlEl.textContent = this.resolvedLanUrl;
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
      const existing = window.sessionStorage.getItem('campus_royale_resume_token');
      const trimmed = existing?.trim();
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
      // Ignore storage quota or private browsing errors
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
        // Ignore close errors on stale socket
      }
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.wsConnected = true;
      this.syncOnlineStatus();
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
      // Handled by subsequent onclose
    };

    ws.onclose = () => {
      if (this.disposed || this.ws !== ws) return;
      this.ws = null;
      this.wsConnected = false;
      this.authoritativeSnapshot = null;
      this.syncOnlineStatus();
      this.input.cancelDrag();

      if (this.inActiveMatch) {
        this.syncDisconnectWifiIndicator();
        this.showToast('网络断开，正在尝试重连对局…');
      } else if (this.waitingForMatch) {
        this.waitingForMatch = false;
        this.waitingOverlay.classList.add('hidden');
        this.lobbyOverlay.classList.remove('hidden');
        this.showToast('网络连接已断开，匹配/房间已取消');
      }

      if (!this.reconnectTimer) {
        const delayMs = Math.min(10_000, Math.round(1000 * Math.pow(1.5, this.reconnectAttempts)));
        this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 8);
        this.syncDisconnectWifiIndicator();
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectWs();
        }, delayMs);
      }
    };
  }

  private syncDisconnectWifiIndicator(): void {
    const show = this.inActiveMatch && !this.wsConnected && !this.replayMode && !this.previewMode;
    this.disconnectWifiEl.classList.toggle('hidden', !show);
    if (show) {
      const attempt = Math.max(1, this.reconnectAttempts);
      this.disconnectWifiTextEl.textContent = `连接中断 · 第 ${attempt} 次重连中`;
    }
  }

  private openDevPanel(expandAdvanced = false): void {
    this.syncGraphicsSettingsUi();
    this.applyTrayTheme(this.trayTheme, false);
    this.devAdvancedDetailsEl.open = expandAdvanced;
    this.devPanelOverlayEl.classList.remove('hidden');
  }

  private closeDevPanel(): void {
    this.devPanelOverlayEl.classList.add('hidden');
  }

  private syncOnlineStatus(): void {
    const online = this.wsConnected;
    this.onlineStatusPillEl.classList.toggle('is-online', online);
    this.onlineStatusPillEl.classList.toggle('is-offline', !online);
    this.onlineStatusTextEl.textContent = online ? '在线' : '离线';
    this.syncDisconnectWifiIndicator();
  }

  private clearBattleCardLift(): void {
    this.battleDeckStripEl
      .querySelectorAll<HTMLElement>('.deck-card.card-lifted')
      .forEach((el) => el.classList.remove('card-lifted'));
  }

  private buildElixirDropBadgeHtml(cost: number): string {
    return `
      <span class="elixir-drop-badge" aria-hidden="true">
        <svg viewBox="0 0 24 30">
          <path d="M12 1.5C12 1.5 2.5 12.2 2.5 19a9.5 9.5 0 0 0 19 0C21.5 12.2 12 1.5 12 1.5Z" fill="url(#elixir-drop-grad)" stroke="#42076B" stroke-width="2" stroke-linejoin="round"/>
          <path d="M8.5 15.5c-.9 1.6-1 3.7-.1 5.2" stroke="rgba(255,255,255,0.72)" stroke-width="2" stroke-linecap="round" fill="none"/>
        </svg>
        <span class="elixir-drop-num">${cost}</span>
      </span>
    `;
  }

  private bindArenaTitleLongPress(): void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;

    const cancel = (): void => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    this.arenaTitleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      cancel();
      startX = e.clientX;
      startY = e.clientY;
      timer = setTimeout(() => {
        timer = null;
        this.openDevPanel(true);
      }, 550);
    });

    this.arenaTitleEl.addEventListener('pointermove', (e) => {
      if (!timer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        cancel();
      }
    });

    this.arenaTitleEl.addEventListener('pointerup', cancel);
    this.arenaTitleEl.addEventListener('pointercancel', cancel);
    this.arenaTitleEl.addEventListener('pointerleave', cancel);
    this.arenaTitleEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.showToast('正在连接服务器...');
    }
  }

  private resetHudDirtyCache(): void {
    this.lastTimerText = '';
    this.lastPhaseKey = '';
    this.lastMyCrownsText = '';
    this.lastEnemyCrownsText = '';
    this.lastElixirNumText = '';
    this.lastElixirRatio = -1;
    this.lastInfiniteUi = null;
    this.lastFullElixirUi = null;
    this.lastElixirFullPulse = null;
    this.lastDoubleElixirRow = null;
    this.elixirFullSoundArmed = true;
    this.lastNextCardId = null;
    this.elixirRowEl.classList.remove('elixir-full', 'double-elixir');
    this.elixirFullTextEl.classList.add('hidden');
  }

  private seedResumedMatchState(snap: GameStateSnapshot): void {
    this.prevMyCrowns = snap.crowns[snap.mySide];
    this.prevEnemyCrowns = snap.crowns[snap.mySide === 0 ? 1 : 0];
    this.prevElixirFloor = Math.floor(snap.elixir);
    this.elixirFullSoundArmed = snap.elixir < snap.maxElixir - 0.15;
    this.prevNextCard = snap.nextCard;
    this.announcedDouble = snap.doubleElixir;
    this.announced30s = snap.phase !== 'playing' || Math.ceil(snap.timeRemaining) <= 30;
    this.announcedOvertime = snap.phase === 'overtime';
    this.announcedEndingSoonPhase =
      snap.phase !== 'ended' && Math.ceil(snap.timeRemaining) <= 12 ? snap.phase : '';
    this.pendingOpeningCardDeal = false;

    this.seenVfxIds.clear();
    for (const v of snap.vfx) {
      this.seenVfxIds.add(v.id);
    }
    this.prevTowerAttackAnim.clear();
    this.prevDestroyedTowerIds.clear();
    this.prevAwakeKingIds.clear();
    for (const t of snap.towers) {
      this.prevTowerAttackAnim.set(t.id, t.attackAnim);
      if (t.destroyed) {
        this.prevDestroyedTowerIds.add(t.id);
      }
      if (t.role === 'king' && t.awake) {
        this.prevAwakeKingIds.add(t.id);
      }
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
    this.updateHud();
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
            this.waitingOverlay.classList.add('hidden');
            this.lobbyOverlay.classList.remove('hidden');
            this.showToast('匹配连接已重置，请重新发起');
          }
        }
        break;
      }
      case 'OPPONENT_STATUS': {
        if (!msg.connected) {
          this.showEventBanner(
            `对手网络波动，等待重连（${msg.graceSeconds ?? 18}秒）`,
            'normal'
          );
        } else {
          this.showToast('对手已重新连接');
        }
        break;
      }
      case 'ROOM_CREATED': {
        const codeEl = document.getElementById('waiting-room-code')!;
        codeEl.textContent = msg.roomCode;
        codeEl.classList.remove('hidden');
        break;
      }
      case 'MATCH_WAITING': {
        this.waitingForMatch = true;
        this.closeDevPanel();
        this.lobbyOverlay.classList.add('hidden');
        this.waitingOverlay.classList.remove('hidden');
        const title = document.getElementById('waiting-title')!;
        const codeEl = document.getElementById('waiting-room-code')!;
        const urlEl = document.getElementById('waiting-lan-url')!;
        if (msg.mode === 'room' && msg.roomCode) {
          title.textContent = '好友房已创建 · 等待加入';
          codeEl.textContent = msg.roomCode;
          codeEl.classList.remove('hidden');
        } else {
          title.textContent = '正在匹配局域网对手...';
          codeEl.classList.add('hidden');
        }
        urlEl.textContent = this.lanUrls[0] ?? window.location.href;
        this.ensureRenderLoop();
        break;
      }
      case 'MATCH_STARTED': {
        this.closeDevPanel();
        this.stopPreviewMode();
        this.stopReplayMode();
        this.input.cancelDrag();
        this.waitingForMatch = false;
        this.inActiveMatch = true;
        this.mySide = msg.mySide;
        this.currentMatchMode = msg.mode;
        this.lastMode = msg.mode === 'bot' ? 'bot' : msg.roomCode ? 'room' : 'quick';
        this.finishSplash(true);
        this.syncDisconnectWifiIndicator();
        void this.sound.preloadSfx();

        // Always reset renderer & local HUD/combat caches so Side 1 reload never inherits Side 0 showcase tower colors
        this.authoritativeSnapshot = null;
        this.snapshot = null;
        this.selectedSlot = null;
        this.preview = null;
        this.pendingDeploySlot = null;
        this.pendingDeployUntilMs = 0;
        this.resetCombatAudioState();
        this.resetHudDirtyCache();
        for (const dom of this.handSlotDoms) {
          dom.cardId = null;
          dom.affordable = false;
          dom.lastUnfilledRatio = -1;
        }
        this.renderer.resetMatchState();
        this.renderer.setMySide(msg.mySide);

        this.gameShellEl.classList.add('in-match');
        this.lobbyOverlay.classList.add('hidden');
        this.waitingOverlay.classList.add('hidden');
        this.clearResultTimers();
        this.resultOverlay.classList.add('hidden');
        this.hudOpponentNameEl.textContent = this.getOpponentDisplayName(msg.mode);
        this.hudTop.classList.remove('hidden');
        this.riverCrownDockEl.classList.remove('hidden');
        this.hudBottom.classList.remove('hidden');
        this.matchInfiniteBtn.classList.toggle('hidden', msg.mode !== 'bot');
        this.syncInfiniteToggleUi();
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
        this.prevNextCard = null;
        this.announcedDouble = false;
        this.announced30s = false;
        this.announcedOvertime = false;
        this.announcedEndingSoonPhase = '';
        this.pendingOpeningCardDeal = true;
        this.renderer.triggerMatchStartSwoop();
        this.sound.playMatchStartHorn();
        this.showMatchVsBanner(msg.mode);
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
          // Out-of-sync baseTick (e.g. dropped frame); safely wait for next keyframe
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
        this.syncDisconnectWifiIndicator();
        this.clearMatchVsBanner();
        this.clearArenaCrownBanner();
        this.clearCalloutTimers();
        this.finalCountdownEl.classList.add('hidden');
        this.overtimeFrameEl.classList.add('hidden');
        this.input.cancelDrag();
        this.syncHandDom();

        const badge = document.getElementById('result-badge')!;
        const title = document.getElementById('result-title')!;
        const crowns = document.getElementById('result-crowns')!;
        const rematchBtn = document.getElementById('btn-rematch')!;
        rematchBtn.classList.toggle('hidden', this.lastMode === 'room');
        this.resultEnemyNameEl.textContent = this.getOpponentDisplayName(this.currentMatchMode);

        const myC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide]) || 0));
        const enemyC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide === 0 ? 1 : 0]) || 0));
        let outcome: 'win' | 'lose' | 'draw' = 'lose';
        let trophyDelta = 0;
        if (msg.winner === 'draw') {
          outcome = 'draw';
          trophyDelta = this.recordMatchResult('draw', myC);
          badge.className = 'result-badge draw';
          badge.textContent = '平局';
          title.textContent = msg.reason || '势均力敌 · 平局收场';
          void this.sound.playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true }).then((played) => {
            if (!played) this.sound.playEnd(false);
          });
        } else if (msg.winner === mySide) {
          outcome = 'win';
          trophyDelta = this.recordMatchResult('win', myC);
          badge.className = 'result-badge win';
          badge.textContent = '胜利';
          title.textContent = msg.reason;
          void this.sound.playBgm('win', { fadeInMs: 100, fadeOutMs: 300, restart: true }).then((played) => {
            if (!played) this.sound.playEnd(true);
          });
        } else {
          outcome = 'lose';
          trophyDelta = this.recordMatchResult('lose', myC);
          badge.className = 'result-badge lose';
          badge.textContent = '惜败';
          title.textContent =
            enemyC >= 3 || msg.reason.includes('国王塔') || msg.reason.includes('主塔')
              ? '我方国王塔被摧毁'
              : msg.reason.includes('皇冠')
                ? '皇冠数量落后 · 对局结束'
                : msg.reason;
          void this.sound.playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true }).then((played) => {
            if (!played) this.sound.playEnd(false);
          });
        }

        const mySpan = document.createElement('span');
        mySpan.className = 'rc-side blue';
        mySpan.textContent = `我方 ${myC}`;
        const sepSpan = document.createElement('span');
        sepSpan.className = 'rc-sep';
        sepSpan.textContent = ':';
        const enemySpan = document.createElement('span');
        enemySpan.className = 'rc-side red';
        enemySpan.textContent = `${enemyC} 对手`;
        crowns.replaceChildren(mySpan, sepSpan, enemySpan);

        // Flash Clash Royale "比赛结束!" (0.65s) then smoothly reveal dual-ribbon result overlay
        this.clearResultTimers();
        this.showCalloutHtml('<span class="callout-match-over">比赛结束!</span>', 'normal', 680);
        const revealTimer = setTimeout(() => {
          if (this.disposed || this.inActiveMatch || !this.lobbyOverlay.classList.contains('hidden')) {
            return;
          }
          this.resultOverlay.classList.remove('hidden');
          this.playResultCeremony(myC, enemyC, outcome, trophyDelta);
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

    // Tower cannon firing detection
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

    // Tower cannonball impact detection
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
    if (this.pendingDeploySlot === slot && nowMs < this.pendingDeployUntilMs) {
      return;
    }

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
    this.syncHandDom();
  }

  private launchFlyingCrown(towerId: string, isMyCrown: boolean): void {
    const layerRect = this.crownFlightLayerEl.getBoundingClientRect();
    if (layerRect.width <= 0 || layerRect.height <= 0) return;

    const towerPos = this.renderer.getTowerScreenPos(towerId);
    const fromX = towerPos ? towerPos.x : layerRect.width * 0.5;
    const fromY = towerPos ? towerPos.y : layerRect.height * (isMyCrown ? 0.3 : 0.7);

    const targetEl = isMyCrown ? this.myCrownsEl : this.enemyCrownsEl;
    const targetRect = targetEl.getBoundingClientRect();
    const toX = targetRect.left + targetRect.width * 0.5 - layerRect.left;
    const toY = targetRect.top + targetRect.height * 0.5 - layerRect.top;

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
        this.triggerCrownPop(targetEl);
        this.sound.playCrownLand();
      }
    }, 680);
  }

  private updateHud(): void {
    const snap = this.snapshot;
    if (!snap) return;

    const secs = Math.max(0, Math.ceil(snap.timeRemaining));
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    const timerText = `${m}:${s}`;
    if (timerText !== this.lastTimerText) {
      this.lastTimerText = timerText;
      this.timerEl.textContent = timerText;
    }

    // 12s remaining warning ("比赛即将结束...")
    if (
      snap.phase !== 'ended' &&
      secs <= 12 &&
      secs > 10 &&
      this.announcedEndingSoonPhase !== snap.phase
    ) {
      this.announcedEndingSoonPhase = snap.phase;
      this.showCalloutHtml('<span class="callout-ending-soon">比赛即将结束...</span>', 'normal', 1550);
    }

    // Last-10-seconds CR big center countdown with escalating heat colors (10 white -> 9..7 gold -> 6..4 orange -> 3..1 crimson)
    if (snap.phase !== 'ended' && secs >= 1 && secs <= 10) {
      if (secs !== this.lastCountdownSec) {
        this.lastCountdownSec = secs;
        this.finalCountdownEl.textContent = String(secs);
        this.finalCountdownEl.classList.remove('heat-10', 'heat-gold', 'heat-orange', 'heat-red');
        const heatClass =
          secs === 10
            ? 'heat-10'
            : secs >= 7
              ? 'heat-gold'
              : secs >= 4
                ? 'heat-orange'
                : 'heat-red';
        this.finalCountdownEl.classList.add(heatClass);
        this.finalCountdownEl.classList.toggle('urgent', secs <= 3);
        this.finalCountdownEl.classList.remove('hidden');
        this.restartCssAnimation(this.finalCountdownEl, 'tick-pop');
        this.sound.playCountdownTick(secs <= 3);
      }
    } else if (this.lastCountdownSec !== -1) {
      this.lastCountdownSec = -1;
      this.finalCountdownEl.classList.add('hidden');
      this.finalCountdownEl.classList.remove('urgent', 'heat-10', 'heat-gold', 'heat-orange', 'heat-red');
    }

    const phaseKey: 'normal' | 'double' | 'overtime' =
      snap.phase === 'overtime' ? 'overtime' : snap.doubleElixir ? 'double' : 'normal';
    if (phaseKey !== this.lastPhaseKey) {
      this.lastPhaseKey = phaseKey;
      this.overtimeFrameEl.classList.toggle('hidden', phaseKey !== 'overtime');
      if (phaseKey === 'overtime') {
        this.timerCardEl.classList.add('overtime');
        this.timerCaptionEl.textContent = '加时赛:';
        this.phasePill.classList.remove('hidden', 'double');
        this.phasePill.classList.add('overtime');
        this.elixirDropBadge.classList.add('double-mode');
      } else if (phaseKey === 'double') {
        this.timerCardEl.classList.remove('overtime');
        this.timerCaptionEl.textContent = '剩余时间:';
        this.phasePill.classList.remove('hidden', 'overtime');
        this.phasePill.classList.add('double');
        this.elixirDropBadge.classList.add('double-mode');
      } else {
        this.timerCardEl.classList.remove('overtime');
        this.timerCaptionEl.textContent = '剩余时间:';
        this.phasePill.classList.add('hidden');
        this.phasePill.classList.remove('double', 'overtime');
        this.elixirDropBadge.classList.remove('double-mode');
      }
    }

    if (snap.phase === 'overtime' && !this.announcedOvertime) {
      this.announcedOvertime = true;
      this.showCalloutHtml(
        '<div class="callout-sd-stack"><span class="callout-sd-main">突然死亡!</span><span class="callout-sd-sub">再拿一冠即获胜!</span></div>',
        'overtime',
        1650
      );
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    } else if (snap.doubleElixir && !this.announcedDouble && snap.phase !== 'overtime') {
      this.announcedDouble = true;
      this.sound.playDoubleElixirGong();
      this.showCalloutHtml(
        '<div class="callout-time-row"><span class="callout-time-num pink">60</span><span class="callout-time-unit">秒剩余</span></div>',
        'double',
        920
      );
      const t2 = setTimeout(() => {
        if (this.disposed || (!this.inActiveMatch && !this.replayMode)) return;
        this.showCalloutHtml(
          '<div class="callout-double-row"><svg class="callout-drop-ico" viewBox="0 0 28 34" aria-hidden="true"><path d="M14 1.8C14 1.8 2.8 14.2 2.8 21.8a11.2 11.2 0 0 0 22.4 0C25.2 14.2 14 1.8 14 1.8Z" fill="url(#elixir-drop-grad)" stroke="#3D055E" stroke-width="2.2" stroke-linejoin="round"/><path d="M9.6 17.6c-1.1 1.9-1.2 4.4-.1 6.2" stroke="rgba(255,255,255,0.82)" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg><span class="callout-double-text">双倍圣水 2×</span></div>',
          'double',
          1250
        );
      }, 940);
      this.calloutTimers.push(t2);
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    } else if (snap.phase === 'playing' && secs <= 30 && secs > 10 && !this.announced30s) {
      this.announced30s = true;
      this.showCalloutHtml(
        '<div class="callout-time-row"><span class="callout-time-num gold">30</span><span class="callout-time-unit">秒剩余</span></div>',
        'normal',
        1100
      );
    }

    const myC = snap.crowns[snap.mySide];
    const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0];

    // Detect newly destroyed towers (flying crown + mid-arena 3-crown progress row) & king wake horn
    for (const t of snap.towers) {
      if (t.destroyed && !this.prevDestroyedTowerIds.has(t.id)) {
        this.prevDestroyedTowerIds.add(t.id);
        const isMyCrown = t.owner !== snap.mySide;
        this.launchFlyingCrown(t.id, isMyCrown);
        this.showArenaCrownBanner(isMyCrown, isMyCrown ? myC : enemyC);
      }
      if (t.role === 'king' && !t.destroyed && t.awake && !this.prevAwakeKingIds.has(t.id)) {
        this.prevAwakeKingIds.add(t.id);
        this.sound.playKingWake();
      }
    }

    const myCText = String(myC);
    const enemyCText = String(enemyC);
    if (myCText !== this.lastMyCrownsText) {
      this.lastMyCrownsText = myCText;
      this.myCrownsEl.textContent = myCText;
    }
    if (enemyCText !== this.lastEnemyCrownsText) {
      this.lastEnemyCrownsText = enemyCText;
      this.enemyCrownsEl.textContent = enemyCText;
    }

    if (myC > this.prevMyCrowns) {
      this.prevMyCrowns = myC;
      this.triggerCrownPop(this.myCrownsEl);
    }
    if (enemyC > this.prevEnemyCrowns) {
      this.prevEnemyCrowns = enemyC;
      this.triggerCrownPop(this.enemyCrownsEl);
    }

    if (this.replayMode) return;

    const isInfinite = Boolean(snap.infiniteElixir);
    const floorElixir = Math.floor(snap.elixir);
    const ratio = isInfinite ? 1 : Math.max(0, Math.min(1, snap.elixir / snap.maxElixir));
    if (Math.abs(ratio - this.lastElixirRatio) > 0.0005) {
      this.lastElixirRatio = ratio;
      this.elixirFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    const elixirNumText = isInfinite ? '∞' : String(floorElixir);
    if (elixirNumText !== this.lastElixirNumText) {
      this.lastElixirNumText = elixirNumText;
      this.elixirNumEl.textContent = elixirNumText;
    }

    if (isInfinite !== this.lastInfiniteUi) {
      this.lastInfiniteUi = isInfinite;
      this.elixirDropBadge.classList.toggle('infinite-mode', isInfinite);
      this.elixirFillEl.classList.toggle('infinite-mode', isInfinite);
      this.elixirMaxTagEl.textContent = isInfinite ? '无限圣水' : '最大: 10';
      if (this.currentMatchMode === 'bot') {
        this.matchInfiniteBtn.classList.toggle('on', isInfinite);
      }
    }

    const isDoubleBar = snap.doubleElixir || snap.phase === 'overtime';
    if (isDoubleBar !== this.lastDoubleElixirRow) {
      this.lastDoubleElixirRow = isDoubleBar;
      this.elixirRowEl.classList.toggle('double-elixir', isDoubleBar);
    }

    const isFull = isInfinite || snap.elixir >= snap.maxElixir - 0.01;
    if (isFull !== this.lastFullElixirUi) {
      this.lastFullElixirUi = isFull;
      this.elixirFillEl.classList.toggle('full-elixir', isFull);
    }

    const isOverflowFull = !isInfinite && snap.elixir >= snap.maxElixir - 0.01;
    if (isOverflowFull !== this.lastElixirFullPulse) {
      this.lastElixirFullPulse = isOverflowFull;
      this.elixirRowEl.classList.toggle('elixir-full', isOverflowFull);
      this.elixirFullTextEl.classList.toggle('hidden', !isOverflowFull);
      if (isOverflowFull && this.elixirFullSoundArmed && this.prevElixirFloor >= 0) {
        this.elixirFullSoundArmed = false;
        this.sound.playElixirFull();
      }
    }
    if (snap.elixir < snap.maxElixir - 0.15) {
      this.elixirFullSoundArmed = true;
    }

    if (!isInfinite && this.prevElixirFloor >= 0 && floorElixir > this.prevElixirFloor) {
      this.restartCssAnimation(this.elixirDropBadge, 'elixir-tick');
      this.restartCssAnimation(this.elixirFillEl, 'elixir-sheen');
      const tickIdx = Math.min(this.elixirTickEls.length - 1, Math.max(0, floorElixir - 1));
      const tickEl = this.elixirTickEls[tickIdx];
      if (tickEl) {
        this.restartCssAnimation(tickEl, 'tick-flash');
      }
    }
    this.prevElixirFloor = floorElixir;

    if (snap.nextCard !== this.lastNextCardId) {
      this.lastNextCardId = snap.nextCard;
      const nextDef = CARD_DEFS[snap.nextCard];
      const nextUrl = cardArtUrl(snap.nextCard);
      if (this.nextCardImgEl.getAttribute('src') !== nextUrl) {
        this.nextCardImgEl.src = nextUrl;
      }
      this.nextCardNameEl.textContent = nextDef.name;
      if (this.prevNextCard !== null && this.prevNextCard !== snap.nextCard) {
        this.restartCssAnimation(this.nextCardBoxEl, 'next-cycle');
      }
      this.prevNextCard = snap.nextCard;
    }

    this.syncHandDom();
  }

  private triggerCrownPop(el: HTMLElement): void {
    this.restartCssAnimation(el, 'crown-pop');
  }

  private syncHandDom(): void {
    const snap = this.snapshot;
    if (!snap) return;

    const nowMs = performance.now();
    const isInfinite = Boolean(snap.infiniteElixir);
    let cycledAny = false;
    let dealtOpeningHand = false;

    snap.hand.forEach((cardId, idx) => {
      const dom = this.handSlotDoms[idx];
      if (!dom) return;

      const card = CARD_DEFS[cardId];
      const affordable = isInfinite || snap.elixir + 1e-4 >= card.cost;
      const selected = this.selectedSlot === idx;
      const isPending = this.pendingDeploySlot === idx && nowMs < this.pendingDeployUntilMs;

      let justCycled = false;
      let isInitialDeal = false;
      if (dom.cardId !== cardId) {
        const hadPrev = dom.cardId !== null;
        isInitialDeal = !hadPrev;
        if (this.pendingDeploySlot === idx) {
          this.pendingDeploySlot = null;
          this.pendingDeployUntilMs = 0;
        }
        dom.cardId = cardId;
        dom.lastUnfilledRatio = -1;
        dom.btn.dataset.kind = card.kind;
        dom.btn.dataset.rarity = card.rarity;
        dom.costEl.textContent = String(card.cost);
        dom.imgEl.src = cardArtUrl(cardId);
        dom.imgEl.alt = card.name;
        dom.nameEl.textContent = card.name;
        dom.tagEl.textContent = CARD_MINI_TAG[cardId];

        if (hadPrev) {
          dom.btn.classList.remove('ready-pop', 'card-deal-in');
          this.restartCssAnimation(dom.btn, 'card-cycle-in');
          justCycled = true;
          cycledAny = true;
        } else if (this.pendingOpeningCardDeal && this.inActiveMatch && !this.replayMode && !this.previewMode) {
          dom.btn.style.setProperty('--deal-delay', `${idx * 60}ms`);
          dom.btn.classList.remove('ready-pop', 'card-cycle-in');
          this.restartCssAnimation(dom.btn, 'card-deal-in');
          dealtOpeningHand = true;
        }
      }

      // Pure GPU scaleY elixir charging curtain (zero layout reflow)
      const fillRatio = isInfinite ? 1 : Math.max(0, Math.min(1, snap.elixir / Math.max(1, card.cost)));
      const unfilled = affordable ? 0 : Math.max(0, 1 - fillRatio);
      if (Math.abs(unfilled - dom.lastUnfilledRatio) > 0.004) {
        dom.lastUnfilledRatio = unfilled;
        dom.veilEl.style.transform = `scaleY(${unfilled.toFixed(4)})`;
        dom.veilEl.style.opacity = affordable ? '0' : '1';
      }

      if (!justCycled && !isInitialDeal && !dom.affordable && affordable) {
        dom.btn.classList.remove('card-cycle-in', 'card-deal-in');
        this.restartCssAnimation(dom.btn, 'ready-pop');
        if (this.inActiveMatch && !this.replayMode && !this.previewMode) {
          this.sound.playCardReady();
        }
      }
      dom.affordable = affordable;

      dom.btn.classList.toggle('selected', selected);
      dom.btn.classList.toggle('unaffordable', !affordable);
      dom.btn.classList.toggle('pending-deploy', isPending);
    });

    if (dealtOpeningHand) {
      this.pendingOpeningCardDeal = false;
      this.sound.playCardCycle();
      const dealSound2 = setTimeout(() => {
        if (!this.disposed && this.inActiveMatch) {
          this.sound.playCardCycle();
        }
      }, 120);
      this.vsBannerTimers.push(dealSound2);
    } else if (cycledAny && this.inActiveMatch && !this.replayMode && !this.previewMode) {
      this.sound.playCardCycle();
    }
  }

  private showCalloutHtml(
    html: string,
    style: 'normal' | 'double' | 'overtime' = 'normal',
    durationMs = 1500
  ): void {
    this.eventBannerEl.innerHTML = html;
    this.eventBannerEl.classList.toggle('double', style === 'double');
    this.eventBannerEl.classList.toggle('overtime', style === 'overtime');
    this.eventBannerEl.classList.remove('hidden');
    this.restartCssAnimation(this.eventBannerEl, 'anim-in');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = null;
      this.eventBannerEl.classList.add('hidden');
    }, durationMs);
  }

  private showEventBanner(text: string, style: 'normal' | 'double' | 'overtime' = 'normal'): void {
    this.eventBannerEl.textContent = text;
    this.eventBannerEl.classList.toggle('double', style === 'double');
    this.eventBannerEl.classList.toggle('overtime', style === 'overtime');
    this.eventBannerEl.classList.remove('hidden');
    this.restartCssAnimation(this.eventBannerEl, 'anim-in');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = null;
      this.eventBannerEl.classList.add('hidden');
    }, 1800);
  }

  private returnToLobby(): void {
    this.inActiveMatch = false;
    this.waitingForMatch = false;
    this.awaitingResumedSnapshot = false;
    this.authoritativeSnapshot = null;
    this.pendingDeploySlot = null;
    this.pendingDeployUntilMs = 0;
    this.stopPreviewMode();
    this.stopReplayMode();
    this.input.cancelDrag();
    this.resetCombatAudioState();
    this.resetHudDirtyCache();
    this.syncDisconnectWifiIndicator();
    this.snapshot = createShowcaseSnapshot();
    this.selectedSlot = null;
    this.preview = null;
    this.gameShellEl.classList.remove('in-match');
    this.dragGhostEl.classList.add('hidden');
    this.hudTop.classList.add('hidden');
    this.riverCrownDockEl.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.matchInfiniteBtn.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
    this.clearResultTimers();
    this.resultOverlay.classList.add('hidden');
    this.closeDevPanel();
    this.lobbyOverlay.classList.remove('hidden');
    this.renderer.resetMatchState();
    this.renderer.resize();
    this.input.refreshRect();
    void this.sound.playBgm('lobby', { fadeInMs: 700, fadeOutMs: 350 });
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.restartCssAnimation(this.toastEl, 'anim-in');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastEl.classList.add('hidden');
    }, 1700);
  }

  private loop(ts: number): void {
    this.rafId = null;
    if (!this.shouldRender3D()) return;
    this.renderer.render(this.snapshot, this.inputCardId(), this.preview, ts / 1000);
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private inputCardId(): CardId | null {
    if (this.selectedSlot === null || !this.snapshot) return null;
    return this.snapshot.hand[this.selectedSlot] ?? null;
  }
}

new GameClient();
