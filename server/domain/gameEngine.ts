import {
  BUYI_WILD_DOG_STATS,
  CARD_DEFS,
  validateDeck,
  WEAK_WILD_DOG_STATS
} from '../../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BRIDGES,
  DOUBLE_ELIXIR_START,
  ELIXIR_REGEN_BASE,
  ELIXIR_REGEN_DOUBLE,
  getTowerTemplates,
  isOnBridgeX,
  isValidDeployPosition,
  MAX_ELIXIR,
  MAX_SPELLS_IN_FLIGHT_PER_SIDE,
  MAX_TRAPS_PER_SIDE,
  MAX_UNITS_PER_SIDE,
  nearestBridgeX,
  OVERTIME_DURATION,
  REGULAR_DURATION,
  RIVER_MAX_Y,
  RIVER_MIN_Y,
  START_ELIXIR,
  TICK_DT
} from '../../shared/constants.js';
import {
  toWireProjectile,
  toWireTower,
  toWireTrap,
  toWireUnit
} from '../../shared/snapshotCodec.js';
import type {
  CardId,
  CardTag,
  GameStateSnapshot,
  LayerType,
  MatchPhase,
  ProjectileSnapshot,
  Side,
  TargetMode,
  TowerRole,
  TowerSnapshot,
  TrapSnapshot,
  UnitKind,
  UnitSnapshot,
  UnitStats,
  VfxEvent
} from '../../shared/types.js';

interface InternalTower extends TowerSnapshot {
  damage: number;
  attackInterval: number;
  attackCooldown: number;
  stunTimer: number;
  lockedTargetId?: string;
}

interface InternalUnit {
  id: string;
  owner: Side;
  kind: UnitKind;
  name: string;
  layer: LayerType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  damage: number;
  attackInterval: number;
  attackCooldown: number;
  range: number;
  moveSpeed: number;
  targets: TargetMode;
  radius: number;
  facing: number;
  charging: boolean;
  chargeOnEnemyHalf: boolean;
  chargeConsumed: boolean;
  chargeCooldown: number;
  chargeTime: number;
  chargeTimer: number;
  chargeProgress: number;
  chargeSpeedMultiplier: number;
  chargeDamageMultiplier: number;
  attackAnim: number;
  bitePhase: number;
  dancePhase: number;
  slowTimer: number;
  slowFactor: number;
  stunTimer: number;
  deployTimer: number;
  maxDeployTime: number;
  summonTimer: number;
  summonInterval: number;
  summonCount: number;
  summonUnitKind?: UnitKind;
  summonedOnDeploy: boolean;
  lifetime?: number;
  tags: CardTag[];
  projectileSpeed?: number;
  projectileStyle?: 'arrow' | 'soccer' | 'emp_bolt';
  detectRadius?: number;
  lockedTargetId?: string;
  lockedTargetKind?: 'unit' | 'tower' | 'trap';
}

interface InternalTrap {
  id: string;
  owner: Side;
  cardId: 'hidden_spikes';
  x: number;
  y: number;
  hp: number;
  revealed: boolean;
  charges: number;
  maxCharges: number;
  armTimer: number;
  rearmTimer: number;
  rearmCooldown: number;
  lifeTimer: number;
  maxLife: number;
  triggerRadius: number;
  damageRadius: number;
  damage: number;
  slowFactor: number;
  slowDuration: number;
  counterChargerMultiplier: number;
  counterSlowFactor: number;
  counterSlowDuration: number;
  triggeredFlash: number;
}

interface InternalProjectile {
  id: string;
  owner: Side;
  style: 'arrow' | 'soccer' | 'tower_shot' | 'emp_bolt' | 'emp_pulse';
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  targetId?: string;
  targetKind?: 'unit' | 'tower' | 'trap';
  speed: number;
  duration: number;
  elapsed: number;
  damage: number;
  empBonus?: boolean;
  spellCardId?: 'emp_pulse';
}

interface PlayerState {
  elixir: number;
  hand: CardId[];
  queue: CardId[];
}

export interface BotGameView {
  readonly tick: number;
  readonly elapsed: number;
  readonly phase: MatchPhase;
  readonly doubleElixir: boolean;
  readonly elixir: number;
  readonly hand: readonly CardId[];
  readonly towers: readonly TowerSnapshot[];
  readonly units: readonly BotUnitView[];
  readonly traps: readonly TrapSnapshot[];
  readonly vfx: readonly VfxEvent[];
}

export interface BotUnitView {
  readonly id: string;
  readonly owner: Side;
  readonly kind: UnitKind;
  readonly layer: LayerType;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly radius: number;
  readonly facing: number;
  readonly charging: boolean;
  readonly slowTimer: number;
  readonly stunTimer: number;
  readonly deployTimer: number;
  readonly tags: readonly CardTag[];
}

export interface ProtocolSyncConfig {
  deltaSync: boolean;
  keyframeIntervalTicks: number;
  omitStaticFields: boolean;
  oneShotVfx: boolean;
}

function generateDefaultSeed(): number {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    webCrypto.getRandomValues(buf);
    return (buf[0] % 0x7ffffffe) + 1;
  }
  return Math.floor(Math.random() * 0x7ffffffe) + 1;
}

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleArray<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

function floor2(val: number): number {
  return Math.floor(val * 100 + 1e-6) / 100;
}

export class GameEngine {
  public tick = 0;
  public elapsed = 0;
  public phase: MatchPhase = 'playing';
  public doubleElixir = false;
  public crowns: [number, number] = [0, 0];
  public winner: Side | 'draw' | null = null;
  public winReason = '';
  public readonly seed: number;
  public readonly initialDeck0: CardId[];
  public readonly initialDeck1: CardId[];

  private rng: () => number;
  private nextId = 1;
  private nextSecretId = 1;
  private infiniteElixirSides = new Set<Side>();
  private players: [PlayerState, PlayerState];
  private towers: InternalTower[] = [];
  private units: InternalUnit[] = [];
  private unitById = new Map<string, InternalUnit>();
  private traps: InternalTrap[] = [];
  private projectiles: InternalProjectile[] = [];
  private vfx: VfxEvent[] = [];

  constructor(
    deck0?: CardId[],
    deck1?: CardId[],
    options?: { skipShuffle?: boolean; infiniteElixirSides?: Side[]; seed?: number }
  ) {
    this.seed =
      typeof options?.seed === 'number' && Number.isFinite(options.seed)
        ? (options.seed >>> 0) || 1
        : generateDefaultSeed();
    this.rng = createSeededRng(this.seed);

    const d0 = validateDeck(deck0);
    const d1 = validateDeck(deck1);
    this.initialDeck0 = [...d0];
    this.initialDeck1 = [...d1];
    const order0 = options?.skipShuffle ? d0 : shuffleArray(d0, this.rng);
    const order1 = options?.skipShuffle ? d1 : shuffleArray(d1, this.rng);

    for (const side of options?.infiniteElixirSides ?? []) {
      this.infiniteElixirSides.add(side);
    }

    this.players = [
      {
        elixir: this.infiniteElixirSides.has(0) ? MAX_ELIXIR : START_ELIXIR,
        hand: order0.slice(0, 4),
        queue: order0.slice(4)
      },
      {
        elixir: this.infiniteElixirSides.has(1) ? MAX_ELIXIR : START_ELIXIR,
        hand: order1.slice(0, 4),
        queue: order1.slice(4)
      }
    ];

    this.initTowersForSide(0);
    this.initTowersForSide(1);
  }

  private genId(prefix: string): string {
    return `${prefix}_${this.nextId++}`;
  }

  private genSecretId(prefix: string): string {
    return `${prefix}_s${this.nextSecretId++}`;
  }

  private initTowersForSide(side: Side): void {
    for (const tpl of getTowerTemplates(side)) {
      this.towers.push({
        id: `tower_${side}_${tpl.role}`,
        owner: side,
        role: tpl.role,
        name: tpl.name,
        x: tpl.x,
        y: tpl.y,
        hp: tpl.maxHp,
        maxHp: tpl.maxHp,
        radius: tpl.radius,
        range: tpl.range,
        awake: tpl.role !== 'king',
        destroyed: false,
        attackAnim: 0,
        damage: tpl.damage,
        attackInterval: tpl.attackInterval,
        attackCooldown: 0,
        stunTimer: 0
      });
    }
  }

  public getPlayerElixir(side: Side): number {
    return this.players[side].elixir;
  }

  public getPlayerHand(side: Side): CardId[] {
    return this.players[side].hand;
  }

  public setElixirForTest(side: Side, value: number): void {
    this.players[side].elixir = Math.max(0, Math.min(MAX_ELIXIR, value));
  }

  public setInfiniteElixir(side: Side, enabled: boolean): void {
    if (enabled) {
      this.infiniteElixirSides.add(side);
      this.players[side].elixir = MAX_ELIXIR;
    } else {
      this.infiniteElixirSides.delete(side);
    }
  }

  public forceHandForTest(side: Side, hand: CardId[]): void {
    if (hand.length === 4) {
      this.players[side].hand = [...hand];
    }
  }

  public getInternalCounts(): { units: number; traps: number; projectiles: number } {
    return {
      units: this.units.length,
      traps: this.traps.length,
      projectiles: this.projectiles.length
    };
  }

  private emitVfx(
    kind: VfxEvent['kind'],
    x: number,
    y: number,
    opts?: {
      radius?: number;
      text?: string;
      color?: string;
      ttl?: number;
      visibleTo?: Side;
    }
  ): void {
    const ttl = opts?.ttl ?? 0.9;
    const id = opts?.visibleTo !== undefined ? this.genSecretId('pvfx') : this.genId('vfx');
    const ev: VfxEvent = {
      id,
      kind,
      x,
      y,
      ttl,
      maxTtl: ttl
    };
    if (opts?.radius !== undefined) ev.radius = round2(opts.radius);
    if (opts?.text !== undefined) ev.text = opts.text;
    if (opts?.color !== undefined) ev.color = opts.color;
    if (opts?.visibleTo !== undefined) ev.visibleTo = opts.visibleTo;
    this.vfx.push(ev);
  }

  public playCard(
    side: Side,
    slotIndex: number,
    x: number,
    y: number
  ): { ok: boolean; reason?: string } {
    if (this.phase === 'ended') {
      return { ok: false, reason: '对局已结束' };
    }
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3) {
      return { ok: false, reason: '无效卡牌槽位' };
    }

    const player = this.players[side];
    const cardId = player.hand[slotIndex];
    const card = typeof cardId === 'string' && Object.hasOwn(CARD_DEFS, cardId)
      ? CARD_DEFS[cardId]
      : undefined;
    if (!card) {
      return { ok: false, reason: '卡牌不存在' };
    }

    const isInf = this.infiniteElixirSides.has(side);
    if (!isInf && player.elixir + 1e-6 < card.cost) {
      return { ok: false, reason: '圣水不足' };
    }

    const posCheck = isValidDeployPosition(side, x, y, card, this.towers, {
      units: this.units,
      traps: this.traps
    });
    if (!posCheck.ok) {
      return { ok: false, reason: posCheck.reason ?? '无效部署位置' };
    }

    // Pre-check entity caps BEFORE deducting elixir or cycling hand
    if (card.kind === 'trap' && card.trap) {
      const ownedTrapCount = this.traps.filter(
        (tr) => tr.owner === side && tr.hp > 0 && tr.charges > 0
      ).length;
      if (ownedTrapCount >= MAX_TRAPS_PER_SIDE) {
        return { ok: false, reason: '场上己方陷阱已达上限' };
      }
    } else if (card.kind === 'spell' && card.spell) {
      const ownedSpellCount = this.projectiles.filter(
        (p) => p.owner === side && p.spellCardId !== undefined
      ).length;
      if (ownedSpellCount >= MAX_SPELLS_IN_FLIGHT_PER_SIDE) {
        return { ok: false, reason: '法术施放过于频繁，请稍候' };
      }
    } else if (card.unit) {
      const ownedUnitCount = this.units.filter((u) => u.owner === side && u.hp > 0).length;
      if (ownedUnitCount >= MAX_UNITS_PER_SIDE) {
        return { ok: false, reason: '场上己方单位已达上限' };
      }
    } else {
      return { ok: false, reason: '未知卡牌类型' };
    }

    // Deduct elixir (or keep capped in infinite mode) & cycle hand
    player.elixir = isInf ? MAX_ELIXIR : Math.max(0, player.elixir - card.cost);
    const nextCard = player.queue.shift();
    if (nextCard) {
      player.hand[slotIndex] = nextCard;
    }
    player.queue.push(cardId);

    // Spawn card effect
    if (card.kind === 'trap' && card.trap) {
      const t = card.trap;
      this.traps.push({
        id: this.genSecretId('trap'),
        owner: side,
        cardId: 'hidden_spikes',
        x,
        y,
        hp: 80,
        revealed: false,
        charges: t.charges,
        maxCharges: t.charges,
        armTimer: t.armTime,
        rearmTimer: 0,
        rearmCooldown: t.rearmCooldown,
        lifeTimer: t.lifetime,
        maxLife: t.lifetime,
        triggerRadius: t.triggerRadius,
        damageRadius: t.damageRadius,
        damage: t.damage,
        slowFactor: t.slowFactor,
        slowDuration: t.slowDuration,
        counterChargerMultiplier: t.counterChargerMultiplier,
        counterSlowFactor: t.counterSlowFactor,
        counterSlowDuration: t.counterSlowDuration,
        triggeredFlash: 0
      });
      // True stealth: ONLY visible to owner!
      this.emitVfx('deploy_ring', x, y, {
        radius: t.triggerRadius,
        color: '#22d3ee',
        ttl: 0.7,
        visibleTo: side
      });
      return { ok: true };
    }

    if (card.kind === 'spell' && card.spell) {
      const king = this.towers.find((t) => t.owner === side && t.role === 'king');
      const sx = king ? king.x : ARENA_WIDTH / 2;
      const sy = king ? king.y : side === 0 ? 28 : 4;
      this.projectiles.push({
        id: this.genId('proj'),
        owner: side,
        style: 'emp_pulse',
        startX: sx,
        startY: sy,
        x: sx,
        y: sy,
        targetX: x,
        targetY: y,
        speed: 0,
        duration: card.spell.travelTime,
        elapsed: 0,
        damage: card.spell.damage,
        spellCardId: 'emp_pulse'
      });
      return { ok: true };
    }

    if (card.unit) {
      this.spawnUnit(side, card.unit, x, y);
      this.emitVfx('deploy_ring', x, y, {
        radius: card.unit.radius + 0.5,
        color: card.accentColor,
        ttl: 0.6
      });
      return { ok: true };
    }

    return { ok: false, reason: '未知卡牌类型' };
  }

  private spawnUnit(
    owner: Side,
    stats: UnitStats,
    x: number,
    y: number,
    overrideDeployTime?: number
  ): InternalUnit | null {
    const ownedCount = this.units.filter((u) => u.owner === owner).length;
    if (ownedCount >= MAX_UNITS_PER_SIDE) return null;

    const clampedX = Math.max(0.7, Math.min(ARENA_WIDTH - 0.7, x));
    let clampedY = Math.max(1.0, Math.min(ARENA_HEIGHT - 1.0, y));
    if (stats.layer === 'ground' && clampedY >= RIVER_MIN_Y && clampedY <= RIVER_MAX_Y && !isOnBridgeX(clampedX)) {
      clampedY = owner === 0 ? RIVER_MAX_Y + 0.35 : RIVER_MIN_Y - 0.35;
    }

    const deployTime = overrideDeployTime ?? stats.deployTime;
    const unit: InternalUnit = {
      id: this.genId('unit'),
      owner,
      kind: stats.kind,
      name: stats.name,
      layer: stats.layer,
      x: clampedX,
      y: clampedY,
      hp: stats.hp,
      maxHp: stats.hp,
      damage: stats.damage,
      attackInterval: stats.attackInterval,
      attackCooldown: 0.15,
      range: stats.range,
      moveSpeed: stats.moveSpeed,
      targets: stats.targets,
      radius: stats.radius,
      facing: owner === 0 ? -Math.PI / 2 : Math.PI / 2,
      charging: false,
      chargeOnEnemyHalf: Boolean(stats.chargeOnEnemyHalf),
      chargeConsumed: false,
      chargeCooldown: 0,
      chargeTime: stats.chargeTime ?? 0,
      chargeTimer: 0,
      chargeProgress: 0,
      chargeSpeedMultiplier: stats.chargeSpeedMultiplier ?? 1,
      chargeDamageMultiplier: stats.chargeDamageMultiplier ?? 1,
      attackAnim: 0,
      bitePhase:
        stats.kind === 'wild_dog' || stats.kind === 'weak_wild_dog' || stats.kind === 'buyi_wild_dog'
          ? this.rng() * Math.PI * 2
          : 0,
      dancePhase: stats.kind === 'disco_zombie' ? this.rng() * Math.PI * 2 : 0,
      slowTimer: 0,
      slowFactor: 1,
      stunTimer: 0,
      deployTimer: deployTime,
      maxDeployTime: Math.max(0.1, deployTime),
      summonTimer: stats.summonInterval ?? 0,
      summonInterval: stats.summonInterval ?? 0,
      summonCount: stats.summonCount ?? 0,
      summonUnitKind: stats.summonUnitKind,
      summonedOnDeploy: false,
      lifetime: stats.lifetime,
      tags: [...stats.tags],
      projectileSpeed: stats.projectileSpeed,
      projectileStyle: stats.projectileStyle,
      detectRadius: stats.detectRadius
    };

    if (unit.layer !== 'building') {
      this.clampUnitBounds(unit);
    }
    this.units.push(unit);
    this.unitById.set(unit.id, unit);
    return unit;
  }

  private summonUnits(summoner: InternalUnit): void {
    const spawnStats =
      summoner.summonUnitKind === 'buyi_wild_dog' ? BUYI_WILD_DOG_STATS : WEAK_WILD_DOG_STATS;
    const count = Math.max(1, summoner.summonCount || 1);
    const forwardY = summoner.owner === 0 ? -0.9 : 0.9;
    const offsets: [number, number][] =
      count === 1
        ? [[0, summoner.owner === 0 ? -1.15 : 1.15]]
        : [
            [-0.85, forwardY * 0.5],
            [0, forwardY],
            [0.85, forwardY * 0.5]
          ];

    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const [ox, oy] = offsets[i % offsets.length];
      const u = this.spawnUnit(summoner.owner, spawnStats, summoner.x + ox, summoner.y + oy);
      if (u) spawned++;
    }
    if (spawned > 0) {
      const isBuyi = spawnStats.kind === 'buyi_wild_dog';
      this.emitVfx('summon_burst', summoner.x, summoner.y, {
        radius: 1.5,
        color: isBuyi ? '#3b82f6' : '#10b981',
        ttl: 0.75
      });
      this.emitVfx('callout', summoner.x, summoner.y - 0.9, {
        text: isBuyi ? '派出布依野狗!' : `召唤野狗 ×${spawned}`,
        color: isBuyi ? '#60a5fa' : '#34d399',
        ttl: 1.15
      });
    }
  }

  public step(dt = TICK_DT): void {
    if (this.phase === 'ended') return;

    this.tick++;
    this.elapsed += dt;

    // Phase transitions
    if (this.elapsed >= DOUBLE_ELIXIR_START) {
      this.doubleElixir = true;
    }
    if (this.phase === 'playing' && this.elapsed >= REGULAR_DURATION) {
      if (this.crowns[0] !== this.crowns[1]) {
        const winSide: Side = this.crowns[0] > this.crowns[1] ? 0 : 1;
        this.finishMatch(winSide, '时间到，王冠领先获胜！');
        return;
      }
      this.phase = 'overtime';
      this.doubleElixir = true;
      this.emitVfx('callout', ARENA_WIDTH / 2, ARENA_HEIGHT / 2, {
        text: '加时赛 · 突然死亡！',
        color: '#facc15',
        ttl: 1.8
      });
    } else if (
      this.phase === 'overtime' &&
      this.elapsed >= REGULAR_DURATION + OVERTIME_DURATION
    ) {
      this.resolveTiebreaker();
      return;
    }

    // Regenerate elixir
    const regen = (this.doubleElixir ? ELIXIR_REGEN_DOUBLE : ELIXIR_REGEN_BASE) * dt;
    this.players[0].elixir = this.infiniteElixirSides.has(0)
      ? MAX_ELIXIR
      : Math.min(MAX_ELIXIR, this.players[0].elixir + regen);
    this.players[1].elixir = this.infiniteElixirSides.has(1)
      ? MAX_ELIXIR
      : Math.min(MAX_ELIXIR, this.players[1].elixir + regen);

    this.updateUnits(dt);
    this.updateTowers(dt);
    this.updateTraps(dt);
    this.updateProjectiles(dt);
    this.cleanupAndCheckEnd(dt);
  }

  private updateUnits(dt: number): void {
    for (const u of this.units) {
      if (u.hp <= 0) continue;

      if (u.attackAnim > 0) u.attackAnim = Math.max(0, u.attackAnim - dt);
      if (u.stunTimer > 0) {
        u.stunTimer = Math.max(0, u.stunTimer - dt);
      } else if (u.attackCooldown > 0) {
        u.attackCooldown = Math.max(0, u.attackCooldown - dt);
      }
      if (u.chargeCooldown > 0) u.chargeCooldown = Math.max(0, u.chargeCooldown - dt);
      if (u.slowTimer > 0) {
        u.slowTimer = Math.max(0, u.slowTimer - dt);
        if (u.slowTimer === 0) u.slowFactor = 1;
        u.charging = false;
        u.chargeTimer = 0;
        u.chargeProgress = 0;
      }

      if (u.kind === 'wild_dog' || u.kind === 'weak_wild_dog' || u.kind === 'buyi_wild_dog') {
        u.bitePhase += dt * 11;
      }
      if (u.kind === 'disco_zombie') {
        u.dancePhase += dt * 7;
      }

      if (u.deployTimer > 0) {
        u.deployTimer = Math.max(0, u.deployTimer - dt);
        if (
          u.deployTimer === 0 &&
          u.stunTimer <= 0 &&
          u.summonInterval > 0 &&
          u.summonCount > 0 &&
          !u.summonedOnDeploy
        ) {
          u.summonedOnDeploy = true;
          this.summonUnits(u);
          u.summonTimer = u.summonInterval;
        }
        continue;
      }

      // Building HP decay over lifetime
      if (u.layer === 'building' && u.lifetime && u.lifetime > 0) {
        u.hp -= (u.maxHp / u.lifetime) * dt;
        if (u.hp <= 0) continue;
      }

      // Delayed deploy summon (if summoner was stunned when deployTimer reached 0)
      if (
        !u.summonedOnDeploy &&
        u.summonInterval > 0 &&
        u.summonCount > 0 &&
        u.stunTimer <= 0
      ) {
        u.summonedOnDeploy = true;
        this.summonUnits(u);
        u.summonTimer = u.summonInterval;
      }

      // Periodic summoner
      if (u.summonInterval > 0 && u.summonCount > 0 && u.stunTimer <= 0) {
        u.summonTimer -= dt;
        if (u.summonTimer <= 0) {
          this.summonUnits(u);
          u.summonTimer = u.summonInterval;
        }
      }

      if (u.stunTimer > 0) {
        u.charging = false;
        u.chargeTimer = 0;
        u.chargeProgress = 0;
        u.lockedTargetId = undefined;
        u.lockedTargetKind = undefined;
        if (u.chargeOnEnemyHalf && !u.chargeConsumed) {
          u.chargeCooldown = Math.max(u.chargeCooldown, 1.5);
        }
        continue;
      }

      if (u.damage <= 0 || u.range <= 0) {
        continue;
      }

      const target = this.findTargetForUnit(u);
      if (target) {
        const d = dist(u.x, u.y, target.x, target.y);
        if (d <= u.range + target.radius) {
          u.lockedTargetId = target.id;
          u.lockedTargetKind = target.kind;
          u.facing = Math.atan2(target.y - u.y, target.x - u.x);
          if (!u.charging && u.chargeTime > 0) {
            u.chargeTimer = 0;
            u.chargeProgress = 0;
          }
          if (u.attackCooldown <= 0) {
            this.performUnitAttack(u, target);
            u.attackCooldown = u.attackInterval;
          }
          continue;
        }

        // Move toward target
        if (u.moveSpeed > 0) {
          this.moveUnitToward(u, target.x, target.y, dt);
        }
      } else if (u.moveSpeed > 0) {
        u.lockedTargetId = undefined;
        u.lockedTargetKind = undefined;
        const fallback = this.getDefaultLaneObjective(u);
        this.moveUnitToward(u, fallback.x, fallback.y, dt);
      }
    }

    // Soft separation between mobile units (AABB + squared-distance pruning skips >95% sqrt calls)
    for (let i = 0; i < this.units.length; i++) {
      const a = this.units[i];
      if (a.hp <= 0 || a.deployTimer > 0 || a.layer === 'building') continue;
      for (let j = i + 1; j < this.units.length; j++) {
        const b = this.units[j];
        if (b.hp <= 0 || b.deployTimer > 0 || b.layer === 'building') continue;
        if (a.layer !== b.layer) continue;
        const minD = a.radius + b.radius;
        const dx = b.x - a.x;
        if (dx >= minD || dx <= -minD) continue;
        const dy = b.y - a.y;
        if (dy >= minD || dy <= -minD) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;

        let nx: number;
        let ny: number;
        let push: number;
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          nx = dx / d;
          ny = dy / d;
          push = (minD - d) * 0.35;
        } else {
          const angle = ((i * 7 + j * 13) % 12) * (Math.PI / 6);
          nx = Math.cos(angle);
          ny = Math.sin(angle);
          push = minD * 0.35;
        }
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
      this.clampUnitBounds(a);
    }
  }

  private getDefaultLaneObjective(u: InternalUnit): { x: number; y: number } {
    const enemySide: Side = u.owner === 0 ? 1 : 0;
    const isLeft = u.x <= ARENA_WIDTH / 2;
    const lanePrincess = this.towers.find(
      (t) =>
        t.owner === enemySide &&
        !t.destroyed &&
        t.role !== 'king' &&
        (isLeft ? t.x < ARENA_WIDTH / 2 : t.x > ARENA_WIDTH / 2)
    );
    if (lanePrincess) return { x: lanePrincess.x, y: lanePrincess.y };

    const king = this.towers.find((t) => t.owner === enemySide && t.role === 'king' && !t.destroyed);
    if (king) return { x: king.x, y: king.y };

    return { x: ARENA_WIDTH / 2, y: enemySide === 1 ? 3.5 : ARENA_HEIGHT - 3.5 };
  }

  private moveUnitToward(u: InternalUnit, destX: number, destY: number, dt: number): void {
    let navX = destX;
    let navY = destY;

    // Ground units must cross via bridges (covers bank edges >= / <= AND while mid-bridge)
    if (u.layer === 'ground') {
      const onBridgeBand = u.y > RIVER_MIN_Y + 0.02 && u.y < RIVER_MAX_Y - 0.02;
      const fromBottomToTop = u.y >= RIVER_MAX_Y - 0.02 && destY < RIVER_MAX_Y - 0.02;
      const fromTopToBottom = u.y <= RIVER_MIN_Y + 0.02 && destY > RIVER_MIN_Y + 0.02;

      if (onBridgeBand) {
        const bx = nearestBridgeX(u.x);
        if (destY < RIVER_MIN_Y) {
          navX = bx;
          navY = RIVER_MIN_Y - 0.45;
        } else if (destY > RIVER_MAX_Y) {
          navX = bx;
          navY = RIVER_MAX_Y + 0.45;
        } else {
          const destBx = nearestBridgeX(destX);
          if (Math.abs(destBx - bx) < 0.1 && isOnBridgeX(destX)) {
            navX = Math.max(bx - 1.1, Math.min(bx + 1.1, destX));
            navY = destY;
          } else {
            navX = bx;
            navY = u.owner === 0 ? RIVER_MIN_Y - 0.45 : RIVER_MAX_Y + 0.45;
          }
        }
      } else if (fromBottomToTop || fromTopToBottom) {
        const bx = nearestBridgeX(u.x);
        if (Math.abs(u.x - bx) > 1.05) {
          navX = bx;
          navY = fromBottomToTop ? RIVER_MAX_Y + 0.45 : RIVER_MIN_Y - 0.45;
        } else {
          navX = bx;
          navY = fromBottomToTop ? RIVER_MIN_Y - 0.45 : RIVER_MAX_Y + 0.45;
        }
      }
    }

    const dx = navX - u.x;
    const dy = navY - u.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.001) return;

    // Charger buildup (time-based or one-shot enemy-half sprint trigger)
    if (u.chargeOnEnemyHalf) {
      const inEnemyHalf = u.owner === 0 ? u.y < RIVER_MIN_Y : u.y > RIVER_MAX_Y;
      if (inEnemyHalf && !u.chargeConsumed && u.chargeCooldown <= 0 && u.slowTimer <= 0) {
        u.charging = true;
        u.chargeProgress = 1;
      } else {
        u.charging = false;
        u.chargeProgress = 0;
      }
    } else if (u.chargeTime > 0 && u.slowTimer <= 0) {
      u.chargeTimer = Math.min(u.chargeTime, u.chargeTimer + dt);
      u.chargeProgress = u.chargeTimer / u.chargeTime;
      if (u.chargeTimer >= u.chargeTime) {
        u.charging = true;
      }
    } else if (u.slowTimer > 0) {
      u.charging = false;
      u.chargeTimer = 0;
      u.chargeProgress = 0;
    }

    const speedMult = (u.charging ? u.chargeSpeedMultiplier : 1) * (u.slowTimer > 0 ? u.slowFactor : 1);
    const stepDist = Math.min(d, u.moveSpeed * speedMult * dt);
    u.x += (dx / d) * stepDist;
    u.y += (dy / d) * stepDist;
    u.facing = Math.atan2(dy, dx);
    this.clampUnitBounds(u);

    if (u.chargeOnEnemyHalf) {
      const inEnemyHalfAfter = u.owner === 0 ? u.y < RIVER_MIN_Y : u.y > RIVER_MAX_Y;
      if (inEnemyHalfAfter && !u.chargeConsumed && u.chargeCooldown <= 0 && u.slowTimer <= 0) {
        u.charging = true;
        u.chargeProgress = 1;
      }
    }
  }

  private clampUnitBounds(u: InternalUnit): void {
    u.x = Math.max(u.radius + 0.25, Math.min(ARENA_WIDTH - u.radius - 0.25, u.x));
    u.y = Math.max(0.9, Math.min(ARENA_HEIGHT - 0.9, u.y));

    if (u.layer === 'ground' && !isOnBridgeX(u.x)) {
      if (u.y > RIVER_MIN_Y && u.y < RIVER_MAX_Y) {
        let snappedToBridge = false;
        if (u.y > RIVER_MIN_Y + 0.2 && u.y < RIVER_MAX_Y - 0.2) {
          for (const b of BRIDGES) {
            if (u.x >= b.xMin - 0.65 && u.x <= b.xMax + 0.65) {
              u.x = Math.max(b.xMin + 0.05, Math.min(b.xMax - 0.05, u.x));
              snappedToBridge = true;
              break;
            }
          }
        }
        if (!snappedToBridge) {
          const distTop = Math.abs(u.y - RIVER_MIN_Y);
          const distBot = Math.abs(RIVER_MAX_Y - u.y);
          u.y = distTop < distBot ? RIVER_MIN_Y : RIVER_MAX_Y;
        }
      }
    }

    // Keep units from overlapping intact towers (including exact zero-distance overlaps)
    for (const t of this.towers) {
      if (t.destroyed) continue;
      if (u.layer === 'air') continue;
      const dx = u.x - t.x;
      const dy = u.y - t.y;
      const minD = u.radius + t.radius * 0.9;
      const d = Math.hypot(dx, dy);
      if (d < minD) {
        if (d > 0.001) {
          u.x = t.x + (dx / d) * minD;
          u.y = t.y + (dy / d) * minD;
        } else {
          const dirY = u.owner === 0 ? -1 : 1;
          u.y = t.y + dirY * minD;
        }
      }
    }

    u.x = Math.max(u.radius + 0.25, Math.min(ARENA_WIDTH - u.radius - 0.25, u.x));
    u.y = Math.max(0.9, Math.min(ARENA_HEIGHT - 0.9, u.y));
  }

  private canTargetLayer(mode: TargetMode, layer: LayerType): boolean {
    if (mode === 'buildings') return layer === 'building';
    if (mode === 'ground') return layer === 'ground' || layer === 'building';
    return true;
  }

  private findTargetForUnit(
    u: InternalUnit
  ): { kind: 'unit' | 'tower' | 'trap'; id: string; x: number; y: number; radius: number } | null {
    const enemySide: Side = u.owner === 0 ? 1 : 0;

    // 0. Keep sticky lock on current engaged target while still alive and in attack range
    if (u.lockedTargetId && u.lockedTargetKind) {
      if (u.lockedTargetKind === 'trap' && u.tags.includes('detector')) {
        const tr = this.traps.find(
          (x) =>
            x.id === u.lockedTargetId &&
            x.owner === enemySide &&
            x.revealed &&
            x.hp > 0 &&
            x.charges > 0
        );
        if (tr && dist(u.x, u.y, tr.x, tr.y) <= (u.detectRadius ?? u.range)) {
          return { kind: 'trap', id: tr.id, x: tr.x, y: tr.y, radius: 0.45 };
        }
      } else if (u.lockedTargetKind === 'unit') {
        const locked = this.unitById.get(u.lockedTargetId);
        if (
          locked &&
          locked.owner === enemySide &&
          locked.hp > 0 &&
          locked.deployTimer <= 0 &&
          this.canTargetLayer(u.targets, locked.layer) &&
          dist(u.x, u.y, locked.x, locked.y) <= u.range + locked.radius + 0.15
        ) {
          return {
            kind: 'unit',
            id: locked.id,
            x: locked.x,
            y: locked.y,
            radius: locked.radius
          };
        }
      } else if (u.lockedTargetKind === 'tower') {
        const locked = this.towers.find(
          (t) => t.id === u.lockedTargetId && t.owner === enemySide && !t.destroyed
        );
        if (locked && dist(u.x, u.y, locked.x, locked.y) <= u.range + locked.radius + 0.15) {
          return {
            kind: 'tower',
            id: locked.id,
            x: locked.x,
            y: locked.y,
            radius: locked.radius
          };
        }
      }
      u.lockedTargetId = undefined;
      u.lockedTargetKind = undefined;
    }

    // 1. Detector units can disarm revealed active enemy traps within detectRadius/range
    if (u.tags.includes('detector')) {
      let bestTrap: { kind: 'trap'; id: string; x: number; y: number; radius: number } | null = null;
      let bestTrapDist = Infinity;
      for (const tr of this.traps) {
        if (tr.owner !== enemySide || !tr.revealed || tr.hp <= 0 || tr.charges <= 0) continue;
        const d = dist(u.x, u.y, tr.x, tr.y);
        if (d <= (u.detectRadius ?? u.range) && d < bestTrapDist) {
          bestTrapDist = d;
          bestTrap = { kind: 'trap', id: tr.id, x: tr.x, y: tr.y, radius: 0.45 };
        }
      }
      if (bestTrap) return bestTrap;
    }

    const aggroRange =
      u.layer === 'building'
        ? u.range
        : u.targets === 'buildings'
          ? 6.5
          : Math.max(u.range, 5.6);

    // 2. Nearest enemy unit or building within aggroRange
    let bestUnit: { kind: 'unit'; id: string; x: number; y: number; radius: number } | null = null;
    let bestUnitDist = Infinity;
    for (const other of this.units) {
      if (other.owner !== enemySide || other.hp <= 0 || other.deployTimer > 0) continue;
      if (!this.canTargetLayer(u.targets, other.layer)) continue;
      const d = dist(u.x, u.y, other.x, other.y);
      if (d <= aggroRange + other.radius && d < bestUnitDist) {
        bestUnitDist = d;
        bestUnit = { kind: 'unit', id: other.id, x: other.x, y: other.y, radius: other.radius };
      }
    }

    // 3. Check if any alive enemy tower is already within immediate attack range
    let inRangeTower: { kind: 'tower'; id: string; x: number; y: number; radius: number } | null = null;
    let inRangeTowerDist = Infinity;
    for (const t of this.towers) {
      if (t.owner !== enemySide || t.destroyed) continue;
      const d = dist(u.x, u.y, t.x, t.y);
      if (d <= u.range + t.radius && d < inRangeTowerDist) {
        inRangeTowerDist = d;
        inRangeTower = { kind: 'tower', id: t.id, x: t.x, y: t.y, radius: t.radius };
      }
    }

    if (inRangeTower && (!bestUnit || inRangeTowerDist <= bestUnitDist)) {
      return inRangeTower;
    }
    if (bestUnit) {
      return bestUnit;
    }
    if (u.layer === 'building') {
      return null;
    }

    // 4. Lane tower objective: ALWAYS target lane's princess tower before king tower!
    const isLeft = u.x <= ARENA_WIDTH / 2;
    const lanePrincess = this.towers.find(
      (t) =>
        t.owner === enemySide &&
        !t.destroyed &&
        t.role !== 'king' &&
        (isLeft ? t.x < ARENA_WIDTH / 2 : t.x > ARENA_WIDTH / 2)
    );
    if (lanePrincess) {
      return {
        kind: 'tower',
        id: lanePrincess.id,
        x: lanePrincess.x,
        y: lanePrincess.y,
        radius: lanePrincess.radius
      };
    }

    const king = this.towers.find(
      (t) => t.owner === enemySide && t.role === 'king' && !t.destroyed
    );
    if (king) {
      return { kind: 'tower', id: king.id, x: king.x, y: king.y, radius: king.radius };
    }

    const anyAliveTower = this.towers.find((t) => t.owner === enemySide && !t.destroyed);
    if (anyAliveTower) {
      return {
        kind: 'tower',
        id: anyAliveTower.id,
        x: anyAliveTower.x,
        y: anyAliveTower.y,
        radius: anyAliveTower.radius
      };
    }

    return null;
  }

  private performUnitAttack(
    u: InternalUnit,
    target: { kind: 'unit' | 'tower' | 'trap'; id: string; x: number; y: number }
  ): void {
    u.attackAnim = 0.25;

    let dmg = u.damage;
    if (u.charging) {
      dmg = Math.round(dmg * u.chargeDamageMultiplier);
      u.charging = false;
      u.chargeTimer = 0;
      u.chargeProgress = 0;
      if (u.chargeOnEnemyHalf) {
        u.chargeConsumed = true;
      }
      this.emitVfx('callout', target.x, target.y - 0.6, {
        text: '冲锋重击!',
        color: '#f472b6',
        ttl: 0.9
      });
    } else if (u.chargeTime > 0) {
      u.chargeTimer = 0;
      u.chargeProgress = 0;
    }

    let empBonus = false;
    if (u.tags.includes('emp') && target.kind === 'unit') {
      const tu = this.unitById.get(target.id);
      if (tu && (tu.tags.includes('mech') || tu.layer === 'building')) {
        dmg = Math.round(dmg * 1.35);
        empBonus = true;
      }
    }

    if (u.projectileSpeed && u.projectileSpeed > 0) {
      const d = Math.max(0.4, dist(u.x, u.y, target.x, target.y));
      this.projectiles.push({
        id: this.genId('proj'),
        owner: u.owner,
        style: u.projectileStyle ?? 'arrow',
        startX: u.x,
        startY: u.y,
        x: u.x,
        y: u.y,
        targetX: target.x,
        targetY: target.y,
        targetId: target.id,
        targetKind: target.kind,
        speed: u.projectileSpeed,
        duration: d / u.projectileSpeed,
        elapsed: 0,
        damage: dmg,
        empBonus
      });
      return;
    }

    // Melee hit
    this.applyDamage(target.kind, target.id, dmg);
    if (
      u.kind === 'wild_dog' ||
      u.kind === 'weak_wild_dog' ||
      u.kind === 'buyi_wild_dog'
    ) {
      this.emitVfx('bite_slash', target.x, target.y, {
        radius: 0.55,
        color:
          u.kind === 'buyi_wild_dog'
            ? '#60a5fa'
            : u.kind === 'wild_dog'
              ? '#fbbf24'
              : '#34d399',
        ttl: 0.28
      });
    }
  }

  private updateTowers(dt: number): void {
    // Wake king tower if damaged or either friendly princess tower destroyed
    for (const side of [0, 1] as Side[]) {
      const king = this.towers.find((t) => t.owner === side && t.role === 'king');
      if (king && !king.destroyed && !king.awake) {
        const princessDown = this.towers.some(
          (t) => t.owner === side && t.role !== 'king' && t.destroyed
        );
        if (king.hp < king.maxHp || princessDown) {
          king.awake = true;
          this.emitVfx('callout', king.x, king.y - 1.2, {
            text: `${king.name}苏醒!`,
            color: '#facc15',
            ttl: 1.4
          });
        }
      }
    }

    for (const t of this.towers) {
      if (t.destroyed || !t.awake) {
        t.targetX = undefined;
        t.targetY = undefined;
        t.lockedTargetId = undefined;
        continue;
      }
      if (t.attackAnim > 0) t.attackAnim = Math.max(0, t.attackAnim - dt);
      if (t.stunTimer > 0) {
        t.stunTimer = Math.max(0, t.stunTimer - dt);
        t.lockedTargetId = undefined;
        continue;
      }
      if (t.attackCooldown > 0) t.attackCooldown = Math.max(0, t.attackCooldown - dt);

      const enemySide: Side = t.owner === 0 ? 1 : 0;
      let target: InternalUnit | null = null;
      let bestDist = Infinity;

      // Sticky target lock: stay on current target until it dies, leaves range, or tower is stunned
      if (t.lockedTargetId) {
        const locked = this.unitById.get(t.lockedTargetId);
        if (locked && locked.owner === enemySide && locked.hp > 0 && locked.deployTimer <= 0) {
          const ld = dist(t.x, t.y, locked.x, locked.y);
          if (ld <= t.range + locked.radius) {
            target = locked;
            bestDist = ld;
          } else {
            t.lockedTargetId = undefined;
          }
        } else {
          t.lockedTargetId = undefined;
        }
      }

      if (!target) {
        for (const u of this.units) {
          if (u.owner !== enemySide || u.hp <= 0 || u.deployTimer > 0) continue;
          const d = dist(t.x, t.y, u.x, u.y);
          if (d <= t.range + u.radius && d < bestDist) {
            bestDist = d;
            target = u;
          }
        }
        t.lockedTargetId = target?.id;
      }

      if (target) {
        t.targetX = target.x;
        t.targetY = target.y;
      } else {
        t.targetX = undefined;
        t.targetY = undefined;
      }

      if (t.attackCooldown > 0) continue;

      if (target) {
        t.attackAnim = 0.22;
        t.attackCooldown = t.attackInterval;
        const speed = 15.0;
        const d = Math.max(0.5, bestDist);
        this.projectiles.push({
          id: this.genId('proj'),
          owner: t.owner,
          style: 'tower_shot',
          startX: t.x,
          startY: t.y,
          x: t.x,
          y: t.y,
          targetX: target.x,
          targetY: target.y,
          targetId: target.id,
          targetKind: 'unit',
          speed,
          duration: d / speed,
          elapsed: 0,
          damage: t.damage
        });
      }
    }
  }

  private updateTraps(dt: number): void {
    for (const tr of this.traps) {
      if (tr.hp <= 0) continue;

      if (tr.triggeredFlash > 0) tr.triggeredFlash = Math.max(0, tr.triggeredFlash - dt);
      if (tr.charges <= 0) continue;

      tr.lifeTimer -= dt;
      if (tr.lifeTimer <= 0) {
        tr.hp = 0;
        continue;
      }

      if (tr.armTimer > 0) tr.armTimer = Math.max(0, tr.armTimer - dt);
      if (tr.rearmTimer > 0) tr.rearmTimer = Math.max(0, tr.rearmTimer - dt);

      const enemySide: Side = tr.owner === 0 ? 1 : 0;

      // Anti-stealth radar reveal by non-stunned enemy detectors (e.g. club_drone)
      if (!tr.revealed) {
        const detector = this.units.find(
          (u) =>
            u.owner === enemySide &&
            u.hp > 0 &&
            u.deployTimer <= 0 &&
            u.stunTimer <= 0 &&
            u.tags.includes('detector') &&
            dist(u.x, u.y, tr.x, tr.y) <= (u.detectRadius ?? 4.5)
        );
        if (detector) {
          tr.revealed = true;
          this.emitVfx('reveal_ping', tr.x, tr.y, {
            radius: 1.5,
            color: '#38bdf8',
            ttl: 0.85
          });
          this.emitVfx('callout', tr.x, tr.y - 0.8, {
            text: '反隐显形!',
            color: '#38bdf8',
            ttl: 1.25
          });
        }
      }

      if (tr.armTimer > 0 || tr.rearmTimer > 0) continue;

      // Trigger only on deployed enemy GROUND units (air units fly over harmlessly)
      const triggerUnit = this.units.find(
        (u) =>
          u.owner === enemySide &&
          u.hp > 0 &&
          u.deployTimer <= 0 &&
          u.layer === 'ground' &&
          dist(u.x, u.y, tr.x, tr.y) <= tr.triggerRadius
      );

      if (triggerUnit) {
        tr.revealed = true;
        tr.triggeredFlash = 0.55;
        tr.charges -= 1;
        tr.rearmTimer = tr.rearmCooldown;

        this.emitVfx('spike_pop', tr.x, tr.y, {
          radius: tr.damageRadius,
          color: '#22d3ee',
          ttl: 0.6
        });

        let counteredCharger = false;
        for (const u of this.units) {
          if (u.owner !== enemySide || u.hp <= 0 || u.deployTimer > 0 || u.layer !== 'ground') {
            continue;
          }
          if (dist(u.x, u.y, tr.x, tr.y) <= tr.damageRadius + u.radius * 0.4) {
            const isChargingTarget =
              u.tags.includes('charger') && (u.charging || u.chargeProgress >= 0.35);

            if (isChargingTarget) {
              counteredCharger = true;
              u.hp -= Math.round(tr.damage * tr.counterChargerMultiplier);
              u.charging = false;
              u.chargeTimer = 0;
              u.chargeProgress = 0;
              u.slowTimer = Math.max(u.slowTimer, tr.counterSlowDuration);
              u.slowFactor = Math.min(u.slowFactor, tr.counterSlowFactor);
            } else {
              u.hp -= tr.damage;
              u.slowTimer = Math.max(u.slowTimer, tr.slowDuration);
              u.slowFactor = Math.min(u.slowFactor, tr.slowFactor);
            }
          }
        }

        if (counteredCharger) {
          this.emitVfx('callout', tr.x, tr.y - 0.9, {
            text: '破招! 断冲×2',
            color: '#f43f5e',
            ttl: 1.4
          });
        } else {
          this.emitVfx('callout', tr.x, tr.y - 0.7, {
            text: '地刺命中!',
            color: '#22d3ee',
            ttl: 0.9
          });
        }

        // Keep trap briefly when final charge triggers so clients render triggeredFlash
        if (tr.charges <= 0) {
          tr.charges = 0;
        }
      }
    }
  }

  private updateProjectiles(dt: number): void {
    if (this.projectiles.length === 0) return;

    let writeIdx = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      // Track live unit/tower/trap target position
      if (p.targetId && p.targetKind === 'unit') {
        const u = this.unitById.get(p.targetId);
        if (u && u.hp > 0) {
          p.targetX = u.x;
          p.targetY = u.y;
        }
      } else if (p.targetId && p.targetKind === 'trap') {
        const tr = this.traps.find((x) => x.id === p.targetId && x.hp > 0);
        if (tr) {
          p.targetX = tr.x;
          p.targetY = tr.y;
        }
      }

      p.elapsed += dt;
      const progress = p.duration > 0 ? Math.min(1, p.elapsed / p.duration) : 1;
      p.x = p.startX + (p.targetX - p.startX) * progress;
      p.y = p.startY + (p.targetY - p.startY) * progress;

      if (progress < 1) {
        this.projectiles[writeIdx++] = p;
        continue;
      }

      // Impact
      if (p.spellCardId === 'emp_pulse') {
        this.detonateEmpPulse(p);
      } else if (p.targetKind && p.targetId) {
        const applied = this.applyDamage(p.targetKind, p.targetId, p.damage);
        if (applied && p.empBonus) {
          this.emitVfx('callout', p.targetX, p.targetY - 0.6, {
            text: '电磁克制!',
            color: '#38bdf8',
            ttl: 0.85
          });
        }
      }
    }
    this.projectiles.length = writeIdx;
  }

  private detonateEmpPulse(p: InternalProjectile): void {
    const spell = CARD_DEFS.emp_pulse.spell!;
    const enemySide: Side = p.owner === 0 ? 1 : 0;

    this.emitVfx('emp_blast', p.targetX, p.targetY, {
      radius: spell.radius,
      color: '#818cf8',
      ttl: 0.65
    });

    let hitMech = false;
    for (const u of this.units) {
      if (u.owner !== enemySide || u.hp <= 0) continue;
      if (dist(u.x, u.y, p.targetX, p.targetY) <= spell.radius + u.radius * 0.4) {
        const isMech = u.tags.includes('mech') || u.layer === 'building';
        if (isMech) {
          hitMech = true;
          u.hp -= Math.round(spell.damage * spell.empMechMultiplier);
          u.stunTimer = Math.max(u.stunTimer, spell.empStunDuration);
        } else {
          u.hp -= spell.damage;
          u.stunTimer = Math.max(u.stunTimer, spell.stunDuration);
        }
        u.charging = false;
        u.chargeTimer = 0;
        u.chargeProgress = 0;
      }
    }

    if (hitMech) {
      this.emitVfx('callout', p.targetX, p.targetY - 0.8, {
        text: '电磁克制 ×1.6!',
        color: '#a5b4fc',
        ttl: 1.25
      });
    }

    for (const t of this.towers) {
      if (t.owner !== enemySide || t.destroyed) continue;
      if (dist(t.x, t.y, p.targetX, p.targetY) <= spell.radius + t.radius) {
        t.hp -= spell.towerDamage;
        t.stunTimer = Math.max(t.stunTimer, spell.stunDuration);
      }
    }

    // Blind-sweep enemy traps (even unrevealed!)
    if (spell.destroysHiddenTraps) {
      let sweptHidden = false;
      let sweptAny = false;
      for (const tr of this.traps) {
        if (tr.owner !== enemySide || tr.hp <= 0) continue;
        if (dist(tr.x, tr.y, p.targetX, p.targetY) <= spell.radius + 0.5) {
          if (!tr.revealed) sweptHidden = true;
          sweptAny = true;
          tr.revealed = true;
          tr.hp = 0;
        }
      }
      if (sweptAny) {
        this.emitVfx('callout', p.targetX, p.targetY - 1.3, {
          text: sweptHidden ? '盲扫排雷!' : '排雷成功!',
          color: '#22d3ee',
          ttl: 1.35
        });
      }
    }
  }

  private applyDamage(kind: 'unit' | 'tower' | 'trap', id: string, dmg: number): boolean {
    if (kind === 'unit') {
      const u = this.unitById.get(id);
      if (u && u.hp > 0) {
        u.hp -= dmg;
        return true;
      }
      return false;
    } else if (kind === 'tower') {
      const t = this.towers.find((x) => x.id === id);
      if (t && !t.destroyed) {
        t.hp -= dmg;
        return true;
      }
      return false;
    } else if (kind === 'trap') {
      const tr = this.traps.find((x) => x.id === id);
      if (tr && tr.hp > 0) {
        tr.hp -= dmg;
        if (tr.hp <= 0) {
          this.emitVfx('callout', tr.x, tr.y - 0.7, {
            text: '反隐拆雷!',
            color: '#38bdf8',
            ttl: 1.15
          });
        }
        return true;
      }
      return false;
    }
    return false;
  }

  private cleanupAndCheckEnd(dt: number): void {
    // In-place compaction avoids per-tick array allocation when nothing died/expired
    if (this.units.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this.units.length; i++) {
        const u = this.units[i];
        if (u.hp > 0) {
          if (writeIdx !== i) this.units[writeIdx] = u;
          writeIdx++;
        } else {
          this.unitById.delete(u.id);
        }
      }
      this.units.length = writeIdx;
    }

    if (this.traps.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this.traps.length; i++) {
        const tr = this.traps[i];
        if (tr.hp > 0 && (tr.charges > 0 || tr.triggeredFlash > 0)) {
          if (writeIdx !== i) this.traps[writeIdx] = tr;
          writeIdx++;
        }
      }
      this.traps.length = writeIdx;
    }

    if (this.vfx.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this.vfx.length; i++) {
        const v = this.vfx[i];
        v.ttl -= dt;
        if (v.ttl > 1e-4) {
          if (writeIdx !== i) this.vfx[writeIdx] = v;
          writeIdx++;
        }
      }
      this.vfx.length = writeIdx;
    }

    const kingsDestroyedBy = new Set<Side>();
    const towerFellInOvertimeBy = new Set<Side>();

    for (const t of this.towers) {
      if (!t.destroyed && t.hp <= 0) {
        t.hp = 0;
        t.destroyed = true;
        const attacker: Side = t.owner === 0 ? 1 : 0;
        this.emitVfx('crown_explosion', t.x, t.y, {
          radius: 2.5,
          color: '#facc15',
          ttl: 1.1
        });
        if (t.role === 'king') {
          this.crowns[attacker] = 3;
          kingsDestroyedBy.add(attacker);
        } else {
          this.crowns[attacker] = Math.min(3, this.crowns[attacker] + 1);
          towerFellInOvertimeBy.add(attacker);
        }
      }
    }

    if (kingsDestroyedBy.size === 2) {
      this.finishMatch('draw', '双方同时摧毁国王塔，本局平局！');
      return;
    }
    if (kingsDestroyedBy.size === 1) {
      const [winner] = kingsDestroyedBy;
      this.finishMatch(winner, '摧毁敌方国王塔，完美胜利！');
      return;
    }

    if (this.phase === 'overtime' && towerFellInOvertimeBy.size > 0) {
      if (this.crowns[0] !== this.crowns[1]) {
        const winner: Side = this.crowns[0] > this.crowns[1] ? 0 : 1;
        this.finishMatch(winner, '加时赛率先破塔，突然死亡获胜！');
      }
      // If both sides destroyed a princess tower on the exact same tick and crowns stay tied, keep playing!
    }
  }

  private resolveTiebreaker(): void {
    if (this.crowns[0] !== this.crowns[1]) {
      const winner: Side = this.crowns[0] > this.crowns[1] ? 0 : 1;
      this.finishMatch(winner, '王冠数量领先获胜！');
      return;
    }

    const minRatio = (side: Side) => {
      const alive = this.towers.filter((t) => t.owner === side && !t.destroyed);
      if (alive.length === 0) return 0;
      return Math.min(...alive.map((t) => t.hp / t.maxHp));
    };

    const r0 = minRatio(0);
    const r1 = minRatio(1);
    if (Math.abs(r0 - r1) > 0.005) {
      const winner: Side = r0 > r1 ? 0 : 1;
      this.finishMatch(winner, '加时决胜：残血防御塔血量占优！');
    } else {
      this.finishMatch('draw', '势均力敌，本局平局！');
    }
  }

  private finishMatch(winner: Side | 'draw', reason: string): void {
    this.phase = 'ended';
    this.winner = winner;
    this.winReason = reason;
  }

  /**
   * Zero-clone read-only observation strictly matching the player's `getSnapshot(viewerSide)`
   * visibility boundary: never exposes unrevealed enemy traps, enemy private VFX, enemy hand,
   * enemy elixir, or internal engine fields.
   */
  public getBotView(viewerSide: Side): BotGameView {
    const player = this.players[viewerSide];
    return {
      tick: this.tick,
      elapsed: this.elapsed,
      phase: this.phase,
      doubleElixir: this.doubleElixir,
      elixir: floor2(player.elixir),
      hand: player.hand,
      towers: this.towers,
      units: this.units,
      traps: this.traps.filter((tr) => tr.owner === viewerSide || tr.revealed),
      vfx: this.vfx.filter((v) => v.visibleTo === undefined || v.visibleTo === viewerSide)
    };
  }

  public getTimeRemaining(): number {
    return this.phase === 'playing'
      ? Math.max(0, REGULAR_DURATION - this.elapsed)
      : this.phase === 'overtime'
        ? Math.max(0, REGULAR_DURATION + OVERTIME_DURATION - this.elapsed)
        : 0;
  }

  /** @internal Shared public & per-side data accessor used by EngineWireSyncer */
  public _getWireSource(): {
    tick: number;
    timeRemaining: number;
    elapsed: number;
    phase: MatchPhase;
    doubleElixir: boolean;
    crowns: [number, number];
    winner: Side | 'draw' | null;
    winReason: string;
    infiniteElixir: [boolean, boolean];
    players: [PlayerState, PlayerState];
    towers: readonly InternalTower[];
    units: readonly InternalUnit[];
    traps: readonly InternalTrap[];
    projectiles: readonly InternalProjectile[];
    vfx: readonly VfxEvent[];
  } {
    return {
      tick: this.tick,
      timeRemaining: round2(this.getTimeRemaining()),
      elapsed: round2(this.elapsed),
      phase: this.phase,
      doubleElixir: this.doubleElixir,
      crowns: [this.crowns[0], this.crowns[1]],
      winner: this.winner,
      winReason: this.winReason,
      infiniteElixir: [this.infiniteElixirSides.has(0), this.infiniteElixirSides.has(1)],
      players: this.players,
      towers: this.towers,
      units: this.units,
      traps: this.traps,
      projectiles: this.projectiles,
      vfx: this.vfx
    };
  }

  public createWireSyncer(cfg: ProtocolSyncConfig): EngineWireSyncer {
    return new EngineWireSyncer(this, cfg);
  }

  public getSnapshot(viewerSide: Side): GameStateSnapshot {
    const timeRemaining = this.getTimeRemaining();

    const towers: TowerSnapshot[] = this.towers.map((t) => ({
      id: t.id,
      owner: t.owner,
      role: t.role,
      name: t.name,
      x: round2(t.x),
      y: round2(t.y),
      hp: Math.max(0, Math.round(t.hp)),
      maxHp: t.maxHp,
      radius: t.radius,
      range: t.range,
      awake: t.awake,
      destroyed: t.destroyed,
      attackAnim: round3(t.attackAnim),
      targetX: t.targetX !== undefined ? round2(t.targetX) : undefined,
      targetY: t.targetY !== undefined ? round2(t.targetY) : undefined
    }));

    const units: UnitSnapshot[] = this.units.map((u) => ({
      id: u.id,
      owner: u.owner,
      kind: u.kind,
      name: u.name,
      layer: u.layer,
      x: round2(u.x),
      y: round2(u.y),
      hp: Math.max(0, Math.round(u.hp)),
      maxHp: u.maxHp,
      radius: u.radius,
      facing: round3(u.facing),
      charging: u.charging,
      chargeProgress: round3(u.chargeProgress),
      attackAnim: round3(u.attackAnim),
      bitePhase: round2(u.bitePhase),
      dancePhase: round2(u.dancePhase),
      slowTimer: round2(u.slowTimer),
      stunTimer: round2(u.stunTimer),
      deployTimer: round2(u.deployTimer),
      maxDeployTime: u.maxDeployTime,
      summonTimer: round2(u.summonTimer),
      tags: [...u.tags],
      detectRadius: u.detectRadius
    }));

    // CRITICAL: True stealth filter — never expose unrevealed enemy traps!
    const traps: TrapSnapshot[] = this.traps
      .filter((tr) => tr.owner === viewerSide || tr.revealed)
      .map((tr) => ({
        id: tr.id,
        owner: tr.owner,
        cardId: tr.cardId,
        x: round2(tr.x),
        y: round2(tr.y),
        revealed: tr.revealed,
        charges: tr.charges,
        maxCharges: tr.maxCharges,
        armTimer: round2(tr.armTimer),
        lifeTimer: round2(tr.lifeTimer),
        maxLife: tr.maxLife,
        triggerRadius: tr.triggerRadius,
        damageRadius: tr.damageRadius,
        triggeredFlash: round2(tr.triggeredFlash)
      }));

    const projectiles: ProjectileSnapshot[] = this.projectiles.map((p) => ({
      id: p.id,
      owner: p.owner,
      style: p.style,
      x: round2(p.x),
      y: round2(p.y),
      targetX: round2(p.targetX),
      targetY: round2(p.targetY),
      progress: round3(p.duration > 0 ? Math.min(1, p.elapsed / p.duration) : 1),
      radius: p.spellCardId === 'emp_pulse' ? CARD_DEFS.emp_pulse.spell?.radius : undefined
    }));

    const vfx: VfxEvent[] = this.vfx
      .filter((v) => v.visibleTo === undefined || v.visibleTo === viewerSide)
      .map((v) => ({
        ...v,
        x: round2(v.x),
        y: round2(v.y),
        ttl: round2(v.ttl)
      }));

    const player = this.players[viewerSide];
    return {
      tick: this.tick,
      timeRemaining: round2(timeRemaining),
      elapsed: round2(this.elapsed),
      phase: this.phase,
      doubleElixir: this.doubleElixir,
      infiniteElixir: this.infiniteElixirSides.has(viewerSide),
      mySide: viewerSide,
      elixir: floor2(player.elixir),
      maxElixir: MAX_ELIXIR,
      hand: [...player.hand],
      nextCard: player.queue[0] ?? player.hand[0],
      crowns: [this.crowns[0], this.crowns[1]],
      winner: this.winner,
      winReason: this.winReason,
      towers,
      units,
      traps,
      projectiles,
      vfx
    };
  }
}

interface SideScalarState {
  elixir: number;
  handKey: string;
  nextCard: CardId;
  infiniteElixir: boolean;
}

export interface SerializedSideFrame {
  side: Side;
  json: string;
  isKeyframe: boolean;
}

export class EngineWireSyncer {
  private engine: GameEngine;
  private cfg: ProtocolSyncConfig;

  private lastTick = -1;
  private prevPhase: MatchPhase = 'playing';
  private prevDoubleElixir = false;
  private prevCrowns: [number, number] = [0, 0];
  private prevWinner: Side | 'draw' | null = null;
  private prevWinReason = '';

  private prevTowerJson = new Map<string, string>();
  private prevUnitJson = new Map<string, string>();
  private prevProjJson = new Map<string, string>();
  private prevTrapJsonBySide: [Map<string, string>, Map<string, string>] = [
    new Map<string, string>(),
    new Map<string, string>()
  ];
  private prevSideScalar: [SideScalarState | null, SideScalarState | null] = [null, null];

  private deliveredPublicVfxIds = new Set<string>();
  private deliveredPrivateVfxIds: [Set<string>, Set<string>] = [
    new Set<string>(),
    new Set<string>()
  ];

  constructor(engine: GameEngine, cfg: ProtocolSyncConfig) {
    this.engine = engine;
    this.cfg = { ...cfg };
  }

  private encodeTower(t: InternalTower): string {
    return JSON.stringify(
      toWireTower(
        {
          id: t.id,
          owner: t.owner,
          role: t.role,
          name: t.name,
          x: round2(t.x),
          y: round2(t.y),
          hp: Math.max(0, Math.round(t.hp)),
          maxHp: t.maxHp,
          radius: t.radius,
          range: t.range,
          awake: t.awake,
          destroyed: t.destroyed,
          attackAnim: round3(t.attackAnim),
          targetX: t.targetX !== undefined ? round2(t.targetX) : undefined,
          targetY: t.targetY !== undefined ? round2(t.targetY) : undefined
        },
        this.cfg.omitStaticFields
      )
    );
  }

  private encodeUnit(u: InternalUnit): string {
    return JSON.stringify(
      toWireUnit(
        {
          id: u.id,
          owner: u.owner,
          kind: u.kind,
          name: u.name,
          layer: u.layer,
          x: round2(u.x),
          y: round2(u.y),
          hp: Math.max(0, Math.round(u.hp)),
          maxHp: u.maxHp,
          radius: u.radius,
          facing: round3(u.facing),
          charging: u.charging,
          chargeProgress: round3(u.chargeProgress),
          attackAnim: round3(u.attackAnim),
          bitePhase: round2(u.bitePhase),
          dancePhase: round2(u.dancePhase),
          slowTimer: round2(u.slowTimer),
          stunTimer: round2(u.stunTimer),
          deployTimer: round2(u.deployTimer),
          maxDeployTime: u.maxDeployTime,
          summonTimer: round2(u.summonTimer),
          tags: u.tags,
          detectRadius: u.detectRadius
        },
        this.cfg.omitStaticFields
      )
    );
  }

  private encodeTrap(tr: InternalTrap): string {
    return JSON.stringify(
      toWireTrap(
        {
          id: tr.id,
          owner: tr.owner,
          cardId: tr.cardId,
          x: round2(tr.x),
          y: round2(tr.y),
          revealed: tr.revealed,
          charges: tr.charges,
          maxCharges: tr.maxCharges,
          armTimer: round2(tr.armTimer),
          lifeTimer: round2(tr.lifeTimer),
          maxLife: tr.maxLife,
          triggerRadius: tr.triggerRadius,
          damageRadius: tr.damageRadius,
          triggeredFlash: round2(tr.triggeredFlash)
        },
        this.cfg.omitStaticFields
      )
    );
  }

  private encodeProjectile(p: InternalProjectile): string {
    return JSON.stringify(
      toWireProjectile(
        {
          id: p.id,
          owner: p.owner,
          style: p.style,
          x: round2(p.x),
          y: round2(p.y),
          targetX: round2(p.targetX),
          targetY: round2(p.targetY),
          progress: round3(p.duration > 0 ? Math.min(1, p.elapsed / p.duration) : 1),
          radius: p.spellCardId === 'emp_pulse' ? CARD_DEFS.emp_pulse.spell?.radius : undefined
        },
        this.cfg.omitStaticFields
      )
    );
  }

  private encodeVfx(v: VfxEvent): string {
    return JSON.stringify({
      ...v,
      x: round2(v.x),
      y: round2(v.y),
      ttl: round2(v.ttl)
    });
  }

  private assembleKeyframeJson(
    side: Side,
    src: ReturnType<GameEngine['_getWireSource']>,
    towersJson: string,
    unitsJson: string,
    trapsJson: string,
    projsJson: string,
    vfxJson: string,
    includeOneShotFlag: boolean
  ): string {
    const player = src.players[side];
    const elixir = floor2(player.elixir);
    const nextCard = player.queue[0] ?? player.hand[0];
    const inf = src.infiniteElixir[side];

    let body =
      `{"tick":${src.tick},"timeRemaining":${src.timeRemaining},"elapsed":${src.elapsed}` +
      `,"phase":${JSON.stringify(src.phase)},"doubleElixir":${src.doubleElixir}` +
      `,"infiniteElixir":${inf},"mySide":${side},"elixir":${elixir}`;
    if (!this.cfg.omitStaticFields) {
      body += `,"maxElixir":${MAX_ELIXIR}`;
    }
    body +=
      `,"hand":${JSON.stringify(player.hand)},"nextCard":${JSON.stringify(nextCard)}` +
      `,"crowns":[${src.crowns[0]},${src.crowns[1]}],"winner":${JSON.stringify(src.winner)}`;
    if (src.winReason || !this.cfg.omitStaticFields) {
      body += `,"winReason":${JSON.stringify(src.winReason)}`;
    }
    if (includeOneShotFlag) {
      body += `,"oneShotVfx":true`;
    }
    body +=
      `,"towers":${towersJson},"units":${unitsJson},"traps":${trapsJson}` +
      `,"projectiles":${projsJson},"vfx":${vfxJson}}`;

    this.prevSideScalar[side] = {
      elixir,
      handKey: player.hand.join(','),
      nextCard,
      infiniteElixir: inf
    };

    return `{"type":"STATE_SNAPSHOT","snapshot":${body}}`;
  }

  /**
   * Builds a self-contained keyframe for a single client (e.g. reconnect or sandbox toggle).
   * Always includes all currently alive VFX visible to `side` so reconnecting clients resync cleanly.
   */
  public buildSingleKeyframePayload(side: Side): string {
    const src = this.engine._getWireSource();
    const towersJson = `[${src.towers.map((t) => this.encodeTower(t)).join(',')}]`;
    const unitsJson = `[${src.units.map((u) => this.encodeUnit(u)).join(',')}]`;
    const projsJson = `[${src.projectiles.map((p) => this.encodeProjectile(p)).join(',')}]`;

    const trapMap = new Map<string, string>();
    const trapStrs: string[] = [];
    for (const tr of src.traps) {
      if (tr.owner !== side && !tr.revealed) continue;
      const s = this.encodeTrap(tr);
      trapMap.set(tr.id, s);
      trapStrs.push(s);
    }
    this.prevTrapJsonBySide[side] = trapMap;

    const vfxStrs: string[] = [];
    for (const v of src.vfx) {
      if (v.visibleTo !== undefined && v.visibleTo !== side) continue;
      vfxStrs.push(this.encodeVfx(v));
      if (v.visibleTo === side) {
        this.deliveredPrivateVfxIds[side].add(v.id);
      }
    }

    return this.assembleKeyframeJson(
      side,
      src,
      towersJson,
      unitsJson,
      `[${trapStrs.join(',')}]`,
      projsJson,
      `[${vfxStrs.join(',')}]`,
      false
    );
  }

  /**
   * Produces serialized wire frames for all active seats on the current tick.
   * Shared public sections (`towers`, `units`, `projectiles`, public `vfx`) are built and
   * JSON-serialized ONCE per tick and shared across both PvP clients.
   */
  public buildTickPayloads(
    activeSides: readonly Side[],
    opts?: { forceKeyframe?: boolean; forceKeyframeSides?: ReadonlySet<Side> }
  ): SerializedSideFrame[] {
    if (activeSides.length === 0) return [];
    const src = this.engine._getWireSource();

    const interval = Math.max(1, this.cfg.keyframeIntervalTicks);
    const allMustBeKeyframe =
      Boolean(opts?.forceKeyframe) ||
      !this.cfg.deltaSync ||
      this.lastTick < 0 ||
      src.tick <= this.lastTick ||
      src.tick % interval === 0 ||
      src.phase === 'ended';

    // Prune delivered VFX sets against currently alive VFX IDs
    const alivePublicVfx = new Set<string>();
    const alivePrivateVfx: [Set<string>, Set<string>] = [new Set<string>(), new Set<string>()];
    for (const v of src.vfx) {
      if (v.visibleTo === undefined) {
        alivePublicVfx.add(v.id);
      } else {
        alivePrivateVfx[v.visibleTo].add(v.id);
      }
    }
    for (const id of this.deliveredPublicVfxIds) {
      if (!alivePublicVfx.has(id)) this.deliveredPublicVfxIds.delete(id);
    }
    for (const side of [0, 1] as Side[]) {
      for (const id of this.deliveredPrivateVfxIds[side]) {
        if (!alivePrivateVfx[side].has(id)) this.deliveredPrivateVfxIds[side].delete(id);
      }
    }

    // Encode shared public entities ONCE per tick
    const nextTowerMap = new Map<string, string>();
    const allTowerStrs: string[] = [];
    const changedTowerStrs: string[] = [];
    for (const t of src.towers) {
      const s = this.encodeTower(t);
      nextTowerMap.set(t.id, s);
      allTowerStrs.push(s);
      if (!allMustBeKeyframe && this.prevTowerJson.get(t.id) !== s) {
        changedTowerStrs.push(s);
      }
    }

    const nextUnitMap = new Map<string, string>();
    const allUnitStrs: string[] = [];
    const changedUnitStrs: string[] = [];
    for (const u of src.units) {
      const s = this.encodeUnit(u);
      nextUnitMap.set(u.id, s);
      allUnitStrs.push(s);
      if (!allMustBeKeyframe && this.prevUnitJson.get(u.id) !== s) {
        changedUnitStrs.push(s);
      }
    }
    const removedUnitIds: string[] = [];
    if (!allMustBeKeyframe) {
      for (const prevId of this.prevUnitJson.keys()) {
        if (!nextUnitMap.has(prevId)) removedUnitIds.push(prevId);
      }
    }

    const nextProjMap = new Map<string, string>();
    const allProjStrs: string[] = [];
    const changedProjStrs: string[] = [];
    for (const p of src.projectiles) {
      const s = this.encodeProjectile(p);
      nextProjMap.set(p.id, s);
      allProjStrs.push(s);
      if (!allMustBeKeyframe && this.prevProjJson.get(p.id) !== s) {
        changedProjStrs.push(s);
      }
    }
    const removedProjIds: string[] = [];
    if (!allMustBeKeyframe) {
      for (const prevId of this.prevProjJson.keys()) {
        if (!nextProjMap.has(prevId)) removedProjIds.push(prevId);
      }
    }

    // Encode traps ONCE (each trap serialized once, partitioned by visibility per side below)
    const encodedTraps: Array<{ tr: InternalTrap; json: string }> = [];
    for (const tr of src.traps) {
      encodedTraps.push({ tr, json: this.encodeTrap(tr) });
    }

    // Encode public VFX ONCE
    const allPublicVfxStrs: string[] = [];
    const newPublicVfxStrs: string[] = [];
    const allPrivateVfxBySide: [string[], string[]] = [[], []];
    const newPrivateVfxBySide: [string[], string[]] = [[], []];

    for (const v of src.vfx) {
      const s = this.encodeVfx(v);
      if (v.visibleTo === undefined) {
        allPublicVfxStrs.push(s);
        if (!this.deliveredPublicVfxIds.has(v.id)) {
          newPublicVfxStrs.push(s);
        }
      } else {
        const vs = v.visibleTo;
        allPrivateVfxBySide[vs].push(s);
        if (!this.deliveredPrivateVfxIds[vs].has(v.id)) {
          newPrivateVfxBySide[vs].push(s);
        }
      }
    }

    // Build shared keyframe strings lazily (only if at least one side gets a keyframe)
    const anyKeyframe =
      allMustBeKeyframe ||
      activeSides.some((s) => opts?.forceKeyframeSides?.has(s) || this.prevSideScalar[s] === null);

    let fullTowersJson = '';
    let fullUnitsJson = '';
    let fullProjsJson = '';
    let keyframePublicVfxJson = '';
    const keyframeOnlyOneShotVfx = !this.cfg.deltaSync && this.cfg.oneShotVfx && this.lastTick >= 0;

    if (anyKeyframe) {
      fullTowersJson = `[${allTowerStrs.join(',')}]`;
      fullUnitsJson = `[${allUnitStrs.join(',')}]`;
      fullProjsJson = `[${allProjStrs.join(',')}]`;
      keyframePublicVfxJson = keyframeOnlyOneShotVfx
        ? `[${newPublicVfxStrs.join(',')}]`
        : `[${allPublicVfxStrs.join(',')}]`;
    }

    // Build shared delta public fragment ONCE (only if at least one side gets a delta)
    const anyDelta =
      !allMustBeKeyframe &&
      activeSides.some((s) => !opts?.forceKeyframeSides?.has(s) && this.prevSideScalar[s] !== null);

    let sharedDeltaFields = '';
    if (anyDelta) {
      if (src.phase !== this.prevPhase) sharedDeltaFields += `,"phase":${JSON.stringify(src.phase)}`;
      if (src.doubleElixir !== this.prevDoubleElixir) {
        sharedDeltaFields += `,"doubleElixir":${src.doubleElixir}`;
      }
      if (src.crowns[0] !== this.prevCrowns[0] || src.crowns[1] !== this.prevCrowns[1]) {
        sharedDeltaFields += `,"crowns":[${src.crowns[0]},${src.crowns[1]}]`;
      }
      if (src.winner !== this.prevWinner) {
        sharedDeltaFields += `,"winner":${JSON.stringify(src.winner)}`;
      }
      if (src.winReason !== this.prevWinReason) {
        sharedDeltaFields += `,"winReason":${JSON.stringify(src.winReason)}`;
      }
      if (changedTowerStrs.length > 0) {
        sharedDeltaFields += `,"towers":[${changedTowerStrs.join(',')}]`;
      }
      if (changedUnitStrs.length > 0) {
        sharedDeltaFields += `,"units":[${changedUnitStrs.join(',')}]`;
      }
      if (removedUnitIds.length > 0) {
        sharedDeltaFields += `,"removedUnitIds":${JSON.stringify(removedUnitIds)}`;
      }
      if (changedProjStrs.length > 0) {
        sharedDeltaFields += `,"projectiles":[${changedProjStrs.join(',')}]`;
      }
      if (removedProjIds.length > 0) {
        sharedDeltaFields += `,"removedProjectileIds":${JSON.stringify(removedProjIds)}`;
      }
    }

    const baseTick = this.lastTick;
    const frames: SerializedSideFrame[] = [];

    for (const side of activeSides) {
      const sideMustBeKeyframe =
        allMustBeKeyframe ||
        Boolean(opts?.forceKeyframeSides?.has(side)) ||
        this.prevSideScalar[side] === null;

      // Per-side visible traps map (true stealth boundary!)
      const prevSideTraps = this.prevTrapJsonBySide[side];
      const nextSideTraps = new Map<string, string>();
      const allSideTrapStrs: string[] = [];
      const changedSideTrapStrs: string[] = [];

      for (const item of encodedTraps) {
        if (item.tr.owner !== side && !item.tr.revealed) continue;
        nextSideTraps.set(item.tr.id, item.json);
        allSideTrapStrs.push(item.json);
        if (!sideMustBeKeyframe && prevSideTraps.get(item.tr.id) !== item.json) {
          changedSideTrapStrs.push(item.json);
        }
      }
      const removedSideTrapIds: string[] = [];
      if (!sideMustBeKeyframe) {
        for (const prevId of prevSideTraps.keys()) {
          if (!nextSideTraps.has(prevId)) removedSideTrapIds.push(prevId);
        }
      }
      this.prevTrapJsonBySide[side] = nextSideTraps;

      if (sideMustBeKeyframe) {
        const privVfx = keyframeOnlyOneShotVfx
          ? newPrivateVfxBySide[side]
          : allPrivateVfxBySide[side];
        let vfxJson = keyframePublicVfxJson;
        if (privVfx.length > 0) {
          const pubVfx = keyframeOnlyOneShotVfx ? newPublicVfxStrs : allPublicVfxStrs;
          vfxJson = `[${[...pubVfx, ...privVfx].join(',')}]`;
        }
        const trapsJson = allSideTrapStrs.length === 0 ? '[]' : `[${allSideTrapStrs.join(',')}]`;
        const json = this.assembleKeyframeJson(
          side,
          src,
          fullTowersJson,
          fullUnitsJson,
          trapsJson,
          fullProjsJson,
          vfxJson,
          keyframeOnlyOneShotVfx
        );
        frames.push({ side, json, isKeyframe: true });
      } else {
        const player = src.players[side];
        const elixir = floor2(player.elixir);
        const handKey = player.hand.join(',');
        const nextCard = player.queue[0] ?? player.hand[0];
        const inf = src.infiniteElixir[side];
        const prevSc = this.prevSideScalar[side]!;

        let deltaBody =
          `{"baseTick":${baseTick},"tick":${src.tick},"elapsed":${src.elapsed}` +
          `,"timeRemaining":${src.timeRemaining}`;

        if (elixir !== prevSc.elixir) deltaBody += `,"elixir":${elixir}`;
        if (inf !== prevSc.infiniteElixir) deltaBody += `,"infiniteElixir":${inf}`;
        if (handKey !== prevSc.handKey) deltaBody += `,"hand":${JSON.stringify(player.hand)}`;
        if (nextCard !== prevSc.nextCard) deltaBody += `,"nextCard":${JSON.stringify(nextCard)}`;

        deltaBody += sharedDeltaFields;

        if (changedSideTrapStrs.length > 0) {
          deltaBody += `,"traps":[${changedSideTrapStrs.join(',')}]`;
        }
        if (removedSideTrapIds.length > 0) {
          deltaBody += `,"removedTrapIds":${JSON.stringify(removedSideTrapIds)}`;
        }

        if (this.cfg.oneShotVfx) {
          const privNew = newPrivateVfxBySide[side];
          if (newPublicVfxStrs.length > 0 || privNew.length > 0) {
            const combined =
              privNew.length === 0 ? newPublicVfxStrs : [...newPublicVfxStrs, ...privNew];
            deltaBody += `,"vfx":[${combined.join(',')}]`;
          }
        } else {
          const privAll = allPrivateVfxBySide[side];
          const combined =
            privAll.length === 0 ? allPublicVfxStrs : [...allPublicVfxStrs, ...privAll];
          deltaBody += `,"vfx":[${combined.join(',')}],"vfxReplace":true`;
        }

        deltaBody += '}';

        this.prevSideScalar[side] = {
          elixir,
          handKey,
          nextCard,
          infiniteElixir: inf
        };

        frames.push({
          side,
          json: `{"type":"STATE_DELTA","delta":${deltaBody}}`,
          isKeyframe: false
        });
      }
    }

    // Mark all currently alive VFX as delivered to active seats
    for (const v of src.vfx) {
      if (v.visibleTo === undefined) {
        this.deliveredPublicVfxIds.add(v.id);
      } else if (activeSides.includes(v.visibleTo)) {
        this.deliveredPrivateVfxIds[v.visibleTo].add(v.id);
      }
    }

    // Advance shared baseline state
    this.lastTick = src.tick;
    this.prevPhase = src.phase;
    this.prevDoubleElixir = src.doubleElixir;
    this.prevCrowns = [src.crowns[0], src.crowns[1]];
    this.prevWinner = src.winner;
    this.prevWinReason = src.winReason;
    this.prevTowerJson = nextTowerMap;
    this.prevUnitJson = nextUnitMap;
    this.prevProjJson = nextProjMap;

    return frames;
  }
}
