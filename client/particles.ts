export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'circle' | 'shard' | 'spark' | 'smoke' | 'petal' | 'crown';
  rotation: number;
  vRot: number;
}

export class ParticleSystem {
  private particles: Particle[] = [];
  private ambientTimer = 0;

  public spawnBurst(
    x: number,
    y: number,
    count: number,
    opts: {
      color: string;
      speedMin?: number;
      speedMax?: number;
      sizeMin?: number;
      sizeMax?: number;
      life?: number;
      gravity?: number;
      kind?: Particle['kind'];
    }
  ): void {
    const sMin = opts.speedMin ?? 25;
    const sMax = opts.speedMax ?? 110;
    const szMin = opts.sizeMin ?? 2.5;
    const szMax = opts.sizeMax ?? 6;
    const life = opts.life ?? 0.55;
    const gravity = opts.gravity ?? 120;
    const kind = opts.kind ?? 'circle';

    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 260) break;
      const angle = Math.random() * Math.PI * 2;
      const speed = sMin + Math.random() * (sMax - sMin);
      const maxLife = life * (0.75 + Math.random() * 0.5);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (gravity > 0 ? 35 : 0),
        size: szMin + Math.random() * (szMax - szMin),
        color: opts.color,
        alpha: 1,
        life: maxLife,
        maxLife,
        gravity,
        kind,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9
      });
    }
  }

  public spawnSmoke(x: number, y: number): void {
    if (this.particles.length >= 260) return;
    const maxLife = 0.85 + Math.random() * 0.4;
    this.particles.push({
      x: x + (Math.random() - 0.5) * 14,
      y,
      vx: (Math.random() - 0.5) * 14,
      vy: -22 - Math.random() * 18,
      size: 4 + Math.random() * 5,
      color: '#475569',
      alpha: 0.55,
      life: maxLife,
      maxLife,
      gravity: -8,
      kind: 'smoke',
      rotation: 0,
      vRot: 0
    });
  }

  public spawnFlyingCrown(x: number, y: number): void {
    this.particles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 20,
      vy: -155,
      size: 16,
      color: '#fde047',
      alpha: 1,
      life: 1.1,
      maxLife: 1.1,
      gravity: -40,
      kind: 'crown',
      rotation: -0.2,
      vRot: 0.5
    });
  }

  public update(dt: number, width: number, height: number): void {
    // Gentle sunlit campus sakura petals
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0 && this.particles.length < 220) {
      this.ambientTimer = 0.28;
      this.particles.push({
        x: Math.random() * width,
        y: -8,
        vx: 10 + Math.random() * 18,
        vy: 24 + Math.random() * 20,
        size: 3 + Math.random() * 2.5,
        color: Math.random() < 0.7 ? '#fbcfe8' : '#fef08a',
        alpha: 0.65,
        life: Math.max(4, height / 28),
        maxLife: Math.max(4, height / 28),
        gravity: 0,
        kind: 'petal',
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 3
      });
    }

    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.vRot * dt;
      if (p.kind === 'petal') {
        p.x += Math.sin(p.life * 3) * 8 * dt;
      }
      alive.push(p);
    }
    this.particles = alive;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const ratio = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = p.alpha * (p.kind === 'petal' ? Math.min(1, ratio * 2) : ratio);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);

      if (p.kind === 'petal') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'shard') {
        ctx.fillStyle = p.color;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.8);
        ctx.strokeRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.8);
      } else if (p.kind === 'spark') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.5, p.size * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'crown') {
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('👑', 0, 0);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (p.kind === 'smoke' ? 1.5 - ratio * 0.5 : 1), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }
}
