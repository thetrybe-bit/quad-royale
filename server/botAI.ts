import { CARD_DEFS } from '../shared/cards.js';
import { ARENA_WIDTH, RIVER_MIN_Y } from '../shared/constants.js';
import type { CardId, Side } from '../shared/types.js';
import type { GameEngine } from './gameEngine.js';

export class BotAI {
  private side: Side;
  private thinkTimer = 1.4;

  constructor(side: Side = 1) {
    this.side = side;
  }

  public update(engine: GameEngine, dt: number): void {
    if (engine.phase === 'ended') return;

    this.thinkTimer -= dt;
    if (this.thinkTimer > 0) return;
    this.thinkTimer = engine.doubleElixir ? 0.85 + Math.random() * 0.5 : 1.15 + Math.random() * 0.7;

    const snap = engine.getSnapshot(this.side);
    const elixir = snap.elixir;
    const hand = snap.hand;

    const enemySide: Side = this.side === 0 ? 1 : 0;
    const enemyUnits = snap.units.filter((u) => u.owner === enemySide);

    // 1. Counter incoming charger or fast push with hidden_spikes near bridge
    const spikeSlot = hand.indexOf('hidden_spikes');
    if (spikeSlot !== -1 && elixir >= 2.5) {
      const charger = enemyUnits.find(
        (u) => u.tags.includes('charger') && u.y < 20 && u.y > 10
      );
      if (charger) {
        const bx = charger.x < ARENA_WIDTH / 2 ? 4.0 : 14.0;
        const by = this.side === 1 ? 13.4 : 18.6;
        engine.playCard(this.side, spikeSlot, bx, by);
        return;
      }
    }

    // 2. Use EMP Pulse on clusters / drones / buildings
    const empSlot = hand.indexOf('emp_pulse');
    if (empSlot !== -1 && elixir >= 4.5) {
      const priorityTarget = enemyUnits.find(
        (u) => u.tags.includes('mech') || u.kind === 'disco_zombie' || u.layer === 'building'
      );
      if (priorityTarget) {
        engine.playCard(this.side, empSlot, priorityTarget.x, priorityTarget.y);
        return;
      }
    }

    // 3. Defend threatening enemy units crossing river
    const threat = enemyUnits.find((u) => (this.side === 1 ? u.y < 16.5 : u.y > 15.5));
    if (threat) {
      const defOrder: CardId[] = [
        'wild_dog',
        'archery_senior',
        'club_drone',
        'campus_tesla',
        'roller_charger'
      ];
      for (const cid of defOrder) {
        const slot = hand.indexOf(cid);
        if (slot !== -1 && elixir >= CARD_DEFS[cid].cost) {
          const dy = this.side === 1 ? Math.max(4.5, threat.y - 3.2) : Math.min(27.5, threat.y + 3.2);
          const dx = Math.max(2.2, Math.min(ARENA_WIDTH - 2.2, threat.x));
          engine.playCard(this.side, slot, dx, dy);
          return;
        }
      }
    }

    // 4. Proactive push when elixir is high
    if (elixir >= 6.8 || (engine.doubleElixir && elixir >= 5.0)) {
      const laneX = Math.random() < 0.5 ? 4.0 : 14.0;
      const backY = this.side === 1 ? 5.2 : 26.8;
      const bridgeY = this.side === 1 ? RIVER_MIN_Y - 1.2 : 18.2;

      const pushOrder: CardId[] = [
        'disco_zombie',
        'pe_juggernaut',
        'roller_charger',
        'club_drone',
        'archery_senior',
        'wild_dog',
        'hidden_spikes'
      ];
      for (const cid of pushOrder) {
        const slot = hand.indexOf(cid);
        if (slot !== -1 && elixir >= CARD_DEFS[cid].cost) {
          const isBack = cid === 'disco_zombie' || cid === 'pe_juggernaut' || cid === 'archery_senior';
          const py = cid === 'hidden_spikes' ? (this.side === 1 ? 13.6 : 18.4) : isBack ? backY : bridgeY;
          engine.playCard(this.side, slot, laneX + (Math.random() - 0.5) * 1.2, py);
          return;
        }
      }
    }
  }
}
