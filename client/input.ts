import type { CardId } from '../shared/types.js';
import type { ArenaRenderer3D, DeployPreview } from './scene3d/renderer3d.js';

export interface InputCallbacks {
  getSelectedSlot: () => number | null;
  getSelectedCardId: () => CardId | null;
  isPreviewOrbit: () => boolean;
  selectSlot: (slot: number | null) => void;
  onDeployCard: (slot: number, worldX: number, worldY: number) => void;
  onPreviewChange: (preview: DeployPreview | null) => void;
  onDragGhostMove: (cardId: CardId | null, clientX: number, clientY: number) => void;
}

export class ArenaInput {
  private canvas: HTMLCanvasElement;
  private renderer: ArenaRenderer3D;
  private cb: InputCallbacks;
  private draggingSlot: number | null = null;
  private dragCardId: CardId | null = null;

  private orbiting = false;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  constructor(canvas: HTMLCanvasElement, renderer: ArenaRenderer3D, cb: InputCallbacks) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.cb = cb;
    this.bindCanvasEvents();
  }

  public startCardDrag(slot: number, cardId: CardId, clientX: number, clientY: number): void {
    this.draggingSlot = slot;
    this.dragCardId = cardId;
    this.cb.selectSlot(slot);
    this.cb.onDragGhostMove(cardId, clientX, clientY);
  }

  private canvasWorldFromClient(clientX: number, clientY: number): { wx: number; wy: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    return this.renderer.screenToWorld(clientX - rect.left, clientY - rect.top);
  }

  private bindCanvasEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.cb.isPreviewOrbit()) {
        this.orbiting = true;
        this.lastOrbitX = e.clientX;
        this.lastOrbitY = e.clientY;
        return;
      }
      const slot = this.cb.getSelectedSlot();
      const cardId = this.cb.getSelectedCardId();
      if (slot === null || !cardId) return;
      const world = this.canvasWorldFromClient(e.clientX, e.clientY);
      if (!world) return;
      this.cb.onDeployCard(slot, world.wx, world.wy);
      this.cb.onPreviewChange(null);
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.cb.isPreviewOrbit()) return;
        e.preventDefault();
        this.renderer.adjustPreviewOrbit(0, 0, e.deltaY);
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.orbiting && this.cb.isPreviewOrbit()) {
        const dx = e.clientX - this.lastOrbitX;
        const dy = e.clientY - this.lastOrbitY;
        this.lastOrbitX = e.clientX;
        this.lastOrbitY = e.clientY;
        this.renderer.adjustPreviewOrbit(dx, dy, 0);
        return;
      }

      const cardId = this.dragCardId ?? this.cb.getSelectedCardId();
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
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.draggingSlot === null) {
        this.cb.onPreviewChange(null);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.orbiting && this.cb.isPreviewOrbit()) {
        const dx = e.clientX - this.lastOrbitX;
        const dy = e.clientY - this.lastOrbitY;
        this.lastOrbitX = e.clientX;
        this.lastOrbitY = e.clientY;
        this.renderer.adjustPreviewOrbit(dx, dy, 0);
        return;
      }

      if (this.draggingSlot === null || !this.dragCardId) return;
      const world = this.canvasWorldFromClient(e.clientX, e.clientY);
      if (world) {
        this.cb.onPreviewChange({ cardId: this.dragCardId, worldX: world.wx, worldY: world.wy });
        this.cb.onDragGhostMove(null, e.clientX, e.clientY);
      } else {
        this.cb.onPreviewChange(null);
        this.cb.onDragGhostMove(this.dragCardId, e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointerup', (e) => {
      this.orbiting = false;
      if (this.draggingSlot === null) return;
      const slot = this.draggingSlot;
      this.draggingSlot = null;
      this.dragCardId = null;
      this.cb.onDragGhostMove(null, e.clientX, e.clientY);
      const world = this.canvasWorldFromClient(e.clientX, e.clientY);
      if (world) {
        this.cb.onDeployCard(slot, world.wx, world.wy);
      }
      this.cb.onPreviewChange(null);
    });

    window.addEventListener('pointercancel', () => {
      this.orbiting = false;
      this.draggingSlot = null;
      this.dragCardId = null;
      this.cb.onDragGhostMove(null, 0, 0);
      this.cb.onPreviewChange(null);
    });
  }
}
