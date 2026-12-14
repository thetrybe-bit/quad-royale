import type {
  QuadActionId,
  QuadDrawOp,
  QuadHitRect,
  QuadLayoutResult,
  QuadNavTabDef,
  QuadNode,
  QuadRect,
  QuadRepeatKey,
  QuadTokens,
  QuadUiRepeatItem,
  QuadUiState
} from './schema.js';
import { QUAD_ACTION_IDS } from './schema.js';
import { QUAD_UI_TOKENS } from './tokens.js';

const VALID_ACTIONS = new Set<string>(QUAD_ACTION_IDS);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampDim(v: number, minV?: number, maxV?: number): number {
  let out = Math.max(0, v);
  if (minV !== undefined) out = Math.max(minV, out);
  if (maxV !== undefined) out = Math.min(maxV, out);
  return out;
}

function intersectRect(a: QuadRect | undefined, b: QuadRect): QuadRect | undefined {
  if (!a) return { ...b };
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return undefined;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function rectsOverlapClip(rect: QuadRect, clip: QuadRect | undefined): boolean {
  if (!clip) return true;
  return (
    rect.x + rect.w > clip.x &&
    rect.x < clip.x + clip.w &&
    rect.y + rect.h > clip.y &&
    rect.y < clip.y + clip.h
  );
}

/**
 * Evaluates a `visibleWhen` boolean predicate against `QuadUiState.flags`.
 * Supports `'true'`, `'false'`, `'!flagName'`, and `'flagName'`.
 */
export function evalQuadCondition(expr: string | undefined, state: QuadUiState): boolean {
  if (!expr) return true;
  const trimmed = expr.trim();
  if (!trimmed || trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed.startsWith('!')) {
    return !evalQuadCondition(trimmed.slice(1), state);
  }
  return Boolean(state.flags[trimmed]);
}

function lookupRepeatScalar(key: string, item: QuadUiRepeatItem, itemIdx: number): string | undefined {
  switch (key) {
    case 'itemId':
      return item.id;
    case 'itemLabel':
      return item.label ?? '';
    case 'itemSub':
      return item.sub ?? '';
    case 'itemMeta':
      return item.meta ?? '';
    case 'itemArt':
      return item.artKey ?? '';
    case 'itemCost':
      return item.cost !== undefined ? String(item.cost) : '';
    case 'itemRarity':
      return item.rarity ?? 'common';
    case 'itemTag':
      return item.tag ?? '';
    case 'itemAccent':
      return item.accentHex ?? '';
    case 'itemBadge':
      return item.badge ?? '';
    case 'itemHotkey':
      return item.hotkey ?? '';
    case 'itemAction':
      return item.action ?? 'none';
    case 'itemParam':
      return item.param ?? item.id;
    case 'itemIndex':
      return String(itemIdx);
    default:
      return undefined;
  }
}

/**
 * Resolves `$var` interpolations using the current repeater item (if any),
 * then `state.strings`, then `state.numbers`.
 */
export function resolveQuadString(
  raw: string | undefined,
  state: QuadUiState,
  item?: QuadUiRepeatItem,
  itemIdx?: number
): string {
  if (!raw) return '';
  if (!raw.includes('$')) return raw;
  return raw.replace(/\$([A-Za-z0-9_]+)/g, (_whole, key: string) => {
    if (item !== undefined) {
      const fromItem = lookupRepeatScalar(key, item, itemIdx ?? 0);
      if (fromItem !== undefined) return fromItem;
    }
    if (state.strings[key] !== undefined) return state.strings[key];
    if (state.numbers[key] !== undefined) return String(state.numbers[key]);
    return '';
  });
}

function resolveBoolBind(
  bindKey: string | undefined,
  state: QuadUiState,
  item?: QuadUiRepeatItem
): boolean | undefined {
  if (!bindKey) return undefined;
  if (item !== undefined) {
    if (bindKey === 'itemSelected') return Boolean(item.selected);
    if (bindKey === 'itemDisabled') return Boolean(item.disabled);
    if (bindKey === 'itemActive') return Boolean(item.active);
  }
  return evalQuadCondition(bindKey, state);
}

function resolveNumBind(
  bindKey: string | undefined,
  state: QuadUiState,
  item?: QuadUiRepeatItem
): number | undefined {
  if (!bindKey) return undefined;
  if (item !== undefined) {
    if (bindKey === 'itemCurtain') return item.curtainRatio ?? 0;
    if (bindKey === 'itemCycle') return item.cycleSlide ?? 0;
    if (bindKey === 'itemDeal') return item.dealDelay ?? 0;
    if (bindKey === 'itemFlash') return item.readyFlash ?? 0;
    if (bindKey === 'itemCost') return item.cost ?? 0;
    if (bindKey === 'itemRatio') return item.ratio ?? 0;
  }
  if (state.numbers[bindKey] !== undefined) return state.numbers[bindKey];
  if (state.strings[bindKey] !== undefined) {
    const parsed = Number(state.strings[bindKey]);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function resolveStrBind(
  bindKey: string | undefined,
  state: QuadUiState,
  item?: QuadUiRepeatItem,
  itemIdx?: number,
  literalFallback = false
): string | undefined {
  if (!bindKey) return undefined;
  if (item !== undefined) {
    const fromItem = lookupRepeatScalar(bindKey, item, itemIdx ?? 0);
    if (fromItem !== undefined) return fromItem;
  }
  if (state.strings[bindKey] !== undefined) return state.strings[bindKey];
  if (state.numbers[bindKey] !== undefined) return String(state.numbers[bindKey]);
  return literalFallback ? bindKey : '';
}

function resolveNodeProps(
  node: QuadNode,
  opId: string,
  state: QuadUiState,
  item?: QuadUiRepeatItem,
  itemIdx?: number
): Record<string, string | number | boolean> {
  const src = node.props ?? {};
  const out: Record<string, string | number | boolean> = {};

  const strFields: Array<keyof NonNullable<QuadNode['props']>> = [
    'topHex',
    'midHex',
    'botHex',
    'strokeHex',
    'lipHex',
    'accentBarHex',
    'variant',
    'label',
    'subLabel',
    'text',
    'colorHex',
    'textAlign',
    'artKey',
    'fit',
    'costPlacement',
    'icon',
    'iconColor',
    'value',
    'showMax',
    'team',
    'teamBand',
    'leftBadge',
    'medalText',
    'fillTopHex',
    'fillBotHex',
    'trackHex',
    'ribbonText',
    'titleText',
    'subText',
    'haloHex',
    'ribbonStyle',
    'slotStyle',
    'elixirStyle',
    'dockStyle',
    'crestIcon',
    'fieldKey',
    'placeholder'
  ];
  for (const key of strFields) {
    const v = src[key];
    if (typeof v === 'string') {
      out[key] = resolveQuadString(v, state, item, itemIdx);
    }
  }

  const numFields: Array<keyof NonNullable<QuadNode['props']>> = [
    'strokeW',
    'lipH',
    'radius',
    'alpha',
    'gloss',
    'fontSize',
    'shadowDy',
    'iconSize',
    'liftPx',
    'ticks',
    'maxLen'
  ];
  for (const key of numFields) {
    const v = src[key];
    if (typeof v === 'number') {
      out[key] = v;
    }
  }

  const boolFields: Array<keyof NonNullable<QuadNode['props']>> = [
    'innerShadow',
    'bold',
    'shrinkToFit',
    'crownPattern',
    'rechargeFromBottom'
  ];
  for (const key of boolFields) {
    const v = src[key];
    if (typeof v === 'boolean') {
      out[key] = v;
    }
  }

  // Bind resolution into flat draw properties
  if (src.themeBind) out.theme = resolveStrBind(src.themeBind, state, item, itemIdx, true) || 'wood';
  if (src.alphaBind) out.alpha = resolveNumBind(src.alphaBind, state, item) ?? 1;
  if (src.activeBind) out.active = resolveBoolBind(src.activeBind, state, item) ?? false;
  if (src.grayscaleBind) out.grayscale = resolveBoolBind(src.grayscaleBind, state, item) ?? false;
  if (src.curtainBind) out.curtainRatio = resolveNumBind(src.curtainBind, state, item) ?? 0;
  if (src.cardIdBind) out.cardId = resolveStrBind(src.cardIdBind, state, item, itemIdx) ?? '';
  if (src.costBind) out.cost = resolveNumBind(src.costBind, state, item) ?? 0;
  if (src.rarityBind) out.rarity = resolveStrBind(src.rarityBind, state, item, itemIdx) || 'common';
  if (src.selectedBind) out.selected = resolveBoolBind(src.selectedBind, state, item) ?? false;
  if (src.disabledBind) out.disabled = resolveBoolBind(src.disabledBind, state, item) ?? false;
  if (src.badgeBind) out.badge = resolveStrBind(src.badgeBind, state, item, itemIdx) ?? '';
  if (src.hotkeyBind) out.hotkey = resolveStrBind(src.hotkeyBind, state, item, itemIdx) ?? '';
  if (src.cycleSlideBind) out.cycleSlide = resolveNumBind(src.cycleSlideBind, state, item) ?? 0;
  if (src.dealDelayBind) out.dealDelay = resolveNumBind(src.dealDelayBind, state, item) ?? 0;
  if (src.readyFlashBind) out.readyFlash = resolveNumBind(src.readyFlashBind, state, item) ?? 0;
  if (src.pulseBind) out.pulse = resolveBoolBind(src.pulseBind, state, item) ?? false;
  if (src.goldGlowBind) out.goldGlow = resolveBoolBind(src.goldGlowBind, state, item) ?? false;
  if (src.earnedBind) out.earned = resolveBoolBind(src.earnedBind, state, item) ?? false;
  if (src.starburstBind) out.starburst = resolveBoolBind(src.starburstBind, state, item) ?? false;
  if (src.ratioBind) out.ratio = clamp(resolveNumBind(src.ratioBind, state, item) ?? 0, 0, 1);
  if (src.shimmerBind) out.shimmer = resolveBoolBind(src.shimmerBind, state, item) ?? false;
  if (src.goldBorderBind) out.goldBorder = resolveBoolBind(src.goldBorderBind, state, item) ?? false;
  if (src.centerTextBind) out.centerText = resolveStrBind(src.centerTextBind, state, item, itemIdx) ?? '';
  if (src.activeTabBind) out.activeTab = resolveStrBind(src.activeTabBind, state, item, itemIdx, true) ?? '';
  if (src.valueBind) out.value = resolveStrBind(src.valueBind, state, item, itemIdx) ?? '';
  if (src.focusedBind) out.focused = resolveBoolBind(src.focusedBind, state, item) ?? false;

  if (state.pressedId && state.pressedId === opId) {
    out.pressed = true;
    out.pressAnim = state.pressAnim ?? 1;
  }

  return out;
}

interface ExpandedChild {
  node: QuadNode;
  item?: QuadUiRepeatItem;
  itemIdx?: number;
}

function expandChildren(
  node: QuadNode,
  state: QuadUiState,
  inheritedItem?: QuadUiRepeatItem,
  inheritedItemIdx?: number
): ExpandedChild[] {
  const children = node.children;
  if (!children || children.length === 0) return [];

  if (node.repeat) {
    const key: QuadRepeatKey = node.repeat;
    const list = state.lists[key] ?? [];
    const tpl = children[0];
    const out: ExpandedChild[] = [];
    for (let i = 0; i < list.length; i++) {
      if (evalQuadCondition(tpl.visibleWhen, state)) {
        out.push({ node: tpl, item: list[i], itemIdx: i });
      }
    }
    return out;
  }

  const out: ExpandedChild[] = [];
  for (const child of children) {
    if (evalQuadCondition(child.visibleWhen, state)) {
      out.push({ node: child, item: inheritedItem, itemIdx: inheritedItemIdx });
    }
  }
  return out;
}

function resolveCrossSize(
  unit: QuadNode['wType'] | undefined,
  val: number | undefined,
  avail: number,
  minV?: number,
  maxV?: number,
  fallbackPct = 100
): number {
  let raw = avail;
  switch (unit) {
    case 'px':
      raw = val ?? 0;
      break;
    case 'pct':
      raw = avail * ((val ?? fallbackPct) / 100);
      break;
    case 'fill':
    case 'flex':
      raw = avail;
      break;
    case 'auto':
    default:
      raw = val ?? avail;
      break;
  }
  return clampDim(raw, minV, maxV);
}

function resolveAbsRect(node: QuadNode, box: QuadRect): QuadRect {
  let x = box.x;
  let w = box.w;
  if (node.left !== undefined && node.right !== undefined) {
    x = box.x + node.left;
    w = clampDim(box.w - node.left - node.right, node.minW, node.maxW);
  } else {
    w = resolveCrossSize(node.wType, node.wVal, box.w, node.minW, node.maxW);
    if (node.left !== undefined) {
      x = box.x + node.left;
    } else if (node.right !== undefined) {
      x = box.x + box.w - node.right - w;
    } else {
      x = box.x + (box.w - w) * 0.5;
    }
  }

  let y = box.y;
  let h = box.h;
  if (node.top !== undefined && node.bottom !== undefined) {
    y = box.y + node.top;
    h = clampDim(box.h - node.top - node.bottom, node.minH, node.maxH);
  } else {
    h = resolveCrossSize(node.hType, node.hVal, box.h, node.minH, node.maxH);
    if (node.top !== undefined) {
      y = box.y + node.top;
    } else if (node.bottom !== undefined) {
      y = box.y + box.h - node.bottom - h;
    } else {
      y = box.y + (box.h - h) * 0.5;
    }
  }

  return { x, y, w, h };
}

function isContainerKind(kind: QuadNode['kind']): boolean {
  return kind === 'vbox' || kind === 'hbox' || kind === 'zbox' || kind === 'grid';
}

function resolveActionId(
  node: QuadNode,
  state: QuadUiState,
  item?: QuadUiRepeatItem,
  itemIdx?: number
): QuadActionId {
  if (!node.action) return 'none';
  const raw = String(node.action);
  const resolved = raw.includes('$') ? resolveQuadString(raw, state, item, itemIdx) : raw;
  return VALID_ACTIONS.has(resolved) ? (resolved as QuadActionId) : 'none';
}

function computeNavTabRects(
  navRect: QuadRect,
  tabs: QuadNavTabDef[],
  activeTab: string,
  tokens: QuadTokens
): Array<{ tab: QuadNavTabDef; index: number; active: boolean; rect: QuadRect }> {
  const n = tabs.length;
  if (n === 0) return [];
  const ratio = tokens.navBar.activeRatio;
  const pop = tokens.navBar.activePop;
  let activeIdx = tabs.findIndex((t) => t.id === activeTab || t.param === activeTab);
  if (activeIdx < 0) activeIdx = 0;

  let totalWeight = 0;
  for (let i = 0; i < n; i++) {
    totalWeight += i === activeIdx ? ratio : 1;
  }

  const out: Array<{ tab: QuadNavTabDef; index: number; active: boolean; rect: QuadRect }> = [];
  let cursorX = navRect.x;
  for (let i = 0; i < n; i++) {
    const active = i === activeIdx;
    const w = navRect.w * ((active ? ratio : 1) / totalWeight);
    const y = active ? navRect.y - pop : navRect.y;
    const h = active ? navRect.h + pop : navRect.h;
    out.push({
      tab: tabs[i],
      index: i,
      active,
      rect: { x: cursorX, y, w, h }
    });
    cursorX += w;
  }
  return out;
}

interface WalkContext {
  state: QuadUiState;
  tokens: QuadTokens;
  ops: QuadDrawOp[];
  hits: QuadHitRect[];
  scrollContentHeights: Record<string, number>;
  scrollViewportHeights: Record<string, number>;
  autoSeq: number;
}

function nextOpId(
  node: QuadNode,
  ctx: WalkContext,
  item?: QuadUiRepeatItem,
  itemIdx?: number
): string {
  if (node.id) {
    return itemIdx !== undefined ? `${node.id}_${itemIdx}` : node.id;
  }
  const seq = ctx.autoSeq++;
  if (item) {
    return `${node.kind}_${item.id}_${itemIdx ?? seq}`;
  }
  return `${node.kind}_${seq}`;
}

function layoutLinearChildren(
  parentRect: QuadRect,
  inner: QuadRect,
  node: QuadNode,
  items: ExpandedChild[],
  vertical: boolean,
  ctx: WalkContext,
  clipRect: QuadRect | undefined,
  activeScrollKey: string | undefined
): void {
  const n = items.length;
  if (n === 0) return;

  const gap = node.gap ?? 0;
  const totalGap = gap * Math.max(0, n - 1);
  const mainAvail = vertical ? inner.h : inner.w;
  const crossAvail = vertical ? inner.w : inner.h;
  const mainUsable = Math.max(0, mainAvail - totalGap);

  const sizes = new Array<number>(n).fill(0);
  const flexWeights = new Array<number>(n).fill(0);
  let fixedSum = 0;
  let totalFlex = 0;

  for (let i = 0; i < n; i++) {
    const c = items[i].node;
    const mType = vertical ? c.hType : c.wType;
    const mVal = vertical ? c.hVal : c.wVal;
    const minM = vertical ? c.minH : c.minW;
    const maxM = vertical ? c.maxH : c.maxW;

    if (mType === 'flex' || mType === 'fill') {
      const weight = mType === 'fill' ? 1 : Math.max(0.01, mVal ?? 1);
      flexWeights[i] = weight;
      totalFlex += weight;
    } else if (mType === 'px') {
      const s = clampDim(mVal ?? 0, minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    } else if (mType === 'pct') {
      const s = clampDim(mainAvail * ((mVal ?? 100) / 100), minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    } else {
      const s = clampDim(mVal ?? 32, minM, maxM);
      sizes[i] = s;
      fixedSum += s;
    }
  }

  let flexRemain = Math.max(0, mainUsable - fixedSum);
  if (totalFlex > 0) {
    // Iterative clamp pass so min/max clamped flex children return leftover pixels cleanly
    const resolvedFlex = new Array<boolean>(n).fill(false);
    let activeWeight = totalFlex;
    for (let pass = 0; pass < 3 && activeWeight > 0; pass++) {
      let clampedDelta = 0;
      let nextWeight = 0;
      for (let i = 0; i < n; i++) {
        if (flexWeights[i] <= 0 || resolvedFlex[i]) continue;
        const c = items[i].node;
        const minM = vertical ? c.minH : c.minW;
        const maxM = vertical ? c.maxH : c.maxW;
        const raw = flexRemain * (flexWeights[i] / activeWeight);
        const clamped = clampDim(raw, minM, maxM);
        sizes[i] = clamped;
        if (Math.abs(clamped - raw) > 0.01) {
          resolvedFlex[i] = true;
          clampedDelta += clamped;
        } else {
          nextWeight += flexWeights[i];
        }
      }
      if (clampedDelta === 0) break;
      flexRemain = Math.max(0, flexRemain - clampedDelta);
      activeWeight = nextWeight;
    }
  }

  let usedMain = totalGap;
  for (let i = 0; i < n; i++) usedMain += sizes[i];
  const freeMain = Math.max(0, mainAvail - usedMain);

  const justify = node.justify ?? 'start';
  let cursor = vertical ? inner.y : inner.x;
  let stepGap = gap;

  if (justify === 'center') {
    cursor += freeMain * 0.5;
  } else if (justify === 'end') {
    cursor += freeMain;
  } else if (justify === 'between' && n > 1) {
    stepGap = gap + freeMain / (n - 1);
  }

  const align = node.align ?? 'start';

  // Optional scroll offset along linear vbox axis
  let scrollOffset = 0;
  let scrollClip = clipRect;
  let childScrollKey = activeScrollKey;
  if (vertical && node.scrollKey) {
    const key = node.scrollKey;
    const padT = node.pad?.[0] ?? 0;
    const padB = node.pad?.[2] ?? 0;
    const contentH = padT + padB + usedMain;
    const viewportH = parentRect.h;
    ctx.scrollViewportHeights[key] = viewportH;
    ctx.scrollContentHeights[key] = contentH;
    const maxScroll = Math.max(0, contentH - viewportH);
    scrollOffset = clamp(ctx.state.scrollOffsets?.[key] ?? 0, 0, maxScroll);
    childScrollKey = key;
    if (node.clip) {
      scrollClip = intersectRect(clipRect, parentRect);
      if (!scrollClip) return;
    }
  } else if (node.clip) {
    scrollClip = intersectRect(clipRect, parentRect);
    if (!scrollClip) return;
  }

  for (let i = 0; i < n; i++) {
    const { node: c, item, itemIdx } = items[i];
    const mainSz = sizes[i];
    const crossSz = resolveCrossSize(
      vertical ? c.wType : c.hType,
      vertical ? c.wVal : c.hVal,
      crossAvail,
      vertical ? c.minW : c.minH,
      vertical ? c.maxW : c.maxH
    );
    const crossStart = vertical ? inner.x : inner.y;
    let crossOffset = 0;
    if (align === 'center') crossOffset = (crossAvail - crossSz) * 0.5;
    else if (align === 'end') crossOffset = crossAvail - crossSz;

    const childRect: QuadRect = vertical
      ? { x: crossStart + crossOffset, y: cursor - scrollOffset, w: crossSz, h: mainSz }
      : { x: cursor, y: crossStart + crossOffset, w: mainSz, h: crossSz };

    walkNode(c, childRect, ctx, item, itemIdx, scrollClip, childScrollKey);
    cursor += mainSz + stepGap;
  }
}

function layoutGridChildren(
  parentRect: QuadRect,
  inner: QuadRect,
  node: QuadNode,
  items: ExpandedChild[],
  ctx: WalkContext,
  clipRect: QuadRect | undefined,
  activeScrollKey: string | undefined
): void {
  const n = items.length;
  if (n === 0) return;

  const cols = Math.max(1, node.cols ?? 4);
  const colGap = node.gap ?? 0;
  const rowGap = node.rowGap ?? colGap;
  const cellW = Math.max(0, (inner.w - colGap * (cols - 1)) / cols);
  const rows = Math.ceil(n / cols);

  const rowHeights = new Array<number>(rows).fill(0);
  const itemHeights = new Array<number>(n).fill(0);

  // Measure fixed/pct heights first; flex rows share remaining height evenly
  let fixedRowSum = 0;
  let flexRowCount = 0;
  const rowIsFlex = new Array<boolean>(rows).fill(false);

  for (let r = 0; r < rows; r++) {
    let maxH = 0;
    let anyFlex = false;
    for (let col = 0; col < cols; col++) {
      const idx = r * cols + col;
      if (idx >= n) break;
      const c = items[idx].node;
      if (c.hType === 'flex' || c.hType === 'fill') {
        anyFlex = true;
      } else if (c.hType === 'px') {
        maxH = Math.max(maxH, clampDim(c.hVal ?? 0, c.minH, c.maxH));
      } else if (c.hType === 'pct') {
        maxH = Math.max(maxH, clampDim(inner.h * ((c.hVal ?? 100) / 100), c.minH, c.maxH));
      } else {
        maxH = Math.max(maxH, clampDim(c.hVal ?? 80, c.minH, c.maxH));
      }
    }
    if (anyFlex && maxH === 0) {
      rowIsFlex[r] = true;
      flexRowCount++;
    } else {
      rowHeights[r] = maxH;
      fixedRowSum += maxH;
    }
  }

  if (flexRowCount > 0) {
    const gapTotal = rowGap * Math.max(0, rows - 1);
    const flexH = Math.max(0, (inner.h - gapTotal - fixedRowSum) / flexRowCount);
    for (let r = 0; r < rows; r++) {
      if (rowIsFlex[r]) rowHeights[r] = flexH;
    }
  }

  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = items[i].node;
    if (c.hType === 'px') {
      itemHeights[i] = clampDim(c.hVal ?? rowHeights[r], c.minH, c.maxH);
    } else if (c.hType === 'pct') {
      itemHeights[i] = clampDim(inner.h * ((c.hVal ?? 100) / 100), c.minH, c.maxH);
    } else {
      itemHeights[i] = clampDim(rowHeights[r], c.minH, c.maxH);
    }
  }

  const rowY = new Array<number>(rows).fill(0);
  let accY = 0;
  for (let r = 0; r < rows; r++) {
    rowY[r] = inner.y + accY;
    accY += rowHeights[r] + (r + 1 < rows ? rowGap : 0);
  }

  let scrollOffset = 0;
  let scrollClip = clipRect;
  let childScrollKey = activeScrollKey;

  if (node.scrollKey) {
    const key = node.scrollKey;
    const padT = node.pad?.[0] ?? 0;
    const padB = node.pad?.[2] ?? 0;
    const contentH = padT + padB + accY;
    const viewportH = parentRect.h;
    ctx.scrollViewportHeights[key] = viewportH;
    ctx.scrollContentHeights[key] = contentH;
    const maxScroll = Math.max(0, contentH - viewportH);
    scrollOffset = clamp(ctx.state.scrollOffsets?.[key] ?? 0, 0, maxScroll);
    childScrollKey = key;
    if (node.clip) {
      scrollClip = intersectRect(clipRect, parentRect);
      if (!scrollClip) return;
    }
  } else if (node.clip) {
    scrollClip = intersectRect(clipRect, parentRect);
    if (!scrollClip) return;
  }

  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const col = i % cols;
    const { node: c, item, itemIdx } = items[i];
    const cw = resolveCrossSize(c.wType, c.wVal, cellW, c.minW, c.maxW);
    const x = inner.x + col * (cellW + colGap) + (cellW - cw) * 0.5;
    const y = rowY[r] - scrollOffset;
    const ch = itemHeights[i];
    walkNode(c, { x, y, w: cw, h: ch }, ctx, item, itemIdx, scrollClip, childScrollKey);
  }
}

function walkNode(
  node: QuadNode,
  rect: QuadRect,
  ctx: WalkContext,
  item: QuadUiRepeatItem | undefined,
  itemIdx: number | undefined,
  clipRect: QuadRect | undefined,
  activeScrollKey: string | undefined
): void {
  if (!evalQuadCondition(node.visibleWhen, ctx.state)) return;

  const dx = node.dxBind ? (resolveNumBind(node.dxBind, ctx.state, item) ?? 0) : 0;
  const dy = node.dyBind ? (resolveNumBind(node.dyBind, ctx.state, item) ?? 0) : 0;
  const effectiveRect: QuadRect =
    dx !== 0 || dy !== 0
      ? { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h }
      : rect;

  const opId = nextOpId(node, ctx, item, itemIdx);
  const padT = node.pad?.[0] ?? 0;
  const padR = node.pad?.[1] ?? 0;
  const padB = node.pad?.[2] ?? 0;
  const padL = node.pad?.[3] ?? 0;
  const inner: QuadRect = {
    x: effectiveRect.x + padL,
    y: effectiveRect.y + padT,
    w: Math.max(0, effectiveRect.w - padL - padR),
    h: Math.max(0, effectiveRect.h - padT - padB)
  };

  // Emit draw op & hit rect for visual primitives (and interactive/panel containers)
  const isContainer = isContainerKind(node.kind);
  const action = resolveActionId(node, ctx.state, item, itemIdx);
  const hasAction = action !== 'none';
  const param = node.param ? resolveQuadString(node.param, ctx.state, item, itemIdx) : '';
  const hitIndex = node.index === -1 ? (itemIdx ?? 0) : (node.index ?? itemIdx ?? 0);

  if (!isContainer) {
    if (rectsOverlapClip(effectiveRect, clipRect)) {
      const resolved = resolveNodeProps(node, opId, ctx.state, item, itemIdx);
      if (node.kind === 'nav_bar') {
        resolved.activeRatio = ctx.tokens.navBar.activeRatio;
        resolved.activePop = ctx.tokens.navBar.activePop;
        resolved.tabCount = node.props?.tabs?.length ?? 0;
      }
      const op: QuadDrawOp = {
        id: opId,
        kind: node.kind,
        rect: { ...effectiveRect },
        resolved,
        ...(clipRect ? { clipRect: { ...clipRect } } : {}),
        ...(node.kind === 'nav_bar' && node.props?.tabs ? { tabs: node.props.tabs } : {})
      };
      ctx.ops.push(op);

      if (node.kind === 'nav_bar' && node.props?.tabs) {
        const activeTab = String(resolved.activeTab ?? '');
        const tabRects = computeNavTabRects(effectiveRect, node.props.tabs, activeTab, ctx.tokens);
        for (const tr of tabRects) {
          const clippedHit = intersectRect(clipRect, tr.rect);
          if (clippedHit) {
            ctx.hits.push({
              id: `nav_tab_${tr.tab.id}`,
              rect: clippedHit,
              action: 'switch_tab',
              param: tr.tab.param,
              index: tr.index,
              ...(activeScrollKey ? { scrollKey: activeScrollKey } : {})
            });
          }
        }
      } else if (hasAction || node.blocksPointer) {
        const clippedHit = intersectRect(clipRect, effectiveRect);
        if (clippedHit) {
          ctx.hits.push({
            id: opId,
            rect: clippedHit,
            action,
            param,
            index: hitIndex,
            ...(activeScrollKey ? { scrollKey: activeScrollKey } : {})
          });
        }
      }
    }
  } else if (hasAction || node.blocksPointer) {
    const clippedHit = intersectRect(clipRect, effectiveRect);
    if (clippedHit) {
      ctx.hits.push({
        id: opId,
        rect: clippedHit,
        action,
        param,
        index: hitIndex,
        ...(activeScrollKey ? { scrollKey: activeScrollKey } : {})
      });
    }
  }

  // Recurse into children, propagating any enclosing repeat item down to grandchildren
  const expanded = expandChildren(node, ctx.state, item, itemIdx);
  if (expanded.length === 0) return;

  const childClip = node.clip ? intersectRect(clipRect, effectiveRect) : clipRect;
  if (node.clip && !childClip) return;

  if (node.kind === 'vbox') {
    layoutLinearChildren(effectiveRect, inner, node, expanded, true, ctx, clipRect, activeScrollKey);
  } else if (node.kind === 'hbox') {
    layoutLinearChildren(effectiveRect, inner, node, expanded, false, ctx, clipRect, activeScrollKey);
  } else if (node.kind === 'grid') {
    layoutGridChildren(effectiveRect, inner, node, expanded, ctx, clipRect, activeScrollKey);
  } else if (node.kind === 'zbox') {
    for (const ch of expanded) {
      const childRect =
        ch.node.pos === 'abs'
          ? resolveAbsRect(ch.node, inner)
          : {
              x: inner.x,
              y: inner.y,
              w: resolveCrossSize(ch.node.wType, ch.node.wVal, inner.w, ch.node.minW, ch.node.maxW),
              h: resolveCrossSize(ch.node.hType, ch.node.hVal, inner.h, ch.node.minH, ch.node.maxH)
            };
      walkNode(ch.node, childRect, ctx, ch.item, ch.itemIdx, childClip, activeScrollKey);
    }
  } else {
    // Visual node acting as padded container (e.g. `panel`)
    if (expanded.length === 1) {
      const ch = expanded[0];
      const cw = resolveCrossSize(ch.node.wType, ch.node.wVal, inner.w, ch.node.minW, ch.node.maxW);
      const chH = resolveCrossSize(ch.node.hType, ch.node.hVal, inner.h, ch.node.minH, ch.node.maxH);
      const align = node.align ?? 'start';
      const justify = node.justify ?? 'start';
      let cx = inner.x;
      let cy = inner.y;
      if (align === 'center') cx += (inner.w - cw) * 0.5;
      else if (align === 'end') cx += inner.w - cw;
      if (justify === 'center') cy += (inner.h - chH) * 0.5;
      else if (justify === 'end') cy += inner.h - chH;
      walkNode(ch.node, { x: cx, y: cy, w: cw, h: chH }, ctx, ch.item, ch.itemIdx, childClip, activeScrollKey);
    } else {
      layoutLinearChildren(effectiveRect, inner, node, expanded, true, ctx, childClip, activeScrollKey);
    }
  }
}

/**
 * Computes deterministic draw operations and pointer hit rectangles for a `QuadNode` screen
 * at the target logical viewport (`viewportW × viewportH`).
 */
export function evaluateQuadUi(
  root: QuadNode,
  viewportW: number,
  viewportH: number,
  state: QuadUiState,
  tokens: QuadTokens = QUAD_UI_TOKENS
): QuadLayoutResult {
  const ctx: WalkContext = {
    state,
    tokens,
    ops: [],
    hits: [],
    scrollContentHeights: {},
    scrollViewportHeights: {},
    autoSeq: 0
  };
  walkNode(root, { x: 0, y: 0, w: viewportW, h: viewportH }, ctx, undefined, undefined, undefined, undefined);
  return {
    ops: ctx.ops,
    hits: ctx.hits,
    scrollContentHeights: ctx.scrollContentHeights,
    scrollViewportHeights: ctx.scrollViewportHeights
  };
}

/** Convenience alias returning top-most hit rect for pointer `(x, y)` using reverse Z-order. */
export function hitTestQuadUi(layout: QuadLayoutResult, x: number, y: number): QuadHitRect | undefined {
  for (let i = layout.hits.length - 1; i >= 0; i--) {
    const h = layout.hits[i];
    const r = h.rect;
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return h;
    }
  }
  return undefined;
}
