import { CARD_DEFS } from '../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BRIDGES,
  isValidDeployPosition,
  RIVER_MAX_Y,
  RIVER_MIN_Y
} from '../shared/constants.js';
import type {
  CardId,
  GameStateSnapshot,
  ProjectileSnapshot,
  Side,
  TowerSnapshot,
  TrapSnapshot,
  UnitKind,
  UnitSnapshot,
  VfxEvent
} from '../shared/types.js';
import { ParticleSystem } from './particles.js';

export interface DeployPreview {
  cardId: CardId;
  worldX: number;
  worldY: number;
}

interface EntityVisualState {
  visX: number;
  visY: number;
  lastHp: number;
  trailHp: number;
  hitFlash: number;
  walkPhase: number;
  recoil: number;
  smokeCooldown: number;
}

type SpriteKey =
  | 'tower_princess_blue'
  | 'tower_princess_red'
  | 'tower_king_blue'
  | 'tower_king_red'
  | 'wild_dog'
  | 'weak_wild_dog'
  | 'disco_zombie'
  | 'roller_charger'
  | 'club_drone'
  | 'pe_juggernaut'
  | 'archery_senior'
  | 'campus_tesla'
  | 'hidden_spikes';

const SPRITE_KEYS: SpriteKey[] = [
  'tower_princess_blue',
  'tower_princess_red',
  'tower_king_blue',
  'tower_king_red',
  'wild_dog',
  'weak_wild_dog',
  'disco_zombie',
  'roller_charger',
  'club_drone',
  'pe_juggernaut',
  'archery_senior',
  'campus_tesla',
  'hidden_spikes'
];

export class ArenaRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 360;
  private height = 640;
  private mySide: Side = 0;

  private arenaImg: HTMLImageElement | null = null;
  private arenaImgReady = false;
  private sprites = new Map<SpriteKey, { img: HTMLImageElement; ready: boolean }>();

  private unitVis = new Map<string, EntityVisualState>();
  private towerVis = new Map<string, EntityVisualState>();
  private seenVfxIds = new Set<string>();
  private particles = new ParticleSystem();

  private shakeTimer = 0;
  private shakeIntensity = 0;
  private lastFrameMs = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = ctx;
    this.preloadArenaArt();
    this.preloadSprites();
    this.resize();
  }

  private preloadArenaArt(): void {
    const img = new Image();
    img.onload = () => {
      this.arenaImgReady = true;
    };
    img.src = '/art/arena-campus.png';
    this.arenaImg = img;
  }

  private preloadSprites(): void {
    for (const key of SPRITE_KEYS) {
      const entry = { img: new Image(), ready: false };
      entry.img.onload = () => {
        entry.ready = true;
      };
      entry.img.src = `/art/sprites/${key}.png`;
      this.sprites.set(key, entry);
    }
  }

  private getSprite(key: SpriteKey): HTMLImageElement | null {
    const entry = this.sprites.get(key);
    return entry && entry.ready ? entry.img : null;
  }

  public resetMatchState(): void {
    this.unitVis.clear();
    this.towerVis.clear();
    this.seenVfxIds.clear();
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
  }

  public triggerShake(intensity: number, duration = 0.25): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public setMySide(side: Side): void {
    this.mySide = side;
  }

  public worldToScreen(wx: number, wy: number): { sx: number; sy: number } {
    const nx = this.mySide === 0 ? wx : ARENA_WIDTH - wx;
    const ny = this.mySide === 0 ? wy : ARENA_HEIGHT - wy;
    return {
      sx: (nx / ARENA_WIDTH) * this.width,
      sy: (ny / ARENA_HEIGHT) * this.height
    };
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    const nx = (sx / this.width) * ARENA_WIDTH;
    const ny = (sy / this.height) * ARENA_HEIGHT;
    return {
      wx: this.mySide === 0 ? nx : ARENA_WIDTH - nx,
      wy: this.mySide === 0 ? ny : ARENA_HEIGHT - ny
    };
  }

  private unitScale(): number {
    return Math.min(this.width / ARENA_WIDTH, this.height / ARENA_HEIGHT);
  }

  public render(
    snap: GameStateSnapshot | null,
    selectedCard: CardId | null,
    preview: DeployPreview | null,
    timeSec: number
  ): void {
    const nowMs = timeSec * 1000;
    const dt =
      this.lastFrameMs > 0
        ? Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000))
        : 0.016;
    this.lastFrameMs = nowMs;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    ctx.save();
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const mag = this.shakeIntensity * (this.shakeTimer / 0.25);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
    }

    this.drawCampusArena(timeSec);

    if (snap) {
      this.mySide = snap.mySide;
      this.syncVisualStates(snap, dt);

      if (selectedCard) {
        this.drawDeployMask(snap, selectedCard);
      }

      // 1. Traps (ground layer)
      for (const trap of snap.traps) {
        this.drawTrap(trap, snap.mySide, timeSec);
      }

      // 2. Depth-sorted ground units & towers (painter's algorithm top-to-bottom on screen)
      type DrawItem =
        | { kind: 'tower'; screenY: number; tower: TowerSnapshot }
        | { kind: 'unit'; screenY: number; unit: UnitSnapshot };

      const drawList: DrawItem[] = [];
      for (const tower of snap.towers) {
        const { sy } = this.worldToScreen(tower.x, tower.y);
        drawList.push({ kind: 'tower', screenY: sy, tower });
      }
      for (const u of snap.units) {
        if (u.layer === 'air') continue;
        const vis = this.unitVis.get(u.id);
        const { sy } = this.worldToScreen(vis ? vis.visX : u.x, vis ? vis.visY : u.y);
        drawList.push({ kind: 'unit', screenY: sy, unit: u });
      }
      drawList.sort((a, b) => a.screenY - b.screenY);

      for (const item of drawList) {
        if (item.kind === 'tower') {
          this.drawTower(item.tower, snap.mySide, timeSec);
        } else {
          this.drawUnit(item.unit, snap.mySide, timeSec);
        }
      }

      // 3. Air units always on top of ground layer
      for (const u of snap.units) {
        if (u.layer === 'air') {
          this.drawUnit(u, snap.mySide, timeSec);
        }
      }

      // 4. Projectiles
      for (const p of snap.projectiles) {
        this.drawProjectile(p);
      }

      // 5. VFX & Comic Callouts
      for (const v of snap.vfx) {
        this.drawVfx(v);
      }

      // 6. Active pointer preview (with solid center drop pin)
      if (preview) {
        this.drawDeployPreview(snap, preview, timeSec);
      }
    }

    this.particles.update(dt, this.width, this.height);
    this.particles.draw(ctx);

    ctx.restore();
  }

  private syncVisualStates(snap: GameStateSnapshot, dt: number): void {
    const activeUnits = new Set<string>();
    const lerpAlpha = 1 - Math.exp(-18 * dt);

    for (const u of snap.units) {
      activeUnits.add(u.id);
      let vis = this.unitVis.get(u.id);
      if (!vis) {
        vis = {
          visX: u.x,
          visY: u.y,
          lastHp: u.hp,
          trailHp: u.hp,
          hitFlash: 0,
          walkPhase: Math.random() * Math.PI * 2,
          recoil: 0,
          smokeCooldown: 0
        };
        this.unitVis.set(u.id, vis);
      } else {
        const jump = Math.hypot(u.x - vis.visX, u.y - vis.visY);
        if (jump > 4.0) {
          vis.visX = u.x;
          visYReset: {
            vis.visY = u.y;
            break visYReset;
          }
        } else {
          vis.visX += (u.x - vis.visX) * lerpAlpha;
          vis.visY += (u.y - vis.visY) * lerpAlpha;
          if (jump > 0.015 && u.deployTimer <= 0 && u.stunTimer <= 0) {
            vis.walkPhase += dt * (u.charging ? 18 : 11);
          }
        }
        if (u.hp < vis.lastHp) {
          vis.hitFlash = 0.09;
        }
        vis.lastHp = u.hp;
        vis.trailHp += (u.hp - vis.trailHp) * (1 - Math.exp(-5 * dt));
        vis.hitFlash = Math.max(0, vis.hitFlash - dt);

        if (u.charging && Math.random() < 0.45) {
          const { sx, sy } = this.worldToScreen(vis.visX, vis.visY);
          this.particles.spawnBurst(sx, sy + 6, 1, {
            color: Math.random() < 0.5 ? '#f472b6' : '#fde047',
            speedMin: 15,
            speedMax: 45,
            sizeMin: 2,
            sizeMax: 4,
            life: 0.25,
            gravity: 0,
            kind: 'spark'
          });
        }
      }
    }
    for (const id of this.unitVis.keys()) {
      if (!activeUnits.has(id)) {
        this.unitVis.delete(id);
      }
    }

    for (const t of snap.towers) {
      let vis = this.towerVis.get(t.id);
      if (!vis) {
        vis = {
          visX: t.x,
          visY: t.y,
          lastHp: t.hp,
          trailHp: t.hp,
          hitFlash: 0,
          walkPhase: 0,
          recoil: 0,
          smokeCooldown: 0
        };
        this.towerVis.set(t.id, vis);
      } else {
        if (t.hp < vis.lastHp) {
          vis.hitFlash = 0.1;
          vis.recoil = 1.0;
        }
        vis.lastHp = t.hp;
        vis.trailHp += (t.hp - vis.trailHp) * (1 - Math.exp(-4.5 * dt));
        vis.hitFlash = Math.max(0, vis.hitFlash - dt);
        vis.recoil = Math.max(0, vis.recoil - dt * 5);

        if (!t.destroyed && t.hp < t.maxHp * 0.5) {
          vis.smokeCooldown -= dt;
          if (vis.smokeCooldown <= 0) {
            vis.smokeCooldown = 0.22;
            const { sx, sy } = this.worldToScreen(t.x, t.y);
            this.particles.spawnSmoke(sx, sy - 14);
          }
        }
      }
    }

    for (const v of snap.vfx) {
      if (this.seenVfxIds.has(v.id)) continue;
      this.seenVfxIds.add(v.id);
      const { sx, sy } = this.worldToScreen(v.x, v.y);

      if (v.kind === 'crown_explosion') {
        this.triggerShake(7, 0.35);
        this.particles.spawnBurst(sx, sy, 22, {
          color: '#fde047',
          speedMin: 60,
          speedMax: 180,
          sizeMin: 4,
          sizeMax: 8,
          life: 0.75,
          kind: 'shard'
        });
        this.particles.spawnBurst(sx, sy, 14, {
          color: '#fb923c',
          speedMin: 40,
          speedMax: 130,
          sizeMin: 4,
          sizeMax: 7,
          life: 0.65,
          kind: 'circle'
        });
        this.particles.spawnFlyingCrown(sx, sy - 12);
      } else if (v.kind === 'emp_blast') {
        this.triggerShake(4.5, 0.22);
        this.particles.spawnBurst(sx, sy, 18, {
          color: '#38bdf8',
          speedMin: 55,
          speedMax: 165,
          sizeMin: 3,
          sizeMax: 6,
          life: 0.45,
          gravity: 0,
          kind: 'spark'
        });
      } else if (v.kind === 'spike_pop') {
        this.triggerShake(3, 0.14);
        this.particles.spawnBurst(sx, sy, 12, {
          color: '#22d3ee',
          speedMin: 40,
          speedMax: 120,
          sizeMin: 2.5,
          sizeMax: 5,
          life: 0.4,
          kind: 'shard'
        });
      } else if (v.kind === 'summon_burst') {
        this.particles.spawnBurst(sx, sy, 14, {
          color: '#34d399',
          speedMin: 35,
          speedMax: 110,
          sizeMin: 3,
          sizeMax: 6,
          life: 0.5,
          gravity: -20,
          kind: 'circle'
        });
      }
    }
    if (this.seenVfxIds.size > 500) {
      this.seenVfxIds.clear();
    }
  }

  private drawCampusArena(timeSec: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    if (this.arenaImgReady && this.arenaImg) {
      ctx.drawImage(this.arenaImg, 0, 0, w, h);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#58a846');
      grad.addColorStop(0.5, '#6fc057');
      grad.addColorStop(1, '#4f9d3f');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const trackW = (0.8 / ARENA_WIDTH) * w;
      ctx.fillStyle = '#c2410c';
      ctx.fillRect(0, 0, trackW, h);
      ctx.fillRect(w - trackW, 0, trackW, h);

      for (const b of BRIDGES) {
        const left = this.worldToScreen(b.xMin + 0.15, 2);
        const right = this.worldToScreen(b.xMax - 0.15, ARENA_HEIGHT - 2);
        ctx.fillStyle = 'rgba(254, 243, 199, 0.35)';
        ctx.fillRect(Math.min(left.sx, right.sx), 0, Math.abs(right.sx - left.sx), h);
      }
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 2; x < ARENA_WIDTH; x += 2) {
      const { sx } = this.worldToScreen(x, 0);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    for (let y = 2; y < ARENA_HEIGHT; y += 2) {
      const { sy } = this.worldToScreen(0, y);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    const rTop = this.worldToScreen(0, RIVER_MIN_Y).sy;
    const rBot = this.worldToScreen(0, RIVER_MAX_Y).sy;
    const ry = Math.min(rTop, rBot);
    const rh = Math.abs(rBot - rTop);

    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.22)';
    ctx.fillRect(0, ry, w, rh);

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.58)';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const offset = ((timeSec * 32 + i * 65) % (w + 60)) - 30;
      const waveY = ry + rh * (0.24 + (i % 3) * 0.24);
      ctx.beginPath();
      ctx.moveTo(offset, waveY);
      ctx.quadraticCurveTo(offset + 12, waveY - 3, offset + 24, waveY);
      ctx.stroke();
    }

    for (const b of BRIDGES) {
      const p1 = this.worldToScreen(b.xMin, RIVER_MIN_Y - 0.22);
      const p2 = this.worldToScreen(b.xMax, RIVER_MAX_Y + 0.22);
      const bx = Math.min(p1.sx, p2.sx);
      const by = Math.min(p1.sy, p2.sy);
      const bw = Math.abs(p2.sx - p1.sx);
      const bh = Math.abs(p2.sy - p1.sy);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
      ctx.fillRect(bx + 4, by + 6, bw, bh);

      ctx.fillStyle = '#92400e';
      ctx.beginPath();
      ctx.roundRect(bx, by + 3, bw, bh, 4);
      ctx.fill();

      ctx.fillStyle = '#d97706';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh - 3, 4);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(69, 26, 3, 0.45)';
      ctx.lineWidth = 1.2;
      for (let k = 1; k < 5; k++) {
        const py = by + ((bh - 3) * k) / 5;
        ctx.beginPath();
        ctx.moveTo(bx + 3, py);
        ctx.lineTo(bx + bw - 3, py);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawDeployMask(snap: GameStateSnapshot, cardId: CardId): void {
    const card = CARD_DEFS[cardId];
    if (!card || card.kind === 'spell') return;

    const ctx = this.ctx;
    const enemySide: Side = snap.mySide === 0 ? 1 : 0;
    const enemyTowers = snap.towers.filter((t) => t.owner === enemySide);
    const leftDown = enemyTowers.some(
      (t) => t.destroyed && t.x < ARENA_WIDTH / 2 && t.role !== 'king'
    );
    const rightDown = enemyTowers.some(
      (t) => t.destroyed && t.x > ARENA_WIDTH / 2 && t.role !== 'king'
    );

    ctx.save();
    ctx.fillStyle = 'rgba(220, 38, 38, 0.28)';
    const enemyMinY = snap.mySide === 0 ? 0 : RIVER_MIN_Y;
    const enemyMaxY = snap.mySide === 0 ? RIVER_MAX_Y : ARENA_HEIGHT;
    const pStart = this.worldToScreen(0, enemyMinY);
    const pEnd = this.worldToScreen(ARENA_WIDTH, enemyMaxY);
    ctx.fillRect(
      Math.min(pStart.sx, pEnd.sx),
      Math.min(pStart.sy, pEnd.sy),
      Math.abs(pEnd.sx - pStart.sx),
      Math.abs(pEnd.sy - pStart.sy)
    );

    ctx.fillStyle = 'rgba(34, 197, 94, 0.25)';
    const pocketY1 = snap.mySide === 0 ? 9.0 : RIVER_MAX_Y + 0.2;
    const pocketY2 = snap.mySide === 0 ? RIVER_MIN_Y - 0.2 : 23.0;
    if (leftDown) {
      const a = this.worldToScreen(0.5, pocketY1);
      const b = this.worldToScreen(ARENA_WIDTH / 2, pocketY2);
      ctx.fillRect(Math.min(a.sx, b.sx), Math.min(a.sy, b.sy), Math.abs(b.sx - a.sx), Math.abs(b.sy - a.sy));
    }
    if (rightDown) {
      const a = this.worldToScreen(ARENA_WIDTH / 2, pocketY1);
      const b = this.worldToScreen(ARENA_WIDTH - 0.5, pocketY2);
      ctx.fillRect(Math.min(a.sx, b.sx), Math.min(a.sy, b.sy), Math.abs(b.sx - a.sx), Math.abs(b.sy - a.sy));
    }
    ctx.restore();
  }

  private drawDeployPreview(snap: GameStateSnapshot, preview: DeployPreview, timeSec: number): void {
    const card = CARD_DEFS[preview.cardId];
    if (!card) return;
    const check = isValidDeployPosition(
      snap.mySide,
      preview.worldX,
      preview.worldY,
      card,
      snap.towers
    );
    const { sx, sy } = this.worldToScreen(preview.worldX, preview.worldY);
    const scale = this.unitScale();
    const radius =
      (card.spell?.radius ?? card.trap?.triggerRadius ?? card.unit?.range ?? 1.2) * scale;

    const ctx = this.ctx;
    ctx.save();

    // 1. Tile highlight under exact world cell
    const tileX = Math.floor(preview.worldX);
    const tileY = Math.floor(preview.worldY);
    const tA = this.worldToScreen(tileX, tileY);
    const tB = this.worldToScreen(tileX + 1, tileY + 1);
    ctx.fillStyle = check.ok ? 'rgba(253, 224, 71, 0.22)' : 'rgba(239, 68, 68, 0.25)';
    ctx.fillRect(
      Math.min(tA.sx, tB.sx),
      Math.min(tA.sy, tB.sy),
      Math.abs(tB.sx - tA.sx),
      Math.abs(tB.sy - tA.sy)
    );

    // 2. Outer AoE / Range dashed circle
    const outerR = Math.max(20, radius);
    ctx.beginPath();
    ctx.arc(sx, sy, outerR, 0, Math.PI * 2);
    ctx.fillStyle = check.ok ? 'rgba(56, 189, 248, 0.16)' : 'rgba(239, 68, 68, 0.26)';
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = check.ok ? '#38bdf8' : '#ef4444';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.setLineDash([]);

    // Range rim hint
    const rangeTag =
      card.kind === 'spell' ? '爆炸范围' : card.kind === 'trap' ? '触发范围' : '攻击范围';
    ctx.font = '800 9.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = check.ok ? 'rgba(224, 242, 254, 0.85)' : '#fecaca';
    ctx.fillText(rangeTag, sx, sy + outerR + 11);

    // 3. UNMISTAKABLE SOLID CENTER DROP PIN (实心落点)
    const pulseR = 13 + Math.sin(timeSec * 8) * 2.2;
    const pinColor = check.ok ? '#fde047' : '#ef4444';
    const ringColor = check.ok ? '#22d3ee' : '#fca5a5';

    // Pulsing target halo
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(sx, sy, pulseR, 0, Math.PI * 2);
    ctx.stroke();

    // 4-way crosshair ticks
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3.2;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx * 9, sy + dy * 9);
      ctx.lineTo(sx + dx * 16, sy + dy * 16);
      ctx.stroke();
    }
    ctx.strokeStyle = pinColor;
    ctx.lineWidth = 1.8;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx * 9, sy + dy * 9);
      ctx.lineTo(sx + dx * 16, sy + dy * 16);
      ctx.stroke();
    }

    // Solid center dot (实心点)
    ctx.fillStyle = pinColor;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(sx, sy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Specular white core dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sx - 1.5, sy - 1.5, 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Label right above solid dot
    const msg = check.ok ? `落点 · ${card.name}` : '不可部署';
    ctx.font = '900 11.5px sans-serif';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3.6;
    ctx.strokeText(msg, sx, sy - 18);
    ctx.fillStyle = check.ok ? '#fde047' : '#fecaca';
    ctx.fillText(msg, sx, sy - 18);
    ctx.restore();
  }

  private drawTower(tower: TowerSnapshot, mySide: Side, timeSec: number): void {
    const ctx = this.ctx;
    const { sx, sy } = this.worldToScreen(tower.x, tower.y);
    const scale = this.unitScale();
    const r = tower.radius * scale;
    const isMine = tower.owner === mySide;
    const vis = this.towerVis.get(tower.id);
    const recoilY = vis ? vis.recoil * 3 : 0;
    const atkBounce = tower.attackAnim > 0 ? Math.sin((tower.attackAnim / 0.22) * Math.PI) * 2.5 : 0;

    ctx.save();
    if (tower.destroyed) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.beginPath();
      ctx.ellipse(sx + 3, sy + 6, r * 1.05, r * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#475569';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(sx - r * 0.85, sy - r * 0.5, r * 1.7, r * 1.1, 8);
      ctx.fill();
      ctx.stroke();

      ctx.font = '800 10px sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.textAlign = 'center';
      ctx.strokeText(`${tower.name} (已破)`, sx, sy + 4);
      ctx.fillText(`${tower.name} (已破)`, sx, sy + 4);
      ctx.restore();
      return;
    }

    // 1. Soft 2.5D Ground Drop Shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
    ctx.beginPath();
    ctx.ellipse(sx + 4, sy + r * 0.65, r * 1.25, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();

    // Awake aura ring for King Tower
    if (tower.role === 'king' && tower.awake) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(sx, sy + r * 0.48, r * 1.22 + Math.sin(timeSec * 5) * 2, r * 0.64, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 2. Draw Real 2.5D Miniature Building Sprite!
    const spriteKey: SpriteKey =
      tower.role === 'king'
        ? isMine
          ? 'tower_king_blue'
          : 'tower_king_red'
        : isMine
          ? 'tower_princess_blue'
          : 'tower_princess_red';

    const sprite = this.getSprite(spriteKey);
    const drawSize = r * (tower.role === 'king' ? 2.85 : 2.95);
    const drawX = sx - drawSize / 2;
    const drawY = sy - drawSize * 0.72 + recoilY - atkBounce;

    if (sprite) {
      ctx.save();
      if (vis && vis.hitFlash > 0) {
        ctx.filter = 'brightness(2.3) contrast(1.1)';
      }
      ctx.drawImage(sprite, drawX, drawY, drawSize, drawSize);
      ctx.restore();
    } else {
      ctx.fillStyle = isMine ? '#2563eb' : '#dc2626';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(sx - r, sy - r * 0.9, r * 2, r * 1.8, 10);
      ctx.fill();
      ctx.stroke();
    }

    // Dormant floating Zzz for sleeping King Tower
    if (tower.role === 'king' && !tower.awake) {
      const zY = drawY + 12 + Math.sin(timeSec * 3.2) * 3;
      ctx.font = '900 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.2;
      ctx.strokeText('Zzz', sx + r * 0.48, zY);
      ctx.fillStyle = '#93c5fd';
      ctx.fillText('Zzz', sx + r * 0.48, zY);
    }

    // Cracks when below 50% HP
    if (tower.hp < tower.maxHp * 0.5) {
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx - r * 0.35, sy - r * 0.1);
      ctx.lineTo(sx - r * 0.1, sy + r * 0.15);
      ctx.lineTo(sx + r * 0.15, sy + r * 0.02);
      ctx.stroke();
    }

    // 3. Glossy 3D HP bar WITH LIVE NUMERIC HP!
    this.drawHpBar(
      sx,
      drawY - 8,
      Math.max(54, r * 2.45),
      13.5,
      tower.hp,
      vis ? vis.trailHp : tower.hp,
      tower.maxHp,
      isMine,
      true
    );
    ctx.restore();
  }

  private drawTrap(trap: TrapSnapshot, mySide: Side, timeSec: number): void {
    const ctx = this.ctx;
    const { sx, sy } = this.worldToScreen(trap.x, trap.y);
    const scale = this.unitScale();
    const isMine = trap.owner === mySide;
    const r = trap.triggerRadius * scale;
    const sprite = this.getSprite('hidden_spikes');

    ctx.save();
    if (!trap.revealed && isMine) {
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(6, 182, 212, 0.16)';
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);

      if (sprite) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        const sz = Math.max(26, r * 1.15);
        ctx.drawImage(sprite, sx - sz / 2, sy - sz * 0.62, sz, sz);
        ctx.restore();
      }

      const lifeRatio = Math.max(0, trap.lifeTimer / trap.maxLife);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(sx, sy, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
      ctx.stroke();

      ctx.font = '800 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.strokeText(`隐形(${trap.charges})`, sx, sy + r + 10);
      ctx.fillStyle = '#a5f3fc';
      ctx.fillText(`隐形(${trap.charges})`, sx, sy + r + 10);
    } else {
      const pulse = trap.triggeredFlash > 0 ? 1.25 : 1 + Math.sin(timeSec * 8) * 0.05;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.88, 0, Math.PI * 2);
      ctx.fillStyle = isMine ? 'rgba(6, 182, 212, 0.25)' : 'rgba(244, 63, 94, 0.3)';
      ctx.fill();
      ctx.strokeStyle = isMine ? '#22d3ee' : '#fb7185';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      if (sprite) {
        const sz = Math.max(32, r * 1.38) * pulse;
        ctx.drawImage(sprite, sx - sz / 2, sy - sz * 0.65, sz, sz);
      }

      ctx.font = '800 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.strokeText('已显形地刺', sx, sy + r + 9);
      ctx.fillStyle = '#fda4af';
      ctx.fillText('已显形地刺', sx, sy + r + 9);
    }
    ctx.restore();
  }

  private getUnitSpriteSizeFactor(kind: UnitKind): number {
    switch (kind) {
      case 'disco_zombie':
        return 3.35;
      case 'pe_juggernaut':
        return 3.15;
      case 'campus_tesla':
        return 2.95;
      case 'club_drone':
        return 3.0;
      case 'archery_senior':
        return 3.1;
      case 'roller_charger':
        return 3.0;
      case 'wild_dog':
        return 2.95;
      case 'weak_wild_dog':
        return 2.85;
      default:
        return 2.9;
    }
  }

  private drawUnit(u: UnitSnapshot, mySide: Side, timeSec: number): void {
    const ctx = this.ctx;
    const vis = this.unitVis.get(u.id);
    const wx = vis ? vis.visX : u.x;
    const wy = vis ? vis.visY : u.y;
    const { sx, sy } = this.worldToScreen(wx, wy);
    const scale = this.unitScale();
    const r = Math.max(9, u.radius * scale);
    const isMine = u.owner === mySide;
    const teamColor = isMine ? '#3b82f6' : '#ef4444';
    const teamLight = isMine ? '#93c5fd' : '#fca5a5';

    const airLift = u.layer === 'air' ? 18 + Math.sin(timeSec * 5) * 3 : 0;
    const walkBounce = vis && u.layer !== 'building' ? Math.abs(Math.sin(vis.walkPhase)) * 3.5 : 0;
    const stretch = vis && u.layer !== 'building' ? Math.sin(vis.walkPhase * 2) * 0.08 : 0;
    const lunge = u.attackAnim > 0 ? Math.sin((u.attackAnim / 0.25) * Math.PI) * 5.5 : 0;
    const screenDir = this.mySide === 0 ? 1 : -1;
    const lungeX = Math.cos(u.facing) * lunge * screenDir;
    const lungeY = Math.sin(u.facing) * lunge * screenDir;
    const faceSign = Math.cos(u.facing) * screenDir < -0.15 ? -1 : 1;

    ctx.save();

    if (u.deployTimer > 0) {
      ctx.globalAlpha = 0.72;
      const ratio = 1 - u.deployTimer / Math.max(0.1, u.maxDeployTime);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sy, r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();
    }

    if (u.detectRadius && u.deployTimer <= 0) {
      const radarR = u.detectRadius * scale;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, radarR, 0, Math.PI * 2);
      ctx.stroke();
      const sweep = (timeSec * 2.8) % (Math.PI * 2);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sx, sy, radarR, sweep, sweep + 0.75);
      ctx.stroke();
    }

    // 1. Contact shadow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.beginPath();
    ctx.ellipse(
      sx + 2,
      sy + r * 0.68,
      r * (u.layer === 'air' ? 0.78 : 1.02),
      r * 0.44,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // 2. Team-colored 3D base ring so ownership is crystal-clear
    ctx.fillStyle = isMine ? 'rgba(37, 99, 235, 0.35)' : 'rgba(220, 38, 38, 0.35)';
    ctx.strokeStyle = teamColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.45, r * 1.0, r * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = teamLight;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.42, r * 0.85, r * 0.36, 0, 0, Math.PI * 2);
    ctx.stroke();

    const bodyX = sx + lungeX;
    const bodyY = sy - airLift - walkBounce + lungeY;

    if (u.charging) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(bodyX, bodyY - r * 0.35, r * 1.25, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (u.stunTimer > 0) {
      ctx.strokeStyle = '#818cf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(bodyX, bodyY - r * 0.35, r * 1.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (u.kind === 'disco_zombie') {
      ctx.strokeStyle = isMine ? 'rgba(16, 185, 129, 0.85)' : 'rgba(244, 63, 94, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(sx, sy + r * 0.48, r * 1.25 + Math.sin(u.dancePhase * 2) * 2, r * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. Render real 2.5D Transparent Sprite!
    const spriteKey = u.kind as SpriteKey;
    const sprite = this.getSprite(spriteKey);
    const spriteSize = r * this.getUnitSpriteSizeFactor(u.kind);

    ctx.save();
    ctx.translate(bodyX, bodyY + r * 0.45);
    const danceTilt = u.kind === 'disco_zombie' ? Math.sin(u.dancePhase) * 0.1 : 0;
    const biteTilt =
      (u.kind === 'wild_dog' || u.kind === 'weak_wild_dog') && u.attackAnim > 0 ? 0.14 : 0;
    ctx.rotate(danceTilt + biteTilt * faceSign);
    ctx.scale(faceSign * (1 - stretch), 1 + stretch);

    if (vis && vis.hitFlash > 0) {
      ctx.filter = 'brightness(2.35) contrast(1.1)';
    }

    if (sprite) {
      ctx.drawImage(sprite, -spriteSize / 2, -spriteSize * 0.92, spriteSize, spriteSize);
    } else {
      ctx.fillStyle = teamColor;
      ctx.beginPath();
      ctx.arc(0, -r * 0.45, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (u.slowTimer > 0) {
      ctx.font = '800 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.strokeText('减速', bodyX, sy + r * 0.95 + 8);
      ctx.fillStyle = '#67e8f9';
      ctx.fillText('减速', bodyX, sy + r * 0.95 + 8);
    }

    const barTop = bodyY + r * 0.45 - spriteSize * 0.92 - 7;
    this.drawHpBar(
      bodyX,
      barTop,
      Math.max(26, r * 2.35),
      5.8,
      u.hp,
      vis ? vis.trailHp : u.hp,
      u.maxHp,
      isMine,
      false
    );
    ctx.restore();
  }

  private drawHpBar(
    cx: number,
    y: number,
    width: number,
    height: number,
    hp: number,
    trailHp: number,
    maxHp: number,
    isMine: boolean,
    showNumber: boolean
  ): void {
    const ctx = this.ctx;
    const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    const trailRatio = Math.max(ratio, Math.min(1, trailHp / Math.max(1, maxHp)));
    const x = cx - width / 2;

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(x - 1.5, y - 1.5, width + 3, height + 3, 4);
    ctx.fill();

    if (trailRatio > ratio) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.roundRect(x, y, width * trailRatio, height, 3);
      ctx.fill();
    }

    const barGrad = ctx.createLinearGradient(x, y, x, y + height);
    if (isMine) {
      barGrad.addColorStop(0, '#7dd3fc');
      barGrad.addColorStop(1, '#0284c7');
    } else {
      barGrad.addColorStop(0, '#fda4af');
      barGrad.addColorStop(1, '#e11d48');
    }
    ctx.fillStyle = barGrad;
    ctx.beginPath();
    ctx.roundRect(x, y, width * ratio, height, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillRect(x + 1, y, Math.max(0, width * ratio - 2), height * 0.36);

    if (showNumber) {
      ctx.font = '900 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      const txt = String(Math.max(0, Math.round(hp)));
      ctx.strokeText(txt, cx, y + height / 2 + 0.5);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, cx, y + height / 2 + 0.5);
    }
  }

  private drawProjectile(p: ProjectileSnapshot): void {
    const ctx = this.ctx;
    const { sx, sy } = this.worldToScreen(p.x, p.y);
    ctx.save();

    if (p.style === 'emp_pulse') {
      const arcLift = Math.sin(p.progress * Math.PI) * 38;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 6, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();

      const orbGrad = ctx.createRadialGradient(sx - 2, sy - arcLift - 2, 1, sx, sy - arcLift, 9);
      orbGrad.addColorStop(0, '#e0e7ff');
      orbGrad.addColorStop(0.5, '#6366f1');
      orbGrad.addColorStop(1, '#312e81');
      ctx.fillStyle = orbGrad;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy - arcLift, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const dest = this.worldToScreen(p.targetX, p.targetY);
      const r = (p.radius ?? 3.2) * this.unitScale();
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.65)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(dest.sx, dest.sy, r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.style === 'soccer') {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(sx, sy, 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.style === 'emp_bolt') {
      ctx.fillStyle = '#22d3ee';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = p.style === 'tower_shot' ? '#fde047' : '#f8fafc';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawVfx(v: VfxEvent): void {
    const ctx = this.ctx;
    const { sx, sy } = this.worldToScreen(v.x, v.y);
    const scale = this.unitScale();
    const progress = 1 - Math.max(0, v.ttl / Math.max(0.05, v.maxTtl));

    ctx.save();
    if (v.kind === 'callout' && v.text) {
      const popScale =
        progress < 0.16
          ? 0.6 + (progress / 0.16) * 0.65
          : progress < 0.3
            ? 1.25 - ((progress - 0.16) / 0.14) * 0.25
            : 1.0;
      const floatY = sy - progress * 26;
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, progress - 0.55) / 0.45);
      ctx.translate(sx, floatY);
      ctx.scale(popScale, popScale);

      ctx.font = '900 13px sans-serif';
      const tw = ctx.measureText(v.text).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = v.color ?? '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-tw / 2 - 8, -11, tw + 16, 22, 11);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = v.color ?? '#fde047';
      ctx.fillText(v.text, 0, 1);
    } else if (
      v.kind === 'emp_blast' ||
      v.kind === 'spike_pop' ||
      v.kind === 'summon_burst' ||
      v.kind === 'reveal_ping' ||
      v.kind === 'crown_explosion'
    ) {
      const r = (v.radius ?? 1.8) * scale * (0.4 + progress * 0.72);
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.strokeStyle = v.color ?? '#38bdf8';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (v.kind === 'bite_slash') {
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.strokeStyle = v.color ?? '#fbbf24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx - 9, sy - 7);
      ctx.lineTo(sx + 9, sy + 7);
      ctx.moveTo(sx + 9, sy - 7);
      ctx.lineTo(sx - 9, sy + 7);
      ctx.stroke();
    } else if (v.kind === 'deploy_ring') {
      const r = (v.radius ?? 1.0) * scale * (0.65 + progress * 0.45);
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.strokeStyle = v.color ?? '#22d3ee';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
