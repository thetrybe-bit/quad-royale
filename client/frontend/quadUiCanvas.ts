import { ALL_CARD_IDS } from '../../shared/cards.js';
import { evaluateQuadUi, hitTestQuadUi } from '../../shared/ui/layoutSolver.js';
import type {
  QuadDrawOp,
  QuadHitRect,
  QuadLayoutResult,
  QuadNavTabDef,
  QuadRect,
  QuadScreenKey,
  QuadTokens,
  QuadUiBundle,
  QuadUiState
} from '../../shared/ui/schema.js';
import { createQuadUiBundle } from '../../shared/ui/screens.js';

export const QUAD_UI_FONT_FAMILY = '"ZCOOL KuaiLe", "PingFang SC", "Microsoft YaHei", sans-serif';
const PRESSABLE_KINDS = new Set<string>(['bevel_btn', 'card_tile', 'panel']);

export interface QuadUiInputRect {
  fieldKey: 'room_code' | 'server_addr';
  rect: QuadRect;
  value: string;
  placeholder: string;
  maxLen: number;
  focused: boolean;
}

export interface QuadUiLayerEval {
  screen: QuadScreenKey;
  layout: QuadLayoutResult;
}

interface TextLineCache {
  key: string;
  lines: string[];
  fontSize: number;
  bold: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const width = Math.max(0, w);
  const height = Math.max(0, h);
  if (width <= 0 || height <= 0) return;
  const rad = Math.max(0, Math.min(r, Math.min(width, height) * 0.5));
  ctx.beginPath();
  if (rad <= 0.01) {
    ctx.rect(x, y, width, height);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + width - rad, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + rad);
  ctx.lineTo(x + width, y + height - rad);
  ctx.quadraticCurveTo(x + width, y + height, x + width - rad, y + height);
  ctx.lineTo(x + rad, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  let r = 255;
  let g = 255;
  let b = 255;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (!Number.isFinite(r)) r = 255;
  if (!Number.isFinite(g)) g = 255;
  if (!Number.isFinite(b)) b = 255;
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

function strProp(
  resolved: Record<string, string | number | boolean>,
  key: string,
  fallback = ''
): string {
  const v = resolved[key];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

function numProp(
  resolved: Record<string, string | number | boolean>,
  key: string,
  fallback: number
): number {
  const v = resolved[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function boolProp(
  resolved: Record<string, string | number | boolean>,
  key: string,
  fallback = false
): boolean {
  const v = resolved[key];
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v === 'true' || v === '1';
  return fallback;
}

function buildFont(fontSize: number, bold: boolean, family = QUAD_UI_FONT_FAMILY): string {
  const px = Math.max(7, Math.round(fontSize * 10) / 10);
  return `${bold ? '900' : '600'} ${px}px ${family}`;
}

/**
 * Pure Web Canvas 2D renderer for QuadUI V2 IR (16 primitives + 17 borderless/classic vector icons).
 * Zero networking, storage, Three.js, or DOM state ownership.
 */
export class QuadUiCanvasRenderer {
  public readonly bundle: QuadUiBundle = createQuadUiBundle();
  public readonly tokens: QuadTokens = this.bundle.tokens;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;

  private images = new Map<string, HTMLImageElement>();
  private diamondTileCanvas: HTMLCanvasElement | null = null;
  private diamondPattern: CanvasPattern | null = null;

  private readonly onCanvasContextLost = (): void => {
    this.resetCachedPatterns();
  };

  private readonly onCanvasContextRestored = (): void => {
    this.resetCachedPatterns();
  };

  private cardReadyFlashAt = new Map<string, number>();
  private lastCardFlashVal = new Map<string, number>();
  private crownSlamStartAt = new Map<string, number>();
  private lastCrownEarned = new Map<string, boolean>();
  private textLineCache = new Map<string, TextLineCache>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('QuadUI 2D context unavailable');
    this.ctx = ctx;
    this.canvas.addEventListener('contextlost', this.onCanvasContextLost);
    this.canvas.addEventListener('contextrestored', this.onCanvasContextRestored);
    this.preloadAssets();
    this.resize();
  }

  public dispose(): void {
    this.canvas.removeEventListener('contextlost', this.onCanvasContextLost);
    this.canvas.removeEventListener('contextrestored', this.onCanvasContextRestored);
    this.resetCachedPatterns();
  }

  private resetCachedPatterns(): void {
    this.diamondTileCanvas = null;
    this.diamondPattern = null;
  }

  public get designWidth(): number {
    return this.bundle.designWidth;
  }

  public get designHeight(): number {
    return this.bundle.designHeight;
  }

  public preloadAssets(): void {
    this.loadArt('arena_campus', '/art/arena-campus.png');
    for (const cardId of ALL_CARD_IDS) {
      this.loadArt(cardId, `/art/cards/${cardId}.png`);
    }
  }

  private loadArt(key: string, url: string): void {
    if (this.images.has(key)) return;
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    this.images.set(key, img);
  }

  private getArtImage(key: string): HTMLImageElement | null {
    if (!key) return null;
    let img = this.images.get(key);
    if (!img) {
      const url = key === 'arena_campus' ? '/art/arena-campus.png' : `/art/cards/${key}.png`;
      this.loadArt(key, url);
      img = this.images.get(key);
    }
    if (img && img.complete && img.naturalWidth > 0) return img;
    return null;
  }

  public resize(): void {
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
    this.dpr = dpr;
    const targetW = Math.round(this.bundle.designWidth * dpr);
    const targetH = Math.round(this.bundle.designHeight * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  public clientToDesign(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * this.bundle.designWidth,
      y: ((clientY - rect.top) / rect.height) * this.bundle.designHeight
    };
  }

  public designToClientRect(
    r: QuadRect
  ): { left: number; top: number; width: number; height: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const sx = rect.width / this.bundle.designWidth;
    const sy = rect.height / this.bundle.designHeight;
    return {
      left: rect.left + r.x * sx,
      top: rect.top + r.y * sy,
      width: r.w * sx,
      height: r.h * sy
    };
  }

  public evaluateLayers(screens: QuadScreenKey[], state: QuadUiState): QuadUiLayerEval[] {
    const out: QuadUiLayerEval[] = [];
    for (const screen of screens) {
      const root = this.bundle.screens[screen];
      if (!root) continue;
      const layout = evaluateQuadUi(
        root,
        this.bundle.designWidth,
        this.bundle.designHeight,
        state,
        this.tokens
      );
      out.push({ screen, layout });
    }
    return out;
  }

  public hitTestLayers(
    layers: readonly QuadUiLayerEval[],
    x: number,
    y: number
  ): { screen: QuadScreenKey; hit: QuadHitRect } | undefined {
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const hit = hitTestQuadUi(layer.layout, x, y);
      if (hit) {
        return { screen: layer.screen, hit };
      }
    }
    return undefined;
  }

  public findActiveInputs(layers: readonly QuadUiLayerEval[]): QuadUiInputRect[] {
    const out: QuadUiInputRect[] = [];
    for (const layer of layers) {
      for (const op of layer.layout.ops) {
        if (op.kind !== 'text_input') continue;
        const fieldKey = strProp(op.resolved, 'fieldKey', 'room_code') as
          | 'room_code'
          | 'server_addr';
        out.push({
          fieldKey,
          rect: op.rect,
          value: strProp(op.resolved, 'value', ''),
          placeholder: strProp(op.resolved, 'placeholder', ''),
          maxLen: Math.max(1, Math.round(numProp(op.resolved, 'maxLen', 16))),
          focused: boolProp(op.resolved, 'focused', false)
        });
      }
    }
    return out;
  }

  public clearEphemeralAnimations(): void {
    this.cardReadyFlashAt.clear();
    this.lastCardFlashVal.clear();
    this.crownSlamStartAt.clear();
    this.lastCrownEarned.clear();
  }

  public renderLayers(
    layers: readonly QuadUiLayerEval[],
    state: QuadUiState,
    timeSec: number,
    opts?: {
      dragSlot?: number | null;
      dragDesignPos?: { x: number; y: number } | null;
      dragCard?: { id: string; cost: number; rarity: 'common' | 'rare' | 'epic' | 'legendary' } | null;
    }
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.bundle.designWidth, this.bundle.designHeight);

    for (const layer of layers) {
      // Defer hero_overlap elixir_drop until after its sibling progress_bar so the crystal drop sits over the bar's left end
      const deferredHeroOrbs: QuadDrawOp[] = [];
      for (const op of layer.layout.ops) {
        if (op.kind === 'elixir_drop' && strProp(op.resolved, 'elixirStyle', '') === 'hero_overlap') {
          deferredHeroOrbs.push(op);
          continue;
        }
        this.drawOp(op, layer.screen, state, timeSec, opts?.dragSlot ?? null);
        if (op.kind === 'progress_bar' && deferredHeroOrbs.length > 0) {
          for (const orbOp of deferredHeroOrbs) {
            this.drawOp(orbOp, layer.screen, state, timeSec, opts?.dragSlot ?? null);
          }
          deferredHeroOrbs.length = 0;
        }
      }
      for (const orbOp of deferredHeroOrbs) {
        this.drawOp(orbOp, layer.screen, state, timeSec, opts?.dragSlot ?? null);
      }
      this.drawScrollIndicators(layer.layout, state);
      if (
        layer.screen === 'result_overlay' &&
        (state.flags?.myCrownBurst0 ||
          Number(state.numbers?.myCrowns ?? 0) > Number(state.numbers?.enemyCrowns ?? 0))
      ) {
        this.drawVictoryConfetti(timeSec);
      }
    }

    if (opts?.dragCard && opts.dragDesignPos) {
      this.drawFloatingDragCard(opts.dragCard, opts.dragDesignPos, timeSec);
    }
  }

  private drawScrollIndicators(layout: QuadLayoutResult, state: QuadUiState): void {
    for (const [scrollKey, contentH] of Object.entries(layout.scrollContentHeights)) {
      const viewportH = layout.scrollViewportHeights[scrollKey] ?? 0;
      if (contentH <= viewportH + 4 || viewportH <= 0) continue;
      let viewRect: QuadRect | undefined;
      for (const op of layout.ops) {
        if (op.clipRect && Math.abs(op.clipRect.h - viewportH) < 2) {
          viewRect = op.clipRect;
          break;
        }
      }
      if (!viewRect) continue;
      const offset = clamp(state.scrollOffsets?.[scrollKey] ?? 0, 0, contentH - viewportH);
      const fracH = clamp(viewportH / contentH, 0.16, 0.9);
      const thumbH = Math.max(24, (viewRect.h - 10) * fracH);
      const travel = Math.max(1, viewRect.h - 10 - thumbH);
      const progress = offset / Math.max(1, contentH - viewportH);
      const thumbX = viewRect.x + viewRect.w - 6;
      const thumbY = viewRect.y + 5 + travel * progress;

      const ctx = this.ctx;
      ctx.save();
      roundedRectPath(ctx, thumbX, thumbY, 3.5, thumbH, 2);
      ctx.fillStyle = 'rgba(147, 197, 253, 0.55)';
      ctx.fill();
      ctx.restore();
    }
  }

  private drawOp(
    op: QuadDrawOp,
    screen: QuadScreenKey,
    state: QuadUiState,
    timeSec: number,
    dragSlot: number | null
  ): void {
    const ctx = this.ctx;
    ctx.save();
    try {
      if (op.clipRect) {
        ctx.beginPath();
        ctx.rect(op.clipRect.x, op.clipRect.y, op.clipRect.w, op.clipRect.h);
        ctx.clip();
      }

      const isPressed = boolProp(op.resolved, 'pressed', false) && PRESSABLE_KINDS.has(op.kind);
      let drawRect = op.rect;
      if (isPressed && op.kind !== 'bevel_btn') {
        const pAnim = clamp(numProp(op.resolved, 'pressAnim', 1), 0, 1);
        const scale = 1 - 0.04 * pAnim;
        const cx = op.rect.x + op.rect.w * 0.5;
        const cy = op.rect.y + op.rect.h * 0.5;
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.translate(-cx, -cy);
        drawRect = { ...op.rect, y: op.rect.y + 1.5 * pAnim };
      }

      switch (op.kind) {
        case 'diamond_bg':
          this.drawDiamondBg(drawRect, timeSec);
          break;
        case 'panel':
          this.drawPanel(drawRect, op.resolved, timeSec, isPressed);
          break;
        case 'bevel_btn':
          this.drawBevelBtn(drawRect, op.resolved, timeSec, isPressed);
          break;
        case 'text':
          this.drawTextOp(drawRect, op.resolved);
          break;
        case 'image':
          this.drawImageOp(drawRect, op.resolved);
          break;
        case 'level_star':
          this.drawLevelStar(drawRect, op.resolved);
          break;
        case 'elixir_drop':
          this.drawElixirDrop(drawRect, op.resolved, timeSec);
          break;
        case 'crown':
          this.drawCrownOp(op.id, drawRect, op.resolved, timeSec);
          break;
        case 'swallow_ribbon':
          this.drawSwallowRibbon(drawRect, op.resolved);
          break;
        case 'velvet_cushion':
          this.drawVelvetCushion(drawRect, op.resolved);
          break;
        case 'progress_bar':
          this.drawProgressBar(drawRect, op.resolved, timeSec);
          break;
        case 'arena_pedestal':
          this.drawArenaPedestal(drawRect, op.resolved, timeSec, state);
          break;
        case 'nav_bar':
          this.drawNavBar(drawRect, op.resolved, op.tabs ?? [], timeSec, state);
          break;
        case 'card_tile': {
          const isDraggedSlot =
            screen === 'battle_hud' &&
            dragSlot !== null &&
            op.id.startsWith('card_tile_hand_') &&
            op.id.endsWith(`_${dragSlot}`);
          if (isDraggedSlot) {
            ctx.globalAlpha = 0.28;
          }
          this.drawCardTile(op.id, drawRect, op.resolved, timeSec);
          break;
        }
        case 'icon':
          this.drawIconOp(
            strProp(op.resolved, 'icon', 'swords'),
            drawRect.x + drawRect.w * 0.5,
            drawRect.y + drawRect.h * 0.5,
            numProp(op.resolved, 'iconSize', Math.min(drawRect.w, drawRect.h) * 0.85),
            strProp(op.resolved, 'iconColor', '#FFFFFF'),
            timeSec,
            false
          );
          break;
        case 'text_input':
          this.drawTextInput(drawRect, op.resolved, timeSec);
          break;
        default:
          break;
      }
    } finally {
      ctx.restore();
    }
  }

  // --------------------------------------------------------------------------
  // 1. diamond_bg: Classic 45-deg Royal Blue Checkerboard + Sunlight + Vignette
  // --------------------------------------------------------------------------
  private ensureDiamondPattern(): CanvasPattern | null {
    if (this.diamondPattern) return this.diamondPattern;
    const s = Math.max(20, this.tokens.diamondBg.tileSize);
    const tile = document.createElement('canvas');
    tile.width = s * 2;
    tile.height = s * 2;
    const tctx = tile.getContext('2d');
    if (!tctx) return null;

    tctx.fillStyle = this.tokens.diamondBg.tileDark;
    tctx.fillRect(0, 0, s * 2, s * 2);

    tctx.fillStyle = this.tokens.diamondBg.tileLight;
    const drawDiamond = (cx: number, cy: number): void => {
      tctx.beginPath();
      tctx.moveTo(cx, cy - s);
      tctx.lineTo(cx + s, cy);
      tctx.lineTo(cx, cy + s);
      tctx.lineTo(cx - s, cy);
      tctx.closePath();
      tctx.fill();
    };
    drawDiamond(s, 0);
    drawDiamond(s, s * 2);
    drawDiamond(0, s);
    drawDiamond(s * 2, s);

    tctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    tctx.lineWidth = 1;
    tctx.beginPath();
    tctx.moveTo(0, s);
    tctx.lineTo(s, 0);
    tctx.lineTo(s * 2, s);
    tctx.lineTo(s, s * 2);
    tctx.closePath();
    tctx.stroke();

    this.diamondTileCanvas = tile;
    this.diamondPattern = this.ctx.createPattern(tile, 'repeat');
    return this.diamondPattern;
  }

  private drawDiamondBg(r: QuadRect, timeSec: number): void {
    const ctx = this.ctx;
    const s = Math.max(20, this.tokens.diamondBg.tileSize);
    const driftY = (timeSec * 3.5) % (s * 2);
    ctx.fillStyle = this.tokens.diamondBg.tileDark;
    ctx.fillRect(r.x, r.y, r.w, r.h);

    let drewPattern = false;
    try {
      const pat = this.ensureDiamondPattern();
      if (pat) {
        ctx.save();
        ctx.translate(0, driftY);
        ctx.fillStyle = pat;
        ctx.fillRect(r.x, r.y - driftY, r.w, r.h + driftY + 4);
        ctx.restore();
        drewPattern = true;
      }
    } catch {
      this.resetCachedPatterns();
    }

    if (!drewPattern) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
      ctx.fillStyle = this.tokens.diamondBg.tileLight;
      const step = s * 2;
      for (let py = r.y - step + driftY; py <= r.y + r.h + step; py += step) {
        for (let px = r.x; px <= r.x + r.w + step; px += step) {
          ctx.beginPath();
          ctx.moveTo(px + s, py - s);
          ctx.lineTo(px + step, py);
          ctx.lineTo(px + s, py + s);
          ctx.lineTo(px, py);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    const glow = ctx.createRadialGradient(
      r.x + r.w * 0.5,
      r.y + r.h * 0.14,
      10,
      r.x + r.w * 0.5,
      r.y + r.h * 0.24,
      r.w * 0.78
    );
    glow.addColorStop(0, hexToRgba(this.tokens.diamondBg.topGlow, 0.54));
    glow.addColorStop(0.55, hexToRgba(this.tokens.diamondBg.topGlow, 0.17));
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(r.x, r.y, r.w, r.h);

    const vig = ctx.createRadialGradient(
      r.x + r.w * 0.5,
      r.y + r.h * 0.45,
      r.w * 0.32,
      r.x + r.w * 0.5,
      r.y + r.h * 0.48,
      Math.max(r.w, r.h) * 0.76
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.68, hexToRgba(this.tokens.diamondBg.vignette, 0.28));
    vig.addColorStop(1, hexToRgba(this.tokens.diamondBg.vignette, 0.8));
    ctx.fillStyle = vig;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }

  // --------------------------------------------------------------------------
  // 2. panel: Battle Trays + V2 Clash Slots (quest_card / chest_bay / clash_battle_dock / crownPattern)
  // --------------------------------------------------------------------------
  private drawPanel(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    _timeSec: number,
    isPressed: boolean
  ): void {
    const ctx = this.ctx;
    const themeName = resolved.theme
      ? (String(resolved.theme) as 'wood' | 'royal' | 'obsidian')
      : undefined;
    const variant = strProp(resolved, 'variant', '');
    const slotStyle = strProp(resolved, 'slotStyle', '');
    const dockStyle = strProp(resolved, 'dockStyle', '');
    const crownPattern = boolProp(resolved, 'crownPattern', false);
    const radius = numProp(resolved, 'radius', 12);
    const alpha = clamp(numProp(resolved, 'alpha', 1), 0, 1);

    ctx.save();
    ctx.globalAlpha *= alpha;

    // 2a. Battle Tray Theme (`battle_bottom_tray` / `next_card_well`)
    if (themeName && this.tokens.trays[themeName]) {
      const tray = this.tokens.trays[themeName];
      if (variant === 'tray_next') {
        roundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
        const bgGrad = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
        bgGrad.addColorStop(0, tray.slotWell);
        bgGrad.addColorStop(1, tray.nextBg);
        ctx.fillStyle = bgGrad;
        ctx.fill();
        ctx.strokeStyle = tray.stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
        roundedRectPath(
          ctx,
          r.x + 1.5,
          r.y + 1.5,
          Math.max(0, r.w - 3),
          Math.max(0, r.h - 3),
          Math.max(2, radius - 1.5)
        );
        ctx.strokeStyle = hexToRgba(tray.bevel, 0.38);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        return;
      }

      const grad = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      grad.addColorStop(0, tray.top);
      grad.addColorStop(1, tray.bot);
      ctx.fillStyle = grad;
      ctx.fillRect(r.x, r.y, r.w, r.h);

      if (themeName === 'wood' && tray.grainAlpha > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        for (let py = r.y + 6; py < r.y + r.h; py += 9) {
          ctx.fillStyle = py % 18 < 9 ? 'rgba(255, 224, 184, 0.075)' : 'rgba(20, 10, 4, 0.11)';
          ctx.fillRect(r.x, py, r.w, 1.5);
        }
        ctx.restore();
        roundedRectPath(ctx, r.x + 90, r.y + 5, Math.max(0, r.w - 98), 108, 10);
        ctx.fillStyle = 'rgba(30, 16, 8, 0.48)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(205, 160, 120, 0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (themeName === 'obsidian') {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let sx = r.x - r.h; sx < r.x + r.w + r.h; sx += 20) {
          ctx.moveTo(sx, r.y + r.h);
          ctx.lineTo(sx + r.h, r.y);
        }
        ctx.stroke();
        ctx.restore();
        roundedRectPath(ctx, r.x + 90, r.y + 5, Math.max(0, r.w - 98), 108, 10);
        ctx.fillStyle = 'rgba(8, 11, 18, 0.56)';
        ctx.fill();
        ctx.strokeStyle = hexToRgba(tray.bevel, 0.25);
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (themeName === 'royal') {
        roundedRectPath(ctx, r.x + 90, r.y + 5, Math.max(0, r.w - 98), 108, 10);
        ctx.fillStyle = 'rgba(10, 32, 78, 0.42)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(130, 200, 255, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.fillStyle = tray.bevel;
      ctx.fillRect(r.x, r.y, r.w, 3);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.fillRect(r.x, r.y + 3, r.w, 1.5);
      ctx.fillStyle = tray.stroke;
      ctx.fillRect(r.x, r.y + 4.5, r.w, 1.5);
      ctx.restore();
      return;
    }

    // 2b. Clash Battle Dock (`dockStyle === 'clash_battle_dock'`)
    if (dockStyle === 'clash_battle_dock') {
      const grad = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      grad.addColorStop(0, '#102444');
      grad.addColorStop(0.5, '#17345F');
      grad.addColorStop(1, '#09162D');
      ctx.fillStyle = grad;
      ctx.fillRect(r.x, r.y, r.w, r.h);

      // Inner recessed steel bay cradling the 3 buttons
      roundedRectPath(ctx, r.x + 8, r.y + 4, Math.max(0, r.w - 16), Math.max(0, r.h - 8), 14);
      ctx.fillStyle = 'rgba(6, 14, 30, 0.46)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(104, 174, 255, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Top & bottom brushed metallic molding seams
      ctx.fillStyle = '#3B6CB8';
      ctx.fillRect(r.x, r.y, r.w, 2);
      ctx.fillStyle = 'rgba(186, 226, 255, 0.45)';
      ctx.fillRect(r.x, r.y + 2, r.w, 1);
      ctx.fillStyle = '#071226';
      ctx.fillRect(r.x, r.y + r.h - 2, r.w, 2);

      // Subtle dock bay corner rivets
      for (const rx of [r.x + 14, r.x + r.w - 14]) {
        for (const ry of [r.y + 11, r.y + r.h - 11]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 2, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(147, 197, 253, 0.35)';
          ctx.fill();
        }
      }
      ctx.restore();
      return;
    }

    // 2c. Standard Beveled / V2 Quest Card / Chest Bay Panel
    const topHex = strProp(
      resolved,
      'topHex',
      slotStyle === 'quest_card' ? '#204A8C' : slotStyle === 'chest_bay' ? '#162E52' : '#1F2E44'
    );
    const botHex = strProp(
      resolved,
      'botHex',
      slotStyle === 'quest_card' ? '#122952' : slotStyle === 'chest_bay' ? '#0C1A30' : '#131D2D'
    );
    const strokeHex = strProp(resolved, 'strokeHex', '');
    const strokeW = numProp(resolved, 'strokeW', 1.5);
    const lipHex = strProp(resolved, 'lipHex', '');
    const lipH = numProp(resolved, 'lipH', 0);
    const gloss = numProp(resolved, 'gloss', slotStyle === 'quest_card' ? 0.16 : 0);
    const innerShadow = boolProp(resolved, 'innerShadow', slotStyle === 'chest_bay');
    const accentBarHex = strProp(resolved, 'accentBarHex', '');

    if (lipH > 0 && lipHex) {
      const effectiveLip = isPressed ? Math.max(1, lipH - 2) : lipH;
      roundedRectPath(ctx, r.x, r.y + effectiveLip, r.w, Math.max(0, r.h - effectiveLip * 0.3), radius);
      ctx.fillStyle = lipHex;
      ctx.fill();
      if (strokeHex && strokeW > 0) {
        ctx.strokeStyle = strokeHex;
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
    }

    const bodyH = lipH > 0 && lipHex ? Math.max(4, r.h - lipH) : r.h;
    roundedRectPath(ctx, r.x, r.y, r.w, bodyH, radius);
    const grad = ctx.createLinearGradient(0, r.y, 0, r.y + bodyH);
    grad.addColorStop(0, topHex);
    grad.addColorStop(1, botHex);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.save();
    ctx.clip();

    if (crownPattern) {
      ctx.save();
      ctx.fillStyle = 'rgba(147, 197, 253, 0.055)';
      for (let py = r.y + 18; py < r.y + bodyH + 16; py += 42) {
        const rowShift = Math.floor((py - r.y) / 42) % 2 === 0 ? 0 : 21;
        for (let px = r.x + 12 + rowShift; px < r.x + r.w + 12; px += 44) {
          ctx.beginPath();
          ctx.moveTo(px - 8, py + 5);
          ctx.lineTo(px + 8, py + 5);
          ctx.lineTo(px + 7, py - 3);
          ctx.lineTo(px + 3, py + 1);
          ctx.lineTo(px, py - 5);
          ctx.lineTo(px - 3, py + 1);
          ctx.lineTo(px - 7, py - 3);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    if (innerShadow) {
      const sh = ctx.createLinearGradient(0, r.y, 0, r.y + (slotStyle === 'chest_bay' ? 22 : 18));
      sh.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
      sh.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sh;
      ctx.fillRect(r.x, r.y, r.w, 22);
    }

    if (gloss > 0) {
      const gGrad = ctx.createLinearGradient(0, r.y, 0, r.y + bodyH * 0.44);
      gGrad.addColorStop(0, `rgba(255, 255, 255, ${clamp(gloss, 0, 0.6)})`);
      gGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = gGrad;
      ctx.fillRect(r.x, r.y, r.w, bodyH * 0.44);
    }

    if (accentBarHex) {
      ctx.fillStyle = accentBarHex;
      ctx.fillRect(r.x, r.y, r.w, 4);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillRect(r.x, r.y, r.w, 1.5);
    }

    // Chest bay clasp shadow & 4 corner rivets
    if (slotStyle === 'chest_bay') {
      const midX = r.x + r.w * 0.5;
      roundedRectPath(ctx, midX - 11, r.y + 2, 22, 6, 3);
      ctx.fillStyle = 'rgba(5, 10, 22, 0.72)';
      ctx.fill();
      ctx.fillStyle = hexToRgba(accentBarHex || '#60A5FA', 0.7);
      ctx.fillRect(midX - 6, r.y + 3.5, 12, 2.5);

      for (const [rx, ry] of [
        [r.x + 7, r.y + 10],
        [r.x + r.w - 7, r.y + 10],
        [r.x + 7, r.y + bodyH - 7],
        [r.x + r.w - 7, r.y + bodyH - 7]
      ]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 2.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(130, 178, 240, 0.45)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(rx, ry + 0.5, 1.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6, 12, 26, 0.75)';
        ctx.fill();
      }
    } else if (slotStyle === 'quest_card') {
      roundedRectPath(
        ctx,
        r.x + 2,
        r.y + 4,
        Math.max(0, r.w - 4),
        Math.max(0, bodyH - 6),
        Math.max(2, radius - 2)
      );
      ctx.strokeStyle = 'rgba(191, 224, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();

    if (strokeHex && strokeW > 0) {
      roundedRectPath(ctx, r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, bodyH - 1), radius);
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = strokeW;
      ctx.stroke();
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 3. bevel_btn: Supercell Sunset Gold / Glossy Bevel Buttons (Borderless Bright Icons)
  // --------------------------------------------------------------------------
  private drawBevelBtn(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number,
    isPressed: boolean
  ): void {
    const ctx = this.ctx;
    const variantRaw = strProp(resolved, 'variant', 'gold') as keyof QuadTokens['buttons'];
    const token = this.tokens.buttons[variantRaw] ?? this.tokens.buttons.gold;
    const radius = numProp(resolved, 'radius', 12);
    const lipH = Math.max(0, numProp(resolved, 'lipH', 4));
    const pAnim = isPressed ? clamp(numProp(resolved, 'pressAnim', 1), 0, 1) : 0;
    const scale = 1 - 0.04 * pAnim;
    const pressOffset = lipH * 0.72 * pAnim;

    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.5;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);

    const bodyH = Math.max(8, r.h - lipH);
    const bodyY = r.y + pressOffset;
    const fullLipY = r.y + lipH;

    if (lipH > 0) {
      roundedRectPath(ctx, r.x, fullLipY, r.w, bodyH, radius);
      ctx.fillStyle = token.lip;
      ctx.fill();
      ctx.strokeStyle = token.stroke;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    roundedRectPath(ctx, r.x, bodyY, r.w, bodyH, radius);
    const faceGrad = ctx.createLinearGradient(0, bodyY, 0, bodyY + bodyH);
    faceGrad.addColorStop(0, token.top);
    faceGrad.addColorStop(1, token.bot);
    ctx.fillStyle = faceGrad;
    ctx.fill();

    ctx.save();
    ctx.clip();
    const glossAlpha = clamp(numProp(resolved, 'gloss', token.gloss), 0, 0.85);
    roundedRectPath(
      ctx,
      r.x + 3,
      bodyY + 2,
      Math.max(0, r.w - 6),
      bodyH * 0.48,
      Math.max(3, radius - 3)
    );
    const gGrad = ctx.createLinearGradient(0, bodyY + 2, 0, bodyY + 2 + bodyH * 0.48);
    gGrad.addColorStop(0, `rgba(255, 255, 255, ${glossAlpha})`);
    gGrad.addColorStop(1, `rgba(255, 255, 255, ${(glossAlpha * 0.14).toFixed(3)})`);
    ctx.fillStyle = gGrad;
    ctx.fill();

    if (variantRaw === 'gold' && r.w >= 120) {
      const cycle = (timeSec % 4.2) / 4.2;
      if (cycle < 0.28) {
        const t = cycle / 0.28;
        const sx = lerp(r.x - r.w * 0.4, r.x + r.w * 1.25, t);
        const sheen = ctx.createLinearGradient(sx, bodyY, sx + 48, bodyY + bodyH);
        sheen.addColorStop(0, 'rgba(255,255,255,0)');
        sheen.addColorStop(0.5, 'rgba(255,255,255,0.42)');
        sheen.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(r.x, bodyY, r.w, bodyH);
      }
    }
    ctx.restore();

    roundedRectPath(ctx, r.x, bodyY, r.w, bodyH, radius);
    ctx.strokeStyle = token.stroke;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    roundedRectPath(
      ctx,
      r.x + 2,
      bodyY + 2,
      Math.max(0, r.w - 4),
      Math.max(0, bodyH - 4),
      Math.max(2, radius - 2)
    );
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const iconName = strProp(resolved, 'icon', '');
    const iconSize = numProp(resolved, 'iconSize', 16);
    const label = strProp(resolved, 'label', '');
    const subLabel = strProp(resolved, 'subLabel', '');
    const fontSize = numProp(resolved, 'fontSize', 15);
    const hasVerticalStack = Boolean(iconName && label && r.h >= 60 && r.w < 140 && subLabel);

    if (hasVerticalStack) {
      const iconY = bodyY + 18;
      this.drawIconOp(iconName, r.x + r.w * 0.5, iconY, iconSize, '#FFFFFF', timeSec, true);
      this.drawStrokedText(
        ctx,
        label,
        r.x + r.w * 0.5,
        bodyY + 41,
        fontSize,
        true,
        '#FFFFFF',
        token.stroke,
        2.6,
        1.5,
        'center',
        r.w - 10
      );
      this.drawStrokedText(
        ctx,
        subLabel,
        r.x + r.w * 0.5,
        bodyY + 58,
        Math.max(9.5, fontSize - 3.5),
        true,
        '#E0F2FE',
        token.stroke,
        1.8,
        1,
        'center',
        r.w - 8
      );
    } else if (iconName && label) {
      const hasSub = Boolean(subLabel);
      const textMainY = hasSub ? bodyY + bodyH * 0.38 : bodyY + bodyH * 0.51;
      ctx.font = buildFont(fontSize, true);
      const maxTextW = Math.max(20, r.w - iconSize - 22);
      const measuredW = Math.min(maxTextW, ctx.measureText(label).width);
      const gap = 7;
      const totalW = iconSize + gap + measuredW;
      const startX = r.x + (r.w - totalW) * 0.5;
      const icoCx = startX + iconSize * 0.5;
      this.drawIconOp(iconName, icoCx, textMainY, iconSize, '#FFFFFF', timeSec, true);

      const textCenterX = startX + iconSize + gap + measuredW * 0.5;
      this.drawStrokedText(
        ctx,
        label,
        textCenterX,
        textMainY,
        fontSize,
        true,
        token.text,
        token.stroke,
        Math.max(2.6, fontSize * 0.18),
        2,
        'center',
        maxTextW
      );
      if (hasSub) {
        this.drawStrokedText(
          ctx,
          subLabel,
          r.x + r.w * 0.5,
          bodyY + bodyH * 0.76,
          11,
          true,
          '#FFF5CC',
          token.stroke,
          2,
          1.2,
          'center',
          r.w - 16
        );
      }
    } else if (iconName) {
      this.drawIconOp(iconName, r.x + r.w * 0.5, bodyY + bodyH * 0.5, iconSize, '#FFFFFF', timeSec, true);
    } else if (label) {
      const hasSub = Boolean(subLabel);
      const titleY = hasSub ? bodyY + bodyH * 0.39 : bodyY + bodyH * 0.51;
      this.drawStrokedText(
        ctx,
        label,
        r.x + r.w * 0.5,
        titleY,
        fontSize,
        true,
        token.text,
        token.stroke,
        Math.max(2.6, fontSize * 0.18),
        2,
        'center',
        r.w - 12
      );
      if (hasSub) {
        this.drawStrokedText(
          ctx,
          subLabel,
          r.x + r.w * 0.5,
          bodyY + bodyH * 0.75,
          Math.max(10.5, fontSize * 0.45),
          true,
          '#FFF5CC',
          token.stroke,
          2,
          1.2,
          'center',
          r.w - 14
        );
      }
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 4. text: Stroked / Drop-Shadowed Typography with shrinkToFit & Multi-Line
  // --------------------------------------------------------------------------
  private drawStrokedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    fontSize: number,
    bold: boolean,
    colorHex: string,
    strokeHex: string,
    strokeW: number,
    shadowDy: number,
    align: CanvasTextAlign,
    maxW: number
  ): void {
    if (!text) return;
    let effectiveSize = fontSize;
    ctx.font = buildFont(effectiveSize, bold);
    const w = ctx.measureText(text).width;
    if (maxW > 8 && w > maxW) {
      effectiveSize = Math.max(8, effectiveSize * (maxW / w));
      ctx.font = buildFont(effectiveSize, bold);
    }
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    if (shadowDy > 0) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillText(text, x, y + shadowDy);
    }
    if (strokeHex && strokeW > 0) {
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = strokeW * 1.35;
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = colorHex;
    ctx.fillText(text, x, y);
  }

  private wrapTextLines(text: string, fontSize: number, bold: boolean, maxWidth: number): string[] {
    const cacheKey = `${text}|${fontSize}|${bold ? 1 : 0}|${Math.round(maxWidth)}`;
    const cached = this.textLineCache.get(cacheKey);
    if (cached && cached.key === cacheKey) return cached.lines;

    const ctx = this.ctx;
    ctx.font = buildFont(fontSize, bold);
    const lines: string[] = [];
    for (const para of text.split('\n')) {
      if (!para) {
        lines.push('');
        continue;
      }
      let cur = '';
      for (const ch of para) {
        const next = cur + ch;
        if (cur && ctx.measureText(next).width > maxWidth) {
          lines.push(cur);
          cur = ch;
        } else {
          cur = next;
        }
      }
      if (cur) lines.push(cur);
    }
    if (this.textLineCache.size > 400) this.textLineCache.clear();
    this.textLineCache.set(cacheKey, { key: cacheKey, lines, fontSize, bold });
    return lines;
  }

  private drawTextOp(r: QuadRect, resolved: Record<string, string | number | boolean>): void {
    const text = strProp(resolved, 'text', '');
    if (!text) return;
    const ctx = this.ctx;
    const fontSize = numProp(resolved, 'fontSize', 14);
    const colorHex = strProp(resolved, 'colorHex', '#FFFFFF');
    const strokeHex = strProp(resolved, 'strokeHex', '');
    const strokeW = numProp(resolved, 'strokeW', strokeHex ? 2 : 0);
    const shadowDy = numProp(resolved, 'shadowDy', strokeHex ? 1.5 : 0);
    const bold = boolProp(resolved, 'bold', false);
    const shrinkToFit = boolProp(resolved, 'shrinkToFit', false);
    const align = (strProp(resolved, 'textAlign', 'center') as CanvasTextAlign) || 'center';

    let drawX = r.x + r.w * 0.5;
    if (align === 'left') drawX = r.x;
    else if (align === 'right') drawX = r.x + r.w;

    ctx.font = buildFont(fontSize, bold);
    const singleW = ctx.measureText(text).width;
    const needsWrap = !shrinkToFit && singleW > r.w && r.h >= fontSize * 2.15 && r.w > 24;

    if (!needsWrap) {
      this.drawStrokedText(
        ctx,
        text,
        drawX,
        r.y + r.h * 0.5,
        fontSize,
        bold,
        colorHex,
        strokeHex,
        strokeW,
        shadowDy,
        align,
        r.w
      );
      return;
    }

    const lines = this.wrapTextLines(text, fontSize, bold, Math.max(20, r.w));
    const lineH = fontSize * 1.28;
    const maxLines = Math.max(1, Math.floor(r.h / lineH));
    const shown = lines.slice(0, maxLines);
    const totalH = shown.length * lineH;
    const startY = r.y + (r.h - totalH) * 0.5 + lineH * 0.5;
    for (let i = 0; i < shown.length; i++) {
      this.drawStrokedText(
        ctx,
        shown[i],
        drawX,
        startY + i * lineH,
        fontSize,
        bold,
        colorHex,
        strokeHex,
        strokeW,
        shadowDy,
        align,
        r.w
      );
    }
  }

  // --------------------------------------------------------------------------
  // 5. image: Preloaded Art with Cover/Contain Clip
  // --------------------------------------------------------------------------
  private drawImageOp(r: QuadRect, resolved: Record<string, string | number | boolean>): void {
    const artKey = strProp(resolved, 'artKey', '');
    const fit = strProp(resolved, 'fit', 'cover');
    const radius = numProp(resolved, 'radius', 0);
    const img = this.getArtImage(artKey);

    const ctx = this.ctx;
    ctx.save();
    if (radius > 0) {
      roundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
      ctx.clip();
    }
    if (!img) {
      ctx.fillStyle = '#183259';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
      return;
    }
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const scale = fit === 'contain' ? Math.min(r.w / iw, r.h / ih) : Math.max(r.w / iw, r.h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, r.x + (r.w - dw) * 0.5, r.y + (r.h - dh) * 0.5, dw, dh);
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 6. level_star: Royal Blue 8-Point Star XP Level Crest
  // --------------------------------------------------------------------------
  private drawLevelStar(r: QuadRect, resolved: Record<string, string | number | boolean>): void {
    const ctx = this.ctx;
    const value = strProp(resolved, 'value', '1');
    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.5;
    const outerR = Math.min(r.w, r.h) * 0.48;
    const innerR = outerR * 0.72;
    const points = 8;

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const ang = (i * Math.PI) / points - Math.PI * 0.5;
      const rad = i % 2 === 0 ? outerR : innerR;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, cy - outerR, 0, cy + outerR);
    grad.addColorStop(0, '#72D8FF');
    grad.addColorStop(0.5, '#2987ED');
    grad.addColorStop(1, '#12469D');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#091F4A';
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const ang = (i * Math.PI) / points - Math.PI * 0.5;
      const rad = (i % 2 === 0 ? outerR : innerR) * 0.78;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(215, 245, 255, 0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();

    this.drawStrokedText(
      ctx,
      value,
      cx,
      cy + 0.5,
      Math.max(10.5, outerR * 0.8),
      true,
      '#FFFFFF',
      '#081E47',
      2.4,
      1.2,
      'center',
      outerR * 1.4
    );
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 7. elixir_drop: Glossy Magenta Teardrop (supports hero_overlap bar cap)
  // --------------------------------------------------------------------------
  private drawElixirDrop(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number
  ): void {
    const ctx = this.ctx;
    const val = strProp(resolved, 'value', '');
    const pulse = boolProp(resolved, 'pulse', false);
    const goldGlow = boolProp(resolved, 'goldGlow', false);
    const showMax = strProp(resolved, 'showMax', '');
    const heroOverlap = strProp(resolved, 'elixirStyle', '') === 'hero_overlap';

    const cx = r.x + r.w * 0.5 + (heroOverlap ? 6 : 0);
    const cy = r.y + r.h * 0.46;
    const pulseScale = pulse ? 1 + 0.07 * (0.5 + 0.5 * Math.sin(timeSec * 6.2)) : 1;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulseScale, pulseScale);

    const dropW = Math.min(r.w, r.h) * (heroOverlap ? 0.86 : 0.82);
    const dropH = dropW * 1.15;

    if (heroOverlap) {
      ctx.save();
      ctx.shadowColor = 'rgba(10, 4, 22, 0.72)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;
      this.traceTeardropPath(ctx, 0, 0, dropW, dropH);
      ctx.fillStyle = '#3D055E';
      ctx.fill();
      ctx.restore();
    }

    if (goldGlow || pulse) {
      ctx.save();
      ctx.shadowColor = goldGlow ? 'rgba(250, 204, 21, 0.85)' : 'rgba(236, 58, 232, 0.75)';
      ctx.shadowBlur = 12;
      this.traceTeardropPath(ctx, 0, 0, dropW, dropH);
      ctx.fillStyle = 'rgba(255, 136, 247, 0.35)';
      ctx.fill();
      ctx.restore();
    }

    this.traceTeardropPath(ctx, 0, 0, dropW, dropH);
    const grad = ctx.createLinearGradient(0, -dropH * 0.5, 0, dropH * 0.5);
    grad.addColorStop(0, this.tokens.elixir.fillTop);
    grad.addColorStop(0.5, this.tokens.elixir.fillMid);
    grad.addColorStop(1, this.tokens.elixir.fillBot);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = goldGlow ? this.tokens.elixir.goldRim : '#3D055E';
    ctx.lineWidth = goldGlow ? 2.5 : 2.1;
    ctx.stroke();

    // Crystal facet sheen
    ctx.beginPath();
    ctx.ellipse(-dropW * 0.16, -dropH * 0.02, dropW * 0.09, dropH * 0.18, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
    ctx.fill();

    if (val) {
      this.drawStrokedText(
        ctx,
        val,
        0,
        dropH * 0.12,
        Math.max(10, dropW * 0.54),
        true,
        '#FFFFFF',
        '#3D055E',
        2.7,
        1.2,
        'center',
        dropW * 0.92
      );
    }

    ctx.restore();

    if (showMax) {
      this.drawStrokedText(
        ctx,
        showMax,
        cx,
        r.y + r.h + 1,
        8,
        true,
        '#F5D0FE',
        '#1F082E',
        1.6,
        0,
        'center',
        54
      );
    }
  }

  private traceTeardropPath(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    h: number
  ): void {
    const topY = cy - h * 0.52;
    const rx = w * 0.48;
    const bellyY = cy + h * 0.14;
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.bezierCurveTo(cx + rx * 0.55, cy - h * 0.12, cx + rx, bellyY - h * 0.16, cx + rx, bellyY);
    ctx.arc(cx, bellyY, rx, 0, Math.PI, false);
    ctx.bezierCurveTo(cx - rx, bellyY - h * 0.16, cx - rx * 0.55, cy - h * 0.12, cx, topY);
    ctx.closePath();
  }

  // --------------------------------------------------------------------------
  // 8. crown: Victory / Midfield Royal Gold Crown (earned / teamBand / starburst)
  // --------------------------------------------------------------------------
  private drawCrownOp(
    opId: string,
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number
  ): void {
    const earned = boolProp(resolved, 'earned', true);
    const starburst = boolProp(resolved, 'starburst', false);
    const teamBand = strProp(resolved, 'teamBand', 'none');

    const prevEarned = this.lastCrownEarned.get(opId);
    if (earned && prevEarned === false) {
      this.crownSlamStartAt.set(opId, timeSec);
    }
    this.lastCrownEarned.set(opId, earned);
    if (!earned) return;

    const ctx = this.ctx;
    const slamStart = this.crownSlamStartAt.get(opId);
    let slamScale = 1;
    let slamAlpha = 1;
    if (slamStart !== undefined) {
      const dt = timeSec - slamStart;
      if (dt < 0.42) {
        const p = clamp(dt / 0.42, 0, 1);
        slamScale = lerp(2.15, 1, easeOutBack(p));
        slamAlpha = clamp(p * 2.5, 0, 1);
      } else {
        this.crownSlamStartAt.delete(opId);
      }
    }

    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.5;

    ctx.save();
    ctx.globalAlpha *= slamAlpha;
    ctx.translate(cx, cy);
    ctx.scale(slamScale, slamScale);

    const w = Math.min(r.w, r.h * 1.25) * 0.88;
    const h = w * 0.74;

    if (starburst) {
      ctx.save();
      ctx.rotate(timeSec * 0.45);
      const rays = 10;
      for (let i = 0; i < rays; i++) {
        ctx.rotate((Math.PI * 2) / rays);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-4, -w * 0.72);
        ctx.lineTo(4, -w * 0.72);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 224, 96, 0.28)';
        ctx.fill();
      }
      ctx.restore();
    }

    const topY = -h * 0.48;
    const midY = -h * 0.08;
    const baseTop = h * 0.14;
    const baseBot = h * 0.46;

    // 3D contact shadow beneath crown band
    ctx.beginPath();
    ctx.ellipse(0, baseBot + 2.5, w * 0.44, h * 0.12, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.fill();

    // Recessed concave dark-gold interior rim behind spikes (creates thick hollow vessel depth)
    ctx.beginPath();
    ctx.ellipse(0, midY * 0.55 + baseTop * 0.45, w * 0.37, h * 0.24, 0, Math.PI, Math.PI * 2);
    ctx.lineTo(w * 0.37, baseTop);
    ctx.lineTo(-w * 0.37, baseTop);
    ctx.closePath();
    const innerGrad = ctx.createLinearGradient(0, topY * 0.5, 0, baseTop);
    innerGrad.addColorStop(0, '#4E2402');
    innerGrad.addColorStop(1, '#854608');
    ctx.fillStyle = innerGrad;
    ctx.fill();
    ctx.strokeStyle = '#3B1900';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Front 3D sculpted prongs with cylindrical horizontal+vertical specular gold sheen
    ctx.beginPath();
    ctx.moveTo(-w * 0.42, baseTop);
    ctx.lineTo(-w * 0.48, topY + h * 0.18);
    ctx.lineTo(-w * 0.22, midY);
    ctx.lineTo(0, topY);
    ctx.lineTo(w * 0.22, midY);
    ctx.lineTo(w * 0.48, topY + h * 0.18);
    ctx.lineTo(w * 0.42, baseTop);
    ctx.closePath();

    const goldGrad = ctx.createLinearGradient(-w * 0.46, topY, w * 0.46, baseTop);
    goldGrad.addColorStop(0, '#D47F04');
    goldGrad.addColorStop(0.28, '#FFE770');
    goldGrad.addColorStop(0.5, '#FFF8BA');
    goldGrad.addColorStop(0.75, '#FFC125');
    goldGrad.addColorStop(1, '#9E5302');
    ctx.fillStyle = goldGrad;
    ctx.fill();
    ctx.strokeStyle = '#4A2000';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Inner bright metallic specular highlight along center prong
    ctx.beginPath();
    ctx.moveTo(-w * 0.11, midY * 0.45);
    ctx.lineTo(0, topY + 2.5);
    ctx.lineTo(w * 0.11, midY * 0.45);
    ctx.lineTo(0, baseTop - 1.5);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 230, 0.42)';
    ctx.fill();

    // Curved 3D extruded team collar base band
    const bandColorLeft = teamBand === 'red' ? '#9F1239' : teamBand === 'blue' ? '#1E3A8A' : '#A16207';
    const bandColorMid = teamBand === 'red' ? '#FF5E78' : teamBand === 'blue' ? '#60A5FA' : '#FDE047';
    const bandColorRight = teamBand === 'red' ? '#881337' : teamBand === 'blue' ? '#172554' : '#854D0E';
    roundedRectPath(ctx, -w * 0.44, baseTop, w * 0.88, baseBot - baseTop, 4);
    const bandGrad = ctx.createLinearGradient(-w * 0.44, 0, w * 0.44, 0);
    bandGrad.addColorStop(0, bandColorLeft);
    bandGrad.addColorStop(0.45, bandColorMid);
    bandGrad.addColorStop(1, bandColorRight);
    ctx.fillStyle = bandGrad;
    ctx.fill();
    ctx.strokeStyle = teamBand === 'red' ? '#4C0519' : teamBand === 'blue' ? '#082F49' : '#4A2000';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Rim gleam & bezel diamond jewel with facet sparkle
    roundedRectPath(ctx, -w * 0.39, baseTop + 1.5, w * 0.78, Math.max(2, (baseBot - baseTop) * 0.28), 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, baseTop + 2);
    ctx.lineTo(5, (baseTop + baseBot) * 0.5);
    ctx.lineTo(0, baseBot - 2);
    ctx.lineTo(-5, (baseTop + baseBot) * 0.5);
    ctx.closePath();
    ctx.fillStyle = teamBand === 'red' ? '#FDA4AF' : '#FEF08A';
    ctx.fill();
    ctx.strokeStyle = '#5E2B00';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-1.1, (baseTop + baseBot) * 0.5 - 1.1, 1.35, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    // Sculpted shaded 3D golden orb tips
    for (const [tx, ty] of [
      [-w * 0.48, topY + h * 0.18],
      [0, topY],
      [w * 0.48, topY + h * 0.18]
    ]) {
      const orbR = 3.4;
      const orbG = ctx.createRadialGradient(tx - 1.1, ty - 1.1, 0.4, tx, ty, orbR);
      orbG.addColorStop(0, '#FFFFFF');
      orbG.addColorStop(0.55, '#FFE875');
      orbG.addColorStop(1, '#B86902');
      ctx.beginPath();
      ctx.arc(tx, ty, orbR, 0, Math.PI * 2);
      ctx.fillStyle = orbG;
      ctx.fill();
      ctx.strokeStyle = '#4A2000';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawVictoryConfetti(timeSec: number): void {
    const ctx = this.ctx;
    const dw = this.bundle.designWidth;
    const dh = this.bundle.designHeight;
    const colors = ['#FFD23F', '#38BDF8', '#FF5E78', '#34D399', '#A855F7', '#FDE047'];
    ctx.save();
    for (let i = 0; i < 28; i++) {
      const seed = i * 1.6180339;
      const spd = 48 + (i % 5) * 14;
      const swayFreq = 1.8 + (i % 4) * 0.55;
      const xBase = ((seed * 317.3) % (dw - 32)) + 16;
      const y = ((seed * 193.7 + timeSec * spd) % (dh + 40)) - 20;
      const x = xBase + Math.sin(timeSec * swayFreq + seed) * 18;
      const rot = timeSec * (2.2 + (i % 3)) + seed;
      const flip = Math.cos(timeSec * (3.1 + (i % 4)) + seed);
      const pw = 6 + (i % 3) * 2.5;
      const ph = 3.5 + (i % 2) * 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1, Math.max(0.28, Math.abs(flip)));
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(-pw * 0.5, -ph * 0.5, pw, ph);
      ctx.restore();
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 9. swallow_ribbon: Double Swallowtail Result Banner + Crest + Medal Delta
  // --------------------------------------------------------------------------
  private drawSwallowRibbon(r: QuadRect, resolved: Record<string, string | number | boolean>): void {
    const ctx = this.ctx;
    const team = strProp(resolved, 'team', 'blue') === 'red' ? 'red' : 'blue';
    const label = strProp(resolved, 'label', '');
    const subLabel = strProp(resolved, 'subLabel', '');
    const medalText = strProp(resolved, 'medalText', '');

    const isRed = team === 'red';
    const tailW = 22;
    const tailDrop = 7;
    const mainX = r.x + 12;
    const mainW = Math.max(40, r.w - 24);
    const mainH = r.h - 4;

    const tailGradTop = isRed ? '#9F103B' : '#144AA4';
    const tailGradBot = isRed ? '#680824' : '#0A2863';
    const bodyTop = isRed ? '#E6255F' : '#2E86F5';
    const bodyBot = isRed ? '#9E0E3B' : '#1246A6';
    const rimHex = isRed ? '#FF87A8' : '#85CEFF';
    const darkStroke = isRed ? '#4A0419' : '#082152';

    ctx.save();

    const ltGrad = ctx.createLinearGradient(0, r.y + tailDrop, 0, r.y + r.h);
    ltGrad.addColorStop(0, tailGradTop);
    ltGrad.addColorStop(1, tailGradBot);

    ctx.beginPath();
    ctx.moveTo(mainX + 6, r.y + tailDrop);
    ctx.lineTo(mainX - tailW, r.y + tailDrop);
    ctx.lineTo(mainX - tailW + 9, r.y + tailDrop + mainH * 0.46);
    ctx.lineTo(mainX - tailW, r.y + tailDrop + mainH * 0.92);
    ctx.lineTo(mainX + 6, r.y + tailDrop + mainH * 0.92);
    ctx.closePath();
    ctx.fillStyle = ltGrad;
    ctx.fill();
    ctx.strokeStyle = darkStroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    const rxEnd = mainX + mainW - 6;
    ctx.beginPath();
    ctx.moveTo(rxEnd, r.y + tailDrop);
    ctx.lineTo(rxEnd + tailW, r.y + tailDrop);
    ctx.lineTo(rxEnd + tailW - 9, r.y + tailDrop + mainH * 0.46);
    ctx.lineTo(rxEnd + tailW, r.y + tailDrop + mainH * 0.92);
    ctx.lineTo(rxEnd, r.y + tailDrop + mainH * 0.92);
    ctx.closePath();
    ctx.fillStyle = ltGrad;
    ctx.fill();
    ctx.strokeStyle = darkStroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    roundedRectPath(ctx, mainX, r.y, mainW, mainH, 10);
    const bGrad = ctx.createLinearGradient(0, r.y, 0, r.y + mainH);
    bGrad.addColorStop(0, bodyTop);
    bGrad.addColorStop(1, bodyBot);
    ctx.fillStyle = bGrad;
    ctx.fill();
    ctx.strokeStyle = rimHex;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    roundedRectPath(ctx, mainX + 3, r.y + 2, mainW - 6, mainH * 0.36, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fill();

    this.drawIconOp('shield', mainX + 26, r.y + mainH * 0.5, 26, isRed ? '#B91C3C' : '#1D4ED8', 0, false);

    const textLeft = mainX + 48;
    const textAvailW = medalText ? Math.max(80, mainW - 148) : Math.max(80, mainW - 64);
    this.drawStrokedText(
      ctx,
      label,
      textLeft,
      subLabel ? r.y + mainH * 0.38 : r.y + mainH * 0.5,
      17,
      true,
      '#FFFFFF',
      '#0E1626',
      2.8,
      1.8,
      'left',
      textAvailW
    );
    if (subLabel) {
      this.drawStrokedText(
        ctx,
        subLabel,
        textLeft,
        r.y + mainH * 0.72,
        11,
        true,
        '#F1F5F9',
        '#0E1626',
        1.8,
        1,
        'left',
        textAvailW
      );
    }

    if (medalText) {
      const capW = 86;
      const capH = 30;
      const capX = mainX + mainW - capW - 10;
      const capY = r.y + (mainH - capH) * 0.5;
      roundedRectPath(ctx, capX, capY, capW, capH, 9);
      ctx.fillStyle = 'rgba(7, 15, 34, 0.84)';
      ctx.fill();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      this.drawIconOp('trophy', capX + 16, capY + capH * 0.5, 16, '#FACC15', 0, true);
      this.drawStrokedText(
        ctx,
        medalText,
        capX + 54,
        capY + capH * 0.52,
        14.5,
        true,
        '#FFE24D',
        '#090E1B',
        2.2,
        1,
        'center',
        46
      );
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 10. velvet_cushion: Quilted Crimson / Royal Velvet Crown Pedestal Cushion
  // --------------------------------------------------------------------------
  private drawVelvetCushion(r: QuadRect, resolved: Record<string, string | number | boolean>): void {
    const ctx = this.ctx;
    const isRed = strProp(resolved, 'team', 'blue') === 'red';
    const hi = isRed ? '#FB4D7A' : '#4C98FA';
    const mid = isRed ? '#CE1B4B' : '#1E5EC2';
    const bot = isRed ? '#740928' : '#0E2D6D';
    const rim = isRed ? '#FF9EB8' : '#8AD0FF';
    const shadow = isRed ? '#420316' : '#07183F';

    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.52;
    const traceBulbousPillow = (dy: number): void => {
      const top = r.y + dy;
      const btm = r.y + r.h + dy;
      const left = r.x;
      const right = r.x + r.w;
      const cr = 10;
      ctx.beginPath();
      ctx.moveTo(left + cr, top + 2);
      ctx.quadraticCurveTo(cx, top - 4.5, right - cr, top + 2);
      ctx.quadraticCurveTo(right + 3.5, cy + dy, right - cr, btm - 2);
      ctx.quadraticCurveTo(cx, btm + 4, left + cr, btm - 2);
      ctx.quadraticCurveTo(left - 3.5, cy + dy, left + cr, top + 2);
      ctx.closePath();
    };

    ctx.save();
    // Deep extruded 3D velvet pillow under-wall
    traceBulbousPillow(4.5);
    ctx.fillStyle = shadow;
    ctx.fill();
    ctx.strokeStyle = '#050B18';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Main puffed pillow dome body with radial plush velvet sheen
    traceBulbousPillow(0);
    const velGrad = ctx.createRadialGradient(cx, r.y + r.h * 0.34, 4, cx, cy, r.w * 0.62);
    velGrad.addColorStop(0, hi);
    velGrad.addColorStop(0.55, mid);
    velGrad.addColorStop(1, bot);
    ctx.fillStyle = velGrad;
    ctx.fill();
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.7;
    ctx.stroke();

    // Inner quilted stitch border + X tufting creases converging on center dimple
    ctx.save();
    traceBulbousPillow(0);
    ctx.clip();

    ctx.strokeStyle = isRed ? 'rgba(255, 224, 234, 0.34)' : 'rgba(218, 244, 255, 0.34)';
    ctx.lineWidth = 1.05;
    ctx.setLineDash([3, 2.5]);
    ctx.beginPath();
    ctx.moveTo(r.x + 12, r.y + 8);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(r.x + r.w - 12, r.y + 8);
    ctx.moveTo(r.x + 14, r.y + r.h - 7);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(r.x + r.w - 14, r.y + r.h - 7);
    ctx.stroke();
    ctx.setLineDash([]);

    // Top-crown silk highlight crescent
    ctx.beginPath();
    ctx.ellipse(cx, r.y + r.h * 0.25, r.w * 0.34, r.h * 0.16, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fill();
    ctx.restore();

    // Plucked center button-tuft dimple + velvet button shadow
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 7.2, 3.6, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + 1.5, 4.2, 2.0, 0, 0, Math.PI * 2);
    ctx.fillStyle = isRed ? '#FB7185' : '#60A5FA';
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 11. progress_bar: XP / Quest / 10-Tick Saturated Magenta Elixir Bar
  // --------------------------------------------------------------------------
  private drawProgressBar(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number
  ): void {
    const ctx = this.ctx;
    const ratio = clamp(numProp(resolved, 'ratio', 0), 0, 1);
    const fillTopHex = strProp(resolved, 'fillTopHex', this.tokens.elixir.fillTop);
    const fillBotHex = strProp(resolved, 'fillBotHex', this.tokens.elixir.fillBot);
    const trackHex = strProp(resolved, 'trackHex', this.tokens.elixir.track);
    const strokeHex = strProp(resolved, 'strokeHex', '#15081F');
    const ticks = Math.max(0, Math.round(numProp(resolved, 'ticks', 0)));
    const shimmer = boolProp(resolved, 'shimmer', false);
    const goldBorder = boolProp(resolved, 'goldBorder', false);
    const labelText = strProp(resolved, 'centerText', strProp(resolved, 'text', ''));
    const heroOverlap = strProp(resolved, 'elixirStyle', '') === 'hero_overlap';

    const bx = heroOverlap ? r.x - 10 : r.x;
    const bw = heroOverlap ? r.w + 10 : r.w;
    const radius = Math.min(r.h * 0.5, 10);

    ctx.save();

    roundedRectPath(ctx, bx, r.y, bw, r.h, radius);
    ctx.fillStyle = trackHex;
    ctx.fill();

    if (ratio > 0.005) {
      ctx.save();
      roundedRectPath(
        ctx,
        bx + 1.5,
        r.y + 1.5,
        Math.max(0, bw - 3),
        Math.max(0, r.h - 3),
        Math.max(2, radius - 1.5)
      );
      ctx.clip();

      const fillW = (bw - 3) * ratio;
      const fGrad = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      fGrad.addColorStop(0, fillTopHex);
      fGrad.addColorStop(1, fillBotHex);
      ctx.fillStyle = fGrad;
      ctx.fillRect(bx + 1.5, r.y + 1.5, fillW, r.h - 3);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.fillRect(bx + 1.5, r.y + 2, fillW, Math.max(2, (r.h - 4) * 0.36));

      if (shimmer || ratio >= 0.999) {
        const sCycle = (timeSec * 0.62) % 1;
        const sx = lerp(bx - 40, bx + fillW + 20, sCycle);
        const sGrad = ctx.createLinearGradient(sx, r.y, sx + 38, r.y + r.h);
        sGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        sGrad.addColorStop(0.5, goldBorder ? 'rgba(255, 240, 160, 0.68)' : 'rgba(255, 255, 255, 0.5)');
        sGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = sGrad;
        ctx.fillRect(bx + 1.5, r.y + 1.5, fillW, r.h - 3);
      }
      ctx.restore();
    }

    if (ticks > 1) {
      const segW = (bw - 3) / ticks;
      for (let i = 1; i < ticks; i++) {
        const tx = bx + 1.5 + segW * i;
        ctx.fillStyle = 'rgba(12, 6, 22, 0.65)';
        ctx.fillRect(tx - 0.75, r.y + 2, 1.5, r.h - 4);
      }
    }

    roundedRectPath(ctx, bx + 0.5, r.y + 0.5, Math.max(0, bw - 1), Math.max(0, r.h - 1), radius);
    ctx.strokeStyle = goldBorder ? this.tokens.elixir.goldRim : strokeHex;
    ctx.lineWidth = goldBorder ? 2.1 : 1.8;
    ctx.stroke();

    if (labelText) {
      const pulseScale = labelText.includes('满') ? 1 + 0.05 * Math.sin(timeSec * 6) : 1;
      ctx.save();
      ctx.translate(r.x + r.w * 0.5, r.y + r.h * 0.52);
      ctx.scale(pulseScale, pulseScale);
      this.drawStrokedText(
        ctx,
        labelText,
        0,
        0,
        Math.max(9.5, Math.min(12.5, r.h * 0.58)),
        true,
        '#FFFFFF',
        '#140624',
        2.2,
        1,
        'center',
        r.w - 10
      );
      ctx.restore();
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 12. arena_pedestal: Suspended Floating 3D Arena + Stone/Gold Base (`bottom_classic`)
  // --------------------------------------------------------------------------
  private drawArenaPedestal(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number,
    state: QuadUiState
  ): void {
    const ctx = this.ctx;
    const hide2dArenaBox = Boolean(state.flags?.lobby3dActive);
    const artKey = strProp(resolved, 'artKey', 'arena_campus');
    const ribbonText = strProp(resolved, 'ribbonText', '一阶竞技场');
    const titleText = strProp(resolved, 'titleText', '摩登都市校园');
    const subText = strProp(resolved, 'subText', '');
    const haloHex = strProp(resolved, 'haloHex', '#52B4FF');
    const ribbonStyle = strProp(resolved, 'ribbonStyle', 'bottom_classic');

    const img = hide2dArenaBox ? null : this.getArtImage(artKey);
    const subReserve = subText ? 20 : 4;
    const islandH = Math.max(88, r.h - 30 - subReserve);
    const cx = r.x + r.w * 0.5;
    const hoverDy = Math.sin(timeSec * 1.8) * (hide2dArenaBox ? 0 : 2.2);

    ctx.save();

    if (hide2dArenaBox) {
      // Live 3D WebGL arena is visible right behind: draw ONLY a soft floor spotlight & slim curved gold rim under the 3D island!
      const shelfY = r.y + islandH + 4;
      const spot = ctx.createRadialGradient(cx, shelfY, 18, cx, shelfY, r.w * 0.56);
      spot.addColorStop(0, hexToRgba(haloHex, 0.28));
      spot.addColorStop(0.65, hexToRgba(haloHex, 0.08));
      spot.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.ellipse(cx, shelfY, r.w * 0.54, 24, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(cx, shelfY + 6, r.w * 0.38, 7, 0, 0.12, Math.PI - 0.12);
      ctx.strokeStyle = 'rgba(255, 226, 128, 0.65)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
    } else {
      // 2D fallback (used only if WebGL context is unavailable or failed)
      const halo = ctx.createRadialGradient(
        cx,
        r.y + islandH * 0.45,
        r.w * 0.14,
        cx,
        r.y + islandH * 0.48,
        r.w * 0.66
      );
      halo.addColorStop(0, hexToRgba(haloHex, 0.56));
      halo.addColorStop(0.55, hexToRgba(haloHex, 0.2));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(r.x - 28, r.y - 20, r.w + 56, islandH + 56);

      ctx.beginPath();
      ctx.ellipse(cx, r.y + islandH + 22, r.w * 0.44, 11, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(5, 14, 36, 0.52)';
      ctx.fill();

      const plinthTopY = r.y + islandH - 14 + hoverDy;
      const plinthBotY = r.y + islandH + 12 + hoverDy;
      const plinthTopW = r.w * 0.84;
      const plinthBotW = r.w * 0.92;

      ctx.beginPath();
      ctx.moveTo(cx - plinthTopW * 0.5, plinthTopY);
      ctx.lineTo(cx + plinthTopW * 0.5, plinthTopY);
      ctx.lineTo(cx + plinthBotW * 0.5, plinthBotY);
      ctx.lineTo(cx + plinthBotW * 0.44, plinthBotY + 9);
      ctx.lineTo(cx - plinthBotW * 0.44, plinthBotY + 9);
      ctx.lineTo(cx - plinthBotW * 0.5, plinthBotY);
      ctx.closePath();

      const plinthGrad = ctx.createLinearGradient(0, plinthTopY, 0, plinthBotY + 9);
      plinthGrad.addColorStop(0, '#5A79A6');
      plinthGrad.addColorStop(0.45, '#344C73');
      plinthGrad.addColorStop(1, '#1A2945');
      ctx.fillStyle = plinthGrad;
      ctx.fill();
      ctx.strokeStyle = '#E6B94D';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx - plinthBotW * 0.46, plinthBotY);
      ctx.lineTo(cx + plinthBotW * 0.46, plinthBotY);
      ctx.strokeStyle = 'rgba(255, 232, 130, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const cut = 22;
      const ix = r.x + 8;
      const iw = Math.max(40, r.w - 16);
      const iy = r.y + hoverDy;
      const ih = islandH;

      const traceOctagonIsland = (pad = 0): void => {
        const px = ix - pad;
        const py = iy - pad;
        const pw = iw + pad * 2;
        const ph = ih + pad * 2;
        const c = cut + pad * 0.4;
        ctx.beginPath();
        ctx.moveTo(px + c, py);
        ctx.lineTo(px + pw - c, py);
        ctx.lineTo(px + pw, py + c * 0.72);
        ctx.lineTo(px + pw, py + ph - c * 0.65);
        ctx.lineTo(px + pw - c * 0.85, py + ph);
        ctx.lineTo(px + c * 0.85, py + ph);
        ctx.lineTo(px, py + ph - c * 0.65);
        ctx.lineTo(px, py + c * 0.72);
        ctx.closePath();
      };

      ctx.save();
      traceOctagonIsland(0);
      ctx.clip();

      if (img) {
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        const scale = Math.max(iw / nw, ih / nh);
        const dw = nw * scale;
        const dh = nh * scale;
        ctx.drawImage(img, ix + (iw - dw) * 0.5, iy + (ih - dh) * 0.38, dw, dh);
      } else {
        const fGrad = ctx.createLinearGradient(0, iy, 0, iy + ih);
        fGrad.addColorStop(0, '#3D8AF0');
        fGrad.addColorStop(1, '#184488');
        ctx.fillStyle = fGrad;
        ctx.fillRect(ix, iy, iw, ih);
      }

      const shineAlpha = 0.18 + 0.06 * Math.sin(timeSec * 2.1);
      const topLight = ctx.createLinearGradient(0, iy, 0, iy + 28);
      topLight.addColorStop(0, `rgba(210, 240, 255, ${shineAlpha})`);
      topLight.addColorStop(1, 'rgba(210, 240, 255, 0)');
      ctx.fillStyle = topLight;
      ctx.fillRect(ix, iy, iw, 28);

      const baseMerge = ctx.createLinearGradient(0, iy + ih * 0.72, 0, iy + ih);
      baseMerge.addColorStop(0, 'rgba(20, 38, 72, 0)');
      baseMerge.addColorStop(1, 'rgba(18, 34, 66, 0.55)');
      ctx.fillStyle = baseMerge;
      ctx.fillRect(ix, iy + ih * 0.72, iw, ih * 0.28);
      ctx.restore();

      traceOctagonIsland(0);
      ctx.strokeStyle = 'rgba(255, 232, 138, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    const iy = r.y + hoverDy;
    const ih = islandH;

    // Ribbon plaque anchored at bottom pedestal (`bottom_classic`) or top (`top_floating`)
    const ribW = Math.min(r.w - 14, 272);
    const ribH = 36;
    const ribX = cx - ribW * 0.5;
    const ribY =
      ribbonStyle === 'top_floating' ? iy - ribH * 0.35 : iy + ih - ribH * 0.35;

    // Ribbon 3D golden bronze lip
    roundedRectPath(ctx, ribX, ribY + 3.5, ribW, ribH, 10);
    ctx.fillStyle = '#853D00';
    ctx.fill();
    ctx.strokeStyle = '#4A1C00';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    roundedRectPath(ctx, ribX, ribY, ribW, ribH, 10);
    const rGrad = ctx.createLinearGradient(0, ribY, 0, ribY + ribH);
    rGrad.addColorStop(0, '#FFE05C');
    rGrad.addColorStop(0.55, '#FFAE1E');
    rGrad.addColorStop(1, '#E07406');
    ctx.fillStyle = rGrad;
    ctx.fill();
    ctx.strokeStyle = '#6B2F00';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Inner bright top specular line
    roundedRectPath(ctx, ribX + 3, ribY + 2, ribW - 6, ribH * 0.38, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fill();

    // Tier pill
    const pillW = 70;
    const pillH = 22;
    const pillX = ribX + 8;
    const pillY = ribY + (ribH - pillH) * 0.5;
    roundedRectPath(ctx, pillX, pillY, pillW, pillH, 7);
    const pGrad = ctx.createLinearGradient(0, pillY, 0, pillY + pillH);
    pGrad.addColorStop(0, '#3C98F8');
    pGrad.addColorStop(1, '#1954B2');
    ctx.fillStyle = pGrad;
    ctx.fill();
    ctx.strokeStyle = '#0C2859';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    this.drawStrokedText(
      ctx,
      ribbonText,
      pillX + pillW * 0.5,
      pillY + pillH * 0.52,
      10.5,
      true,
      '#FFFFFF',
      '#092047',
      1.8,
      1,
      'center',
      pillW - 8
    );

    this.drawStrokedText(
      ctx,
      titleText,
      pillX + pillW + (ribW - pillW - 12) * 0.5,
      ribY + ribH * 0.52,
      17.5,
      true,
      '#FFFFFF',
      '#4A1C00',
      2.8,
      1.8,
      'center',
      ribW - pillW - 20
    );

    if (subText) {
      const subY = ribY + ribH + 14;
      this.drawStrokedText(
        ctx,
        subText,
        cx,
        subY,
        12,
        true,
        '#DBEAFE',
        '#091E45',
        2.2,
        1.2,
        'center',
        r.w + 20
      );
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 13. nav_bar: Brushed Steel Bar (#43556D -> #2D3A4C), 1.45x Active + 10px Pop
  // --------------------------------------------------------------------------
  private drawNavBar(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    tabs: QuadNavTabDef[],
    timeSec: number,
    _state: QuadUiState
  ): void {
    const ctx = this.ctx;
    const activeTab = strProp(resolved, 'activeTab', '');
    const nav = this.tokens.navBar;
    const n = tabs.length;
    if (n === 0) return;

    let activeIdx = tabs.findIndex((t) => t.id === activeTab || t.param === activeTab);
    if (activeIdx < 0) activeIdx = 0;

    let totalWeight = 0;
    for (let i = 0; i < n; i++) {
      totalWeight += i === activeIdx ? nav.activeRatio : 1;
    }

    ctx.save();

    const baseGrad = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
    baseGrad.addColorStop(0, nav.top);
    baseGrad.addColorStop(1, nav.bot);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(r.x, r.y, r.w, r.h);

    ctx.fillStyle = nav.rim;
    ctx.fillRect(r.x, r.y, r.w, 2.5);
    ctx.fillStyle = 'rgba(220, 238, 255, 0.35)';
    ctx.fillRect(r.x, r.y + 2.5, r.w, 1);

    const rects: Array<{ tab: QuadNavTabDef; idx: number; active: boolean; x: number; w: number }> = [];
    let cursorX = r.x;
    for (let i = 0; i < n; i++) {
      const active = i === activeIdx;
      const w = r.w * ((active ? nav.activeRatio : 1) / totalWeight);
      rects.push({ tab: tabs[i], idx: i, active, x: cursorX, w });
      cursorX += w;
    }

    for (let i = 0; i < rects.length; i++) {
      const tr = rects[i];
      if (i > 0) {
        ctx.fillStyle = nav.seam;
        ctx.fillRect(tr.x - 1, r.y + 3, 2, r.h - 3);
        ctx.fillStyle = 'rgba(180, 210, 245, 0.14)';
        ctx.fillRect(tr.x + 1, r.y + 3, 1, r.h - 3);
      }
      if (tr.active) continue;

      const icoCx = tr.x + tr.w * 0.5;
      const icoCy = r.y + r.h * 0.42;
      this.drawIconOp(tr.tab.icon, icoCx, icoCy, 25, '#DCE9FA', timeSec, true);
      this.drawStrokedText(
        ctx,
        tr.tab.label,
        icoCx,
        r.y + r.h * 0.77,
        12,
        true,
        '#C8DCF4',
        '#0A1322',
        2,
        1,
        'center',
        tr.w - 8
      );
    }

    const act = rects[activeIdx];
    const popY = r.y - nav.activePop;
    const popH = r.h + nav.activePop;

    ctx.fillStyle = 'rgba(5, 16, 38, 0.46)';
    ctx.fillRect(act.x - 3, popY + 4, 3, popH - 4);
    ctx.fillRect(act.x + act.w, popY + 4, 3, popH - 4);

    ctx.beginPath();
    ctx.moveTo(act.x, r.y + r.h);
    ctx.lineTo(act.x, popY + 10);
    ctx.quadraticCurveTo(act.x, popY, act.x + 10, popY);
    ctx.lineTo(act.x + act.w - 10, popY);
    ctx.quadraticCurveTo(act.x + act.w, popY, act.x + act.w, popY + 10);
    ctx.lineTo(act.x + act.w, r.y + r.h);
    ctx.closePath();

    const actGrad = ctx.createLinearGradient(0, popY, 0, r.y + r.h);
    actGrad.addColorStop(0, nav.activeTop);
    actGrad.addColorStop(1, nav.activeBot);
    ctx.fillStyle = actGrad;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(act.x, popY, act.w, popH * 0.36);
    ctx.restore();

    ctx.strokeStyle = '#152236';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(act.x + 9, popY + 2);
    ctx.lineTo(act.x + act.w - 9, popY + 2);
    ctx.strokeStyle = 'rgba(220, 248, 255, 0.85)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Diamond-bevel cyan double chevrons flanking active tab (`#7AE2FF`)
    const arrowY = popY + popH * 0.46;
    const drawDiamondChevron = (cx: number, dir: -1 | 1): void => {
      ctx.beginPath();
      ctx.moveTo(cx + dir * 7, arrowY);
      ctx.lineTo(cx - dir * 2, arrowY - 6);
      ctx.lineTo(cx - dir * 5, arrowY);
      ctx.lineTo(cx - dir * 2, arrowY + 6);
      ctx.closePath();
      ctx.fillStyle = nav.arrow;
      ctx.fill();
      ctx.strokeStyle = '#092B4A';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    };
    drawDiamondChevron(act.x + 15, -1);
    drawDiamondChevron(act.x + act.w - 15, 1);

    const actCx = act.x + act.w * 0.5;
    this.drawIconOp(act.tab.icon, actCx, popY + popH * 0.4, 31, '#FFFFFF', timeSec, true);
    this.drawStrokedText(
      ctx,
      act.tab.label,
      actCx,
      popY + popH * 0.78,
      14.5,
      true,
      '#FFFFFF',
      '#091E45',
      2.8,
      1.6,
      'center',
      act.w - 36
    );

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 14. card_tile: Card Frame, Bottom-Up Recharge Reveal + 2px #FF9BFF Waterline
  // --------------------------------------------------------------------------
  private drawCardTile(
    opId: string,
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number
  ): void {
    const ctx = this.ctx;
    const cardId = strProp(resolved, 'cardId', '');
    const artKey = strProp(resolved, 'artKey', cardId);
    const label = strProp(resolved, 'label', '');
    const cost = numProp(resolved, 'cost', 0);
    const rarity = (strProp(resolved, 'rarity', 'common') as keyof QuadTokens['rarity']) || 'common';
    const costPlacement = strProp(resolved, 'costPlacement', 'topLeft');
    const selected = boolProp(resolved, 'selected', false);
    const disabled = boolProp(resolved, 'disabled', false);
    const grayscale = boolProp(resolved, 'grayscale', disabled);
    const curtainRatio = clamp(numProp(resolved, 'curtainRatio', 0), 0, 1);
    const rechargeFromBottom = boolProp(resolved, 'rechargeFromBottom', false);
    const badge = strProp(resolved, 'badge', '');
    const hotkey = strProp(resolved, 'hotkey', '');
    const cycleSlide = clamp(numProp(resolved, 'cycleSlide', 0), 0, 1);
    const readyFlashProp = clamp(numProp(resolved, 'readyFlash', 0), 0, 1);
    const liftPx = numProp(resolved, 'liftPx', 0);

    const prevFlash = this.lastCardFlashVal.get(opId) ?? 0;
    if (readyFlashProp > prevFlash + 0.25) {
      this.cardReadyFlashAt.set(opId, timeSec);
    }
    this.lastCardFlashVal.set(opId, readyFlashProp);

    let flashBoost = readyFlashProp;
    const flashAt = this.cardReadyFlashAt.get(opId);
    if (flashAt !== undefined) {
      const fdt = timeSec - flashAt;
      if (fdt < 0.34) {
        flashBoost = Math.max(flashBoost, Math.sin((fdt / 0.34) * Math.PI));
      } else {
        this.cardReadyFlashAt.delete(opId);
      }
    }

    const rarityHex = this.tokens.rarity[rarity] ?? this.tokens.rarity.common;
    const liftY = selected ? -liftPx : 0;
    const slideX = cycleSlide > 0 ? -cycleSlide * 26 : 0;
    const slideY = cycleSlide > 0 ? cycleSlide * 10 : 0;
    const rx = r.x + slideX;
    const ry = r.y + liftY + slideY;
    const rw = r.w;
    const rh = r.h;
    const radius = 9;

    ctx.save();
    if (flashBoost > 0.01) {
      const cx = rx + rw * 0.5;
      const cy = ry + rh * 0.5;
      const s = 1 + 0.06 * flashBoost;
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
    }

    if (selected) {
      roundedRectPath(ctx, rx - 3, ry - 3, rw + 6, rh + 6, radius + 2.5);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.38)';
      ctx.fill();
      ctx.strokeStyle = '#FFE24D';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }

    roundedRectPath(ctx, rx, ry + 4.5, rw, rh, radius);
    ctx.fillStyle = '#070F1F';
    ctx.fill();
    roundedRectPath(ctx, rx, ry + 2.5, rw, rh, radius);
    ctx.fillStyle = disabled ? '#1E293B' : rarityHex;
    ctx.fill();

    roundedRectPath(ctx, rx, ry, rw, rh, radius);
    ctx.fillStyle = '#14233F';
    ctx.fill();

    ctx.save();
    ctx.clip();

    const footerH = label
      ? costPlacement === 'bottomCenter'
        ? Math.min(20, rh * 0.21)
        : Math.min(20, rh * 0.22)
      : 0;
    const artH = rh - footerH;
    const img = this.getArtImage(artKey);

    const drawCardContent = (dimGray: boolean): void => {
      if (img) {
        if (dimGray) ctx.filter = 'grayscale(86%) brightness(0.56)';
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const scale = Math.max(rw / iw, artH / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(img, rx + (rw - dw) * 0.5, ry + (artH - dh) * 0.24, dw, dh);
        ctx.filter = 'none';
      } else {
        ctx.fillStyle = dimGray ? '#1E293B' : '#1E3A6E';
        ctx.fillRect(rx, ry, rw, artH);
      }

      if (label) {
        const footY = ry + artH;
        const fGrad = ctx.createLinearGradient(0, footY, 0, ry + rh);
        fGrad.addColorStop(0, dimGray ? 'rgba(12, 18, 30, 0.92)' : 'rgba(12, 20, 40, 0.92)');
        fGrad.addColorStop(1, 'rgba(7, 12, 26, 0.98)');
        ctx.fillStyle = fGrad;
        ctx.fillRect(rx, footY, rw, footerH);
        ctx.fillStyle = dimGray ? '#64748B' : rarityHex;
        ctx.fillRect(rx, footY, rw, 1.5);

        const nameShiftY = costPlacement === 'bottomCenter' ? -3.5 : 0.5;
        this.drawStrokedText(
          ctx,
          label,
          rx + rw * 0.5,
          footY + footerH * 0.5 + nameShiftY,
          costPlacement === 'bottomCenter' ? Math.min(9.5, rw * 0.135) : Math.min(10.5, rw * 0.145),
          true,
          dimGray ? '#94A3B8' : '#FFFFFF',
          '#060B18',
          1.8,
          0.8,
          'center',
          rw - 8
        );
      }
    };

    if (rechargeFromBottom && disabled && curtainRatio > 0.005) {
      // 1. Grayscale dimmed full card backdrop
      drawCardContent(true);

      // 2. Bottom-up full-color progressive clip reveal (`rechargeRatio = 1 - curtainRatio`)
      const rechargeRatio = clamp(1 - curtainRatio, 0, 1);
      const revealH = rh * rechargeRatio;
      const waterY = ry + rh - revealH;
      if (revealH > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx, waterY, rw, revealH);
        ctx.clip();
        drawCardContent(false);
        ctx.restore();
      }

      // 3. 2px #FF9BFF energetic magenta hairline at waterline top
      ctx.fillStyle = 'rgba(255, 155, 255, 0.35)';
      ctx.fillRect(rx, waterY - 2, rw, 4);
      ctx.fillStyle = '#FF9BFF';
      ctx.fillRect(rx, waterY - 1, rw, 2);
    } else {
      drawCardContent(grayscale);

      if (curtainRatio > 0.005) {
        const veilH = artH * curtainRatio;
        ctx.fillStyle = 'rgba(10, 12, 26, 0.72)';
        ctx.fillRect(rx, ry, rw, veilH);
        ctx.fillStyle = '#FF9BFF';
        ctx.fillRect(rx, ry + veilH - 2, rw, 2);
      }
    }

    if (rarity === 'legendary' && !disabled) {
      const sweep = (timeSec % 3.2) / 3.2;
      if (sweep < 0.34) {
        const sx = lerp(rx - rw, rx + rw * 1.4, sweep / 0.34);
        const sGrad = ctx.createLinearGradient(sx, ry, sx + rw * 0.45, ry + artH);
        sGrad.addColorStop(0, 'rgba(255,255,255,0)');
        sGrad.addColorStop(0.5, 'rgba(255,250,210,0.52)');
        sGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sGrad;
        ctx.fillRect(rx, ry, rw, artH);
      }
    }

    if (flashBoost > 0.02) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(flashBoost * 0.42).toFixed(3)})`;
      ctx.fillRect(rx, ry, rw, rh);
    }

    // Subtle inset card well shadow + diagonal top-left specular glass sheen
    const sheenGrad = ctx.createLinearGradient(rx, ry, rx + rw * 0.65, ry + artH * 0.65);
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    sheenGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)');
    sheenGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(rx, ry, rw, artH);

    ctx.restore();

    roundedRectPath(ctx, rx + 1.2, ry + 1.2, rw - 2.4, rh - 2.4, Math.max(4, radius - 1));
    ctx.strokeStyle = 'rgba(4, 9, 20, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    roundedRectPath(ctx, rx, ry, rw, rh, radius);
    ctx.strokeStyle = selected ? '#FFE24D' : rarityHex;
    ctx.lineWidth = selected ? 2.9 : 2.5;
    ctx.stroke();

    if (hotkey) {
      const hkW = 16;
      const hkH = 16;
      const hkX = rx + rw - hkW - 3;
      const hkY = ry + 3;
      roundedRectPath(ctx, hkX, hkY, hkW, hkH, 4.5);
      ctx.fillStyle = 'rgba(8, 14, 30, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = 1;
      ctx.stroke();
      this.drawStrokedText(
        ctx,
        hotkey,
        hkX + hkW * 0.5,
        hkY + hkH * 0.52,
        9.5,
        true,
        '#E2E8F0',
        '#060B18',
        1.4,
        0,
        'center',
        14
      );
    }

    if (badge) {
      const bW = Math.min(rw - 10, 36);
      const bH = 16;
      const bX = rx + rw - bW - 4;
      const bY = ry + 4;
      roundedRectPath(ctx, bX, bY, bW, bH, 6);
      ctx.fillStyle = '#F59E0B';
      ctx.fill();
      ctx.strokeStyle = '#592400';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      this.drawStrokedText(
        ctx,
        badge,
        bX + bW * 0.5,
        bY + bH * 0.52,
        9.5,
        true,
        '#FFFFFF',
        '#4A1C00',
        1.5,
        0,
        'center',
        bW - 4
      );
    }

    if (cost > 0) {
      const compactBottomWell = costPlacement === 'bottomCenter' && !label && rh < 84;
      const dropW = compactBottomWell ? 18 : 20;
      const dropH = compactBottomWell ? 20 : costPlacement === 'bottomCenter' ? 22 : 23;
      const dropX = costPlacement === 'bottomCenter' ? rx + (rw - dropW) * 0.5 : rx - 4;
      const dropY = compactBottomWell
        ? ry + rh - dropH + 1
        : costPlacement === 'bottomCenter'
          ? ry + rh - dropH * 0.44
          : ry - 4;
      this.drawElixirDrop(
        { x: dropX, y: dropY, w: dropW, h: dropH },
        { value: String(cost), pulse: false, goldGlow: false },
        timeSec
      );
    }

    ctx.restore();
  }

  private drawFloatingDragCard(
    card: { id: string; cost: number; rarity: 'common' | 'rare' | 'epic' | 'legendary' },
    pos: { x: number; y: number },
    timeSec: number
  ): void {
    this.drawCardTile(
      '__drag_ghost__',
      { x: pos.x - 32, y: pos.y - 42, w: 64, h: 84 },
      {
        cardId: card.id,
        artKey: card.id,
        cost: card.cost,
        rarity: card.rarity,
        costPlacement: 'bottomCenter',
        selected: true
      },
      timeSec
    );
  }

  // --------------------------------------------------------------------------
  // 15. icon: All 17 Vector Icons (`frameless` = pure bright no-border mode inside buttons)
  // --------------------------------------------------------------------------
  private drawIconOp(
    name: string,
    cx: number,
    cy: number,
    size: number,
    colorHex: string,
    timeSec: number,
    frameless = false
  ): void {
    const ctx = this.ctx;
    const s = size / 24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.translate(-12, -12);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (name) {
      case 'swords': {
        if (!frameless) {
          ctx.strokeStyle = '#0D1729';
          ctx.lineWidth = 4.2;
          ctx.beginPath();
          ctx.moveTo(5, 5);
          ctx.lineTo(19, 19);
          ctx.moveTo(19, 5);
          ctx.lineTo(5, 19);
          ctx.stroke();
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(4, 4);
        ctx.lineTo(8, 3.5);
        ctx.lineTo(17.5, 13);
        ctx.lineTo(14.5, 16);
        ctx.lineTo(5, 6.5);
        ctx.closePath();
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        ctx.fillStyle = frameless ? '#FFF7CC' : '#FFE24D';
        ctx.beginPath();
        ctx.moveTo(20, 4);
        ctx.lineTo(16, 3.5);
        ctx.lineTo(6.5, 13);
        ctx.lineTo(9.5, 16);
        ctx.lineTo(19, 6.5);
        ctx.closePath();
        ctx.fill();
        if (!frameless) ctx.stroke();

        ctx.strokeStyle = frameless ? '#FFE24D' : '#F59E0B';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(13, 18);
        ctx.lineTo(18.5, 12.5);
        ctx.moveTo(11, 18);
        ctx.lineTo(5.5, 12.5);
        ctx.stroke();

        ctx.strokeStyle = '#FCD34D';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(15.5, 15.5);
        ctx.lineTo(20, 20);
        ctx.moveTo(8.5, 15.5);
        ctx.lineTo(4, 20);
        ctx.stroke();
        break;
      }
      case 'cards': {
        ctx.save();
        ctx.translate(12, 12);
        ctx.rotate(-0.22);
        roundedRectPath(ctx, -6.5, -8.5, 11, 15, 2.2);
        ctx.fillStyle = '#38BDF8';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#0F2547';
          ctx.lineWidth = 1.7;
          ctx.stroke();
        }
        ctx.restore();

        ctx.save();
        ctx.translate(13, 12);
        ctx.rotate(0.18);
        roundedRectPath(ctx, -6, -8.5, 11, 15, 2.2);
        ctx.fillStyle = '#FACC15';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#4A1C00';
          ctx.lineWidth = 1.7;
          ctx.stroke();
        }
        ctx.restore();

        roundedRectPath(ctx, 6.5, 4, 11.5, 15.5, 2.4);
        ctx.fillStyle = '#E04CFF';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#FFF5FF';
          ctx.lineWidth = 1.7;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(12.25, 8.2);
        ctx.lineTo(15.2, 11.8);
        ctx.lineTo(12.25, 15.4);
        ctx.lineTo(9.3, 11.8);
        ctx.closePath();
        ctx.fillStyle = '#FFE24D';
        ctx.fill();
        break;
      }
      case 'book': {
        roundedRectPath(ctx, 4.5, 3, 15, 18, 2.6);
        ctx.fillStyle = '#34D399';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#083328';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(5.5, 16, 13, 4);
        ctx.fillStyle = '#FFC83D';
        ctx.beginPath();
        ctx.moveTo(13, 3);
        ctx.lineTo(17, 3);
        ctx.lineTo(17, 11);
        ctx.lineTo(15, 9.2);
        ctx.lineTo(13, 11);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(8, 7.5);
        ctx.lineTo(11.2, 7.5);
        ctx.moveTo(8, 11);
        ctx.lineTo(11.8, 11);
        ctx.stroke();
        break;
      }
      case 'replay': {
        roundedRectPath(ctx, 3, 4.5, 18, 15, 3);
        ctx.fillStyle = '#3B82F6';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#DBEAFE';
          ctx.lineWidth = 1.7;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(10, 8.5);
        ctx.lineTo(16.5, 12);
        ctx.lineTo(10, 15.5);
        ctx.closePath();
        ctx.fillStyle = '#FFE24D';
        ctx.fill();
        break;
      }
      case 'play': {
        ctx.beginPath();
        ctx.moveTo(7, 4.5);
        ctx.lineTo(19.5, 12);
        ctx.lineTo(7, 19.5);
        ctx.closePath();
        ctx.fillStyle = colorHex || '#FFFFFF';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#0B1629';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        break;
      }
      case 'bolt': {
        ctx.beginPath();
        ctx.moveTo(13.5, 2);
        ctx.lineTo(4.5, 13.5);
        ctx.lineTo(11.2, 13.5);
        ctx.lineTo(9.5, 22);
        ctx.lineTo(19.5, 10.5);
        ctx.lineTo(12.8, 10.5);
        ctx.closePath();
        ctx.fillStyle = '#FFE24D';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#4A1C00';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        break;
      }
      case 'trophy': {
        ctx.fillStyle = colorHex || '#FACC15';
        ctx.beginPath();
        ctx.moveTo(7, 4);
        ctx.lineTo(17, 4);
        ctx.lineTo(17, 9);
        ctx.arc(12, 9, 5, 0, Math.PI, false);
        ctx.closePath();
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#7A3800';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.strokeStyle = colorHex || '#FFE24D';
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(7, 5.5);
        ctx.arc(5.5, 8, 2.2, -Math.PI * 0.5, Math.PI * 0.5, true);
        ctx.moveTo(17, 5.5);
        ctx.arc(18.5, 8, 2.2, -Math.PI * 0.5, Math.PI * 0.5, false);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(12, 14);
        ctx.lineTo(12, 18.5);
        ctx.moveTo(8, 20);
        ctx.lineTo(16, 20);
        ctx.stroke();
        break;
      }
      case 'crown_mini': {
        ctx.beginPath();
        ctx.moveTo(3, 18);
        ctx.lineTo(21, 18);
        ctx.lineTo(19.5, 8);
        ctx.lineTo(15, 12.2);
        ctx.lineTo(12, 5.5);
        ctx.lineTo(9, 12.2);
        ctx.lineTo(4.5, 8);
        ctx.closePath();
        ctx.fillStyle = colorHex || '#FBBF24';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#4A1C00';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.fillStyle =
          colorHex === '#FF4B5C' ? '#E11D48' : colorHex === '#38BDF8' ? '#2563EB' : '#D97706';
        ctx.fillRect(4, 18.5, 16, 2.5);
        break;
      }
      case 'gear': {
        ctx.save();
        ctx.translate(12, 12);
        ctx.fillStyle = colorHex || '#FFFFFF';
        for (let i = 0; i < 8; i++) {
          ctx.rotate(Math.PI / 4);
          roundedRectPath(ctx, -2.2, -10.5, 4.4, 4, 1.2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, 3.1, 0, Math.PI * 2);
        ctx.fillStyle = '#355078';
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'close': {
        ctx.strokeStyle = colorHex || '#FFFFFF';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(6, 6);
        ctx.lineTo(18, 18);
        ctx.moveTo(18, 6);
        ctx.lineTo(6, 18);
        ctx.stroke();
        break;
      }
      case 'shield': {
        ctx.beginPath();
        ctx.moveTo(12, 2);
        ctx.lineTo(20.5, 5.2);
        ctx.lineTo(20.5, 12);
        ctx.quadraticCurveTo(20.5, 18.2, 12, 22);
        ctx.quadraticCurveTo(3.5, 18.2, 3.5, 12);
        ctx.lineTo(3.5, 5.2);
        ctx.closePath();
        ctx.fillStyle = frameless ? '#FFFFFF' : colorHex || '#3B82F6';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#FFE48F';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const ang = (i * Math.PI) / 5 - Math.PI * 0.5;
          const r2 = i % 2 === 0 ? 5 : 2.3;
          const px = 12 + Math.cos(ang) * r2;
          const py = 11.8 + Math.sin(ang) * r2;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = '#FFE24D';
        ctx.fill();
        break;
      }
      case 'door': {
        roundedRectPath(ctx, 5, 3, 14, 18, 2);
        ctx.fillStyle = frameless ? '#FFFFFF' : '#60A5FA';
        ctx.fill();
        if (!frameless) {
          ctx.strokeStyle = '#091E45';
          ctx.lineWidth = 1.9;
          ctx.stroke();
        }
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(15.2, 12.2, 1.7, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'refresh': {
        ctx.strokeStyle = colorHex || '#FFFFFF';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(12, 12, 7.5, 0.35, Math.PI * 1.85);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(18.8, 4.5);
        ctx.lineTo(19.6, 9.8);
        ctx.lineTo(14.3, 9.2);
        ctx.closePath();
        ctx.fillStyle = colorHex || '#FFFFFF';
        ctx.fill();
        break;
      }
      case 'search': {
        const wobble = Math.sin(timeSec * 3.2) * 0.12;
        ctx.translate(12, 12);
        ctx.rotate(wobble);
        ctx.translate(-12, -12);
        ctx.beginPath();
        ctx.arc(10.5, 10.5, 6.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(130, 210, 255, 0.34)';
        ctx.fill();
        ctx.strokeStyle = colorHex || '#FFE24D';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(15.5, 15.5);
        ctx.lineTo(20.5, 20.5);
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 3.4;
        ctx.stroke();
        break;
      }
      case 'infinity': {
        ctx.strokeStyle = colorHex || '#FFFFFF';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(7.5, 12, 3.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(16.5, 12, 3.8, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'volume_on': {
        ctx.fillStyle = colorHex || '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(4, 9);
        ctx.lineTo(8, 9);
        ctx.lineTo(13, 4.5);
        ctx.lineTo(13, 19.5);
        ctx.lineTo(8, 15);
        ctx.lineTo(4, 15);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = colorHex || '#FFFFFF';
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.arc(13.5, 12, 4, -0.7, 0.7);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(13.5, 12, 7.2, -0.78, 0.78);
        ctx.stroke();
        break;
      }
      case 'volume_off': {
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.moveTo(4, 9);
        ctx.lineTo(8, 9);
        ctx.lineTo(13, 4.5);
        ctx.lineTo(13, 19.5);
        ctx.lineTo(8, 15);
        ctx.lineTo(4, 15);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#FF6A78';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(16, 8.5);
        ctx.lineTo(21, 15.5);
        ctx.moveTo(21, 8.5);
        ctx.lineTo(16, 15.5);
        ctx.stroke();
        break;
      }
      default: {
        ctx.beginPath();
        ctx.arc(12, 12, 6, 0, Math.PI * 2);
        ctx.fillStyle = colorHex || '#FFFFFF';
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 16. text_input: Recessed Slot with Focus Glow, Placeholder & Blinking Caret
  // --------------------------------------------------------------------------
  private drawTextInput(
    r: QuadRect,
    resolved: Record<string, string | number | boolean>,
    timeSec: number
  ): void {
    const ctx = this.ctx;
    const value = strProp(resolved, 'value', '');
    const placeholder = strProp(resolved, 'placeholder', '');
    const focused = boolProp(resolved, 'focused', false);
    const radius = 10;

    ctx.save();
    roundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
    ctx.fillStyle = '#081833';
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(r.x, r.y, r.w, 6);
    ctx.restore();

    roundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
    ctx.strokeStyle = focused ? '#FFE24D' : '#356CC2';
    ctx.lineWidth = focused ? 2.2 : 1.6;
    ctx.stroke();

    const displayText = value || placeholder;
    const isEmpty = !value;
    if (displayText) {
      this.drawStrokedText(
        ctx,
        displayText,
        r.x + r.w * 0.5,
        r.y + r.h * 0.52,
        15,
        !isEmpty,
        isEmpty ? '#7DA8D8' : '#FFFFFF',
        isEmpty ? '' : '#061124',
        isEmpty ? 0 : 2,
        0,
        'center',
        r.w - 18
      );
    }

    if (focused && Math.floor(timeSec * 2) % 2 === 0) {
      ctx.font = buildFont(15, true);
      const tw = value ? Math.min(r.w - 22, ctx.measureText(value).width) : 0;
      const cx = r.x + r.w * 0.5 + tw * 0.5 + 2;
      ctx.fillStyle = '#FFE24D';
      ctx.fillRect(cx, r.y + 8, 2, Math.max(10, r.h - 16));
    }

    ctx.restore();
  }
}
