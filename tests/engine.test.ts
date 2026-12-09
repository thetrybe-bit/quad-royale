import assert from 'node:assert/strict';
import test from 'node:test';
import { CARD_DEFS, DEFAULT_DECK, WEAK_WILD_DOG_STATS } from '../shared/cards.js';
import {
  isOnBridgeX,
  KING_TOWER_NAME,
  MAX_ELIXIR,
  PRINCESS_TOWER_NAME,
  RIVER_MAX_Y,
  RIVER_MIN_Y,
  START_ELIXIR,
  TICK_DT
} from '../shared/constants.js';
import { GameEngine } from '../server/gameEngine.js';

function advanceSeconds(engine: GameEngine, seconds: number): void {
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(TICK_DT);
  }
}

test('towers are named 国王塔 and 公主塔, and 国王塔 starts dormant then wakes when damaged', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const snap = engine.getSnapshot(0);

  const kings = snap.towers.filter((t) => t.role === 'king');
  const princesses = snap.towers.filter((t) => t.role !== 'king');

  assert.equal(kings.length, 2);
  assert.equal(princesses.length, 4);
  for (const k of kings) {
    assert.equal(k.name, KING_TOWER_NAME);
    assert.equal(k.maxHp, 3400);
    assert.equal(k.awake, false);
  }
  for (const p of princesses) {
    assert.equal(p.name, PRINCESS_TOWER_NAME);
    assert.equal(p.maxHp, 1850);
    assert.equal(p.awake, true);
  }

  // Hit enemy king tower with EMP pulse
  engine.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'hidden_spikes', 'club_drone']);
  engine.setElixirForTest(0, 10);
  const res = engine.playCard(0, 0, 9.0, 3.6);
  assert.equal(res.ok, true);

  advanceSeconds(engine, 1.0);
  const after = engine.getSnapshot(0);
  const enemyKing = after.towers.find((t) => t.owner === 1 && t.role === 'king')!;
  assert.ok(enemyKing.hp < enemyKing.maxHp);
  assert.equal(enemyKing.awake, true);
});

test('wild_dog (野狗) is 2 cost, low HP, fast ground biting unit', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'roller_charger', 'club_drone']);
  engine.setElixirForTest(0, 5);

  const playRes = engine.playCard(0, 0, 4.0, 20.0);
  assert.equal(playRes.ok, true);
  assert.equal(Math.round(engine.getPlayerElixir(0)), 3);

  const snap = engine.getSnapshot(0);
  const dog = snap.units.find((u) => u.kind === 'wild_dog');
  assert.ok(dog);
  assert.equal(dog.name, '野狗');
  assert.equal(dog.hp, CARD_DEFS.wild_dog.unit!.hp);
  assert.equal(dog.layer, 'ground');
});

test('disco_zombie (舞王僵尸) is 6 cost and summons 3 weakened wild dogs on deploy and periodically', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['disco_zombie', 'wild_dog', 'hidden_spikes', 'club_drone']);
  engine.setElixirForTest(0, 10);

  const res = engine.playCard(0, 0, 4.0, 29.0);
  assert.equal(res.ok, true);
  assert.equal(Math.round(engine.getPlayerElixir(0)), 4);

  // Advance past deployTime (1.0s)
  advanceSeconds(engine, 1.2);
  let snap = engine.getSnapshot(0);
  const zombie = snap.units.find((u) => u.kind === 'disco_zombie');
  assert.ok(zombie);
  const weakDogs = snap.units.filter((u) => u.kind === 'weak_wild_dog');
  assert.equal(weakDogs.length, 3);
  assert.ok(WEAK_WILD_DOG_STATS.hp < CARD_DEFS.wild_dog.unit!.hp);
  assert.ok(WEAK_WILD_DOG_STATS.damage < CARD_DEFS.wild_dog.unit!.damage);

  // Advance 9.0s and count summon_burst VFX waves
  const seenBursts = new Set<string>();
  for (let i = 0; i < Math.round(9.0 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const s = engine.getSnapshot(0);
    for (const v of s.vfx) {
      if (v.kind === 'summon_burst') seenBursts.add(v.id);
    }
  }
  assert.ok(seenBursts.size >= 1, 'Expected periodic summon burst wave from disco_zombie');
});

test('hidden_spikes (隐形地刺) has TRUE server-side stealth and counters charging roller_charger for 2x damage', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'disco_zombie', 'club_drone']);
  engine.forceHandForTest(1, ['roller_charger', 'wild_dog', 'disco_zombie', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  // Side 0 places hidden spikes just south of left bridge
  assert.equal(engine.playCard(0, 0, 4.0, 18.2).ok, true);

  // Enemy snapshot MUST NOT include unrevealed trap or placement VFX
  const enemySnapBefore = engine.getSnapshot(1);
  assert.equal(enemySnapBefore.traps.length, 0);
  assert.equal(enemySnapBefore.vfx.length, 0);

  // Owner snapshot DOES include the trap
  const ownerSnapBefore = engine.getSnapshot(0);
  assert.equal(ownerSnapBefore.traps.length, 1);
  assert.equal(ownerSnapBefore.traps[0].revealed, false);

  // Side 1 deploys roller_charger far enough north to charge across bridge onto spikes
  assert.equal(engine.playCard(1, 0, 4.0, 11.0).ok, true);

  let sawCounterCallout = false;
  let sawDoubleDamageHit = false;
  let chargerPrevHp = CARD_DEFS.roller_charger.unit!.hp;

  for (let i = 0; i < 160; i++) {
    engine.step(TICK_DT);
    const s1 = engine.getSnapshot(1);
    if (s1.vfx.some((v) => v.text?.includes('破招'))) {
      sawCounterCallout = true;
    }
    const charger = s1.units.find((u) => u.kind === 'roller_charger');
    if (charger) {
      const drop = chargerPrevHp - charger.hp;
      if (drop >= 290) {
        sawDoubleDamageHit = true;
        assert.equal(charger.charging, false);
      }
      chargerPrevHp = charger.hp;
    }
  }

  assert.equal(sawCounterCallout, true, 'Expected 破招! 断冲×2 callout');
  assert.equal(sawDoubleDamageHit, true, 'Expected 2x spike counter damage against charging unit');
});

test('club_drone (社团侦察机) flies over hidden_spikes unharmed, reveals it, and disarms it', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'disco_zombie', 'club_drone']);
  engine.forceHandForTest(1, ['club_drone', 'wild_dog', 'disco_zombie', 'roller_charger']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(0, 0, 4.0, 18.2).ok, true);
  assert.equal(engine.playCard(1, 0, 4.0, 13.5).ok, true);

  let sawReveal = false;
  let sawDisarm = false;
  for (let i = 0; i < 160; i++) {
    engine.step(TICK_DT);
    const s0 = engine.getSnapshot(0);
    if (s0.vfx.some((v) => v.text?.includes('反隐显形'))) sawReveal = true;
    if (s0.vfx.some((v) => v.text?.includes('反隐拆雷'))) sawDisarm = true;
  }

  assert.equal(sawReveal, true, 'Expected club_drone to reveal hidden trap');
  assert.equal(sawDisarm, true, 'Expected club_drone to destroy revealed trap');
  assert.equal(engine.getSnapshot(0).traps.length, 0);
});

test('emp_pulse blind-sweeps hidden traps and deals 1.6x + stun to mech/building', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['hidden_spikes', 'campus_tesla', 'wild_dog', 'club_drone']);
  engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'disco_zombie', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(0, 0, 9.0, 20.0).ok, true);
  assert.equal(engine.playCard(0, 1, 9.0, 20.5).ok, true);
  advanceSeconds(engine, 1.1);

  const teslaBefore = engine.getSnapshot(0).units.find((u) => u.kind === 'campus_tesla')!;
  assert.equal(engine.playCard(1, 0, 9.0, 20.2).ok, true);

  let sawBlindSweep = false;
  let sawEmpMech = false;
  for (let i = 0; i < 30; i++) {
    engine.step(TICK_DT);
    const s1 = engine.getSnapshot(1);
    if (s1.vfx.some((v) => v.text?.includes('盲扫排雷'))) sawBlindSweep = true;
    if (s1.vfx.some((v) => v.text?.includes('电磁克制'))) sawEmpMech = true;
  }

  const teslaAfter = engine.getSnapshot(0).units.find((u) => u.kind === 'campus_tesla');
  assert.equal(sawBlindSweep, true);
  assert.equal(sawEmpMech, true);
  assert.equal(engine.getSnapshot(0).traps.length, 0);
  assert.ok(!teslaAfter || teslaBefore.hp - teslaAfter.hp >= 330);
});

test('ground units cross river only on bridges and destroying 国王塔 ends the match', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['pe_juggernaut', 'wild_dog', 'disco_zombie', 'archery_senior']);
  engine.setElixirForTest(0, 10);

  // Place juggernaut off-bridge near river
  assert.equal(engine.playCard(0, 0, 8.5, 20.0).ok, true);

  for (let i = 0; i < 200; i++) {
    engine.step(TICK_DT);
    const jugg = engine.getSnapshot(0).units.find((u) => u.kind === 'pe_juggernaut');
    if (jugg && jugg.y > RIVER_MIN_Y && jugg.y < RIVER_MAX_Y) {
      assert.equal(
        isOnBridgeX(jugg.x),
        true,
        `Ground unit entered water outside bridge at x=${jugg.x}, y=${jugg.y}`
      );
    }
  }

  // Now simulate finishing enemy king tower with repeated EMPs
  for (let k = 0; k < 50; k++) {
    engine.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'hidden_spikes', 'club_drone']);
    engine.setElixirForTest(0, 10);
    engine.playCard(0, 0, 9.0, 3.6);
    advanceSeconds(engine, 0.7);
    if (engine.phase === 'ended') break;
  }

  assert.equal(engine.phase, 'ended');
  assert.equal(engine.winner, 0);
  assert.equal(engine.crowns[0], 3);
});

test('units ALWAYS attack lane 公主塔 princess tower first before 国王塔 king tower', () => {
  const lanes: Array<{ label: string; x: number; expectedRole: 'princess_left' | 'princess_right' }> = [
    { label: 'left lane', x: 4.0, expectedRole: 'princess_left' },
    { label: 'center-left lane', x: 8.0, expectedRole: 'princess_left' },
    { label: 'right lane', x: 14.0, expectedRole: 'princess_right' }
  ];

  for (const lane of lanes) {
    const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    engine.forceHandForTest(0, [
      'pe_juggernaut',
      'wild_dog',
      'archery_senior',
      'club_drone'
    ]);
    engine.setElixirForTest(0, 10);

    // Deploy a heavy building-targeting unit (pe_juggernaut) + ranged unit on the lane
    assert.equal(engine.playCard(0, 0, lane.x, 18.2).ok, true, lane.label);
    assert.equal(engine.playCard(0, 2, lane.x, 18.6).ok, true, lane.label);

    advanceSeconds(engine, 12.0);
    const snap = engine.getSnapshot(0);
    const enemyKing = snap.towers.find((t) => t.owner === 1 && t.role === 'king')!;
    const enemyLanePrincess = snap.towers.find(
      (t) => t.owner === 1 && t.role === lane.expectedRole
    )!;

    assert.ok(
      enemyLanePrincess.hp < enemyLanePrincess.maxHp,
      `${lane.label}: Expected lane 公主塔 to take damage first`
    );
    assert.equal(
      enemyKing.hp,
      enemyKing.maxHp,
      `${lane.label}: Expected 国王塔 to remain untouched while 公主塔 stands`
    );
  }
});

test('after lane 公主塔 is destroyed, units in that lane advance onto 国王塔', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['emp_pulse', 'pe_juggernaut', 'wild_dog', 'club_drone']);

  // Destroy enemy left 公主塔 first
  for (let i = 0; i < 30; i++) {
    engine.forceHandForTest(0, ['emp_pulse', 'pe_juggernaut', 'wild_dog', 'club_drone']);
    engine.setElixirForTest(0, 10);
    engine.playCard(0, 0, 4.0, 7.0);
    advanceSeconds(engine, 0.7);
    const lp = engine.getSnapshot(0).towers.find((t) => t.owner === 1 && t.role === 'princess_left')!;
    if (lp.destroyed) break;
  }

  const beforeSnap = engine.getSnapshot(0);
  const leftPrincess = beforeSnap.towers.find((t) => t.owner === 1 && t.role === 'princess_left')!;
  const enemyKingBefore = beforeSnap.towers.find((t) => t.owner === 1 && t.role === 'king')!;
  assert.equal(leftPrincess.destroyed, true);
  assert.equal(enemyKingBefore.awake, true);
  const kingHpBefore = enemyKingBefore.hp;

  // Deploy pe_juggernaut on left lane -> should march directly to 国王塔 and damage it
  engine.setElixirForTest(0, 10);
  assert.equal(engine.playCard(0, 1, 4.0, 18.2).ok, true);
  advanceSeconds(engine, 14.0);

  const enemyKingAfter = engine.getSnapshot(0).towers.find((t) => t.owner === 1 && t.role === 'king')!;
  assert.ok(enemyKingAfter.hp < kingHpBefore, 'Expected unit to target 国王塔 once lane 公主塔 is destroyed');
});

test('公主塔 tracks targetX/targetY continuously while enemy unit is in range and clears when gone', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'disco_zombie', 'club_drone']);
  engine.setElixirForTest(1, 10);

  // Initially no enemy in range -> targetX/targetY undefined
  const initialPrincess = engine
    .getSnapshot(0)
    .towers.find((t) => t.owner === 0 && t.role === 'princess_left')!;
  assert.equal(initialPrincess.targetX, undefined);
  assert.equal(initialPrincess.targetY, undefined);

  // Spawn enemy wild_dog on side 1 within left bridge -> let it march into left 公主塔 range (7.5)
  assert.equal(engine.playCard(1, 1, 4.0, 14.2).ok, true);
  let sawTracking = false;
  let clearedAfterDeath = false;

  for (let i = 0; i < 200; i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    const lp = snap.towers.find((t) => t.owner === 0 && t.role === 'princess_left')!;
    const dog = snap.units.find((u) => u.owner === 1 && u.kind === 'wild_dog');
    if (dog && lp.targetX !== undefined && lp.targetY !== undefined) {
      sawTracking = true;
      assert.ok(Math.hypot(lp.targetX - dog.x, lp.targetY - dog.y) < 1.0);
    }
    if (sawTracking && !dog && lp.targetX === undefined && lp.targetY === undefined) {
      clearedAfterDeath = true;
      break;
    }
  }

  assert.equal(sawTracking, true, 'Expected 公主塔 to report targetX/targetY when enemy is in range');
  assert.equal(clearedAfterDeath, true, 'Expected 公主塔 to clear targetX/targetY after enemy dies');
});

test('local infiniteElixirSides keeps side 0 at MAX_ELIXIR after card plays while side 1 pays normally and toggle works', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, {
    skipShuffle: true,
    infiniteElixirSides: [0]
  });

  const snap0Start = engine.getSnapshot(0);
  const snap1Start = engine.getSnapshot(1);
  assert.equal(snap0Start.infiniteElixir, true);
  assert.equal(snap0Start.elixir, MAX_ELIXIR);
  assert.equal(snap1Start.infiniteElixir, false);
  assert.equal(snap1Start.elixir, START_ELIXIR);

  engine.forceHandForTest(0, ['disco_zombie', 'pe_juggernaut', 'wild_dog', 'club_drone']);
  assert.equal(engine.playCard(0, 0, 4.5, 24.0).ok, true);
  assert.equal(engine.playCard(0, 1, 13.5, 24.0).ok, true);
  assert.equal(engine.getPlayerElixir(0), MAX_ELIXIR);
  assert.equal(engine.getSnapshot(0).elixir, MAX_ELIXIR);

  engine.forceHandForTest(1, ['wild_dog', 'club_drone', 'archery_senior', 'roller_charger']);
  assert.equal(engine.playCard(1, 0, 4.5, 8.0).ok, true);
  assert.equal(engine.getPlayerElixir(1), START_ELIXIR - CARD_DEFS.wild_dog.cost);

  engine.setInfiniteElixir(0, false);
  assert.equal(engine.getSnapshot(0).infiniteElixir, false);
  engine.forceHandForTest(0, ['wild_dog', 'club_drone', 'archery_senior', 'roller_charger']);
  assert.equal(engine.playCard(0, 0, 4.5, 25.0).ok, true);
  assert.equal(engine.getPlayerElixir(0), MAX_ELIXIR - CARD_DEFS.wild_dog.cost);
});
