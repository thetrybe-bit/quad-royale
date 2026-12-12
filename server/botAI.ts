import { CARD_DEFS } from '../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  isValidDeployPosition,
  RIVER_MAX_Y,
  RIVER_MIN_Y
} from '../shared/constants.js';
import type {
  CardId,
  GameStateSnapshot,
  Side,
  TowerSnapshot,
  UnitSnapshot
} from '../shared/types.js';
import type { GameEngine } from './gameEngine.js';

type WorldLane = 'left' | 'right';

const LEFT_BRIDGE_X = 4.0;
const RIGHT_BRIDGE_X = 14.0;

function laneFromX(x: number): WorldLane {
  return x < ARENA_WIDTH / 2 ? 'left' : 'right';
}

function bridgeXForLane(lane: WorldLane): number {
  return lane === 'left' ? LEFT_BRIDGE_X : RIGHT_BRIDGE_X;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function canHitAir(cardId: CardId): boolean {
  const card = CARD_DEFS[cardId];
  return card.kind === 'spell' || card.unit?.targets === 'both';
}

export class BotAI {
  private side: Side;
  private thinkTimer = 1.1;

  constructor(side: Side = 1) {
    this.side = side;
  }

  public update(engine: GameEngine, dt: number): void {
    if (engine.phase === 'ended') return;

    this.thinkTimer -= dt;
    if (this.thinkTimer > 0) return;
    this.thinkTimer = engine.doubleElixir
      ? 0.75 + Math.random() * 0.45
      : 1.05 + Math.random() * 0.55;

    const snap = engine.getSnapshot(this.side);
    const elixir = snap.elixir;
    const enemySide: Side = this.side === 0 ? 1 : 0;
    const myUnits = snap.units.filter((u) => u.owner === this.side);
    const enemyUnits = snap.units.filter((u) => u.owner === enemySide);
    const enemyTowers = snap.towers.filter((t) => t.owner === enemySide && !t.destroyed);

    // 1. EMP Pulse: tower finisher or high-value AoE spell
    if (this.tryEmpPlay(engine, snap, enemyUnits, enemyTowers)) {
      return;
    }

    // 2. Hidden Spikes: pre-place on bridge against approaching charger or tank
    if (this.tryBridgeTrapCounter(engine, snap, enemyUnits)) {
      return;
    }

    // 3. Air/Ground-aware defense against threats in or near our half
    const defenseHandled = this.tryDefendThreats(engine, snap, elixir, enemyUnits);
    if (defenseHandled) {
      return;
    }

    // 4. Counter-push synergy: back up an unsupported friendly tank/summoner
    if (this.trySupportFrontliner(engine, snap, myUnits)) {
      return;
    }

    // 5. Proactive push with tower-HP lane selection & elixir discipline
    const pushThreshold = engine.doubleElixir ? 6.0 : 8.2;
    if (elixir >= pushThreshold || elixir >= 9.2) {
      this.tryProactivePush(engine, snap, myUnits, enemyTowers);
    }
  }

  private tryPlay(
    engine: GameEngine,
    snap: GameStateSnapshot,
    cardId: CardId,
    rawX: number,
    rawY: number
  ): boolean {
    const slot = snap.hand.indexOf(cardId);
    if (slot === -1) return false;
    const card = CARD_DEFS[cardId];
    if (snap.elixir + 1e-6 < card.cost) return false;

    let x = clamp(rawX, 1.2, ARENA_WIDTH - 1.2);
    let y = clamp(rawY, 1.5, ARENA_HEIGHT - 1.5);
    const obstacles = { units: snap.units, traps: snap.traps };

    if (card.kind !== 'spell') {
      const check = isValidDeployPosition(this.side, x, y, card, snap.towers, obstacles);
      if (!check.ok) {
        y =
          this.side === 1
            ? clamp(y, 2.0, RIVER_MIN_Y - 0.5)
            : clamp(y, RIVER_MAX_Y + 0.5, ARENA_HEIGHT - 2.0);
        const recheck = isValidDeployPosition(this.side, x, y, card, snap.towers, obstacles);
        if (!recheck.ok) {
          const candidates = [
            bridgeXForLane(laneFromX(x)),
            clamp(x + 2.2, 1.5, ARENA_WIDTH - 1.5),
            clamp(x - 2.2, 1.5, ARENA_WIDTH - 1.5)
          ];
          let found = false;
          for (const cx of candidates) {
            if (isValidDeployPosition(this.side, cx, y, card, snap.towers, obstacles).ok) {
              x = cx;
              found = true;
              break;
            }
          }
          if (!found) {
            return false;
          }
        }
      }
    }

    return engine.playCard(this.side, slot, x, y).ok;
  }

  private tryEmpPlay(
    engine: GameEngine,
    snap: GameStateSnapshot,
    enemyUnits: UnitSnapshot[],
    enemyTowers: TowerSnapshot[]
  ): boolean {
    const empCard = CARD_DEFS.emp_pulse;
    const spell = empCard.spell;
    if (!spell || snap.hand.indexOf('emp_pulse') === -1 || snap.elixir + 1e-6 < empCard.cost) {
      return false;
    }

    // Finisher on low-HP enemy tower
    const finishable = enemyTowers
      .filter((t) => t.hp <= spell.towerDamage)
      .sort((a, b) => a.hp - b.hp)[0];
    if (finishable) {
      return this.tryPlay(engine, snap, 'emp_pulse', finishable.x, finishable.y);
    }

    const enemySide: Side = this.side === 0 ? 1 : 0;
    const revealedEnemyTraps = snap.traps.filter(
      (tr) => tr.owner === enemySide && tr.revealed && tr.charges > 0
    );

    // High-value AoE blast evaluation (enemy units/buildings + revealed traps)
    const centers: Array<{ x: number; y: number }> = [
      ...enemyUnits.map((u) => ({ x: u.x, y: u.y })),
      ...revealedEnemyTraps.map((tr) => ({ x: tr.x, y: tr.y }))
    ];

    let bestScore = 0;
    let bestX = 0;
    let bestY = 0;

    for (const center of centers) {
      let score = 0;
      for (const u of enemyUnits) {
        if (Math.hypot(u.x - center.x, u.y - center.y) <= spell.radius) {
          if (u.layer === 'building') {
            score += 4.0;
          } else if (u.tags.includes('mech')) {
            score += 3.5;
          } else if (u.kind === 'disco_zombie') {
            score += 3.0;
          } else if (u.kind === 'archery_senior') {
            score += 2.2;
          } else if (u.kind === 'roller_charger') {
            score += 2.0;
          } else if (u.kind === 'buyi_wild_dog') {
            score += 1.4;
          } else if (u.kind === 'wild_dog') {
            score += 1.2;
          } else if (u.kind === 'weak_wild_dog') {
            score += 0.8;
          } else {
            score += 1.5;
          }
        }
      }

      for (const tr of revealedEnemyTraps) {
        if (Math.hypot(tr.x - center.x, tr.y - center.y) <= spell.radius + 0.5) {
          score += 2.0;
        }
      }

      for (const t of enemyTowers) {
        if (Math.hypot(t.x - center.x, t.y - center.y) <= spell.radius + t.radius) {
          score += 1.5;
          break;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestX = center.x;
        bestY = center.y;
      }
    }

    if (bestScore >= 4.0) {
      return this.tryPlay(engine, snap, 'emp_pulse', bestX, bestY);
    }

    return false;
  }

  private tryBridgeTrapCounter(
    engine: GameEngine,
    snap: GameStateSnapshot,
    enemyUnits: UnitSnapshot[]
  ): boolean {
    if (snap.hand.indexOf('hidden_spikes') === -1 || snap.elixir < 2.2) {
      return false;
    }

    const incoming = enemyUnits.find((u) => {
      const isBridgeCandidate = u.tags.includes('charger') || u.kind === 'pe_juggernaut';
      if (!isBridgeCandidate) return false;
      // Only pre-place ahead of enemy units that have not yet passed the bridge-exit trap line
      return this.side === 1 ? u.y < 22 && u.y >= 13.8 : u.y > 10 && u.y <= 18.2;
    });
    if (!incoming) return false;

    const lane = laneFromX(incoming.x);
    const bx = bridgeXForLane(lane);
    const by = this.side === 1 ? 13.5 : 18.5;

    const hasNearbyOwnTrap = snap.traps.some(
      (tr) => tr.owner === this.side && Math.hypot(tr.x - bx, tr.y - by) <= 2.6
    );
    if (hasNearbyOwnTrap) return false;

    return this.tryPlay(engine, snap, 'hidden_spikes', bx, by);
  }

  private tryDefendThreats(
    engine: GameEngine,
    snap: GameStateSnapshot,
    elixir: number,
    enemyUnits: UnitSnapshot[]
  ): boolean {
    const threats = enemyUnits.filter((u) => (this.side === 1 ? u.y <= 17.5 : u.y >= 14.5));
    if (threats.length === 0) return false;

    const scored = threats
      .map((u) => {
        const depth = this.side === 1 ? 18 - u.y : u.y - 14;
        const urgency =
          (u.layer === 'air' ? 5 : 0) +
          (u.kind === 'pe_juggernaut' || u.kind === 'disco_zombie' ? 4 : 0) +
          (u.tags.includes('charger') ? 3 : 0);
        return { unit: u, score: depth * 2 + urgency };
      })
      .sort((a, b) => b.score - a.score);

    const threat = scored[0].unit;
    const isAirThreat = threat.layer === 'air';

    if (isAirThreat) {
      const antiAirOrder: CardId[] = [
        'archery_senior',
        'campus_tesla',
        'club_drone',
        'disco_zombie'
      ];
      for (const cid of antiAirOrder) {
        if (!canHitAir(cid)) continue;
        if (cid === 'campus_tesla') {
          const ty = this.side === 1 ? 10.8 : 21.2;
          if (this.tryPlay(engine, snap, cid, 9.0, ty)) return true;
        } else {
          const dy =
            this.side === 1 ? Math.max(4.0, threat.y - 3.2) : Math.min(28.0, threat.y + 3.2);
          if (this.tryPlay(engine, snap, cid, threat.x, dy)) return true;
        }
      }
      // Hold elixir for an anti-air card rather than feeding ground units to an air unit
      return elixir < 9.4;
    }

    // Ground threat defense
    let defOrder: CardId[];
    if (threat.kind === 'pe_juggernaut') {
      defOrder = ['campus_tesla', 'buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone', 'roller_charger'];
    } else if (threat.kind === 'buyi_wild_dog') {
      defOrder = ['campus_tesla', 'buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone'];
    } else if (threat.kind === 'disco_zombie' || threat.kind === 'archery_senior') {
      defOrder = ['wild_dog', 'roller_charger', 'club_drone', 'archery_senior', 'campus_tesla'];
    } else {
      defOrder = [
        'wild_dog',
        'club_drone',
        'archery_senior',
        'campus_tesla',
        'roller_charger',
        'buyi_kennel'
      ];
    }

    for (const cid of defOrder) {
      if (cid === 'campus_tesla' || cid === 'buyi_kennel') {
        const ty = this.side === 1 ? 11.2 : 20.8;
        if (this.tryPlay(engine, snap, cid, 9.0, ty)) return true;
        continue;
      }

      const isMelee = cid === 'wild_dog' || cid === 'roller_charger' || cid === 'pe_juggernaut';
      const offset = isMelee ? (threat.kind === 'pe_juggernaut' ? 1.2 : 1.4) : 3.4;
      const dy =
        this.side === 1
          ? Math.max(4.0, threat.y - offset)
          : Math.min(28.0, threat.y + offset);
      if (this.tryPlay(engine, snap, cid, threat.x, dy)) return true;
    }

    // Hold elixir briefly to defend unless nearly capped
    return elixir < 9.2;
  }

  private trySupportFrontliner(
    engine: GameEngine,
    snap: GameStateSnapshot,
    myUnits: UnitSnapshot[]
  ): boolean {
    const minElixir = engine.doubleElixir ? 2.4 : 3.2;
    if (snap.elixir < minElixir) return false;

    const frontliners = myUnits.filter(
      (u) =>
        (u.kind === 'pe_juggernaut' || u.kind === 'disco_zombie') &&
        (this.side === 1 ? u.y >= 6.5 : u.y <= 25.5)
    );
    if (frontliners.length === 0) return false;

    for (const front of frontliners) {
      const lane = laneFromX(front.x);
      const hasSupport = myUnits.some(
        (u) =>
          u.id !== front.id &&
          (u.kind === 'archery_senior' || u.kind === 'club_drone') &&
          laneFromX(u.x) === lane &&
          Math.hypot(u.x - front.x, u.y - front.y) <= 4.5
      );
      if (hasSupport) continue;

      const supportOrder: CardId[] = ['archery_senior', 'club_drone', 'wild_dog', 'roller_charger'];
      const supportY = this.side === 1 ? front.y - 2.6 : front.y + 2.6;
      for (const cid of supportOrder) {
        if (this.tryPlay(engine, snap, cid, front.x, supportY)) {
          return true;
        }
      }
    }

    return false;
  }

  private chooseAttackLane(
    snap: GameStateSnapshot,
    myUnits: UnitSnapshot[],
    enemyTowers: TowerSnapshot[]
  ): { lane: WorldLane; princessDown: boolean } {
    const leftPushHp = myUnits
      .filter((u) => u.layer !== 'building' && laneFromX(u.x) === 'left')
      .reduce((sum, u) => sum + u.hp, 0);
    const rightPushHp = myUnits
      .filter((u) => u.layer !== 'building' && laneFromX(u.x) === 'right')
      .reduce((sum, u) => sum + u.hp, 0);

    const leftPrincess = enemyTowers.find((t) => t.role !== 'king' && laneFromX(t.x) === 'left');
    const rightPrincess = enemyTowers.find((t) => t.role !== 'king' && laneFromX(t.x) === 'right');
    const enemyKing = enemyTowers.find((t) => t.role === 'king');

    if (Math.abs(leftPushHp - rightPushHp) >= 250) {
      const lane: WorldLane = leftPushHp > rightPushHp ? 'left' : 'right';
      const princessDown = lane === 'left' ? !leftPrincess : !rightPrincess;
      return { lane, princessDown };
    }

    if (leftPrincess && rightPrincess) {
      if (Math.abs(leftPrincess.hp - rightPrincess.hp) >= 100) {
        return {
          lane: leftPrincess.hp < rightPrincess.hp ? 'left' : 'right',
          princessDown: false
        };
      }
      return {
        lane: Math.random() < 0.5 ? 'left' : 'right',
        princessDown: false
      };
    }

    if (!leftPrincess && rightPrincess) {
      if (enemyKing && enemyKing.hp < enemyKing.maxHp * 0.75) {
        return { lane: 'left', princessDown: true };
      }
      return { lane: 'right', princessDown: false };
    }

    if (leftPrincess && !rightPrincess) {
      if (enemyKing && enemyKing.hp < enemyKing.maxHp * 0.75) {
        return { lane: 'right', princessDown: true };
      }
      return { lane: 'left', princessDown: false };
    }

    return { lane: Math.random() < 0.5 ? 'left' : 'right', princessDown: true };
  }

  private tryProactivePush(
    engine: GameEngine,
    snap: GameStateSnapshot,
    myUnits: UnitSnapshot[],
    enemyTowers: TowerSnapshot[]
  ): boolean {
    const { lane, princessDown } = this.chooseAttackLane(snap, myUnits, enemyTowers);
    const laneX = bridgeXForLane(lane);

    const pushOrder: CardId[] = [
      'pe_juggernaut',
      'disco_zombie',
      'buyi_kennel',
      'roller_charger',
      'club_drone',
      'archery_senior',
      'wild_dog',
      'campus_tesla'
    ];

    for (const cid of pushOrder) {
      if (cid === 'campus_tesla') {
        const ty = this.side === 1 ? 11.2 : 20.8;
        if (this.tryPlay(engine, snap, cid, 9.0, ty)) return true;
        continue;
      }
      if (cid === 'buyi_kennel') {
        const ty = this.side === 1 ? 10.6 : 21.4;
        if (this.tryPlay(engine, snap, cid, laneX, ty)) return true;
        continue;
      }

      const isSlowTank = cid === 'pe_juggernaut' || cid === 'disco_zombie';
      let py: number;
      if (isSlowTank) {
        py = this.side === 1 ? 3.5 : 28.5;
      } else if (princessDown) {
        // Enemy princess tower is down: pressure the enemy pocket directly
        py = this.side === 1 ? 18.2 : 13.8;
      } else {
        py = this.side === 1 ? 13.8 : 18.2;
      }

      const jitter = (Math.random() - 0.5) * 0.8;
      if (this.tryPlay(engine, snap, cid, laneX + jitter, py)) {
        return true;
      }
    }

    return false;
  }
}
