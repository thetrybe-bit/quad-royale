import './styles.css';
import { GameEngine } from '../server/gameEngine.js';
import {
  ALL_CARD_IDS,
  CARD_DEFS,
  DEFAULT_DECK,
  WEAK_WILD_DOG_STATS
} from '../shared/cards.js';
import { TICK_DT, TOWER_TEMPLATES_SIDE_0 } from '../shared/constants.js';
import type {
  CardDef,
  CardId,
  ClientMessage,
  GameStateSnapshot,
  ServerMessage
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
  campus_tesla: '电击塔'
};

const SPLASH_TIPS: string[] = [
  '隐形地刺能直接打断轮滑冲锋手并造成双倍暴击',
  '舞王僵尸落地就会召唤 3 只削弱野狗',
  '社团侦察机飞过河道可自动反隐排雷',
  '电磁脉冲弹即使看不见地刺也能盲扫排雷',
  '提示：把 jingle.mp3 和 bark.mp3 放进 public/audio/intro/ 即可替换开机配音'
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

function specCell(label: string, value: string, wide = false): string {
  return `<div class="spec-cell${wide ? ' wide' : ''}"><span>${label}</span><strong>${value}</strong></div>`;
}

function buildSpecGridHtml(card: CardDef): string {
  const cells: string[] = [];
  if (card.unit) {
    const u = card.unit;
    const dps = Math.round(u.damage / u.attackInterval);
    const targetLabel =
      u.targets === 'buildings' ? '仅建筑 / 防御塔' : u.targets === 'both' ? '地面与空中' : '仅地面单位';
    cells.push(specCell('生命值', String(u.hp)));
    cells.push(specCell('单次伤害 / DPS', `${u.damage} / ${dps}`));
    cells.push(specCell('攻击间隔', `${u.attackInterval}s`));
    cells.push(specCell('射程', String(u.range)));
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
    cells.push(specCell('攻击目标', targetLabel));
    if (u.summonCount && u.summonInterval) {
      cells.push(
        specCell(
          '伴随召唤',
          `${u.summonCount}只削弱野狗 (HP ${WEAK_WILD_DOG_STATS.hp}/攻 ${WEAK_WILD_DOG_STATS.damage}/每${u.summonInterval}s)`,
          true
        )
      );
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

  private deck: CardId[] = [...DEFAULT_DECK];
  private inspectedCard: CardId = 'wild_dog';
  private snapshot: GameStateSnapshot | null = null;
  private selectedSlot: number | null = null;
  private preview: DeployPreview | null = null;
  private seenVfxIds = new Set<string>();
  private lastMode: 'bot' | 'quick' | 'room' = 'bot';
  private currentMatchMode: 'bot' | 'pvp' = 'bot';
  private localInfiniteElixir = this.loadInfiniteElixirPref();
  private lanUrls: string[] = [];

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
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private splashTimers: ReturnType<typeof setTimeout>[] = [];
  private splashActive = false;
  private splashRunId = 0;

  // DOM refs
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
  private lanBannerEl = document.getElementById('lan-banner')!;
  private splashOverlayEl = document.getElementById('splash-overlay')!;
  private splashGateEl = document.getElementById('splash-gate')!;
  private splashStageLogoEl = document.getElementById('splash-stage-logo')!;
  private splashStageLoadingEl = document.getElementById('splash-stage-loading')!;
  private splashProgressFillEl = document.getElementById('splash-progress-fill')!;
  private splashProgressPctEl = document.getElementById('splash-progress-pct')!;
  private splashTipEl = document.getElementById('splash-tip')!;
  private splashSkipBtn = document.getElementById('btn-splash-skip') as HTMLButtonElement;
  private replaySplashBtn = document.getElementById('btn-replay-splash') as HTMLButtonElement;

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
        this.dragGhostImgEl.src = cardArtUrl(cardId);
        this.dragGhostCostEl.textContent = String(CARD_DEFS[cardId].cost);
        this.dragGhostEl.style.left = `${cx}px`;
        this.dragGhostEl.style.top = `${cy}px`;
        this.dragGhostEl.classList.remove('hidden');
      }
    });

    this.initHandSlots();
    this.syncInfiniteToggleUi();
    this.bindUI();
    void this.initSplash();
    this.renderDeckBuilder();
    this.renderEncyclopedia();
    void this.fetchLanInfo();
    this.connectWs();

    // Render live 3D arena towers immediately behind lobby
    const showcase = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = showcase.getSnapshot(0);

    window.addEventListener('resize', () => this.renderer.resize());
    requestAnimationFrame((t) => this.loop(t));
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
        e.preventDefault();
        resetCardTilt();
        if (!this.snapshot) return;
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
        this.input.startCardDrag(idx, cardId, e.clientX, e.clientY);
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

  private loadInfiniteElixirPref(): boolean {
    try {
      const saved = window.localStorage.getItem('campus_royale_infinite_elixir');
      return saved === null ? true : saved !== 'false';
    } catch {
      return true;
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
      this.send({ type: 'START_BOT', deck: this.deck, infiniteElixir: this.localInfiniteElixir });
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
      this.startPreviewMode();
    });

    document.getElementById('btn-preview-fire')!.addEventListener('click', () => {
      this.spawnPreviewTestTarget();
    });

    document.getElementById('btn-preview-reset')!.addEventListener('click', () => {
      this.renderer.resetPreviewCamera();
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

    document.getElementById('btn-join-room')!.addEventListener('click', () => {
      if (!this.ensureDeckReady()) return;
      const input = document.getElementById('room-code-input') as HTMLInputElement;
      const code = input.value.trim();
      if (!code) {
        this.showToast('请输入4位房间号');
        return;
      }
      this.stopPreviewMode();
      this.lastMode = 'room';
      this.send({ type: 'JOIN_ROOM', roomCode: code, deck: this.deck });
    });

    document.getElementById('btn-cancel-wait')!.addEventListener('click', () => {
      this.send({ type: 'CANCEL_MATCH' });
      this.waitingOverlay.classList.add('hidden');
      this.lobbyOverlay.classList.remove('hidden');
    });

    document.getElementById('btn-reset-deck')!.addEventListener('click', () => {
      this.deck = [...DEFAULT_DECK];
      this.renderDeckBuilder();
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

    document.getElementById('mute-btn')!.addEventListener('click', (e) => {
      this.sound.muted = !this.sound.muted;
      (e.currentTarget as HTMLButtonElement).innerHTML = svgIcon(
        this.sound.muted ? 'volumeOff' : 'volumeOn'
      );
    });

    document.getElementById('leave-btn')!.addEventListener('click', () => {
      this.send({ type: 'LEAVE_ROOM' });
      this.returnToLobby();
    });

    document.getElementById('btn-back-lobby')!.addEventListener('click', () => {
      this.send({ type: 'LEAVE_ROOM' });
      this.returnToLobby();
    });

    this.splashSkipBtn.addEventListener('click', () => {
      this.finishSplash(true);
    });

    this.replaySplashBtn.addEventListener('click', () => {
      void this.sound.unlockAudio();
      void this.startSplashSequence(true);
    });

    document.getElementById('btn-rematch')!.addEventListener('click', () => {
      this.resultOverlay.classList.add('hidden');
      if (this.lastMode === 'bot') {
        this.send({ type: 'START_BOT', deck: this.deck, infiniteElixir: this.localInfiniteElixir });
      } else if (this.lastMode === 'quick') {
        this.send({ type: 'QUICK_MATCH', deck: this.deck });
      } else {
        this.returnToLobby();
      }
    });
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
    this.splashSkipBtn.classList.add('hidden');

    const unlocked = await this.sound.unlockAudio();
    if (unlocked) {
      void this.startSplashSequence(false);
      return;
    }

    this.splashGateEl.classList.remove('hidden');
    const launch = (): void => {
      this.splashGateEl.removeEventListener('pointerdown', onPointer);
      this.splashGateEl.removeEventListener('keydown', onKey);
      void this.sound.unlockAudio();
      void this.startSplashSequence(false);
    };
    const onPointer = (): void => {
      launch();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        launch();
      }
    };
    this.splashGateEl.addEventListener('pointerdown', onPointer);
    this.splashGateEl.addEventListener('keydown', onKey);
  }

  private async startSplashSequence(forceReload: boolean): Promise<void> {
    const runId = ++this.splashRunId;
    this.clearSplashTimers();
    this.splashActive = true;

    this.splashGateEl.classList.add('hidden');
    this.splashSkipBtn.classList.add('hidden');
    this.splashOverlayEl.classList.remove('hidden', 'exiting');

    this.splashStageLoadingEl.classList.add('hidden');
    this.splashStageLoadingEl.classList.remove('active');
    this.splashProgressFillEl.style.width = '0%';
    this.splashProgressPctEl.textContent = '0%';
    this.splashTipEl.textContent = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];

    this.splashStageLogoEl.classList.remove('hidden', 'active', 'fade-out');

    const info = await this.sound.playSplashIntro({ forceReload });

    if (this.splashRunId !== runId || !this.splashActive) return;

    void this.splashStageLogoEl.offsetWidth;
    this.splashStageLogoEl.classList.add('active');

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.splashSkipBtn.classList.remove('hidden');
    }, 550);

    const loadingStartMs = info.stage1DurationMs;
    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.splashStageLogoEl.classList.add('fade-out');
      this.splashStageLoadingEl.classList.remove('hidden');
      void this.splashStageLoadingEl.offsetWidth;
      this.splashStageLoadingEl.classList.add('active');

      const steps: Array<[number, number]> = [
        [40, 22],
        [360, 56],
        [740, 86],
        [1120, 100]
      ];
      for (const [delay, pct] of steps) {
        this.scheduleSplashTimer(() => {
          if (this.splashRunId !== runId || !this.splashActive) return;
          this.splashProgressFillEl.style.width = `${pct}%`;
          this.splashProgressPctEl.textContent = `${pct}%`;
        }, delay);
      }
    }, loadingStartMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.splashStageLogoEl.classList.add('hidden');
    }, loadingStartMs + 360);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.finishSplash(false);
    }, loadingStartMs + 1420);
  }

  private finishSplash(immediate = false): void {
    if (!this.splashActive && this.splashOverlayEl.classList.contains('hidden')) return;
    this.splashRunId++;
    this.splashActive = false;
    this.clearSplashTimers();
    this.sound.stopSplashIntro();
    this.splashSkipBtn.classList.add('hidden');
    this.splashOverlayEl.classList.add('exiting');
    const exitDelay = immediate ? 180 : 360;
    setTimeout(() => {
      if (this.splashActive) return;
      this.splashOverlayEl.classList.add('hidden');
      this.splashOverlayEl.classList.remove('exiting');
    }, exitDelay);
  }

  private startPreviewMode(): void {
    this.previewMode = true;
    this.selectedSlot = null;
    this.preview = null;
    this.seenVfxIds.clear();
    this.renderer.resetMatchState();
    this.renderer.setMySide(0);
    this.renderer.setPreviewOrbit(true);

    this.lobbyOverlay.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
    this.resultOverlay.classList.add('hidden');
    this.hudTop.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.previewControlsEl.classList.remove('hidden');
    this.renderer.resize();

    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = this.previewEngine.getSnapshot(0);
    this.spawnPreviewTestTarget();

    if (this.previewTickTimer) clearInterval(this.previewTickTimer);
    this.previewTickTimer = setInterval(() => {
      if (!this.previewEngine) return;
      this.previewEngine.step(TICK_DT);
      this.snapshot = this.previewEngine.getSnapshot(0);
    }, 50);
  }

  private spawnPreviewTestTarget(): void {
    if (!this.previewEngine) return;
    const laneX = this.previewToggleIdx % 2 === 0 ? 4.0 : 14.0;
    const showcaseCards: CardId[] = [
      'wild_dog',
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
        void paneEl.offsetWidth;
        paneEl.classList.add(dirClass);
      }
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
      const mini = document.createElement('div');
      mini.className = 'mini-strip-card';
      mini.innerHTML = `<span class="mini-strip-cost">${card.cost}</span><img src="${cardArtUrl(id)}" alt="${card.name}" />`;
      this.battleDeckStripEl.appendChild(mini);
    }

    this.deckGridEl.innerHTML = '';

    for (const id of ALL_CARD_IDS) {
      const card = CARD_DEFS[id];
      const active = this.deck.includes(id);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `deck-item${active ? ' selected' : ''}`;
      item.dataset.kind = card.kind;
      item.innerHTML = `
        <div class="deck-item-thumb">
          <span class="deck-item-cost">${card.cost}</span>
          <span class="deck-item-check" aria-hidden="true">✓</span>
          <img src="${cardArtUrl(id)}" alt="${card.name}" />
        </div>
        <div class="deck-item-name">${card.name}</div>
        <div class="deck-item-mini-stat">${formatMiniStat(card)}</div>
      `;
      item.addEventListener('click', () => {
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
        this.renderDeckBuilder();
        if (changedInspected) {
          this.inspectorEl.classList.remove('swap-in');
          void this.inspectorEl.offsetWidth;
          this.inspectorEl.classList.add('swap-in');
        }
      });
      this.deckGridEl.appendChild(item);
    }

    const insp = CARD_DEFS[this.inspectedCard];
    this.inspectorEl.innerHTML = `
      <img class="insp-thumb" src="${cardArtUrl(insp.id)}" alt="${insp.name}" />
      <div class="insp-body">
        <div class="insp-title">${insp.name} · ${insp.cost} 圣水（${CARD_MINI_TAG[insp.id]}）</div>
        ${buildSpecGridHtml(insp)}
        <div>${insp.summary}</div>
        <div class="counter-note">${insp.counterTip}</div>
      </div>
    `;
  }

  private renderEncyclopedia(): void {
    this.encyListEl.innerHTML = '';

    for (const id of ALL_CARD_IDS) {
      const card = CARD_DEFS[id];
      const row = document.createElement('div');
      row.className = 'ency-item';
      row.innerHTML = `
        <img src="${cardArtUrl(id)}" alt="${card.name}" />
        <div class="ency-item-body">
          <div class="ency-item-title">${card.name} · ${card.cost} 圣水（${CARD_MINI_TAG[id]}）</div>
          ${buildSpecGridHtml(card)}
          <div>${card.summary}</div>
          <div class="counter-note">${card.counterTip}</div>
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
        <img src="${tw.img}" alt="${tw.title}" />
        <div class="ency-item-body">
          <div class="ency-item-title">${tw.title}</div>
          <div class="spec-grid">
            ${specCell('防御塔血量', String(tw.tpl.maxHp))}
            ${specCell('单次伤害', String(tw.tpl.damage))}
            ${specCell('攻击间隔', `${tw.tpl.attackInterval}s`)}
            ${specCell('射程', String(tw.tpl.range))}
          </div>
          <div>${tw.desc}</div>
        </div>
      `;
      this.encyListEl.appendChild(row);
    }
  }

  private async fetchLanInfo(): Promise<void> {
    try {
      const res = await fetch('/api/info');
      if (!res.ok) return;
      const data = (await res.json()) as { lanUrls: string[]; port: number };
      this.lanUrls = data.lanUrls ?? [];
      if (this.lanUrls.length > 0) {
        this.lanBannerEl.innerHTML = `<span class="lan-dot" aria-hidden="true"></span><span>局域网联机就绪 · ${this.lanUrls[0]}</span>`;
      } else {
        this.lanBannerEl.innerHTML = `<span class="lan-dot" aria-hidden="true"></span><span>本机服务运行中 · http://localhost:${data.port}</span>`;
      }
    } catch {
      this.lanBannerEl.innerHTML = `<span class="lan-dot" aria-hidden="true"></span><span>本地开发模式（等待服务端连接）</span>`;
    }
  }

  private connectWs(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as ServerMessage;
      this.handleServerMessage(msg);
    };

    ws.onclose = () => {
      setTimeout(() => this.connectWs(), 1500);
    };
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.showToast('正在连接服务器...');
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'ROOM_CREATED': {
        const codeEl = document.getElementById('waiting-room-code')!;
        codeEl.textContent = msg.roomCode;
        codeEl.classList.remove('hidden');
        break;
      }
      case 'MATCH_WAITING': {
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
        break;
      }
      case 'MATCH_STARTED': {
        this.stopPreviewMode();
        this.currentMatchMode = msg.mode;
        this.snapshot = null;
        this.selectedSlot = null;
        this.preview = null;
        this.seenVfxIds.clear();
        this.prevMyCrowns = 0;
        this.prevEnemyCrowns = 0;
        this.prevElixirFloor = -1;
        this.prevNextCard = null;
        this.announcedDouble = false;
        this.announcedOvertime = false;
        for (const dom of this.handSlotDoms) {
          dom.cardId = null;
          dom.affordable = false;
        }
        this.renderer.resetMatchState();
        this.renderer.setMySide(msg.mySide);
        this.lobbyOverlay.classList.add('hidden');
        this.waitingOverlay.classList.add('hidden');
        this.resultOverlay.classList.add('hidden');
        this.hudTop.classList.remove('hidden');
        this.hudBottom.classList.remove('hidden');
        this.matchInfiniteBtn.classList.toggle('hidden', msg.mode !== 'bot');
        this.syncInfiniteToggleUi();
        this.renderer.resize();
        this.showEventBanner(
          msg.mode === 'bot' && this.localInfiniteElixir
            ? '1阶 · 摩登都市校园 — 无限圣水开战!'
            : '1阶 · 摩登都市校园 — 开战!',
          false
        );
        break;
      }
      case 'STATE_SNAPSHOT': {
        this.snapshot = msg.snapshot;
        this.triggerVfxAudio(msg.snapshot);
        this.updateHud();
        break;
      }
      case 'PLAY_REJECTED': {
        this.showToast(msg.reason);
        break;
      }
      case 'MATCH_ENDED': {
        const mySide = this.snapshot?.mySide ?? 0;
        const badge = document.getElementById('result-badge')!;
        const title = document.getElementById('result-title')!;
        const crowns = document.getElementById('result-crowns')!;

        const myC = msg.crowns[mySide];
        const enemyC = msg.crowns[mySide === 0 ? 1 : 0];
        if (msg.winner === 'draw') {
          badge.className = 'result-badge draw';
          badge.textContent = '平局';
          title.textContent = msg.reason || '势均力敌 · 平局收场';
          this.sound.playEnd(false);
        } else if (msg.winner === mySide) {
          badge.className = 'result-badge win';
          badge.textContent = '胜利';
          title.textContent = msg.reason;
          this.sound.playEnd(true);
        } else {
          badge.className = 'result-badge lose';
          badge.textContent = '惜败';
          title.textContent =
            enemyC >= 3 || msg.reason.includes('国王塔') || msg.reason.includes('主塔')
              ? '我方国王塔被摧毁'
              : msg.reason.includes('皇冠')
                ? '皇冠数量落后 · 对局结束'
                : msg.reason;
          this.sound.playEnd(false);
        }
        crowns.innerHTML = `<span class="rc-side blue">我方 ${myC}</span><span class="rc-sep">:</span><span class="rc-side red">${enemyC} 对手</span>`;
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
    if (this.seenVfxIds.size > 400) {
      this.seenVfxIds.clear();
    }
  }

  private playCard(slot: number, wx: number, wy: number): void {
    if (!this.snapshot) return;
    const cardId = this.snapshot.hand[slot];
    if (!cardId) return;
    const card = CARD_DEFS[cardId];
    if (!this.snapshot.infiniteElixir && this.snapshot.elixir + 1e-4 < card.cost) {
      this.showToast('圣水不足');
      return;
    }
    this.sound.playDeploy();
    this.send({ type: 'PLAY_CARD', slotIndex: slot, x: wx, y: wy });
    this.selectedSlot = null;
    this.syncHandDom();
  }

  private updateHud(): void {
    const snap = this.snapshot;
    if (!snap) return;

    const secs = Math.ceil(snap.timeRemaining);
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    this.timerEl.textContent = `${m}:${s}`;

    if (snap.phase === 'overtime') {
      this.phasePill.textContent = '加时 · ×2';
      this.phasePill.classList.remove('hidden', 'double');
      this.phasePill.classList.add('overtime');
      this.elixirDropBadge.classList.add('double-mode');
      if (!this.announcedOvertime) {
        this.announcedOvertime = true;
        this.showEventBanner('加时赛 · 突然死亡', true);
      }
    } else if (snap.doubleElixir) {
      this.phasePill.textContent = '双倍 ×2';
      this.phasePill.classList.remove('hidden', 'overtime');
      this.phasePill.classList.add('double');
      this.elixirDropBadge.classList.add('double-mode');
      if (!this.announcedDouble) {
        this.announcedDouble = true;
        this.showEventBanner('最后 1 分钟 · 双倍圣水 ×2', false);
      }
    } else {
      this.phasePill.classList.add('hidden');
      this.phasePill.classList.remove('double', 'overtime');
      this.elixirDropBadge.classList.remove('double-mode');
    }

    const myC = snap.crowns[snap.mySide];
    const enemyC = snap.crowns[snap.mySide === 0 ? 1 : 0];
    this.myCrownsEl.textContent = String(myC);
    this.enemyCrownsEl.textContent = String(enemyC);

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
    this.elixirFillEl.style.width = `${isInfinite ? 100 : (snap.elixir / snap.maxElixir) * 100}%`;
    this.elixirNumEl.textContent = isInfinite ? '∞' : String(floorElixir);
    this.elixirDropBadge.classList.toggle('infinite-mode', isInfinite);
    this.elixirFillEl.classList.toggle('infinite-mode', isInfinite);
    this.elixirFillEl.classList.toggle(
      'full-elixir',
      isInfinite || snap.elixir >= snap.maxElixir - 0.01
    );
    if (!isInfinite && this.prevElixirFloor >= 0 && floorElixir > this.prevElixirFloor) {
      this.elixirDropBadge.classList.remove('elixir-tick');
      this.elixirFillEl.classList.remove('elixir-sheen');
      void this.elixirDropBadge.offsetWidth;
      this.elixirDropBadge.classList.add('elixir-tick');
      this.elixirFillEl.classList.add('elixir-sheen');
    }
    this.prevElixirFloor = floorElixir;
    if (this.currentMatchMode === 'bot') {
      this.matchInfiniteBtn.classList.toggle('on', isInfinite);
      this.matchInfiniteBtn.textContent = '∞';
    }

    const nextDef = CARD_DEFS[snap.nextCard];
    const nextUrl = cardArtUrl(snap.nextCard);
    if (this.nextCardImgEl.getAttribute('src') !== nextUrl) {
      this.nextCardImgEl.src = nextUrl;
    }
    this.nextCardNameEl.textContent = nextDef.name;
    if (this.prevNextCard !== null && this.prevNextCard !== snap.nextCard) {
      this.nextCardBoxEl.classList.remove('next-cycle');
      void this.nextCardBoxEl.offsetWidth;
      this.nextCardBoxEl.classList.add('next-cycle');
    }
    this.prevNextCard = snap.nextCard;

    this.syncHandDom();
  }

  private triggerCrownPop(el: HTMLElement): void {
    el.classList.remove('crown-pop');
    void el.offsetWidth;
    el.classList.add('crown-pop');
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
        dom.cardId = cardId;
        dom.btn.dataset.kind = card.kind;
        dom.costEl.textContent = String(card.cost);
        dom.imgEl.src = cardArtUrl(cardId);
        dom.imgEl.alt = card.name;
        dom.nameEl.textContent = card.name;
        dom.tagEl.textContent = CARD_MINI_TAG[cardId];

        if (hadPrev) {
          dom.btn.classList.remove('cycle-in');
          void dom.btn.offsetWidth;
          dom.btn.classList.add('cycle-in');
        }
      }

      if (!dom.affordable && affordable) {
        dom.btn.classList.remove('ready-pop');
        void dom.btn.offsetWidth;
        dom.btn.classList.add('ready-pop');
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
    this.eventBannerEl.style.animation = 'none';
    void this.eventBannerEl.offsetWidth;
    this.eventBannerEl.style.animation = '';
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.eventBannerEl.classList.add('hidden');
    }, 2000);
  }

  private returnToLobby(): void {
    this.stopPreviewMode();
    const showcase = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    this.snapshot = showcase.getSnapshot(0);
    this.selectedSlot = null;
    this.preview = null;
    this.dragGhostEl.classList.add('hidden');
    this.eventBannerEl.classList.add('hidden');
    this.hudTop.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.matchInfiniteBtn.classList.add('hidden');
    this.waitingOverlay.classList.add('hidden');
    this.resultOverlay.classList.add('hidden');
    this.lobbyOverlay.classList.remove('hidden');
    this.renderer.resetMatchState();
    this.renderer.resize();
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastEl.style.animation = 'none';
    void this.toastEl.offsetWidth;
    this.toastEl.style.animation = '';
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 1700);
  }

  private loop(ts: number): void {
    this.renderer.render(this.snapshot, this.inputCardId(), this.preview, ts / 1000);
    requestAnimationFrame((t) => this.loop(t));
  }

  private inputCardId(): CardId | null {
    if (this.selectedSlot === null || !this.snapshot) return null;
    return this.snapshot.hand[this.selectedSlot] ?? null;
  }
}

new GameClient();
