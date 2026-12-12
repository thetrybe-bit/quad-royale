import './styles.css';
import { GameEngine } from '../server/gameEngine.js';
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
  isValidDeployPosition,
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
import { ArenaRenderer3D, type DeployPreview } from './scene3d/renderer3d.js';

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
  nameEl: HTMLDivElement;
  tagEl: HTMLDivElement;
  cardId: CardId | null;
  affordable: boolean;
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
  private renderer: ArenaRenderer3D;
  private input: ArenaInput;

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

  // Offline 3D Map Showcase / Turret Attack Preview Sandbox
  private previewMode = false;
  private previewEngine: GameEngine | null = null;
  private previewTickTimer: ReturnType<typeof setInterval> | null = null;
  private previewToggleIdx = 0;

  private handSlotDoms: HandSlotDom[] = [];
  private prevMyCrowns = 0;
  private prevEnemyCrowns = 0;
  private currentLobbyTabIndex = 0;
  private prevElixirFloor = -1;
  private prevNextCard: CardId | null = null;
  private announcedDouble = false;
  private announcedOvertime = false;

  // HUD dirty-check cache (eliminates redundant 20Hz DOM writes)
  private lastTimerText = '';
  private lastPhaseKey: 'normal' | 'double' | 'overtime' | '' = '';
  private lastMyCrownsText = '';
  private lastEnemyCrownsText = '';
  private lastElixirNumText = '';
  private lastElixirRatio = -1;
  private lastInfiniteUi: boolean | null = null;
  private lastFullElixirUi: boolean | null = null;
  private lastNextCardId: CardId | null = null;
  private animRafMap = new WeakMap<HTMLElement, Map<string, number>>();
  private rafId: number | null = null;

  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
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
  private previewControlsEl = document.getElementById('preview-controls')!;
  private eventBannerEl = document.getElementById('event-banner')!;
  private toastEl = document.getElementById('toast')!;
  private timerEl = document.getElementById('match-timer')!;
  private phasePill = document.getElementById('phase-pill')!;
  private myCrownsEl = document.getElementById('my-crowns')!;
  private enemyCrownsEl = document.getElementById('enemy-crowns')!;
  private elixirDropBadge = document.getElementById('elixir-drop-badge')!;
  private elixirFillEl = document.getElementById('elixir-bar-fill')!;
  private elixirNumEl = document.getElementById('elixir-num')!;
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
    const glCanvas = document.getElementById('arena-canvas') as HTMLCanvasElement;
    const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
    this.renderer = new ArenaRenderer3D(glCanvas, hudCanvas);
    this.input = new ArenaInput(glCanvas, this.renderer, {
      getSelectedSlot: () => this.selectedSlot,
      getSelectedCardId: () =>
        this.selectedSlot !== null && this.snapshot
          ? this.snapshot.hand[this.selectedSlot] ?? null
          : null,
      isPreviewOrbit: () => this.previewMode,
      isMatchActive: () => this.inActiveMatch && !this.previewMode,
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
    this.syncOnlineStatus();
    this.bindUI();
    void this.initSplash();
    this.renderDeckBuilder();
    this.renderEncyclopedia();
    void this.fetchLanInfo();
    this.connectWs();

    // Prepare showcase snapshot for waiting/preview transitions without burning WebGL while occluded
    const showcase = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = showcase.getSnapshot(0);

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
    this.clearSplashTimers();
    this.stopPreviewMode();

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
    if (!this.lobbyOverlay.classList.contains('hidden') && !this.previewMode) return false;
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

      const costEl = document.createElement('span');
      costEl.className = 'card-cost';

      const artWrap = document.createElement('div');
      artWrap.className = 'card-art-wrap';
      const imgEl = document.createElement('img');
      imgEl.className = 'card-art-img';
      imgEl.alt = '';
      const shineEl = document.createElement('div');
      shineEl.className = 'card-art-shine';
      artWrap.append(costEl, imgEl, shineEl);

      const nameEl = document.createElement('div');
      nameEl.className = 'card-name';

      const tagEl = document.createElement('div');
      tagEl.className = 'card-tag-mini';

      btn.append(artWrap, nameEl, tagEl);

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
        nameEl,
        tagEl,
        cardId: null,
        affordable: false
      });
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
      this.startPreviewMode();
    });

    this.devPanelBtn.addEventListener('click', () => {
      this.openDevPanel();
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
      if (e.key === 'Escape' && !this.devPanelOverlayEl.classList.contains('hidden')) {
        this.closeDevPanel();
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
      this.spawnPreviewTestTarget();
    });

    document.getElementById('btn-preview-reset')!.addEventListener('click', () => {
      this.resetPreviewSandbox();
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
        const tab = btn.dataset.tab as 'battle' | 'deck' | 'ency' | undefined;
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
    const loadSpan = Math.max(1200, info.totalDurationMs - cutMs);
    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.splashStageLogoEl.classList.add('hidden');
      this.splashStageLoadingEl.classList.remove('hidden');
      this.restartCssAnimation(this.splashStageLoadingEl, 'active');

      const steps: Array<[number, number]> = [
        [30, 16],
        [Math.round(loadSpan * 0.22), 48],
        [Math.round(loadSpan * 0.46), 76],
        [Math.round(loadSpan * 0.68), 92],
        [Math.round(loadSpan * 0.88), 100]
      ];
      for (const [delay, pct] of steps) {
        this.scheduleSplashTimer(() => {
          if (this.splashRunId !== runId || !this.splashActive) return;
          this.splashProgressFillEl.style.width = `${pct}%`;
          this.splashProgressPctEl.textContent = `${pct}%`;
        }, delay);
      }
    }, cutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.finishSplash(false);
    }, info.totalDurationMs);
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

  private resetCombatAudioState(): void {
    this.seenVfxIds.clear();
    this.prevTowerAttackAnim.clear();
    this.trackedTowerShots.clear();
  }

  private arenaXToPan(x: number, mySide: Side): number {
    const norm = ((x / ARENA_WIDTH) * 2 - 1) * (mySide === 0 ? 1 : -1);
    return Math.max(-0.42, Math.min(0.42, norm * 0.42));
  }

  private startPreviewMode(): void {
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
    this.resultOverlay.classList.add('hidden');
    this.hudTop.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.previewControlsEl.classList.remove('hidden');
    this.renderer.resize();
    this.input.refreshRect();

    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = this.previewEngine.getSnapshot(0);
    this.spawnPreviewTestTarget();

    if (this.previewTickTimer) clearInterval(this.previewTickTimer);
    this.previewTickTimer = setInterval(() => {
      if (!this.previewEngine || document.hidden) return;
      this.previewEngine.step(TICK_DT);
      this.snapshot = this.previewEngine.getSnapshot(0);
      this.triggerVfxAudio(this.snapshot);
    }, 50);

    this.ensureRenderLoop();
  }

  private resetPreviewSandbox(): void {
    this.renderer.resetPreviewCamera();
    if (!this.previewMode) return;
    this.resetCombatAudioState();
    this.renderer.resetMatchState();
    this.renderer.setMySide(0);
    this.previewToggleIdx = 0;
    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = this.previewEngine.getSnapshot(0);
    this.spawnPreviewTestTarget();
  }

  private spawnPreviewTestTarget(): void {
    if (!this.previewEngine) return;
    if (this.previewEngine.phase === 'ended') {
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

  private ensureDeckReady(): boolean {
    if (this.deck.length !== 8) {
      this.showToast(`请选择满 8 张卡牌（当前 ${this.deck.length}/8）`);
      return false;
    }
    return true;
  }

  private switchLobbyTab(tab: 'battle' | 'deck' | 'ency'): void {
    const tabIndices: Record<'battle' | 'deck' | 'ency', number> = {
      battle: 0,
      deck: 1,
      ency: 2
    };
    const nextIdx = tabIndices[tab];
    const dirClass = nextIdx >= this.currentLobbyTabIndex ? 'slide-from-right' : 'slide-from-left';
    this.lobbyNavEl.dataset.activeIndex = String(nextIdx);
    this.currentLobbyTabIndex = nextIdx;

    document.querySelectorAll<HTMLButtonElement>('.lobby-tab[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    const panes: Record<'battle' | 'deck' | 'ency', string> = {
      battle: 'tab-battle',
      deck: 'tab-deck',
      ency: 'tab-ency'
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
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectWs();
        }, delayMs);
      }
    };
  }

  private openDevPanel(): void {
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
        this.openDevPanel();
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
    this.lastNextCardId = null;
  }

  private seedResumedMatchState(snap: GameStateSnapshot): void {
    this.prevMyCrowns = snap.crowns[snap.mySide];
    this.prevEnemyCrowns = snap.crowns[snap.mySide === 0 ? 1 : 0];
    this.prevElixirFloor = Math.floor(snap.elixir);
    this.prevNextCard = snap.nextCard;
    this.announcedDouble = snap.doubleElixir;
    this.announcedOvertime = snap.phase === 'overtime';

    this.seenVfxIds.clear();
    for (const v of snap.vfx) {
      this.seenVfxIds.add(v.id);
    }
    this.prevTowerAttackAnim.clear();
    for (const t of snap.towers) {
      this.prevTowerAttackAnim.set(t.id, t.attackAnim);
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
            false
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
        this.input.cancelDrag();
        this.waitingForMatch = false;
        this.inActiveMatch = true;
        this.mySide = msg.mySide;
        this.currentMatchMode = msg.mode;
        this.lastMode = msg.mode === 'bot' ? 'bot' : msg.roomCode ? 'room' : 'quick';
        this.finishSplash(true);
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
        }
        this.renderer.resetMatchState();
        this.renderer.setMySide(msg.mySide);

        this.gameShellEl.classList.add('in-match');
        this.lobbyOverlay.classList.add('hidden');
        this.waitingOverlay.classList.add('hidden');
        this.resultOverlay.classList.add('hidden');
        this.hudTop.classList.remove('hidden');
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
        this.announcedOvertime = false;
        this.showEventBanner(
          msg.mode === 'bot' && this.localInfiniteElixir
            ? '1阶 · 摩登都市校园 — 无限圣水开战!'
            : '1阶 · 摩登都市校园 — 开战!',
          false
        );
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
        this.input.cancelDrag();
        this.syncHandDom();

        const badge = document.getElementById('result-badge')!;
        const title = document.getElementById('result-title')!;
        const crowns = document.getElementById('result-crowns')!;
        const rematchBtn = document.getElementById('btn-rematch')!;
        rematchBtn.classList.toggle('hidden', this.lastMode === 'room');

        const myC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide]) || 0));
        const enemyC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide === 0 ? 1 : 0]) || 0));
        if (msg.winner === 'draw') {
          badge.className = 'result-badge draw';
          badge.textContent = '平局';
          title.textContent = msg.reason || '势均力敌 · 平局收场';
          void this.sound.playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true }).then((played) => {
            if (!played) this.sound.playEnd(false);
          });
        } else if (msg.winner === mySide) {
          badge.className = 'result-badge win';
          badge.textContent = '胜利';
          title.textContent = msg.reason;
          void this.sound.playBgm('win', { fadeInMs: 100, fadeOutMs: 300, restart: true }).then((played) => {
            if (!played) this.sound.playEnd(true);
          });
        } else {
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

        this.resultOverlay.classList.remove('hidden');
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
    if (!this.inActiveMatch || this.previewMode || !this.snapshot) return;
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
      this.snapshot.towers
    );
    if (!check.ok) {
      this.showToast(check.reason ?? '该位置不可部署');
      return;
    }

    this.pendingDeploySlot = slot;
    this.pendingDeployUntilMs = nowMs + 280;
    this.sound.playDeploy();
    this.send({ type: 'PLAY_CARD', slotIndex: slot, x: wx, y: wy });
    this.selectedSlot = null;
    this.syncHandDom();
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

    const phaseKey: 'normal' | 'double' | 'overtime' =
      snap.phase === 'overtime' ? 'overtime' : snap.doubleElixir ? 'double' : 'normal';
    if (phaseKey !== this.lastPhaseKey) {
      this.lastPhaseKey = phaseKey;
      if (phaseKey === 'overtime') {
        this.phasePill.textContent = '加时 · ×2';
        this.phasePill.classList.remove('hidden', 'double');
        this.phasePill.classList.add('overtime');
        this.elixirDropBadge.classList.add('double-mode');
      } else if (phaseKey === 'double') {
        this.phasePill.textContent = '双倍 ×2';
        this.phasePill.classList.remove('hidden', 'overtime');
        this.phasePill.classList.add('double');
        this.elixirDropBadge.classList.add('double-mode');
      } else {
        this.phasePill.classList.add('hidden');
        this.phasePill.classList.remove('double', 'overtime');
        this.elixirDropBadge.classList.remove('double-mode');
      }
    }

    if (snap.phase === 'overtime' && !this.announcedOvertime) {
      this.announcedOvertime = true;
      this.showEventBanner('加时赛 · 突然死亡', true);
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    } else if (snap.doubleElixir && !this.announcedDouble && snap.phase !== 'overtime') {
      this.announcedDouble = true;
      this.showEventBanner('最后 1 分钟 · 双倍圣水 ×2', false);
      void this.sound.playBgm('overtime', { fadeInMs: 400, fadeOutMs: 350, keepCurrentIfMissing: true });
    }

    const myC = snap.crowns[snap.mySide];
    const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0];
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
      if (this.currentMatchMode === 'bot') {
        this.matchInfiniteBtn.classList.toggle('on', isInfinite);
      }
    }

    const isFull = isInfinite || snap.elixir >= snap.maxElixir - 0.01;
    if (isFull !== this.lastFullElixirUi) {
      this.lastFullElixirUi = isFull;
      this.elixirFillEl.classList.toggle('full-elixir', isFull);
    }

    if (!isInfinite && this.prevElixirFloor >= 0 && floorElixir > this.prevElixirFloor) {
      this.restartCssAnimation(this.elixirDropBadge, 'elixir-tick');
      this.restartCssAnimation(this.elixirFillEl, 'elixir-sheen');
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

    snap.hand.forEach((cardId, idx) => {
      const dom = this.handSlotDoms[idx];
      if (!dom) return;

      const card = CARD_DEFS[cardId];
      const affordable = Boolean(snap.infiniteElixir) || snap.elixir + 1e-4 >= card.cost;
      const selected = this.selectedSlot === idx;

      if (dom.cardId !== cardId) {
        const hadPrev = dom.cardId !== null;
        if (this.pendingDeploySlot === idx) {
          this.pendingDeploySlot = null;
          this.pendingDeployUntilMs = 0;
        }
        dom.cardId = cardId;
        dom.btn.dataset.kind = card.kind;
        dom.costEl.textContent = String(card.cost);
        dom.imgEl.src = cardArtUrl(cardId);
        dom.imgEl.alt = card.name;
        dom.nameEl.textContent = card.name;
        dom.tagEl.textContent = CARD_MINI_TAG[cardId];

        if (hadPrev) {
          this.restartCssAnimation(dom.btn, 'cycle-in');
        }
      }

      if (!dom.affordable && affordable) {
        this.restartCssAnimation(dom.btn, 'ready-pop');
      }
      dom.affordable = affordable;

      dom.btn.classList.toggle('selected', selected);
      dom.btn.classList.toggle('unaffordable', !affordable);
    });
  }

  private showEventBanner(text: string, overtime: boolean): void {
    this.eventBannerEl.textContent = text;
    this.eventBannerEl.classList.toggle('overtime', overtime);
    this.eventBannerEl.classList.remove('hidden');
    this.restartCssAnimation(this.eventBannerEl, 'anim-in');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = null;
      this.eventBannerEl.classList.add('hidden');
    }, 2000);
  }

  private returnToLobby(): void {
    this.inActiveMatch = false;
    this.waitingForMatch = false;
    this.awaitingResumedSnapshot = false;
    this.authoritativeSnapshot = null;
    this.pendingDeploySlot = null;
    this.pendingDeployUntilMs = 0;
    this.stopPreviewMode();
    this.input.cancelDrag();
    this.resetCombatAudioState();
    this.resetHudDirtyCache();
    const showcase = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = showcase.getSnapshot(0);
    this.selectedSlot = null;
    this.preview = null;
    this.gameShellEl.classList.remove('in-match');
    this.dragGhostEl.classList.add('hidden');
    this.eventBannerEl.classList.add('hidden');
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.hudTop.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.matchInfiniteBtn.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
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
