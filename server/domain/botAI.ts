import { CARD_DEFS } from '../../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  isValidDeployPosition,
  RIVER_MAX_Y,
  RIVER_MIN_Y
} from '../../shared/constants.js';
import type {
  BotDifficulty,
  CardId,
  Side,
  TowerSnapshot
} from '../../shared/types.js';
import {
  createSeededRng,
  type BotGameView,
  type BotUnitView,
  type GameEngine
} from './gameEngine.js';

type WorldLane = 'left' | 'right';

const LEFT_BRIDGE_X = 4.0;
const RIGHT_BRIDGE_X = 14.0;

interface DifficultyProfile {
  initialThinkDelay: number;
  thinkMin: number;
  thinkRange: number;
  doubleThinkMin: number;
  doubleThinkRange: number;
  pushThreshold: number;
  doublePushThreshold: number;
  punishHeavy: boolean;
  rememberTraps: boolean;
}

const DIFFICULTY_PROFILES: Record<BotDifficulty, DifficultyProfile> = {
  easy: {
    initialThinkDelay: 1.6,
    thinkMin: 1.55,
    thinkRange: 0.7,
    doubleThinkMin: 1.1,
    doubleThinkRange: 0.55,
    pushThreshold: 8.8,
    doublePushThreshold: 7.0,
    punishHeavy: false,
    rememberTraps: false
  },
  normal: {
    initialThinkDelay: 1.1,
    thinkMin: 1.05,
    thinkRange: 0.55,
    doubleThinkMin: 0.75,
    doubleThinkRange: 0.45,
    pushThreshold: 8.2,
    doublePushThreshold: 6.0,
    punishHeavy: true,
    rememberTraps: true
  },
  hard: {
    initialThinkDelay: 0.65,
    thinkMin: 0.55,
    thinkRange: 0.35,
    doubleThinkMin: 0.4,
    doubleThinkRange: 0.28,
    pushThreshold: 7.4,
    doublePushThreshold: 5.2,
    punishHeavy: true,
    rememberTraps: true
  }
};

function laneFromX(x: number): WorldLane {
  return x < ARENA_WIDTH / 2 ? 'left' : 'right';
}

function oppositeLane(lane: WorldLane): WorldLane {
  return lane === 'left' ? 'right' : 'left';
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
  public readonly difficulty: BotDifficulty;
  private side: Side;
  private profile: DifficultyProfile;
  private rng: () => number;
  private thinkTimer: number;

  // Tactical memory: heavy backline punish + remembered enemy bridge trap spots
  private seenEnemyUnitIds = new Set<string>();
  private punishLane: WorldLane | null = null;
  private punishUntilElapsed = 0;
  private rememberedEnemyTraps = new Map<WorldLane, { x: number; y: number; expiresAt: number }>();

  constructor(side: Side = 1, difficulty: BotDifficulty = 'normal', seed?: number) {
    this.side = side;
    this.difficulty = difficulty;
    this.profile = DIFFICULTY_PROFILES[difficulty] ?? DIFFICULTY_PROFILES.normal;
    this.rng =
      typeof seed === 'number' && Number.isFinite(seed)
        ? createSeededRng(seed)
        : () => Math.random();
    this.thinkTimer = this.profile.initialThinkDelay;
  }

  public getRememberedTrapLanes(): WorldLane[] {
    return [...this.rememberedEnemyTraps.keys()];
  }

  public update(engine: GameEngine, dt: number): void {
    if (engine.phase === 'ended') return;

    this.thinkTimer -= dt;
    if (this.thinkTimer > 0) return;
    this.thinkTimer = engine.doubleElixir
      ? this.profile.doubleThinkMin + this.rng() * this.profile.doubleThinkRange
      : this.profile.thinkMin + this.rng() * this.profile.thinkRange;

    // Zero-clone read-only view (still respects true stealth filter!)
    const view = engine.getBotView(this.side);
    const elixir = view.elixir;
    const enemySide: Side = this.side === 0 ? 1 : 0;

    const myUnits: BotUnitView[] = [];
    const enemyUnits: BotUnitView[] = [];
    for (const u of view.units) {
      if (u.hp <= 0) continue;
      if (u.owner === this.side) myUnits.push(u);
      else enemyUnits.push(u);
    }
    const enemyTowers = view.towers.filter((t) => t.owner === enemySide && !t.destroyed);

    // Update tactical memory (heavy backline plays & revealed/triggered enemy bridge traps)
    this.updateTacticalMemory(view, enemySide, enemyUnits);

    // 1. EMP Pulse: tower finisher, direct-target AoE, or blind-sweep remembered bridge trap
    if (this.tryEmpPlay(engine, view, myUnits, enemyUnits, enemyTowers)) {
      return;
    }

    // 2. Hidden Spikes: pre-place on bridge against approaching charger or tank
    if (this.tryBridgeTrapCounter(engine, view, enemyUnits)) {
      return;
    }

    // 3. Air/Ground-aware defense against threats in or near our half
    const defenseHandled = this.tryDefendThreats(engine, view, elixir, enemyUnits);
    if (defenseHandled) {
      return;
    }

    // 4. Counter-push synergy: back up an unsupported friendly tank/summoner
    if (this.trySupportFrontliner(engine, view, myUnits)) {
      return;
    }

    // 5. Opposite-lane punish after opponent commits a heavy 5-6 elixir unit in the back
    if (
      this.profile.punishHeavy &&
      this.punishLane &&
      view.elapsed <= this.punishUntilElapsed &&
      elixir >= 4.5
    ) {
      if (this.tryOppositeLanePunish(engine, view, this.punishLane, enemyTowers)) {
        this.punishLane = null;
        return;
      }
    }

    // 6. Proactive push with tower-HP lane selection & elixir discipline
    const pushThreshold = engine.doubleElixir
      ? this.profile.doublePushThreshold
      : this.profile.pushThreshold;
    if (elixir >= pushThreshold || elixir >= 9.2) {
      this.tryProactivePush(engine, view, myUnits, enemyTowers);
    }
  }

  private updateTacticalMemory(
    view: BotGameView,
    enemySide: Side,
    enemyUnits: readonly BotUnitView[]
  ): void {
    // Expire stale trap memory
    for (const [lane, info] of this.rememberedEnemyTraps.entries()) {
      if (view.elapsed > info.expiresAt) {
        this.rememberedEnemyTraps.delete(lane);
      }
    }

    // Observe newly deployed heavy enemy units in backfield -> trigger opposite-lane punish window
    if (this.profile.punishHeavy) {
      for (const u of enemyUnits) {
        if (this.seenEnemyUnitIds.has(u.id)) continue;
        this.seenEnemyUnitIds.add(u.id);
        const isHeavy = u.kind === 'disco_zombie' || u.kind === 'pe_juggernaut';
        const isInEnemyBackfield = enemySide === 0 ? u.y >= 19.5 : u.y <= 12.5;
        if (isHeavy && isInEnemyBackfield) {
          this.punishLane = oppositeLane(laneFromX(u.x));
          this.punishUntilElapsed = view.elapsed + 6.5;
        }
      }
      if (this.seenEnemyUnitIds.size > 120) {
        this.seenEnemyUnitIds.clear();
        for (const u of enemyUnits) this.seenEnemyUnitIds.add(u.id);
      }
    }

    // Remember revealed enemy traps or spike_pop VFX locations near enemy bridge exit
    if (this.profile.rememberTraps) {
      for (const tr of view.traps) {
        if (tr.owner === enemySide && tr.revealed) {
          const lane = laneFromX(tr.x);
          this.rememberedEnemyTraps.set(lane, {
            x: tr.x,
            y: tr.y,
            expiresAt: view.elapsed + 45
          });
        }
      }
      for (const v of view.vfx) {
        if (v.kind === 'spike_pop') {
          const inEnemyHalf = enemySide === 0 ? v.y > RIVER_MAX_Y : v.y < RIVER_MIN_Y;
          if (inEnemyHalf) {
            const lane = laneFromX(v.x);
            this.rememberedEnemyTraps.set(lane, {
              x: v.x,
              y: v.y,
              expiresAt: view.elapsed + 45
            });
          }
        }
      }
    }
  }

  private tryPlay(
    engine: GameEngine,
    view: BotGameView,
    cardId: CardId,
    rawX: number,
    rawY: number
  ): boolean {
    const slot = view.hand.indexOf(cardId);
    if (slot === -1) return false;
    const card = CARD_DEFS[cardId];
    if (view.elixir + 1e-6 < card.cost) return false;

    let x = clamp(rawX, 1.2, ARENA_WIDTH - 1.2);
    let y = clamp(rawY, 1.5, ARENA_HEIGHT - 1.5);
    const obstacles = { units: view.units, traps: view.traps };

    if (card.kind !== 'spell') {
      const check = isValidDeployPosition(this.side, x, y, card, view.towers, obstacles);
      if (!check.ok) {
        y =
          this.side === 1
            ? clamp(y, 2.0, RIVER_MIN_Y - 0.5)
            : clamp(y, RIVER_MAX_Y + 0.5, ARENA_HEIGHT - 2.0);
        const recheck = isValidDeployPosition(this.side, x, y, card, view.towers, obstacles);
        if (!recheck.ok) {
          const candidates = [
            bridgeXForLane(laneFromX(x)),
            clamp(x + 2.2, 1.5, ARENA_WIDTH - 1.5),
            clamp(x - 2.2, 1.5, ARENA_WIDTH - 1.5)
          ];
          let found = false;
          for (const cx of candidates) {
            if (isValidDeployPosition(this.side, cx, y, card, view.towers, obstacles).ok) {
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
    view: BotGameView,
    myUnits: readonly BotUnitView[],
    enemyUnits: readonly BotUnitView[],
    enemyTowers: readonly TowerSnapshot[]
  ): boolean {
    const empCard = CARD_DEFS.emp_pulse;
    const spell = empCard.spell;
    if (!spell || view.hand.indexOf('emp_pulse') === -1 || view.elixir + 1e-6 < empCard.cost) {
      return false;
    }

    // Finisher on low-HP enemy tower
    const finishable = enemyTowers
      .filter((t) => t.hp <= spell.towerDamage)
      .sort((a, b) => a.hp - b.hp)[0];
    if (finishable) {
      return this.tryPlay(engine, view, 'emp_pulse', finishable.x, finishable.y);
    }

    const enemySide: Side = this.side === 0 ? 1 : 0;
    const revealedEnemyTraps = view.traps.filter(
      (tr) => tr.owner === enemySide && tr.revealed && tr.charges > 0
    );

    // Aim directly at visible enemy unit/building & revealed trap coordinates (same as human players)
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
      return this.tryPlay(engine, view, 'emp_pulse', bestX, bestY);
    }

    // Proactive blind-sweep: if we remember enemy bridge spikes and a friendly charger is approaching
    if (this.profile.rememberTraps && this.rememberedEnemyTraps.size > 0 && view.elixir >= 6.5) {
      for (const [lane, spot] of this.rememberedEnemyTraps.entries()) {
        const approachingCharger = myUnits.some(
          (u) =>
            u.tags.includes('charger') &&
            laneFromX(u.x) === lane &&
            Math.hypot(u.x - spot.x, u.y - spot.y) <= 5.5
        );
        if (approachingCharger) {
          this.rememberedEnemyTraps.delete(lane);
          return this.tryPlay(engine, view, 'emp_pulse', spot.x, spot.y);
        }
      }
    }

    return false;
  }

  private tryBridgeTrapCounter(
    engine: GameEngine,
    view: BotGameView,
    enemyUnits: readonly BotUnitView[]
  ): boolean {
    if (view.hand.indexOf('hidden_spikes') === -1 || view.elixir < 2.2) {
      return false;
    }

    const incoming = enemyUnits.find((u) => {
      const isBridgeCandidate = u.tags.includes('charger') || u.kind === 'pe_juggernaut';
      if (!isBridgeCandidate) return false;
      return this.side === 1 ? u.y < 22 && u.y >= 13.8 : u.y > 10 && u.y <= 18.2;
    });
    if (!incoming) return false;

    const lane = laneFromX(incoming.x);
    const bx = bridgeXForLane(lane);
    const by = this.side === 1 ? 13.5 : 18.5;

    const hasNearbyOwnTrap = view.traps.some(
      (tr) => tr.owner === this.side && Math.hypot(tr.x - bx, tr.y - by) <= 2.6
    );
    if (hasNearbyOwnTrap) return false;

    return this.tryPlay(engine, view, 'hidden_spikes', bx, by);
  }

  private tryDefendThreats(
    engine: GameEngine,
    view: BotGameView,
    elixir: number,
    enemyUnits: readonly BotUnitView[]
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
          if (this.tryPlay(engine, view, cid, 9.0, ty)) return true;
        } else {
          const dy =
            this.side === 1 ? Math.max(4.0, threat.y - 3.2) : Math.min(28.0, threat.y + 3.2);
          if (this.tryPlay(engine, view, cid, threat.x, dy)) return true;
        }
      }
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
        if (this.tryPlay(engine, view, cid, 9.0, ty)) return true;
        continue;
      }

      const isMelee = cid === 'wild_dog' || cid === 'roller_charger' || cid === 'pe_juggernaut';
      const offset = isMelee ? (threat.kind === 'pe_juggernaut' ? 1.2 : 1.4) : 3.4;
      const dy =
        this.side === 1
          ? Math.max(4.0, threat.y - offset)
          : Math.min(28.0, threat.y + offset);
      if (this.tryPlay(engine, view, cid, threat.x, dy)) return true;
    }

    return elixir < 9.2;
  }

  private trySupportFrontliner(
    engine: GameEngine,
    view: BotGameView,
    myUnits: readonly BotUnitView[]
  ): boolean {
    const minElixir = engine.doubleElixir ? 2.4 : 3.2;
    if (view.elixir < minElixir) return false;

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

      const supportOrder: CardId[] = this.rememberedEnemyTraps.has(lane)
        ? ['club_drone', 'archery_senior', 'wild_dog', 'roller_charger']
        : ['archery_senior', 'club_drone', 'wild_dog', 'roller_charger'];
      const supportY = this.side === 1 ? front.y - 2.6 : front.y + 2.6;
      for (const cid of supportOrder) {
        if (this.tryPlay(engine, view, cid, front.x, supportY)) {
          return true;
        }
      }
    }

    return false;
  }

  private tryOppositeLanePunish(
    engine: GameEngine,
    view: BotGameView,
    lane: WorldLane,
    enemyTowers: readonly TowerSnapshot[]
  ): boolean {
    const laneX = bridgeXForLane(lane);
    const lanePrincessAlive = enemyTowers.some(
      (t) => t.role !== 'king' && laneFromX(t.x) === lane
    );
    const py = !lanePrincessAlive
      ? this.side === 1
        ? 18.2
        : 13.8
      : this.side === 1
        ? 13.8
        : 18.2;

    // Scout with club_drone first if we remember spikes on that bridge
    const punishOrder: CardId[] = this.rememberedEnemyTraps.has(lane)
      ? ['club_drone', 'buyi_kennel', 'roller_charger', 'wild_dog']
      : ['roller_charger', 'buyi_kennel', 'club_drone', 'wild_dog'];

    for (const cid of punishOrder) {
      if (cid === 'buyi_kennel') {
        const ty = this.side === 1 ? 10.6 : 21.4;
        if (this.tryPlay(engine, view, cid, laneX, ty)) return true;
        continue;
      }
      if (this.tryPlay(engine, view, cid, laneX, py)) {
        return true;
      }
    }
    return false;
  }

  private chooseAttackLane(
    myUnits: readonly BotUnitView[],
    enemyTowers: readonly TowerSnapshot[]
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
        lane: this.rng() < 0.5 ? 'left' : 'right',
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

    return { lane: this.rng() < 0.5 ? 'left' : 'right', princessDown: true };
  }

  private tryProactivePush(
    engine: GameEngine,
    view: BotGameView,
    myUnits: readonly BotUnitView[],
    enemyTowers: readonly TowerSnapshot[]
  ): boolean {
    const { lane, princessDown } = this.chooseAttackLane(myUnits, enemyTowers);
    const laneX = bridgeXForLane(lane);

    // If enemy trap remembered on this lane, lead with anti-stealth club_drone before ground chargers
    const pushOrder: CardId[] = this.rememberedEnemyTraps.has(lane)
      ? [
          'club_drone',
          'pe_juggernaut',
          'disco_zombie',
          'buyi_kennel',
          'archery_senior',
          'roller_charger',
          'wild_dog',
          'campus_tesla'
        ]
      : [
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
        if (this.tryPlay(engine, view, cid, 9.0, ty)) return true;
        continue;
      }
      if (cid === 'buyi_kennel') {
        const ty = this.side === 1 ? 10.6 : 21.4;
        if (this.tryPlay(engine, view, cid, laneX, ty)) return true;
        continue;
      }

      const isSlowTank = cid === 'pe_juggernaut' || cid === 'disco_zombie';
      let py: number;
      if (isSlowTank) {
        py = this.side === 1 ? 3.5 : 28.5;
      } else if (princessDown) {
        py = this.side === 1 ? 18.2 : 13.8;
      } else {
        py = this.side === 1 ? 13.8 : 18.2;
      }

      const jitter = (this.rng() - 0.5) * 0.8;
      if (this.tryPlay(engine, view, cid, laneX + jitter, py)) {
        return true;
      }
    }

    return false;
  }
}
