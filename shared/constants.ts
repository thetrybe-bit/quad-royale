import type { CardDef, Side, TowerRole, TowerSnapshot } from './types.js';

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

export function isValidDeployPosition(
  side: Side,
  x: number,
  y: number,
  card: CardDef,
  towers: Pick<TowerSnapshot, 'owner' | 'role' | 'x' | 'destroyed'>[]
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

  // Own half check
  if (side === 0) {
    if (y >= RIVER_MAX_Y + 0.2) {
      return { ok: true };
    }
    // Pocket deploy on enemy side when enemy princess tower is destroyed
    if (y >= 9.0 && y <= RIVER_MIN_Y - 0.2) {
      if (leftDestroyed && x <= ARENA_WIDTH / 2) return { ok: true };
      if (rightDestroyed && x >= ARENA_WIDTH / 2) return { ok: true };
    }
    return { ok: false, reason: '只能部署在己方半场（推掉副塔后可压境）' };
  } else {
    if (y <= RIVER_MIN_Y - 0.2) {
      return { ok: true };
    }
    if (y >= RIVER_MAX_Y + 0.2 && y <= 23.0) {
      if (leftDestroyed && x <= ARENA_WIDTH / 2) return { ok: true };
      if (rightDestroyed && x >= ARENA_WIDTH / 2) return { ok: true };
    }
    return { ok: false, reason: '只能部署在己方半场（推掉副塔后可压境）' };
  }
}
