import { CARD_DEFS } from '../../shared/cards.js';
import type { CardId } from '../../shared/types.js';
import type { ClientController } from '../backend/controller.js';
import { preloadAllCustomModelsWithProgress } from '../scene3d/modelLoader.js';
import { ArenaRenderer3D, type DeployPreview } from '../scene3d/renderer3d.js';
import { ArenaInput } from './arenaInput.js';
import {
  QuadUiCanvasRenderer,
  type QuadUiInputRect,
  type QuadUiLayerEval
} from './quadUiCanvas.js';
import { SplashController } from './splash.js';

/**
 * Pure frontend UI & 3D rendering shell.
 * Binds Three.js arena, Canvas 2D QuadUI, Splash screen, pointer/wheel/keyboard/input overlay,
 * and delegates all state/actions/network to `ClientController`.
 * Never accesses `WebSocket` or `localStorage` directly.
 */
export class AppShell {
  private readonly controller: ClientController;
  private readonly renderer: ArenaRenderer3D | null;
  private readonly quadUi: QuadUiCanvasRenderer;
  private readonly input: ArenaInput;
  private readonly splash: SplashController;

  private readonly gameShellEl = document.getElementById('game-shell')!;
  private readonly glCanvas = document.getElementById('arena-canvas') as HTMLCanvasElement;
  private readonly hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
  private readonly quadUiCanvas = document.getElementById('quad-ui-canvas') as HTMLCanvasElement;
  private readonly nativeInputEl = document.getElementById('quad-ui-input-overlay') as HTMLInputElement;
  private readonly crownFlightLayerEl = document.getElementById('crown-flight-layer')!;

  private preview: DeployPreview | null = null;
  private lastLayers: QuadUiLayerEval[] = [];
  private activeQuadPointerId: number | null = null;
  private scrollDragKey: string | null = null;
  private scrollDragStartY = 0;
  private scrollDragStartOffset = 0;
  private scrollDragMoved = false;

  private handPointerDownSlot: number | null = null;
  private handPointerStartClient = { x: 0, y: 0 };
  private handPointerDragging = false;
  private dragDesignPos: { x: number; y: number } | null = null;
  private dragCardMeta: {
    id: CardId;
    cost: number;
    rarity: 'common' | 'rare' | 'epic' | 'legendary';
  } | null = null;

  private rafId: number | null = null;
  private disposed = false;
  private unsubscribeEffects: (() => void) | null = null;

  constructor(controller: ClientController) {
    this.controller = controller;
    const gfx = controller.getAppState().graphicsConfig;
    document.body.classList.toggle('no-glass-blur', !gfx.glassBlur);

    let renderer: ArenaRenderer3D | null = null;
    try {
      renderer = new ArenaRenderer3D(this.glCanvas, this.hudCanvas, gfx);
    } catch (err) {
      console.warn('[AppShell] 3D WebGL context unavailable, continuing in 2D UI mode:', err);
    }
    this.renderer = renderer;
    this.controller.setHas3dRenderer(renderer !== null);
    this.quadUi = new QuadUiCanvasRenderer(this.quadUiCanvas);

    this.input = new ArenaInput(this.glCanvas, this.renderer, {
      getSelectedSlot: () => this.controller.getSelectedSlot(),
      getSelectedCardId: () => this.controller.getSelectedCardId(),
      isPreviewOrbit: () => this.controller.isPreviewOrbit(),
      isMatchActive: () => this.controller.isMatchActive(),
      selectSlot: (slot) => this.controller.selectHandSlot(slot),
      onDeployCard: (slot, wx, wy) => this.controller.playCardAt(slot, wx, wy),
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

    this.splash = new SplashController({
      isMatchActive: () => this.controller.getAppState().inActiveMatch,
      isDisposed: () => this.disposed,
      isAudioUnlocked: () => this.controller.sound.isAudioUnlocked(),
      unlockAudio: (ms) => this.controller.sound.unlockAudio(ms),
      stopBgm: (ms, clear) => this.controller.sound.stopBgm(ms, clear),
      playSplashIntro: (opts) => this.controller.sound.playSplashIntro(opts),
      stopSplashIntro: () => this.controller.sound.stopSplashIntro(),
      preloadSfx: (force) => this.controller.sound.preloadSfx(force),
      preloadModelsWithProgress: (cb) => preloadAllCustomModelsWithProgress(cb),
      onSplashFinished: () => this.controller.onSplashCompleted()
    });

    this.unsubscribeEffects = this.controller.onEffect((ev) => this.handleBackendEffect(ev));
    this.bindQuadUiEvents();
    this.bindGlobalEvents();
  }

  public mount(): void {
    this.controller.start();
    void this.splash.init();
    this.ensureRenderLoop();
  }

  private handleBackendEffect(ev: Parameters<Parameters<ClientController['onEffect']>[0]>[0]): void {
    switch (ev.type) {
      case 'renderer_reset_match':
        if (this.renderer) {
          this.renderer.resetMatchState();
          this.renderer.setMySide(ev.mySide);
          if (ev.previewOrbit !== undefined) {
            this.renderer.setPreviewOrbit(ev.previewOrbit);
          }
          this.renderer.resize();
        }
        this.input.refreshRect();
        break;
      case 'renderer_set_side':
        this.renderer?.setMySide(ev.mySide);
        break;
      case 'renderer_preview_orbit':
        this.renderer?.setPreviewOrbit(ev.enabled);
        break;
      case 'renderer_reset_preview_camera':
        this.renderer?.resetPreviewCamera();
        break;
      case 'renderer_swoop':
        this.renderer?.triggerMatchStartSwoop();
        break;
      case 'renderer_optimistic_ring':
        this.renderer?.addOptimisticDeployRing(ev.x, ev.y, ev.radius, ev.ok);
        break;
      case 'renderer_clear_preview':
        this.preview = null;
        break;
      case 'input_cancel_drag':
        this.input.cancelDrag();
        break;
      case 'input_refresh_rect':
        this.input.refreshRect();
        break;
      case 'shell_in_match':
        this.gameShellEl.classList.toggle('in-match', ev.inMatch);
        break;
      case 'flying_crown':
        this.launchFlyingCrown(ev.towerId, ev.isMyCrown);
        break;
      case 'crown_layer_clear':
        this.crownFlightLayerEl.replaceChildren();
        break;
      case 'apply_graphics': {
        document.body.classList.toggle('no-glass-blur', !ev.config.glassBlur);
        const res = this.renderer?.applyGraphicsSettings(ev.config);
        this.input.refreshRect();
        if (res?.requiresReloadForAA) {
          this.controller.showToast('抗锯齿设置已保存，刷新页面后生效');
        }
        break;
      }
      case 'clear_ui_ephemeral':
        this.quadUi.clearEphemeralAnimations();
        break;
      case 'replay_splash':
        void this.splash.startSequence(true);
        break;
      case 'splash_force_finish':
        this.splash.finish(true);
        break;
      case 'copy_clipboard':
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(ev.text)
            .then(() => this.controller.showToast('已复制局域网地址'))
            .catch(() => this.controller.showToast(`请手动复制：${ev.text}`));
        } else {
          this.controller.showToast(`局域网地址：${ev.text}`);
        }
        break;
      case 'ensure_render_loop':
        this.ensureRenderLoop();
        break;
    }
  }

  private shouldRenderLoop(): boolean {
    return !this.disposed && !document.hidden;
  }

  private ensureRenderLoop(): void {
    if (this.rafId !== null || !this.shouldRenderLoop()) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private loop(ts: number): void {
    this.rafId = null;
    if (!this.shouldRenderLoop()) return;

    if (!this.splash.isVisible()) {
      if (this.renderer?.isContextLost()) {
        this.controller.setHas3dRenderer(false);
      }
      const app = this.controller.getAppState();
      const snapPhase = this.controller.getSnapshot()?.phase;
      const inLobbyShowcase =
        !app.inActiveMatch &&
        !app.previewMode &&
        !app.replayMode &&
        !app.resultModalOpen &&
        snapPhase !== 'ended' &&
        (app.waitingForMatch || app.lobbyTab === 'battle');
      const render3D =
        app.inActiveMatch || app.previewMode || app.replayMode || inLobbyShowcase;
      if (render3D && this.renderer) {
        this.renderer.setLobbyShowcase(inLobbyShowcase);
        this.renderer.render(
          inLobbyShowcase ? null : this.controller.getSnapshot(),
          inLobbyShowcase ? null : this.controller.getSelectedCardId(),
          inLobbyShowcase ? null : this.preview,
          ts / 1000
        );
      }
      this.renderQuadUiFrame(ts);
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private renderQuadUiFrame(nowMs: number): void {
    const { screens, state } = this.controller.getUiProjection(nowMs);
    const layers = this.quadUi.evaluateLayers(screens, state);
    this.lastLayers = layers;

    const maxBounds: Record<string, number> = {};
    for (const layer of layers) {
      for (const [k, contentH] of Object.entries(layer.layout.scrollContentHeights)) {
        const viewH = layer.layout.scrollViewportHeights[k] ?? 0;
        maxBounds[k] = Math.max(maxBounds[k] ?? 0, Math.max(0, contentH - viewH));
      }
    }
    this.controller.syncScrollBounds(maxBounds);

    this.quadUi.renderLayers(layers, state, nowMs / 1000, {
      dragSlot: this.handPointerDragging ? this.handPointerDownSlot : null,
      dragDesignPos: this.dragDesignPos,
      dragCard: this.dragCardMeta
    });

    this.syncNativeInputOverlay(layers);
  }

  private syncNativeInputOverlay(layers: readonly QuadUiLayerEval[]): void {
    const app = this.controller.getAppState();
    const field = app.activeInputField;
    if (!field) {
      if (!this.nativeInputEl.classList.contains('hidden')) {
        this.nativeInputEl.classList.add('hidden');
        this.nativeInputEl.blur();
      }
      return;
    }

    const inputs = this.quadUi.findActiveInputs(layers);
    const target: QuadUiInputRect | undefined = inputs.find((i) => i.fieldKey === field);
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
        target.fieldKey === 'room_code' ? app.roomCodeInput : app.serverInput;
      this.nativeInputEl.classList.remove('hidden');
      this.nativeInputEl.focus({ preventScroll: true });
      this.nativeInputEl.select();
    }
  }

  private closeNativeInputOverlay(): void {
    this.controller.setActiveInputField(null);
    if (!this.nativeInputEl.classList.contains('hidden')) {
      this.nativeInputEl.classList.add('hidden');
      this.nativeInputEl.blur();
    }
  }

  private forwardPointerToGlCanvas(type: 'pointerdown' | 'pointermove', src: PointerEvent): void {
    if (type === 'pointerdown' && this.controller.getAppState().activeInputField) {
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
    if (this.splash.isVisible()) return;

    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    if (!pt) return;

    const found = this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y);
    const app = this.controller.getAppState();

    if (!found) {
      if (app.activeInputField) this.closeNativeInputOverlay();
      if (app.inActiveMatch || app.previewMode) {
        e.preventDefault();
        this.forwardPointerToGlCanvas('pointerdown', e);
      }
      return;
    }

    e.preventDefault();
    const hit = found.hit;

    if (app.activeInputField && hit.action !== 'focus_room_code' && hit.action !== 'focus_server') {
      this.closeNativeInputOverlay();
    }

    if (hit.action === 'hand_slot_down') {
      const slotIdx = hit.index;
      if (!app.inActiveMatch || !app.snapshot || slotIdx < 0 || slotIdx > 3) return;
      if (!app.snapshot.hand[slotIdx]) return;
      if (!this.controller.canAffordSlot(slotIdx)) {
        this.controller.setPressedHit(hit.id);
        this.controller.showToast('圣水不足');
        return;
      }
      this.controller.setPressedHit(hit.id);
      this.activeQuadPointerId = e.pointerId;
      this.handPointerDownSlot = slotIdx;
      this.handPointerStartClient = { x: e.clientX, y: e.clientY };
      this.handPointerDragging = false;
      this.dragCardMeta = null;
      this.dragDesignPos = null;
      return;
    }

    this.activeQuadPointerId = e.pointerId;
    this.controller.setPressedHit(hit.id);

    if (hit.scrollKey) {
      this.scrollDragKey = hit.scrollKey;
      this.scrollDragStartY = pt.y;
      this.scrollDragStartOffset = app.scrollOffsets[hit.scrollKey] ?? 0;
      this.scrollDragMoved = false;
    } else {
      this.scrollDragKey = null;
      this.scrollDragMoved = false;
    }
  };

  private handleQuadPointerMove = (e: PointerEvent): void => {
    if (!e.isTrusted) return;
    const app = this.controller.getAppState();

    if (
      this.handPointerDownSlot !== null &&
      (this.activeQuadPointerId === null || e.pointerId === this.activeQuadPointerId)
    ) {
      if (!this.handPointerDragging) {
        const dist = Math.hypot(
          e.clientX - this.handPointerStartClient.x,
          e.clientY - this.handPointerStartClient.y
        );
        if (dist > 6 && app.snapshot) {
          const cardId = app.snapshot.hand[this.handPointerDownSlot];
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
      if (this.handPointerDragging && app.snapshot) {
        const cardId = app.snapshot.hand[this.handPointerDownSlot];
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
          this.controller.setPressedHit(null);
        }
        this.controller.setScrollOffset(this.scrollDragKey, this.scrollDragStartOffset - dy);
      }
      return;
    }

    if (
      (app.inActiveMatch || app.previewMode) &&
      !app.modeModalOpen &&
      !app.settingsModalOpen &&
      !app.resultModalOpen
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
      this.controller.setPressedHit(null);
      this.dragDesignPos = null;
      this.dragCardMeta = null;

      if (!wasDragged) {
        this.controller.selectHandSlot(this.controller.getSelectedSlot() === slot ? null : slot);
      } else {
        const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
        const overUi = pt ? Boolean(this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y)) : false;
        if (overUi) {
          this.input.cancelDrag();
          this.controller.selectHandSlot(null);
        }
      }
      return;
    }

    if (this.activeQuadPointerId !== null && e.pointerId !== this.activeQuadPointerId) return;

    const wasScrollMoved = this.scrollDragMoved;
    const pressedId = this.controller.getAppState().pressedHitId;
    this.activeQuadPointerId = null;
    this.controller.setPressedHit(null);
    this.scrollDragKey = null;
    this.scrollDragMoved = false;

    if (wasScrollMoved) return;

    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    if (!pt) return;

    const found = this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y);
    if (!found) return;

    if (pressedId && found.hit.id === pressedId) {
      this.controller.dispatchAction(found.hit);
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
      this.controller.setPressedHit(null);
      this.scrollDragKey = null;
      this.scrollDragMoved = false;
    }
  };

  private handleQuadWheel = (e: WheelEvent): void => {
    if (this.splash.isVisible()) return;
    const app = this.controller.getAppState();
    const pt = this.quadUi.clientToDesign(e.clientX, e.clientY);
    const found = pt ? this.quadUi.hitTestLayers(this.lastLayers, pt.x, pt.y) : undefined;

    if (app.previewMode && !found) {
      e.preventDefault();
      this.renderer?.adjustPreviewOrbit(0, 0, e.deltaY);
      return;
    }

    const scrollKey =
      found?.hit.scrollKey ??
      (!app.inActiveMatch && !app.waitingForMatch && !app.modeModalOpen && !app.settingsModalOpen
        ? app.lobbyTab === 'deck'
          ? 'deck_pool'
          : app.lobbyTab === 'replays'
            ? 'replays'
            : null
        : null);

    if (scrollKey) {
      e.preventDefault();
      this.controller.setScrollOffset(scrollKey, (app.scrollOffsets[scrollKey] ?? 0) + e.deltaY * 0.65);
    }
  };

  private launchFlyingCrown(towerId: string, isMyCrown: boolean): void {
    const layerRect = this.crownFlightLayerEl.getBoundingClientRect();
    if (layerRect.width <= 0 || layerRect.height <= 0) return;

    const towerPos = this.renderer?.getTowerScreenPos(towerId) ?? null;
    const fromX = towerPos ? towerPos.x : layerRect.width * 0.5;
    const fromY = towerPos ? towerPos.y : layerRect.height * (isMyCrown ? 0.3 : 0.7);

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
      if (!this.disposed) this.controller.sound.playCrownLand();
    }, 680);
  }

  private bindQuadUiEvents(): void {
    this.quadUiCanvas.addEventListener('pointerdown', this.handleQuadPointerDown);
    window.addEventListener('pointermove', this.handleQuadPointerMove);
    window.addEventListener('pointerup', this.handleQuadPointerUp, true);
    window.addEventListener('pointercancel', this.handleQuadPointerCancel, true);
    this.quadUiCanvas.addEventListener('wheel', this.handleQuadWheel, { passive: false });
    this.quadUiCanvas.addEventListener('contextmenu', this.onContextMenu);

    this.nativeInputEl.addEventListener('input', this.onNativeInput);
    this.nativeInputEl.addEventListener('keydown', this.onNativeInputKeyDown);
    this.nativeInputEl.addEventListener('blur', this.onNativeInputBlur);
  }

  private bindGlobalEvents(): void {
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('online', this.onNetworkOnline);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('click', this.onGestureUnlock, { passive: true });
    document.addEventListener('touchend', this.onGestureUnlock, { passive: true });
    document.addEventListener('keydown', this.onGestureUnlock, { passive: true });
    window.addEventListener('pagehide', this.onPageUnload);
    window.addEventListener('beforeunload', this.onPageUnload);
    window.addEventListener('keydown', this.onGlobalKeyDown);
  }

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private readonly onNativeInput = (): void => {
    const field = this.controller.getAppState().activeInputField;
    if (!field) return;
    const cleaned = this.controller.updateInputText(field, this.nativeInputEl.value);
    if (this.nativeInputEl.value !== cleaned) {
      this.nativeInputEl.value = cleaned;
    }
  };

  private readonly onNativeInputKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      this.controller.submitActiveInput();
      this.closeNativeInputOverlay();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.closeNativeInputOverlay();
    }
  };

  private readonly onNativeInputBlur = (): void => {
    // Only hide the HTML overlay without clearing an active QuadUI button press
    if (this.activeQuadPointerId !== null) {
      this.controller.setActiveInputField(null);
      if (!this.nativeInputEl.classList.contains('hidden')) {
        this.nativeInputEl.classList.add('hidden');
      }
      return;
    }
    this.closeNativeInputOverlay();
  };

  private readonly onWindowResize = (): void => {
    this.renderer?.resize();
    this.input.refreshRect();
    this.quadUi.resize();
    this.syncNativeInputOverlay(this.lastLayers);
  };

  private readonly onNetworkOnline = (): void => {
    this.controller.onNetworkOnline();
  };

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    this.controller.setAppVisible(!document.hidden);
  };

  private readonly onGestureUnlock = (): void => {
    this.controller.notifyUserGesture();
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
      if (this.controller.getAppState().activeInputField) {
        this.closeNativeInputOverlay();
        return;
      }
      this.controller.handleGlobalKeyDown('Escape');
      return;
    }

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;
    this.controller.handleGlobalKeyDown(e.key);
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unsubscribeEffects?.();
    this.unsubscribeEffects = null;
    this.splash.dispose();

    this.quadUiCanvas.removeEventListener('pointerdown', this.handleQuadPointerDown);
    window.removeEventListener('pointermove', this.handleQuadPointerMove);
    window.removeEventListener('pointerup', this.handleQuadPointerUp, true);
    window.removeEventListener('pointercancel', this.handleQuadPointerCancel, true);
    this.quadUiCanvas.removeEventListener('wheel', this.handleQuadWheel);
    this.quadUiCanvas.removeEventListener('contextmenu', this.onContextMenu);

    this.nativeInputEl.removeEventListener('input', this.onNativeInput);
    this.nativeInputEl.removeEventListener('keydown', this.onNativeInputKeyDown);
    this.nativeInputEl.removeEventListener('blur', this.onNativeInputBlur);

    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('online', this.onNetworkOnline);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('click', this.onGestureUnlock);
    document.removeEventListener('touchend', this.onGestureUnlock);
    document.removeEventListener('keydown', this.onGestureUnlock);
    window.removeEventListener('pagehide', this.onPageUnload);
    window.removeEventListener('beforeunload', this.onPageUnload);
    window.removeEventListener('keydown', this.onGlobalKeyDown);

    this.input.dispose();
    this.quadUi.dispose();
    this.controller.dispose();
    this.renderer?.dispose();
  }
}
