import { ALL_CARD_IDS, CARD_DEFS, DEFAULT_DECK } from '../../shared/cards.js';
import { ARENA_WIDTH, isValidDeployPosition } from '../../shared/constants.js';
import { applyStateDelta, decayLocalVfx, hydrateSnapshot } from '../../shared/snapshotCodec.js';
import type {
  BotDifficulty,
  CardId,
  GameStateSnapshot,
  ServerMessage,
  Side,
  TowerRole
} from '../../shared/types.js';
import type { QuadHitRect, QuadScreenKey, QuadUiState } from '../../shared/ui/schema.js';
import { SoundEngine } from './audio.js';
import { createShowcaseSnapshot, LocalSandboxRunner } from './sandbox.js';
import {
  ClientStateStore,
  DIFF_LABEL,
  SPLASH_TIPS,
  type ClientAppState
} from './stateStore.js';
import {
  ClientStorage,
  GRAPHICS_PRESET_MAP,
  type GraphicsConfig,
  type LobbyTabKey,
  type MatchReplayItem,
  type QualityPreset,
  type TrayTheme
} from './storage.js';
import { getActiveScreenKeys, getOpponentDisplayName, projectQuadUiState } from './uiProjector.js';
import { WsClient } from './wsClient.js';

const HEAVY_DEPLOY_CARDS = new Set<CardId>(['pe_juggernaut', 'disco_zombie', 'buyi_kennel']);

export type FrontendEffectEvent =
  | { type: 'renderer_reset_match'; mySide: Side; previewOrbit?: boolean }
  | { type: 'renderer_set_side'; mySide: Side }
  | { type: 'renderer_preview_orbit'; enabled: boolean }
  | { type: 'renderer_reset_preview_camera' }
  | { type: 'renderer_swoop' }
  | { type: 'renderer_optimistic_ring'; x: number; y: number; radius: number; ok: boolean }
  | { type: 'renderer_clear_preview' }
  | { type: 'input_cancel_drag' }
  | { type: 'input_refresh_rect' }
  | { type: 'shell_in_match'; inMatch: boolean }
  | { type: 'flying_crown'; towerId: string; isMyCrown: boolean }
  | { type: 'crown_layer_clear' }
  | { type: 'apply_graphics'; config: GraphicsConfig }
  | { type: 'clear_ui_ephemeral' }
  | { type: 'replay_splash' }
  | { type: 'splash_force_finish' }
  | { type: 'copy_clipboard'; text: string }
  | { type: 'ensure_render_loop' };

export type FrontendEffectListener = (ev: FrontendEffectEvent) => void;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Unified Web Client Backend Controller.
 * Owns networking, local simulation/replay, storage, audio, state store, and QuadUI projection.
 * Exposes pure command & query APIs for `client/frontend/` without touching Three.js or DOM.
 */
export class ClientController {
  public readonly storage = new ClientStorage();
  public readonly sound: SoundEngine;
  public readonly store: ClientStateStore;
  private readonly wsClient: WsClient;
  private readonly sandbox = new LocalSandboxRunner();

  private readonly effectListeners = new Set<FrontendEffectListener>();
  private resultTimers: ReturnType<typeof setTimeout>[] = [];
  private disposed = false;

  // Ephemeral combat audio/VFX diff state
  private seenVfxIds = new Set<string>();
  private prevTowerAttackAnim = new Map<string, number>();
  private prevDestroyedTowerIds = new Set<string>();
  private prevAwakeKingIds = new Set<string>();
  private trackedTowerShots = new Map<
    string,
    { role: TowerRole; owner: Side; lastProgress: number; targetX: number }
  >();
  private prevMyCrowns = 0;
  private prevEnemyCrowns = 0;
  private prevElixirFloor = -1;
  private announcedDouble = false;
  private announced30s = false;
  private announcedOvertime = false;
  private announcedEndingSoonPhase: '' | 'playing' | 'overtime' = '';
  private lastCountdownSec = -1;
  private elixirFullSoundArmed = true;
  private prevHandCardIds: Array<CardId | null> = [null, null, null, null];
  private prevHandAffordable: boolean[] = [false, false, false, false];

  constructor() {
    this.sound = new SoundEngine({
      getLastPickedBgmSrc: (track) => this.storage.loadLastBgmSrc(track),
      setLastPickedBgmSrc: (track, src) => this.storage.saveLastBgmSrc(track, src)
    });

    const defaultHost =
      typeof globalThis.location !== 'undefined' && globalThis.location.host
        ? globalThis.location.host
        : '127.0.0.1:3000';

    const initialState: ClientAppState = {
      lobbyTab: 'battle',
      has3dRenderer: true,
      inActiveMatch: false,
      previewMode: false,
      replayMode: false,
      waitingForMatch: false,
      waitingMode: 'quick',
      waitingRoomCode: '',
      waitingTipText: SPLASH_TIPS[0],
      modeModalOpen: false,
      settingsModalOpen: false,
      resultModalOpen: false,
      showServerConfig: false,

      wsConnected: false,
      reconnectAttempts: 0,
      sessionId: this.storage.loadOrCreateSessionId(),
      resumeToken: this.storage.loadResumeToken(),
      awaitingResumedSnapshot: false,
      currentMatchMode: 'bot',
      lastMode: 'bot',
      mySide: 0,

      profileStats: this.storage.loadProfileStats(),
      playerName: this.storage.loadPlayerName(),
      deck: this.storage.loadDeck(),
      inspectedCard: 'wild_dog',
      botDifficulty: this.storage.loadBotDifficulty(),
      localInfiniteElixir: this.storage.loadInfiniteElixir(),
      trayTheme: this.storage.loadTrayTheme(),
      graphicsConfig: this.storage.loadGraphicsConfig(),
      lanUrls: [],
      resolvedLanUrl: '',

      roomCodeInput: '',
      serverInput: this.storage.loadServerAddress(defaultHost),
      activeInputField: null,

      snapshot: createShowcaseSnapshot(),
      authoritativeSnapshot: null,
      selectedSlot: null,
      pendingDeploySlot: null,
      pendingDeployUntilMs: 0,

      replaysLoading: false,
      replaySummaries: [],
      replayPaused: false,
      replaySpeed: 1,
      replayViewSide: 0,
      replayCurSec: 0,
      replayTotSec: 180,

      vsBannerActive: false,
      vsBannerStartAtMs: 0,
      vsBannerMode: 'bot',
      centerBannerTitle: '',
      centerBannerSub: '',
      centerBannerColor: '#FFE24D',
      centerBannerUntilMs: 0,
      midfieldCrownName: '',
      midfieldCrownCount: 0,
      midfieldCrownUntilMs: 0,

      handCycleSlideStartMs: [0, 0, 0, 0],
      handReadyFlashStartMs: [0, 0, 0, 0],
      pendingOpeningCardDeal: false,
      openingDealStartMs: 0,

      resultTitle: '对局结束',
      resultTitleColor: '#FFE24D',
      resultSub: '',
      resultEnemyName: '校园 AI · 普通',
      resultMySub: '',
      resultDeltaText: '',
      resultMyCrowns: 0,
      resultEnemyCrowns: 0,
      resultStartMs: 0,
      resultCanRematch: true,

      toastText: '',
      toastUntilMs: 0,
      scrollOffsets: { deck_pool: 0, replays: 0 },
      scrollMaxOffsets: { deck_pool: 0, replays: 0 },
      pressedHitId: null,
      pressedAtMs: 0
    };

    this.store = new ClientStateStore(initialState);
    this.wsClient = new WsClient({
      onOpen: () => this.handleWsOpen(),
      onClose: () => this.handleWsClose(),
      onMessage: (msg) => this.handleServerMessage(msg),
      onSendUnavailable: () => this.showToast('正在连接服务器...')
    });
  }

  public onEffect(listener: FrontendEffectListener): () => void {
    this.effectListeners.add(listener);
    return () => {
      this.effectListeners.delete(listener);
    };
  }

  private emitEffect(ev: FrontendEffectEvent): void {
    for (const l of this.effectListeners) l(ev);
  }

  public start(): void {
    const app = this.store.get();
    this.emitEffect({ type: 'apply_graphics', config: app.graphicsConfig });
    void this.fetchLanInfo();
    void this.fetchReplays(false);
    this.wsClient.connect(app.serverInput);
  }

  public getAppState(): ClientAppState {
    return this.store.get();
  }

  public getSnapshot(): GameStateSnapshot | null {
    return this.store.get().snapshot;
  }

  public getSelectedSlot(): number | null {
    return this.store.get().selectedSlot;
  }

  public getSelectedCardId(): CardId | null {
    const app = this.store.get();
    if (app.selectedSlot === null || !app.snapshot) return null;
    return app.snapshot.hand[app.selectedSlot] ?? null;
  }

  public isPreviewOrbit(): boolean {
    return this.store.get().previewMode;
  }

  public isMatchActive(): boolean {
    const app = this.store.get();
    return (
      app.inActiveMatch &&
      !app.previewMode &&
      !app.replayMode &&
      !app.resultModalOpen &&
      !app.settingsModalOpen &&
      !app.modeModalOpen &&
      !app.waitingForMatch
    );
  }

  public canAffordSlot(slotIdx: number): boolean {
    const app = this.store.get();
    if (!app.snapshot || slotIdx < 0 || slotIdx > 3) return false;
    const cardId = app.snapshot.hand[slotIdx];
    if (!cardId) return false;
    const card = CARD_DEFS[cardId];
    return Boolean(app.snapshot.infiniteElixir) || app.snapshot.elixir + 1e-4 >= card.cost;
  }

  public selectHandSlot(slot: number | null): void {
    this.store.get().selectedSlot = slot;
  }

  public setPressedHit(id: string | null): void {
    const app = this.store.get();
    app.pressedHitId = id;
    app.pressedAtMs = id ? performance.now() : 0;
  }

  public setActiveInputField(field: 'room_code' | 'server_addr' | null): void {
    this.store.get().activeInputField = field;
  }

  public setHas3dRenderer(ok: boolean): void {
    this.store.get().has3dRenderer = ok;
  }

  public updateInputText(field: 'room_code' | 'server_addr', rawValue: string): string {
    const app = this.store.get();
    if (field === 'room_code') {
      const cleaned = rawValue.replace(/\D/g, '').slice(0, 4);
      app.roomCodeInput = cleaned;
      return cleaned;
    }
    const cleaned = rawValue.slice(0, 64);
    app.serverInput = cleaned;
    return cleaned;
  }

  public submitActiveInput(): void {
    const app = this.store.get();
    const field = app.activeInputField;
    app.activeInputField = null;
    if (field === 'room_code') {
      this.attemptJoinRoom();
    } else if (field === 'server_addr') {
      this.applyServerAddress();
    }
  }

  public syncScrollBounds(maxMap: Record<string, number>): void {
    const app = this.store.get();
    for (const [k, maxScroll] of Object.entries(maxMap)) {
      const safeMax = Math.max(0, maxScroll);
      app.scrollMaxOffsets[k] = safeMax;
      app.scrollOffsets[k] = clamp(app.scrollOffsets[k] ?? 0, 0, safeMax);
    }
  }

  public setScrollOffset(key: string, offset: number): void {
    const app = this.store.get();
    const maxScroll = Math.max(0, app.scrollMaxOffsets[key] ?? 0);
    app.scrollOffsets[key] = clamp(offset, 0, maxScroll);
  }

  public getUiProjection(nowMs: number): { screens: QuadScreenKey[]; state: QuadUiState } {
    const app = this.store.get();
    return {
      screens: getActiveScreenKeys(app, nowMs),
      state: projectQuadUiState(app, this.sound.muted, nowMs)
    };
  }

  public setAppVisible(visible: boolean): void {
    if (this.disposed) return;
    this.sound.setAppVisible(visible);
    this.sandbox.setAppVisible(visible);
    if (visible) {
      this.emitEffect({ type: 'ensure_render_loop' });
      if (!this.wsClient.isConnected() && !this.wsClient.hasReconnectScheduled()) {
        this.wsClient.connect(this.store.get().serverInput);
      }
    }
  }

  public notifyUserGesture(): void {
    this.sound.notifyUserGesture();
  }

  public onNetworkOnline(): void {
    if (this.disposed || this.wsClient.isConnected()) return;
    this.wsClient.resetReconnectBackoff();
    this.store.get().reconnectAttempts = 0;
    this.wsClient.connect(this.store.get().serverInput);
  }

  public onSplashCompleted(): void {
    const app = this.store.get();
    if (!app.inActiveMatch) {
      void this.sound.playBgm('lobby', { fadeInMs: 900 });
    }
    void this.sound.preloadSfx();
    this.emitEffect({ type: 'ensure_render_loop' });
  }

  public showToast(msg: string): void {
    const app = this.store.get();
    app.toastText = msg;
    app.toastUntilMs = performance.now() + 1850;
  }

  public handleGlobalKeyDown(key: string): boolean {
    const app = this.store.get();
    if (key === 'Escape') {
      if (app.activeInputField) {
        app.activeInputField = null;
        return true;
      }
      if (app.settingsModalOpen) {
        app.settingsModalOpen = false;
        return true;
      }
      if (app.modeModalOpen) {
        app.modeModalOpen = false;
        return true;
      }
      if (app.inActiveMatch && !app.previewMode && !app.replayMode) {
        app.selectedSlot = null;
        this.emitEffect({ type: 'renderer_clear_preview' });
        this.emitEffect({ type: 'input_cancel_drag' });
        return true;
      }
      return false;
    }

    if (key === 'm' || key === 'M') {
      this.toggleSoundMute();
      return true;
    }

    if (
      (key === '1' || key === '2' || key === '3' || key === '4') &&
      app.inActiveMatch &&
      !app.previewMode &&
      !app.replayMode &&
      app.snapshot
    ) {
      const idx = Number(key) - 1;
      const cid = app.snapshot.hand[idx];
      if (!cid) return false;
      if (!this.canAffordSlot(idx)) {
        this.showToast('圣水不足');
        return true;
      }
      app.selectedSlot = app.selectedSlot === idx ? null : idx;
      return true;
    }
    return false;
  }

  public dispatchAction(hit: QuadHitRect): void {
    const app = this.store.get();
    const { action, param } = hit;

    switch (action) {
      case 'none':
      case 'modal_backdrop':
        return;
      case 'switch_tab': {
        if (param === 'battle' || param === 'deck' || param === 'ency' || param === 'replays') {
          this.switchLobbyTab(param);
        }
        return;
      }
      case 'start_bot': {
        if (!this.ensureDeckReady()) return;
        app.modeModalOpen = false;
        this.stopPreviewMode();
        app.lastMode = 'bot';
        this.wsClient.send({
          type: 'START_BOT',
          deck: app.deck,
          infiniteElixir: app.localInfiniteElixir,
          difficulty: app.botDifficulty
        });
        return;
      }
      case 'quick_match': {
        if (!this.ensureDeckReady()) return;
        app.modeModalOpen = false;
        this.stopPreviewMode();
        app.lastMode = 'quick';
        this.wsClient.send({ type: 'QUICK_MATCH', deck: app.deck });
        return;
      }
      case 'cycle_bot_difficulty': {
        const order: BotDifficulty[] = ['easy', 'normal', 'hard'];
        const next = order[(order.indexOf(app.botDifficulty) + 1) % order.length];
        app.botDifficulty = next;
        this.storage.saveBotDifficulty(next);
        this.showToast(`AI 难度: ${DIFF_LABEL[next]}`);
        return;
      }
      case 'set_bot_difficulty': {
        if (param === 'easy' || param === 'normal' || param === 'hard') {
          app.botDifficulty = param;
          this.storage.saveBotDifficulty(param);
        }
        return;
      }
      case 'open_mode_modal':
        app.modeModalOpen = true;
        return;
      case 'close_mode_modal':
        app.modeModalOpen = false;
        app.activeInputField = null;
        return;
      case 'create_room': {
        if (!this.ensureDeckReady()) return;
        app.modeModalOpen = false;
        this.stopPreviewMode();
        app.lastMode = 'room';
        this.wsClient.send({ type: 'CREATE_ROOM', deck: app.deck });
        return;
      }
      case 'join_room':
        this.attemptJoinRoom();
        return;
      case 'focus_room_code':
        app.activeInputField = 'room_code';
        return;
      case 'focus_server':
        app.activeInputField = 'server_addr';
        return;
      case 'apply_server':
        this.applyServerAddress();
        return;
      case 'toggle_infinite_lobby':
        app.localInfiniteElixir = !app.localInfiniteElixir;
        this.storage.saveInfiniteElixir(app.localInfiniteElixir);
        this.showToast(
          app.localInfiniteElixir ? '本地无限圣水已开启（人机生效）' : '本地无限圣水已关闭'
        );
        return;
      case 'toggle_deck_card': {
        const cid = param as CardId;
        if (!ALL_CARD_IDS.includes(cid)) return;
        app.inspectedCard = cid;
        if (app.deck.includes(cid)) {
          if (app.deck.length > 1) {
            app.deck = app.deck.filter((x) => x !== cid);
          } else {
            this.showToast('卡组至少保留 1 张卡牌');
          }
        } else if (app.deck.length < 8) {
          app.deck.push(cid);
        } else {
          this.showToast('卡组已满 8 张，先点掉一张再换入');
        }
        this.storage.saveDeck(app.deck);
        return;
      }
      case 'reset_deck':
        app.deck = [...DEFAULT_DECK];
        this.storage.saveDeck(app.deck);
        this.showToast('已重置为默认出战卡组');
        return;
      case 'select_ency_card': {
        const cid = param as CardId;
        if (ALL_CARD_IDS.includes(cid)) {
          app.inspectedCard = cid;
        }
        return;
      }
      case 'refresh_replays':
        void this.fetchReplays(true);
        return;
      case 'watch_replay':
        if (param) void this.fetchAndStartReplay(param);
        return;
      case 'replay_splash':
        void this.sound.unlockAudio(250);
        this.emitEffect({ type: 'replay_splash' });
        return;
      case 'open_settings':
        app.settingsModalOpen = true;
        return;
      case 'close_settings':
        app.settingsModalOpen = false;
        app.activeInputField = null;
        return;
      case 'set_gfx_preset': {
        const key = param as Exclude<QualityPreset, 'custom'>;
        if (key in GRAPHICS_PRESET_MAP) {
          this.applyGraphicsUpdate({ ...GRAPHICS_PRESET_MAP[key] }, key);
        }
        return;
      }
      case 'set_gfx_shadow':
        if (param === 'high' || param === 'medium' || param === 'off') {
          this.applyGraphicsUpdate({ ...app.graphicsConfig, shadowQuality: param });
        }
        return;
      case 'set_gfx_scale': {
        const nextDpr = param === 'low' ? 1 : param === 'med' ? 1.5 : 2;
        this.applyGraphicsUpdate({ ...app.graphicsConfig, dprCap: nextDpr });
        return;
      }
      case 'toggle_gfx_msaa':
        this.applyGraphicsUpdate({
          ...app.graphicsConfig,
          antialias: !app.graphicsConfig.antialias
        });
        return;
      case 'toggle_gfx_particles':
        this.applyGraphicsUpdate({
          ...app.graphicsConfig,
          particleDensity: app.graphicsConfig.particleDensity === 'full' ? 'reduced' : 'full'
        });
        return;
      case 'toggle_gfx_blur':
        this.applyGraphicsUpdate({
          ...app.graphicsConfig,
          glassBlur: !app.graphicsConfig.glassBlur
        });
        return;
      case 'set_tray_theme': {
        if (param === 'wood' || param === 'royal' || param === 'obsidian') {
          app.trayTheme = param;
          this.storage.saveTrayTheme(param);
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
        app.settingsModalOpen = false;
        app.modeModalOpen = false;
        void this.startPreviewMode();
        return;
      case 'copy_lan_url': {
        const originFallback =
          typeof globalThis.location !== 'undefined' && globalThis.location.origin
            ? globalThis.location.origin
            : 'http://127.0.0.1:3000';
        this.emitEffect({ type: 'copy_clipboard', text: app.resolvedLanUrl || originFallback });
        return;
      }
      case 'preview_fire':
        void this.sandbox.spawnPreviewTarget(
          (snap) => this.onPreviewSnapshot(snap),
          () => this.store.get().previewMode && !this.disposed
        );
        return;
      case 'preview_reset':
        this.emitEffect({ type: 'renderer_reset_preview_camera' });
        if (!app.previewMode) return;
        this.resetCombatAudioState();
        this.emitEffect({ type: 'renderer_reset_match', mySide: 0 });
        void this.sandbox.resetPreview(
          (snap) => this.onPreviewSnapshot(snap),
          () => this.store.get().previewMode && !this.disposed
        );
        return;
      case 'preview_back':
        this.stopPreviewMode();
        this.returnToLobby();
        return;
      case 'cancel_waiting':
        app.waitingForMatch = false;
        app.waitingRoomCode = '';
        this.wsClient.send({ type: 'CANCEL_MATCH' });
        return;
      case 'toggle_mute':
        this.toggleSoundMute();
        return;
      case 'toggle_infinite_battle':
        if (app.currentMatchMode !== 'bot') return;
        app.localInfiniteElixir = !app.localInfiniteElixir;
        this.storage.saveInfiniteElixir(app.localInfiniteElixir);
        this.wsClient.send({ type: 'SET_INFINITE_ELIXIR', enabled: app.localInfiniteElixir });
        this.showToast(app.localInfiniteElixir ? '无限圣水已开启' : '无限圣水已关闭');
        return;
      case 'leave_match':
        if (app.replayMode) {
          this.stopReplayMode();
          this.returnToLobby();
          this.switchLobbyTab('replays');
          return;
        }
        this.wsClient.send({ type: 'LEAVE_ROOM' });
        this.returnToLobby();
        return;
      case 'replay_toggle_pause':
        if (!app.replayMode) return;
        this.sandbox.toggleReplayPause({
          isStillActive: () => this.store.get().replayMode && !this.disposed,
          onSnapshot: (snap, fromTick) => this.onReplaySnapshot(snap, fromTick),
          onEnded: (reason) => {
            this.store.get().replayPaused = true;
            this.showBannerCallout('回放结束', reason, '#FFE24D', 1800);
          }
        });
        app.replayPaused = this.sandbox.getReplayStatus().paused;
        return;
      case 'replay_set_speed':
        if (!app.replayMode) return;
        this.sandbox.cycleReplaySpeed();
        app.replaySpeed = this.sandbox.getReplayStatus().speed;
        return;
      case 'replay_flip_side': {
        if (!app.replayMode) return;
        const { viewSide, snapshot } = this.sandbox.flipReplaySide();
        app.replayViewSide = viewSide;
        this.emitEffect({ type: 'renderer_reset_match', mySide: viewSide });
        if (snapshot) app.snapshot = snapshot;
        return;
      }
      case 'stop_replay':
        this.stopReplayMode();
        this.returnToLobby();
        this.switchLobbyTab('replays');
        return;
      case 'play_again': {
        if (!this.wsClient.isConnected()) {
          this.showToast('正在连接服务器...');
          return;
        }
        this.clearResultTimers();
        app.resultModalOpen = false;
        if (!app.resultCanRematch || app.lastMode === 'room') {
          this.returnToLobby();
          return;
        }
        if (app.lastMode === 'bot') {
          this.wsClient.send({
            type: 'START_BOT',
            deck: app.deck,
            infiniteElixir: app.localInfiniteElixir,
            difficulty: app.botDifficulty
          });
        } else {
          this.wsClient.send({ type: 'QUICK_MATCH', deck: app.deck });
        }
        return;
      }
      case 'back_to_lobby':
        this.wsClient.send({ type: 'LEAVE_ROOM' });
        this.returnToLobby();
        return;
      default:
        return;
    }
  }

  public playCardAt(slot: number, wx: number, wy: number): void {
    const app = this.store.get();
    if (!app.inActiveMatch || app.previewMode || app.replayMode || !app.snapshot) return;
    if (!this.wsClient.isConnected()) {
      this.showToast('正在连接服务器...');
      return;
    }

    const nowMs = performance.now();
    if (app.pendingDeploySlot === slot && nowMs < app.pendingDeployUntilMs) return;

    const cardId = app.snapshot.hand[slot];
    if (!cardId) return;
    const card = CARD_DEFS[cardId];
    if (!app.snapshot.infiniteElixir && app.snapshot.elixir + 1e-4 < card.cost) {
      this.showToast('圣水不足');
      return;
    }

    const check = isValidDeployPosition(
      app.snapshot.mySide,
      wx,
      wy,
      card,
      app.snapshot.towers,
      { units: app.snapshot.units, traps: app.snapshot.traps }
    );
    if (!check.ok) {
      this.showToast(check.reason ?? '该位置不可部署');
      return;
    }

    const optimisticRadius =
      card.spell?.radius ??
      card.trap?.triggerRadius ??
      (card.unit ? Math.max(0.75, card.unit.radius + 0.35) : 1.0);
    this.emitEffect({ type: 'renderer_optimistic_ring', x: wx, y: wy, radius: optimisticRadius, ok: true });

    app.pendingDeploySlot = slot;
    app.pendingDeployUntilMs = nowMs + 280;
    const deployWeight: 'heavy' | 'light' | 'spell' =
      card.kind === 'spell' || card.kind === 'trap'
        ? 'spell'
        : HEAVY_DEPLOY_CARDS.has(cardId)
          ? 'heavy'
          : 'light';
    this.sound.playDeploy(deployWeight);
    this.wsClient.send({ type: 'PLAY_CARD', slotIndex: slot, x: wx, y: wy });
    app.selectedSlot = null;
  }

  private applyGraphicsUpdate(
    next: GraphicsConfig,
    explicitPreset?: Exclude<QualityPreset, 'custom'>
  ): void {
    const app = this.store.get();
    const normalized = this.storage.normalizeGraphicsConfig(next, explicitPreset);
    app.graphicsConfig = normalized;
    this.storage.saveGraphicsConfig(normalized);
    this.emitEffect({ type: 'apply_graphics', config: normalized });
    this.emitEffect({ type: 'input_refresh_rect' });
  }

  private attemptJoinRoom(): void {
    const app = this.store.get();
    if (!this.ensureDeckReady()) return;
    const code = app.roomCodeInput.replace(/\D/g, '').trim();
    app.roomCodeInput = code;
    if (code.length < 4) {
      this.showToast('请输入4位房间号');
      return;
    }
    app.modeModalOpen = false;
    this.stopPreviewMode();
    app.lastMode = 'room';
    this.wsClient.send({ type: 'JOIN_ROOM', roomCode: code, deck: app.deck });
  }

  private applyServerAddress(): void {
    const app = this.store.get();
    const clean = app.serverInput.trim();
    if (!clean) {
      this.showToast('请输入服务器地址');
      return;
    }
    app.serverInput = clean;
    this.storage.saveServerAddress(clean);
    this.wsClient.resetReconnectBackoff();
    app.reconnectAttempts = 0;
    this.wsClient.connect(clean);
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
    this.store.get().lobbyTab = tab;
    if (tab === 'replays') {
      void this.fetchReplays(false);
    }
  }

  private ensureDeckReady(): boolean {
    const app = this.store.get();
    if (app.deck.length !== 8) {
      this.showToast(`请选择满 8 张卡牌（当前 ${app.deck.length}/8）`);
      this.switchLobbyTab('deck');
      return false;
    }
    return true;
  }

  private async fetchLanInfo(): Promise<void> {
    const app = this.store.get();
    const info = await this.wsClient.fetchLanInfo(app.serverInput);
    app.lanUrls = info.lanUrls;
    app.resolvedLanUrl = info.resolvedUrl;
    if (info.audioFiles.length > 0) {
      this.sound.setAvailableAudioFiles(info.audioFiles);
    }
  }

  public async fetchReplays(showFeedback = false): Promise<void> {
    const app = this.store.get();
    if (app.replaysLoading) return;
    app.replaysLoading = true;
    try {
      const list = await this.wsClient.fetchReplays(app.serverInput);
      app.replaySummaries = list;
      if (showFeedback) {
        this.showToast(`已更新 ${list.length} 条战报`);
      }
    } finally {
      app.replaysLoading = false;
    }
  }

  private async fetchAndStartReplay(replayId: string): Promise<void> {
    this.showToast('正在加载 3D 战报…');
    const replay = await this.wsClient.fetchReplayById(this.store.get().serverInput, replayId);
    if (!replay) {
      this.showToast('未找到该条战报记录');
      return;
    }
    await this.startReplayMode(replay);
  }

  private async startPreviewMode(): Promise<void> {
    const app = this.store.get();
    this.stopReplayMode();
    app.previewMode = true;
    app.authoritativeSnapshot = null;
    app.selectedSlot = null;
    this.emitEffect({ type: 'renderer_clear_preview' });
    this.emitEffect({ type: 'input_cancel_drag' });
    this.resetCombatAudioState();
    void this.sound.preloadSfx();
    this.clearResultTimers();
    app.resultModalOpen = false;

    this.emitEffect({ type: 'renderer_reset_match', mySide: 0, previewOrbit: true });
    this.emitEffect({ type: 'ensure_render_loop' });

    await this.sandbox.startPreview(
      (snap) => this.onPreviewSnapshot(snap),
      () => this.store.get().previewMode && !this.disposed
    );
  }

  private onPreviewSnapshot(snap: GameStateSnapshot): void {
    const app = this.store.get();
    if (!app.previewMode || this.disposed) return;
    app.snapshot = snap;
    this.triggerVfxAudio(snap);
  }

  private stopPreviewMode(): void {
    this.store.get().previewMode = false;
    this.sandbox.stopPreview();
    this.resetCombatAudioState();
    this.emitEffect({ type: 'renderer_preview_orbit', enabled: false });
  }

  private async startReplayMode(replay: MatchReplayItem): Promise<void> {
    const app = this.store.get();
    this.stopPreviewMode();
    this.stopReplayMode();
    app.settingsModalOpen = false;
    app.modeModalOpen = false;
    app.activeInputField = null;
    this.emitEffect({ type: 'input_cancel_drag' });
    app.authoritativeSnapshot = null;
    app.inActiveMatch = false;
    app.replayMode = true;
    app.replayPaused = false;
    app.replaySpeed = 1;
    app.replayViewSide = 0;

    this.resetCombatAudioState();
    this.prevMyCrowns = 0;
    this.prevEnemyCrowns = 0;
    this.prevElixirFloor = -1;
    this.announcedDouble = false;
    this.announced30s = false;
    this.announcedOvertime = false;
    void this.sound.preloadSfx();

    this.clearResultTimers();
    app.resultModalOpen = false;
    this.emitEffect({ type: 'renderer_reset_match', mySide: 0, previewOrbit: false });
    this.emitEffect({ type: 'ensure_render_loop' });

    this.showBannerCallout('3D 确定性战报回放', '', '#FFE24D', 1500);
    void this.sound.playBgm('battle', { fadeInMs: 450, fadeOutMs: 350, restart: true });

    await this.sandbox.startReplay(replay, {
      isStillActive: () => this.store.get().replayMode && !this.disposed,
      onSnapshot: (snap, fromTick) => this.onReplaySnapshot(snap, fromTick),
      onEnded: (reason) => {
        this.store.get().replayPaused = true;
        this.showBannerCallout('回放结束', reason, '#FFE24D', 1800);
      }
    });
  }

  private onReplaySnapshot(snap: GameStateSnapshot, fromTick: boolean): void {
    const app = this.store.get();
    if (!app.replayMode || this.disposed) return;
    const status = this.sandbox.getReplayStatus();
    app.replayCurSec = status.curSec;
    app.replayTotSec = status.totSec;
    app.replayPaused = status.paused;
    app.replaySpeed = status.speed;
    app.replayViewSide = status.viewSide;
    app.snapshot = snap;
    if (fromTick) this.triggerVfxAudio(snap);
    this.processSnapshotFeedback(snap);
  }

  private stopReplayMode(): void {
    const app = this.store.get();
    app.replayMode = false;
    app.replayPaused = false;
    app.replayCurSec = 0;
    this.sandbox.stopReplay();
  }

  private handleWsOpen(): void {
    const app = this.store.get();
    app.reconnectAttempts = 0;
    app.wsConnected = true;
    this.wsClient.send({
      type: 'HELLO',
      sessionId: app.sessionId,
      ...(app.resumeToken ? { resumeToken: app.resumeToken } : {})
    });
  }

  private handleWsClose(): void {
    const app = this.store.get();
    app.wsConnected = false;
    app.authoritativeSnapshot = null;
    app.reconnectAttempts = this.wsClient.getReconnectAttempts();
    this.emitEffect({ type: 'input_cancel_drag' });

    if (app.inActiveMatch) {
      this.showToast('网络断开，正在尝试重连对局…');
    } else if (app.waitingForMatch) {
      app.waitingForMatch = false;
      app.waitingRoomCode = '';
      this.showToast('网络连接已断开，匹配/房间已取消');
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    const app = this.store.get();
    switch (msg.type) {
      case 'SESSION_READY': {
        app.sessionId = msg.sessionId;
        if (typeof msg.resumeToken === 'string' && msg.resumeToken.trim()) {
          app.resumeToken = msg.resumeToken.trim();
        }
        this.storage.saveSessionCredentials(app.sessionId, app.resumeToken);
        if (!msg.resumed) {
          if (app.inActiveMatch) {
            app.inActiveMatch = false;
            this.returnToLobby();
            this.showToast('对局已结束，已返回大厅');
          } else if (app.waitingForMatch) {
            app.waitingForMatch = false;
            app.waitingRoomCode = '';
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
        app.waitingForMatch = true;
        app.waitingMode = 'room';
        app.waitingRoomCode = msg.roomCode;
        app.waitingTipText = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
        break;
      }
      case 'MATCH_WAITING': {
        app.waitingForMatch = true;
        app.settingsModalOpen = false;
        app.modeModalOpen = false;
        app.activeInputField = null;
        app.waitingTipText = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
        if (msg.mode === 'room' && msg.roomCode) {
          app.waitingMode = 'room';
          app.waitingRoomCode = msg.roomCode;
        } else {
          app.waitingMode = 'quick';
          app.waitingRoomCode = '';
        }
        this.emitEffect({ type: 'ensure_render_loop' });
        break;
      }
      case 'MATCH_STARTED': {
        app.settingsModalOpen = false;
        app.modeModalOpen = false;
        app.activeInputField = null;
        this.stopPreviewMode();
        this.stopReplayMode();
        this.emitEffect({ type: 'input_cancel_drag' });
        app.waitingForMatch = false;
        app.waitingRoomCode = '';
        app.inActiveMatch = true;
        app.mySide = msg.mySide;
        app.currentMatchMode = msg.mode;
        app.lastMode = msg.mode === 'bot' ? 'bot' : msg.roomCode ? 'room' : 'quick';
        this.emitEffect({ type: 'splash_force_finish' });
        void this.sound.preloadSfx();

        app.authoritativeSnapshot = null;
        app.snapshot = null;
        app.selectedSlot = null;
        app.pendingDeploySlot = null;
        app.pendingDeployUntilMs = 0;
        this.resetCombatAudioState();
        this.prevHandCardIds = [null, null, null, null];
        this.prevHandAffordable = [false, false, false, false];
        app.handCycleSlideStartMs = [0, 0, 0, 0];
        app.handReadyFlashStartMs = [0, 0, 0, 0];

        this.clearResultTimers();
        app.resultModalOpen = false;
        this.emitEffect({ type: 'renderer_reset_match', mySide: msg.mySide });
        this.emitEffect({ type: 'shell_in_match', inMatch: true });
        this.emitEffect({ type: 'ensure_render_loop' });

        if (msg.resumed) {
          app.awaitingResumedSnapshot = true;
          this.showToast('已恢复对局连接');
          break;
        }

        app.awaitingResumedSnapshot = false;
        this.prevMyCrowns = 0;
        this.prevEnemyCrowns = 0;
        this.prevElixirFloor = -1;
        this.announcedDouble = false;
        this.announced30s = false;
        this.announcedOvertime = false;
        this.announcedEndingSoonPhase = '';
        app.pendingOpeningCardDeal = true;
        app.openingDealStartMs = performance.now();
        app.vsBannerActive = true;
        app.vsBannerMode = msg.mode;
        app.vsBannerStartAtMs = performance.now();

        this.emitEffect({ type: 'renderer_swoop' });
        this.sound.playMatchStartHorn();
        if (msg.mode === 'bot' && app.localInfiniteElixir) {
          this.showToast('无限圣水模式已启用');
        }
        void this.sound.playBgm('battle', { fadeInMs: 500, fadeOutMs: 450, restart: true });
        break;
      }
      case 'STATE_SNAPSHOT': {
        if (!app.inActiveMatch) break;
        if (
          app.authoritativeSnapshot &&
          'oneShotVfx' in msg.snapshot &&
          msg.snapshot.oneShotVfx
        ) {
          const dt = Math.max(
            0,
            Math.round((msg.snapshot.elapsed - app.authoritativeSnapshot.elapsed) * 100) / 100
          );
          decayLocalVfx(app.authoritativeSnapshot, dt);
        }
        const hydrated = hydrateSnapshot(msg.snapshot, app.authoritativeSnapshot?.vfx);
        this.consumeAuthoritativeSnapshot(hydrated);
        break;
      }
      case 'STATE_DELTA': {
        if (!app.inActiveMatch || !app.authoritativeSnapshot) break;
        if (msg.delta.baseTick !== app.authoritativeSnapshot.tick) break;
        const nextSnap = applyStateDelta(app.authoritativeSnapshot, msg.delta);
        this.consumeAuthoritativeSnapshot(nextSnap);
        break;
      }
      case 'PLAY_REJECTED': {
        app.pendingDeploySlot = null;
        app.pendingDeployUntilMs = 0;
        this.showToast(msg.reason);
        break;
      }
      case 'MATCH_ENDED': {
        const mySide = app.authoritativeSnapshot?.mySide ?? app.snapshot?.mySide ?? app.mySide;
        app.inActiveMatch = false;
        app.waitingForMatch = false;
        app.awaitingResumedSnapshot = false;
        app.authoritativeSnapshot = null;
        app.selectedSlot = null;
        app.pendingDeploySlot = null;
        app.pendingDeployUntilMs = 0;
        app.vsBannerActive = false;
        this.emitEffect({ type: 'renderer_clear_preview' });
        this.emitEffect({ type: 'input_cancel_drag' });

        const myC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide]) || 0));
        const enemyC = Math.max(0, Math.trunc(Number(msg.crowns?.[mySide === 0 ? 1 : 0]) || 0));
        app.resultMyCrowns = myC;
        app.resultEnemyCrowns = enemyC;
        app.resultEnemyName = getOpponentDisplayName(app, app.currentMatchMode);
        app.resultCanRematch = app.lastMode !== 'room';

        let trophyDelta = 0;
        if (msg.winner === 'draw') {
          trophyDelta = this.recordMatchResult('draw', myC);
          app.resultTitle = '平局!';
          app.resultTitleColor = '#E2E8F0';
          app.resultSub = msg.reason || '势均力敌 · 平局收场';
          app.resultDeltaText = '+0';
          void this.sound
            .playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(false);
            });
        } else if (msg.winner === mySide) {
          trophyDelta = this.recordMatchResult('win', myC);
          app.resultTitle = '胜利!';
          app.resultTitleColor = '#FFE24D';
          app.resultSub = `${msg.reason || '对局胜利'} · 奖杯 +${trophyDelta}`;
          app.resultDeltaText = `+${trophyDelta}`;
          void this.sound
            .playBgm('win', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(true);
            });
        } else {
          trophyDelta = this.recordMatchResult('lose', myC);
          app.resultTitle = '惜败';
          app.resultTitleColor = '#FDA4AF';
          app.resultSub =
            enemyC >= 3 || msg.reason.includes('国王塔') || msg.reason.includes('主塔')
              ? '我方国王塔被摧毁'
              : msg.reason.includes('皇冠')
                ? '皇冠数量落后 · 对局结束'
                : msg.reason;
          app.resultDeltaText = trophyDelta < 0 ? `${trophyDelta}` : '0';
          void this.sound
            .playBgm('lose', { fadeInMs: 100, fadeOutMs: 300, restart: true })
            .then((played) => {
              if (!played) this.sound.playEnd(false);
            });
        }

        app.resultMySub = `当前奖杯 ${app.profileStats.trophies}`;

        this.clearResultTimers();
        this.showBannerCallout('比赛结束!', `${myC} : ${enemyC}`, '#FFFFFF', 680);
        const revealTimer = setTimeout(() => {
          const cur = this.store.get();
          if (this.disposed || cur.inActiveMatch) return;
          cur.resultModalOpen = true;
          cur.resultStartMs = performance.now();
          for (let i = 0; i < Math.min(3, myC); i++) {
            const stampTimer = setTimeout(() => {
              if (!this.disposed && this.store.get().resultModalOpen) {
                this.sound.playCrownStamp(i);
              }
            }, 220 + i * 280);
            this.resultTimers.push(stampTimer);
          }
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

  private recordMatchResult(outcome: 'win' | 'lose' | 'draw', myCrowns: number): number {
    const s = this.store.get().profileStats;
    const crowns = Math.max(0, Math.trunc(myCrowns));
    let trophyDelta = 0;
    if (outcome === 'win') {
      s.wins += 1;
      trophyDelta = 30;
      s.trophies += trophyDelta;
      s.xp += 45 + crowns * 15;
    } else if (outcome === 'draw') {
      s.draws += 1;
      trophyDelta = 0;
      s.xp += 25 + crowns * 10;
    } else {
      s.losses += 1;
      const before = s.trophies;
      s.trophies = Math.max(0, before - 18);
      trophyDelta = s.trophies - before;
      s.xp += 18 + crowns * 10;
    }
    s.totalCrowns += crowns;
    this.storage.saveProfileStats(s);
    return trophyDelta;
  }

  private consumeAuthoritativeSnapshot(snap: GameStateSnapshot): void {
    const app = this.store.get();
    app.authoritativeSnapshot = snap;
    app.snapshot = snap;
    if (app.awaitingResumedSnapshot) {
      app.awaitingResumedSnapshot = false;
      this.seedResumedMatchState(snap);
    } else {
      this.triggerVfxAudio(snap);
    }
    this.processSnapshotFeedback(snap);
    this.emitEffect({ type: 'ensure_render_loop' });
  }

  private seedResumedMatchState(snap: GameStateSnapshot): void {
    const app = this.store.get();
    this.prevMyCrowns = snap.crowns[snap.mySide];
    this.prevEnemyCrowns = snap.crowns[snap.mySide === 0 ? 1 : 0];
    this.prevElixirFloor = Math.floor(snap.elixir);
    this.elixirFullSoundArmed = snap.elixir < snap.maxElixir - 0.15;
    this.announcedDouble = snap.doubleElixir;
    this.announced30s = snap.phase !== 'playing' || Math.ceil(snap.timeRemaining) <= 30;
    this.announcedOvertime = snap.phase === 'overtime';
    this.announcedEndingSoonPhase =
      snap.phase !== 'ended' && Math.ceil(snap.timeRemaining) <= 12 ? snap.phase : '';
    app.pendingOpeningCardDeal = false;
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
          if (!played && this.store.get().inActiveMatch) {
            void this.sound.playBgm('battle', { fadeInMs: 350, resumeCurrent: true });
          }
        });
    } else {
      void this.sound.playBgm('battle', { fadeInMs: 350, resumeCurrent: true });
    }
  }

  private processSnapshotFeedback(snap: GameStateSnapshot): void {
    const app = this.store.get();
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
        this.emitEffect({ type: 'flying_crown', towerId: t.id, isMyCrown });
        app.midfieldCrownName = isMyCrown ? app.playerName : getOpponentDisplayName(app);
        app.midfieldCrownCount = Math.max(1, Math.min(3, isMyCrown ? myC : enemyC));
        app.midfieldCrownUntilMs = nowMs + 1450;
      }
      if (t.role === 'king' && !t.destroyed && t.awake && !this.prevAwakeKingIds.has(t.id)) {
        this.prevAwakeKingIds.add(t.id);
        this.sound.playKingWake();
      }
    }
    this.prevMyCrowns = myC;
    this.prevEnemyCrowns = enemyC;

    if (app.replayMode) return;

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
          app.handCycleSlideStartMs[idx] = nowMs;
          cycledAny = true;
        }
        if (app.pendingDeploySlot === idx) {
          app.pendingDeploySlot = null;
          app.pendingDeployUntilMs = 0;
        }
        this.prevHandCardIds[idx] = cid;
      } else if (!this.prevHandAffordable[idx] && affordable) {
        app.handReadyFlashStartMs[idx] = nowMs;
        if (app.inActiveMatch && !app.replayMode && !app.previewMode) {
          this.sound.playCardReady();
        }
      }
      this.prevHandAffordable[idx] = affordable;
    });

    if ((initialDeal && app.pendingOpeningCardDeal && app.inActiveMatch) || (cycledAny && app.inActiveMatch)) {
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

  private resetCombatAudioState(): void {
    const app = this.store.get();
    this.seenVfxIds.clear();
    this.prevTowerAttackAnim.clear();
    this.prevDestroyedTowerIds.clear();
    this.prevAwakeKingIds.clear();
    this.trackedTowerShots.clear();
    this.lastCountdownSec = -1;
    this.announcedEndingSoonPhase = '';
    app.pendingOpeningCardDeal = false;
    app.vsBannerActive = false;
    app.centerBannerUntilMs = 0;
    app.midfieldCrownUntilMs = 0;
    this.emitEffect({ type: 'crown_layer_clear' });
  }

  private clearResultTimers(): void {
    for (const timer of this.resultTimers) clearTimeout(timer);
    this.resultTimers = [];
  }

  private showBannerCallout(title: string, sub: string, color: string, durationMs: number): void {
    const app = this.store.get();
    app.centerBannerTitle = title;
    app.centerBannerSub = sub;
    app.centerBannerColor = color;
    app.centerBannerUntilMs = performance.now() + durationMs;
  }

  private returnToLobby(): void {
    const app = this.store.get();
    app.inActiveMatch = false;
    app.waitingForMatch = false;
    app.waitingRoomCode = '';
    app.awaitingResumedSnapshot = false;
    app.authoritativeSnapshot = null;
    app.pendingDeploySlot = null;
    app.pendingDeployUntilMs = 0;
    this.stopPreviewMode();
    this.stopReplayMode();
    this.emitEffect({ type: 'input_cancel_drag' });
    this.resetCombatAudioState();
    app.snapshot = createShowcaseSnapshot();
    app.selectedSlot = null;
    this.emitEffect({ type: 'renderer_clear_preview' });
    this.emitEffect({ type: 'shell_in_match', inMatch: false });
    this.clearResultTimers();
    app.resultModalOpen = false;
    app.settingsModalOpen = false;
    app.modeModalOpen = false;
    this.emitEffect({ type: 'clear_ui_ephemeral' });
    this.emitEffect({ type: 'renderer_reset_match', mySide: 0 });
    void this.fetchReplays(false);
    void this.sound.playBgm('lobby', { fadeInMs: 700, fadeOutMs: 350 });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearResultTimers();
    this.sandbox.stopPreview();
    this.sandbox.stopReplay();
    this.wsClient.dispose();
    this.sound.dispose();
    this.effectListeners.clear();
  }
}
