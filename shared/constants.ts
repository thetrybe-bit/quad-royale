import type {
  CardDef,
  Side,
  TowerRole,
  TowerSnapshot,
  TrapSnapshot,
  UnitSnapshot
} from './types.js';

export const ARENA_NAME = '1阶竞技场 · 摩登都市校园';
export const KING_TOWER_NAME = '国王塔';
export const PRINCESS_TOWER_NAME = '公主塔';

export const ARENA_WIDTH = 18;
export const ARENA_HEIGHT = 32;

export const RIVER_MIN_Y = 15.0;
export const RIVER_MAX_Y = 17.0;

export interface BridgeSpec {
  id: 'left' | 'right';
  xMin: number;
  xMax: number;
  centerX: number;
}

export const BRIDGES: BridgeSpec[] = [
  { id: 'left', xMin: 2.5, xMax: 5.5, centerX: 4.0 },
  { id: 'right', xMin: 12.5, xMax: 15.5, centerX: 14.0 }
];

export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;

export const REGULAR_DURATION = 180;
export const DOUBLE_ELIXIR_START = 120;
export const OVERTIME_DURATION = 60;

export const MAX_ELIXIR = 10;
export const START_ELIXIR = 5;
export const ELIXIR_REGEN_BASE = 1 / 2.8;
export const ELIXIR_REGEN_DOUBLE = 1 / 1.4;

export const MAX_UNITS_PER_SIDE = 50;
export const MAX_TRAPS_PER_SIDE = 12;
export const MAX_SPELLS_IN_FLIGHT_PER_SIDE = 12;

export interface TowerTemplate {
  role: TowerRole;
  name: string;
  x: number;
  y: number;
  maxHp: number;
  radius: number;
  range: number;
  damage: number;
  attackInterval: number;
}

export const TOWER_TEMPLATES_SIDE_0: TowerTemplate[] = [
  {
    role: 'king',
    name: KING_TOWER_NAME,
    x: 9.0,
    y: 28.4,
    maxHp: 3400,
    radius: 1.55,
    range: 7.2,
    damage: 98,
    attackInterval: 1.0
  },
  {
    role: 'princess_left',
    name: PRINCESS_TOWER_NAME,
    x: 4.0,
    y: 25.0,
    maxHp: 1850,
    radius: 1.2,
    range: 7.5,
    damage: 78,
    attackInterval: 0.85
  },
  {
    role: 'princess_right',
    name: PRINCESS_TOWER_NAME,
    x: 14.0,
    y: 25.0,
    maxHp: 1850,
    radius: 1.2,
    range: 7.5,
    damage: 78,
    attackInterval: 0.85
  }
];

export function getTowerTemplates(side: Side): TowerTemplate[] {
  if (side === 0) return TOWER_TEMPLATES_SIDE_0;
  return TOWER_TEMPLATES_SIDE_0.map((t) => ({
    ...t,
    x: ARENA_WIDTH - t.x,
    y: ARENA_HEIGHT - t.y,
    role:
      t.role === 'princess_left'
        ? 'princess_right'
        : t.role === 'princess_right'
          ? 'princess_left'
          : 'king'
  }));
}

export function isOnBridgeX(x: number): boolean {
  return BRIDGES.some((b) => x >= b.xMin && x <= b.xMax);
}

export function nearestBridgeX(x: number): number {
  let best = BRIDGES[0].centerX;
  let bestDist = Math.abs(x - best);
  for (let i = 1; i < BRIDGES.length; i++) {
    const d = Math.abs(x - BRIDGES[i].centerX);
    if (d < bestDist) {
      bestDist = d;
      best = BRIDGES[i].centerX;
    }
  }
  return best;
}

export interface DeployObstacles {
  units?: ReadonlyArray<Pick<UnitSnapshot, 'layer' | 'x' | 'y' | 'radius' | 'hp'>>;
  traps?: ReadonlyArray<Pick<TrapSnapshot, 'owner' | 'x' | 'y' | 'charges'> & { hp?: number }>;
}

export function isValidDeployPosition(
  side: Side,
  x: number,
  y: number,
  card: CardDef,
  towers: ReadonlyArray<
    Pick<TowerSnapshot, 'owner' | 'role' | 'x' | 'destroyed'> &
      Partial<Pick<TowerSnapshot, 'y' | 'radius'>>
  >,
  obstacles?: DeployObstacles
): { ok: boolean; reason?: string } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { ok: false, reason: '无效落点坐标' };
  }
  const margin = 0.7;
  if (x < margin || x > ARENA_WIDTH - margin || y < 1.0 || y > ARENA_HEIGHT - 1.0) {
    return { ok: false, reason: '超出竞技场边界' };
  }

  if (card.kind === 'spell') {
    return { ok: true };
  }

  // Traps and ground/building units cannot be placed inside the river
  if (y >= RIVER_MIN_Y - 0.15 && y <= RIVER_MAX_Y + 0.15) {
    return { ok: false, reason: '不能直接部署在河道上' };
  }

  const enemySide: Side = side === 0 ? 1 : 0;
  const enemyTowers = towers.filter((t) => t.owner === enemySide);

  const leftDestroyed = enemyTowers.some(
    (t) => t.destroyed && t.x < ARENA_WIDTH / 2 && t.role !== 'king'
  );
  const rightDestroyed = enemyTowers.some(
    (t) => t.destroyed && t.x > ARENA_WIDTH / 2 && t.role !== 'king'
  );

  // Own half / pocket check
  let inValidZone = false;
  if (side === 0) {
    if (y >= RIVER_MAX_Y + 0.2) {
      inValidZone = true;
    } else if (y >= 9.0 && y <= RIVER_MIN_Y - 0.2) {
      if ((leftDestroyed && x <= ARENA_WIDTH / 2) || (rightDestroyed && x >= ARENA_WIDTH / 2)) {
        inValidZone = true;
      }
    }
  } else {
    if (y <= RIVER_MIN_Y - 0.2) {
      inValidZone = true;
    } else if (y >= RIVER_MAX_Y + 0.2 && y <= 23.0) {
      if ((leftDestroyed && x <= ARENA_WIDTH / 2) || (rightDestroyed && x >= ARENA_WIDTH / 2)) {
        inValidZone = true;
      }
    }
  }

  if (!inValidZone) {
    return { ok: false, reason: '只能部署在己方半场（推掉副塔后可压境）' };
  }

  // Static placements (buildings & traps) must not overlap intact towers or stack on each other
  if (card.kind === 'building' || card.kind === 'trap') {
    const itemRadius = card.kind === 'building' ? (card.unit?.radius ?? 0.85) : 0.65;
    for (const t of towers) {
      if (t.destroyed || typeof t.y !== 'number') continue;
      const towerRadius = t.radius ?? (t.role === 'king' ? 1.55 : 1.2);
      if (Math.hypot(x - t.x, y - t.y) < towerRadius + itemRadius * 0.85) {
        return { ok: false, reason: '不能与防御塔重叠部署' };
      }
    }

    if (card.kind === 'building' && obstacles?.units) {
      const buildingRadius = card.unit?.radius ?? 0.85;
      for (const u of obstacles.units) {
        if (u.layer !== 'building' || u.hp <= 0) continue;
        if (Math.hypot(x - u.x, y - u.y) < u.radius + buildingRadius - 0.05) {
          return { ok: false, reason: '不能与其他建筑重叠部署' };
        }
      }
    }

    // Only check friendly traps so unrevealed enemy traps can never be probed via deploy rejection
    if (card.kind === 'trap' && obstacles?.traps) {
      for (const tr of obstacles.traps) {
        if (tr.owner !== side || tr.charges <= 0 || (tr.hp !== undefined && tr.hp <= 0)) continue;
        if (Math.hypot(x - tr.x, y - tr.y) < 1.2) {
          return { ok: false, reason: '不能在己方陷阱上重复叠加部署' };
        }
      }
    }
  }

  return { ok: true };
}
