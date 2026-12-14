import type { CardId } from '../../shared/types.js';
import type { ArenaRenderer3D, DeployPreview } from '../scene3d/renderer3d.js';

export interface ArenaInputCallbacks {
  getSelectedSlot: () => number | null;
  getSelectedCardId: () => CardId | null;
  isPreviewOrbit: () => boolean;
  isMatchActive?: () => boolean;
  selectSlot: (slot: number | null) => void;
  onDeployCard: (slot: number, worldX: number, worldY: number) => void;
  onPreviewChange: (preview: DeployPreview | null) => void;
  onDragGhostMove: (cardId: CardId | null, clientX: number, clientY: number) => void;
}

/**
 * Pure 3D arena canvas pointer input & world raycast translator.
 * Only converts pointer coordinates into world coords and invokes injected callbacks.
 */
export class ArenaInput {
  private canvas: HTMLCanvasElement;
  private renderer: ArenaRenderer3D | null;
  private cb: ArenaInputCallbacks;

  private draggingSlot: number | null = null;
  private dragCardId: CardId | null = null;
  private activeDragPointerId: number | null = null;

  private orbitPointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;
  private cachedRect: DOMRect | null = null;

  constructor(canvas: HTMLCanvasElement, renderer: ArenaRenderer3D | null, cb: ArenaInputCallbacks) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.cb = cb;
    this.bindEvents();
  }

  public refreshRect(): void {
    this.cachedRect = this.canvas.getBoundingClientRect();
  }

  public startCardDrag(
    slot: number,
    cardId: CardId,
    clientX: number,
    clientY: number,
    pointerId?: number
  ): void {
    this.draggingSlot = slot;
    this.dragCardId = cardId;
    this.activeDragPointerId = pointerId ?? null;
    this.refreshRect();
    this.cb.selectSlot(slot);
    this.cb.onDragGhostMove(cardId, clientX, clientY);
  }

  public cancelDrag(): void {
    this.draggingSlot = null;
    this.dragCardId = null;
    this.activeDragPointerId = null;
    this.orbitPointers.clear();
    this.lastPinchDist = null;
    this.cb.onDragGhostMove(null, 0, 0);
    this.cb.onPreviewChange(null);
  }

  private getCanvasRect(): DOMRect {
    if (!this.cachedRect || this.cachedRect.width <= 0 || this.cachedRect.height <= 0) {
      this.cachedRect = this.canvas.getBoundingClientRect();
    }
    return this.cachedRect;
  }

  private canvasWorldFromClient(clientX: number, clientY: number): { wx: number; wy: number } | null {
    const rect = this.getCanvasRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    return this.renderer?.screenToWorld(clientX - rect.left, clientY - rect.top) ?? null;
  }

  private canDeployNow(): boolean {
    return this.cb.isMatchActive ? this.cb.isMatchActive() : true;
  }

  private computePinchDistance(): number | null {
    if (this.orbitPointers.size < 2) return null;
    const pts = Array.from(this.orbitPointers.values());
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  private readonly onCanvasPointerEnter = (): void => {
    this.refreshRect();
  };

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.refreshRect();

    if (this.cb.isPreviewOrbit()) {
      this.orbitPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.orbitPointers.size >= 2) {
        this.lastPinchDist = this.computePinchDistance();
      }
      return;
    }

    if (!this.canDeployNow()) return;
    const slot = this.cb.getSelectedSlot();
    const cardId = this.cb.getSelectedCardId();
    if (slot === null || !cardId) return;
    const world = this.canvasWorldFromClient(e.clientX, e.clientY);
    if (!world) return;
    this.cb.onDeployCard(slot, world.wx, world.wy);
    this.cb.onPreviewChange(null);
  };

  private readonly onCanvasWheel = (e: WheelEvent): void => {
    if (!this.cb.isPreviewOrbit()) return;
    e.preventDefault();
    this.renderer?.adjustPreviewOrbit(0, 0, e.deltaY);
  };

  private readonly onCanvasPointerMove = (e: PointerEvent): void => {
    if (this.orbitPointers.size > 0 || this.draggingSlot !== null) return;
    if (this.cb.isPreviewOrbit() || !this.canDeployNow()) {
      this.cb.onPreviewChange(null);
      return;
    }

    const cardId = this.cb.getSelectedCardId();
    if (!cardId) {
      this.cb.onPreviewChange(null);
      return;
    }
    const world = this.canvasWorldFromClient(e.clientX, e.clientY);
    if (world) {
      this.cb.onPreviewChange({ cardId, worldX: world.wx, worldY: world.wy });
    } else {
      this.cb.onPreviewChange(null);
    }
  };

  private readonly onCanvasPointerLeave = (): void => {
    if (this.draggingSlot === null) {
      this.cb.onPreviewChange(null);
    }
  };

  private readonly onWindowPointerMove = (e: PointerEvent): void => {
    if (this.cb.isPreviewOrbit() && this.orbitPointers.has(e.pointerId)) {
      const prev = this.orbitPointers.get(e.pointerId)!;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this.orbitPointers.size >= 2) {
        const dist = this.computePinchDistance();
        if (dist !== null && this.lastPinchDist !== null) {
          this.renderer?.adjustPreviewOrbit(0, 0, (this.lastPinchDist - dist) * 3.0);
        }
        this.lastPinchDist = dist;
      } else {
        this.renderer?.adjustPreviewOrbit(dx, dy, 0);
      }
      return;
    }

    if (this.draggingSlot === null || !this.dragCardId) return;
    if (this.activeDragPointerId !== null && e.pointerId !== this.activeDragPointerId) return;

    if (!this.canDeployNow()) {
      this.cancelDrag();
      return;
    }

    const world = this.canvasWorldFromClient(e.clientX, e.clientY);
    if (world) {
      this.cb.onPreviewChange({ cardId: this.dragCardId, worldX: world.wx, worldY: world.wy });
      this.cb.onDragGhostMove(null, e.clientX, e.clientY);
    } else {
      this.cb.onPreviewChange(null);
      this.cb.onDragGhostMove(this.dragCardId, e.clientX, e.clientY);
    }
  };

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (this.orbitPointers.has(e.pointerId)) {
      this.orbitPointers.delete(e.pointerId);
      this.lastPinchDist = this.orbitPointers.size >= 2 ? this.computePinchDistance() : null;
    }

    if (this.draggingSlot === null) return;
    if (this.activeDragPointerId !== null && e.pointerId !== this.activeDragPointerId) return;

    const slot = this.draggingSlot;
    this.draggingSlot = null;
    this.dragCardId = null;
    this.activeDragPointerId = null;
    this.cb.onDragGhostMove(null, e.clientX, e.clientY);

    if (this.canDeployNow()) {
      const world = this.canvasWorldFromClient(e.clientX, e.clientY);
      if (world) {
        this.cb.onDeployCard(slot, world.wx, world.wy);
      }
    }
    this.cb.onPreviewChange(null);
  };

  private readonly onWindowPointerCancel = (e: PointerEvent): void => {
    if (this.orbitPointers.has(e.pointerId)) {
      this.orbitPointers.delete(e.pointerId);
      this.lastPinchDist = this.orbitPointers.size >= 2 ? this.computePinchDistance() : null;
    }

    if (this.draggingSlot === null) return;
    if (this.activeDragPointerId !== null && e.pointerId !== this.activeDragPointerId) return;

    this.draggingSlot = null;
    this.dragCardId = null;
    this.activeDragPointerId = null;
    this.cb.onDragGhostMove(null, 0, 0);
    this.cb.onPreviewChange(null);
  };

  private readonly onWindowBlur = (): void => {
    if (this.draggingSlot !== null || this.orbitPointers.size > 0) {
      this.cancelDrag();
    }
  };

  private bindEvents(): void {
    this.canvas.addEventListener('pointerenter', this.onCanvasPointerEnter);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    this.canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);

    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerCancel);
    window.addEventListener('blur', this.onWindowBlur);
  }

  public dispose(): void {
    this.cancelDrag();
    this.canvas.removeEventListener('pointerenter', this.onCanvasPointerEnter);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('wheel', this.onCanvasWheel);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);

    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerCancel);
    window.removeEventListener('blur', this.onWindowBlur);
  }
}
