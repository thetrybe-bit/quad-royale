import { CARD_DEFS, getUnitStatsByKind } from './cards.js';
import { getTowerTemplates, MAX_ELIXIR } from './constants.js';
import type {
  GameStateDelta,
  GameStateSnapshot,
  ProjectileSnapshot,
  Side,
  TowerRole,
  TowerSnapshot,
  TrapSnapshot,
  UnitSnapshot,
  VfxEvent,
  WireGameStateSnapshot,
  WireProjectileSnapshot,
  WireTowerSnapshot,
  WireTrapSnapshot,
  WireUnitSnapshot
} from './types.js';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

const TOWER_TEMPLATE_MAP: Record<Side, Record<TowerRole, ReturnType<typeof getTowerTemplates>[number]>> = {
  0: Object.fromEntries(getTowerTemplates(0).map((t) => [t.role, t])) as Record<
    TowerRole,
    ReturnType<typeof getTowerTemplates>[number]
  >,
  1: Object.fromEntries(getTowerTemplates(1).map((t) => [t.role, t])) as Record<
    TowerRole,
    ReturnType<typeof getTowerTemplates>[number]
  >
};

const HIDDEN_SPIKES_TRAP = CARD_DEFS.hidden_spikes.trap!;
const EMP_PULSE_RADIUS = CARD_DEFS.emp_pulse.spell?.radius;

export function toWireTower(t: TowerSnapshot, omitStaticFields = true): WireTowerSnapshot {
  const out: WireTowerSnapshot = {
    id: t.id,
    owner: t.owner,
    role: t.role,
    x: t.x,
    y: t.y,
    hp: t.hp
  };
  if (t.awake) out.awake = true;
  if (t.destroyed) out.destroyed = true;
  if (t.attackAnim > 0) out.attackAnim = t.attackAnim;
  if (t.targetX !== undefined) out.targetX = t.targetX;
  if (t.targetY !== undefined) out.targetY = t.targetY;
  if (!omitStaticFields) {
    out.name = t.name;
    out.maxHp = t.maxHp;
    out.radius = t.radius;
    out.range = t.range;
    out.awake = t.awake;
    out.destroyed = t.destroyed;
    out.attackAnim = t.attackAnim;
  }
  return out;
}

export function hydrateTower(w: WireTowerSnapshot | TowerSnapshot): TowerSnapshot {
  const tpl = TOWER_TEMPLATE_MAP[w.owner]?.[w.role];
  return {
    id: w.id,
    owner: w.owner,
    role: w.role,
    name: w.name ?? tpl?.name ?? '防御塔',
    x: w.x,
    y: w.y,
    hp: w.hp,
    maxHp: w.maxHp ?? tpl?.maxHp ?? 1850,
    radius: w.radius ?? tpl?.radius ?? 1.2,
    range: w.range ?? tpl?.range ?? 7.5,
    awake: w.awake ?? false,
    destroyed: w.destroyed ?? false,
    attackAnim: w.attackAnim ?? 0,
    targetX: w.targetX,
    targetY: w.targetY
  };
}

export function toWireUnit(u: UnitSnapshot, omitStaticFields = true): WireUnitSnapshot {
  const out: WireUnitSnapshot = {
    id: u.id,
    owner: u.owner,
    kind: u.kind,
    x: u.x,
    y: u.y,
    hp: u.hp,
    facing: u.facing
  };
  if (u.charging) out.charging = true;
  if (u.chargeProgress > 0) out.chargeProgress = u.chargeProgress;
  if (u.attackAnim > 0) out.attackAnim = u.attackAnim;
  if (u.bitePhase !== 0) out.bitePhase = u.bitePhase;
  if (u.dancePhase !== 0) out.dancePhase = u.dancePhase;
  if (u.slowTimer > 0) out.slowTimer = u.slowTimer;
  if (u.stunTimer > 0) out.stunTimer = u.stunTimer;
  if (u.deployTimer > 0) out.deployTimer = u.deployTimer;
  if (u.summonTimer > 0) out.summonTimer = u.summonTimer;
  if (!omitStaticFields) {
    out.name = u.name;
    out.layer = u.layer;
    out.maxHp = u.maxHp;
    out.radius = u.radius;
    out.maxDeployTime = u.maxDeployTime;
    out.tags = [...u.tags];
    if (u.detectRadius !== undefined) out.detectRadius = u.detectRadius;
    out.charging = u.charging;
    out.chargeProgress = u.chargeProgress;
    out.attackAnim = u.attackAnim;
    out.bitePhase = u.bitePhase;
    out.dancePhase = u.dancePhase;
    out.slowTimer = u.slowTimer;
    out.stunTimer = u.stunTimer;
    out.deployTimer = u.deployTimer;
    out.summonTimer = u.summonTimer;
  }
  return out;
}

export function hydrateUnit(w: WireUnitSnapshot | UnitSnapshot): UnitSnapshot {
  const stats = getUnitStatsByKind(w.kind);
  return {
    id: w.id,
    owner: w.owner,
    kind: w.kind,
    name: w.name ?? stats?.name ?? w.kind,
    layer: w.layer ?? stats?.layer ?? 'ground',
    x: w.x,
    y: w.y,
    hp: w.hp,
    maxHp: w.maxHp ?? stats?.hp ?? w.hp,
    radius: w.radius ?? stats?.radius ?? 0.45,
    facing: w.facing,
    charging: w.charging ?? false,
    chargeProgress: w.chargeProgress ?? 0,
    attackAnim: w.attackAnim ?? 0,
    bitePhase: w.bitePhase ?? 0,
    dancePhase: w.dancePhase ?? 0,
    slowTimer: w.slowTimer ?? 0,
    stunTimer: w.stunTimer ?? 0,
    deployTimer: w.deployTimer ?? 0,
    maxDeployTime: w.maxDeployTime ?? Math.max(0.1, stats?.deployTime ?? 0.5),
    summonTimer: w.summonTimer ?? 0,
    tags: w.tags ? [...w.tags] : stats ? [...stats.tags] : [],
    detectRadius: w.detectRadius !== undefined ? w.detectRadius : stats?.detectRadius
  };
}

export function toWireTrap(tr: TrapSnapshot, omitStaticFields = true): WireTrapSnapshot {
  const out: WireTrapSnapshot = {
    id: tr.id,
    owner: tr.owner,
    x: tr.x,
    y: tr.y,
    charges: tr.charges,
    lifeTimer: tr.lifeTimer
  };
  if (tr.revealed) out.revealed = true;
  if (tr.armTimer > 0) out.armTimer = tr.armTimer;
  if (tr.triggeredFlash > 0) out.triggeredFlash = tr.triggeredFlash;
  if (!omitStaticFields) {
    out.cardId = tr.cardId;
    out.revealed = tr.revealed;
    out.maxCharges = tr.maxCharges;
    out.armTimer = tr.armTimer;
    out.maxLife = tr.maxLife;
    out.triggerRadius = tr.triggerRadius;
    out.damageRadius = tr.damageRadius;
    out.triggeredFlash = tr.triggeredFlash;
  }
  return out;
}

export function hydrateTrap(w: WireTrapSnapshot | TrapSnapshot): TrapSnapshot {
  return {
    id: w.id,
    owner: w.owner,
    cardId: w.cardId ?? 'hidden_spikes',
    x: w.x,
    y: w.y,
    revealed: w.revealed ?? false,
    charges: w.charges,
    maxCharges: w.maxCharges ?? HIDDEN_SPIKES_TRAP.charges,
    armTimer: w.armTimer ?? 0,
    lifeTimer: w.lifeTimer,
    maxLife: w.maxLife ?? HIDDEN_SPIKES_TRAP.lifetime,
    triggerRadius: w.triggerRadius ?? HIDDEN_SPIKES_TRAP.triggerRadius,
    damageRadius: w.damageRadius ?? HIDDEN_SPIKES_TRAP.damageRadius,
    triggeredFlash: w.triggeredFlash ?? 0
  };
}

export function toWireProjectile(
  p: ProjectileSnapshot,
  omitStaticFields = true
): WireProjectileSnapshot {
  const out: WireProjectileSnapshot = {
    id: p.id,
    owner: p.owner,
    style: p.style,
    x: p.x,
    y: p.y,
    targetX: p.targetX,
    targetY: p.targetY,
    progress: p.progress
  };
  if (!omitStaticFields && p.radius !== undefined) {
    out.radius = p.radius;
  }
  return out;
}

export function hydrateProjectile(
  w: WireProjectileSnapshot | ProjectileSnapshot
): ProjectileSnapshot {
  return {
    id: w.id,
    owner: w.owner,
    style: w.style,
    x: w.x,
    y: w.y,
    targetX: w.targetX,
    targetY: w.targetY,
    progress: w.progress,
    radius: w.radius !== undefined ? w.radius : w.style === 'emp_pulse' ? EMP_PULSE_RADIUS : undefined
  };
}

export function toWireSnapshot(
  snap: GameStateSnapshot,
  opts?: { omitStaticFields?: boolean; oneShotVfx?: boolean }
): WireGameStateSnapshot {
  const omit = opts?.omitStaticFields ?? true;
  const out: WireGameStateSnapshot = {
    tick: snap.tick,
    timeRemaining: snap.timeRemaining,
    elapsed: snap.elapsed,
    phase: snap.phase,
    doubleElixir: snap.doubleElixir,
    infiniteElixir: snap.infiniteElixir,
    mySide: snap.mySide,
    elixir: snap.elixir,
    hand: [...snap.hand],
    nextCard: snap.nextCard,
    crowns: [snap.crowns[0], snap.crowns[1]],
    winner: snap.winner,
    towers: snap.towers.map((t) => toWireTower(t, omit)),
    units: snap.units.map((u) => toWireUnit(u, omit)),
    traps: snap.traps.map((tr) => toWireTrap(tr, omit)),
    projectiles: snap.projectiles.map((p) => toWireProjectile(p, omit)),
    vfx: snap.vfx.map((v) => ({ ...v }))
  };
  if (snap.winReason) {
    out.winReason = snap.winReason;
  } else if (!omit) {
    out.winReason = snap.winReason ?? '';
  }
  if (!omit) {
    out.maxElixir = snap.maxElixir;
  }
  if (opts?.oneShotVfx) {
    out.oneShotVfx = true;
  }
  return out;
}

export function hydrateSnapshot(
  wire: WireGameStateSnapshot | GameStateSnapshot,
  prevVfxToKeep?: readonly VfxEvent[]
): GameStateSnapshot {
  let vfx: VfxEvent[];
  if (
    'oneShotVfx' in wire &&
    wire.oneShotVfx &&
    prevVfxToKeep &&
    prevVfxToKeep.length > 0
  ) {
    const seen = new Set<string>();
    vfx = [];
    for (const v of prevVfxToKeep) {
      if (v.ttl > 0 && !seen.has(v.id)) {
        seen.add(v.id);
        vfx.push({ ...v });
      }
    }
    for (const v of wire.vfx) {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        vfx.push({ ...v });
      }
    }
  } else {
    vfx = wire.vfx.map((v) => ({ ...v }));
  }

  return {
    tick: wire.tick,
    timeRemaining: wire.timeRemaining,
    elapsed: wire.elapsed,
    phase: wire.phase,
    doubleElixir: wire.doubleElixir,
    infiniteElixir: wire.infiniteElixir ?? false,
    mySide: wire.mySide,
    elixir: wire.elixir,
    maxElixir: wire.maxElixir ?? MAX_ELIXIR,
    hand: [...wire.hand],
    nextCard: wire.nextCard,
    crowns: [wire.crowns[0], wire.crowns[1]],
    winner: wire.winner,
    winReason: wire.winReason ?? '',
    towers: wire.towers.map((t) => hydrateTower(t)),
    units: wire.units.map((u) => hydrateUnit(u)),
    traps: wire.traps.map((tr) => hydrateTrap(tr)),
    projectiles: wire.projectiles.map((p) => hydrateProjectile(p)),
    vfx
  };
}

/**
 * Decays local VFX `ttl` by `dt` seconds and removes expired entries in place.
 * Useful for client-side sub-tick rendering or when advancing oneShotVfx without a delta.
 */
export function decayLocalVfx(snapshot: GameStateSnapshot, dt: number): void {
  if (dt <= 0 || snapshot.vfx.length === 0) return;
  let writeIdx = 0;
  for (let i = 0; i < snapshot.vfx.length; i++) {
    const v = snapshot.vfx[i];
    const nextTtl = round2(v.ttl - dt);
    if (nextTtl > 0) {
      v.ttl = nextTtl;
      snapshot.vfx[writeIdx++] = v;
    }
  }
  snapshot.vfx.length = writeIdx;
}

function mergeById<T extends { id: string }>(
  prev: readonly T[],
  removedIds: readonly string[] | undefined,
  upserts: readonly T[] | undefined
): T[] {
  const removed = removedIds && removedIds.length > 0 ? new Set(removedIds) : null;
  const upsertMap = upserts && upserts.length > 0 ? new Map(upserts.map((item) => [item.id, item])) : null;

  if (!removed && !upsertMap) {
    return prev.map((item) => ({ ...item }));
  }

  const out: T[] = [];
  const applied = new Set<string>();
  for (const item of prev) {
    if (removed?.has(item.id)) continue;
    const replacement = upsertMap?.get(item.id);
    if (replacement) {
      out.push(replacement);
      applied.add(item.id);
    } else {
      out.push({ ...item });
    }
  }
  if (upserts) {
    for (const item of upserts) {
      if (!applied.has(item.id)) {
        out.push(item);
      }
    }
  }
  return out;
}

export function applyStateDelta(
  prev: GameStateSnapshot,
  delta: GameStateDelta
): GameStateSnapshot {
  const dt = Math.max(0, round2(delta.elapsed - prev.elapsed));

  const towers = mergeById(
    prev.towers,
    undefined,
    delta.towers?.map((t) => hydrateTower(t))
  );
  const units = mergeById(
    prev.units,
    delta.removedUnitIds,
    delta.units?.map((u) => hydrateUnit(u))
  );
  const traps = mergeById(
    prev.traps,
    delta.removedTrapIds,
    delta.traps?.map((tr) => hydrateTrap(tr))
  );
  const projectiles = mergeById(
    prev.projectiles,
    delta.removedProjectileIds,
    delta.projectiles?.map((p) => hydrateProjectile(p))
  );

  let vfx: VfxEvent[];
  if (delta.vfxReplace) {
    vfx = (delta.vfx ?? []).map((v) => ({ ...v }));
  } else {
    const seen = new Set<string>();
    vfx = [];
    for (const v of prev.vfx) {
      const nextTtl = round2(v.ttl - dt);
      if (nextTtl > 0) {
        seen.add(v.id);
        vfx.push({ ...v, ttl: nextTtl });
      }
    }
    if (delta.vfx) {
      for (const nv of delta.vfx) {
        if (!seen.has(nv.id)) {
          seen.add(nv.id);
          vfx.push({ ...nv });
        }
      }
    }
  }

  return {
    tick: delta.tick,
    timeRemaining: delta.timeRemaining,
    elapsed: delta.elapsed,
    phase: delta.phase ?? prev.phase,
    doubleElixir: delta.doubleElixir ?? prev.doubleElixir,
    infiniteElixir:
      delta.infiniteElixir !== undefined ? delta.infiniteElixir : prev.infiniteElixir,
    mySide: prev.mySide,
    elixir: delta.elixir !== undefined ? delta.elixir : prev.elixir,
    maxElixir: prev.maxElixir,
    hand: delta.hand ? [...delta.hand] : [...prev.hand],
    nextCard: delta.nextCard ?? prev.nextCard,
    crowns: delta.crowns ? [delta.crowns[0], delta.crowns[1]] : [prev.crowns[0], prev.crowns[1]],
    winner: delta.winner !== undefined ? delta.winner : prev.winner,
    winReason: delta.winReason !== undefined ? delta.winReason : prev.winReason,
    towers,
    units,
    traps,
    projectiles,
    vfx
  };
}
