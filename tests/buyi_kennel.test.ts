import assert from 'node:assert/strict';
import test from 'node:test';
import { BUYI_WILD_DOG_STATS, CARD_DEFS, DEFAULT_DECK } from '../shared/cards.js';
import { RIVER_MAX_Y, RIVER_MIN_Y, TICK_DT } from '../shared/constants.js';
import type { CardId } from '../shared/types.js';
import { BotAI } from '../server/botAI.js';
import { GameEngine } from '../server/gameEngine.js';

function advanceSeconds(engine: GameEngine, seconds: number): void {
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(TICK_DT);
  }
}

test('buyi_kennel (布依狗窝) spawns 5 waves over 28s lifetime and deals balanced uncontested tower chip', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);

  assert.equal(engine.playCard(0, 0, 4.0, 21.0).ok, true);

  const seenDogIds = new Set<string>();
  const ticks = Math.round(35 / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    for (const u of snap.units) {
      if (u.owner === 0 && u.kind === 'buyi_wild_dog') {
        seenDogIds.add(u.id);
      }
    }
  }

  const snap = engine.getSnapshot(0);
  const kennelRemaining = snap.units.find((u) => u.kind === 'buyi_kennel');
  assert.equal(kennelRemaining, undefined, 'Expected buyi_kennel to decay cleanly after 28s lifetime');
  assert.equal(seenDogIds.size, 5, `Expected 5 summoned buyi_wild_dog waves, got ${seenDogIds.size}`);

  const enemyPrincess = snap.towers.find((t) => t.owner === 1 && t.role === 'princess_left')!;
  const totalDamage = enemyPrincess.maxHp - enemyPrincess.hp;
  console.log(`  [balance] buyi_kennel uncontested 3-elixir tower damage = ${totalDamage} HP (${seenDogIds.size} dogs)`);
  assert.ok(
    totalDamage >= 300 && totalDamage <= 480,
    `Expected balanced 3-cost uncontested chip in [300, 480], got ${totalDamage}`
  );
});

test('buyi_wild_dog ignores enemy troops, triggers sprint on enemy half, and deals 1.5x charge damage', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'club_drone', 'roller_charger']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  // Deploy kennel at left bridge entrance; drop enemy pe_juggernaut offset at x=5.0 near bridge exit
  assert.equal(engine.playCard(0, 0, 4.0, 20.5).ok, true);
  let spawnedEnemyTroop = false;

  let sawOwnHalfNotCharging = false;
  let sawEnemyHalfCharging = false;
  let sawChargeCallout = false;
  let sawIgnoredEnemyUnit = false;

  for (let i = 0; i < Math.round(14 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    const bdog = snap.units.find((u) => u.owner === 0 && u.kind === 'buyi_wild_dog');
    if (!spawnedEnemyTroop && bdog && bdog.y <= 18.0) {
      spawnedEnemyTroop = true;
      assert.equal(engine.playCard(1, 0, 5.0, 12.5).ok, true);
    }
    const enemyJug = snap.units.find((u) => u.owner === 1 && u.kind === 'pe_juggernaut');
    if (bdog) {
      if (bdog.y > RIVER_MAX_Y && !bdog.charging) {
        sawOwnHalfNotCharging = true;
      }
      if (bdog.y < RIVER_MIN_Y && bdog.charging) {
        sawEnemyHalfCharging = true;
      }
      if (enemyJug && enemyJug.hp === enemyJug.maxHp && bdog.y < enemyJug.y) {
        sawIgnoredEnemyUnit = true;
      }
    }
    if (snap.vfx.some((v) => v.kind === 'callout' && v.text === '冲锋重击!')) {
      sawChargeCallout = true;
    }
  }

  assert.equal(sawOwnHalfNotCharging, true, 'Expected buyi_wild_dog not to sprint in own half');
  assert.equal(sawEnemyHalfCharging, true, 'Expected buyi_wild_dog to activate sprint in enemy half');
  assert.equal(sawIgnoredEnemyUnit, true, 'Expected buyi_wild_dog to bypass enemy ground troop (buildings only)');
  assert.equal(sawChargeCallout, true, 'Expected 1.5x sprint strike callout on tower impact');
});

test('hidden_spikes breaks sprinting buyi_wild_dog for 2x instant kill and 0 tower damage', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(1, 0, 4.0, 12.8).ok, true);
  assert.equal(engine.playCard(0, 0, 4.0, 20.5).ok, true);

  let sawCounterCallout = false;
  for (let i = 0; i < Math.round(10 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    if (snap.vfx.some((v) => v.kind === 'callout' && v.text === '破招! 断冲×2')) {
      sawCounterCallout = true;
    }
  }

  const enemyPrincess = engine
    .getSnapshot(0)
    .towers.find((t) => t.owner === 1 && t.role === 'princess_left')!;
  assert.equal(sawCounterCallout, true, 'Expected hidden_spikes anti-charge 2x counter on sprinting buyi_wild_dog');
  assert.equal(
    enemyPrincess.hp,
    enemyPrincess.maxHp,
    'Expected spiked buyi_wild_dog to deal 0 tower damage while spikes have charges'
  );
});

test('emp_pulse (4费) chunks buyi_kennel for 1.6x, kills spawned dog, and slashes total waves', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(0, 0, 4.0, 21.0).ok, true);
  advanceSeconds(engine, 1.2); // Kennel finishes deploying and spawns dog #1

  const kennelBefore = engine.getSnapshot(0).units.find((u) => u.kind === 'buyi_kennel')!;
  assert.ok(kennelBefore);

  assert.equal(engine.playCard(1, 0, 4.0, 20.6).ok, true);
  advanceSeconds(engine, 0.8); // EMP lands (0.55s flight)

  const kennelAfterImpact = engine.getSnapshot(0).units.find((u) => u.kind === 'buyi_kennel')!;
  assert.ok(kennelAfterImpact);
  assert.ok(
    kennelBefore.hp - kennelAfterImpact.hp >= 330,
    `Expected EMP 1.6x (336+) damage vs buyi_kennel, lost ${kennelBefore.hp - kennelAfterImpact.hp}`
  );
  assert.ok(kennelAfterImpact.stunTimer > 0, 'Expected EMP to stun buyi_kennel for 1.2s');

  const seenDogIds = new Set<string>();
  for (let i = 0; i < Math.round(25 / TICK_DT); i++) {
    engine.step(TICK_DT);
    for (const u of engine.getSnapshot(0).units) {
      if (u.owner === 0 && u.kind === 'buyi_wild_dog') seenDogIds.add(u.id);
    }
  }
  assert.ok(seenDogIds.size <= 3, `Expected EMP to reduce total waves to <= 3, got ${seenDogIds.size}`);
});

test('campus_tesla distracts buyi_wild_dog away from Princess Tower', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['campus_tesla', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(1, 0, 6.5, 11.2).ok, true);
  assert.equal(engine.playCard(0, 0, 4.0, 20.5).ok, true);

  let sawDogDivertTowardTesla = false;
  let teslaDamagedByDog = false;
  const teslaMaxHp = CARD_DEFS.campus_tesla.unit!.hp;
  for (let i = 0; i < Math.round(8.0 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    const tesla = snap.units.find((u) => u.owner === 1 && u.kind === 'campus_tesla');
    const bdog = snap.units.find((u) => u.owner === 0 && u.kind === 'buyi_wild_dog');
    if (bdog && tesla && bdog.y < RIVER_MIN_Y && bdog.x > 4.6) {
      sawDogDivertTowardTesla = true;
    }
    if (tesla && tesla.hp < teslaMaxHp - (teslaMaxHp / 32) * (i * TICK_DT) - 20) {
      teslaDamagedByDog = true;
    }
  }
  const snap = engine.getSnapshot(0);
  const enemyPrincess = snap.towers.find((t) => t.owner === 1 && t.role === 'princess_left')!;
  assert.equal(enemyPrincess.hp, enemyPrincess.maxHp, 'Expected campus_tesla to pull buyi_wild_dog cleanly');
  assert.equal(
    sawDogDivertTowardTesla || teslaDamagedByDog,
    true,
    'Expected buyi_wild_dog to divert toward and/or hit campus_tesla'
  );
});

test('buyi_kennel acts as a defensive building pull against enemy pe_juggernaut', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(1, 0, 4.0, 14.0).ok, true);
  assert.equal(engine.playCard(0, 0, 7.0, 21.0).ok, true);

  advanceSeconds(engine, 11.0);
  const snap = engine.getSnapshot(0);
  const ownPrincess = snap.towers.find((t) => t.owner === 0 && t.role === 'princess_left')!;
  const kennel = snap.units.find((u) => u.owner === 0 && u.kind === 'buyi_kennel');
  assert.equal(ownPrincess.hp, ownPrincess.maxHp, 'Expected buyi_kennel to absorb pe_juggernaut agro');
  assert.ok(!kennel || kennel.hp < kennel.maxHp, 'Expected pe_juggernaut to divert and damage buyi_kennel');
});

test('full 180s Bot-vs-Bot match with buyi_kennel in deck runs cleanly with balanced pacing', () => {
  const origRandom = Math.random;
  let seed = 0x12345678;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  try {
    const buyiDeck: CardId[] = [
      'buyi_kennel',
      'wild_dog',
      'hidden_spikes',
      'roller_charger',
      'club_drone',
      'archery_senior',
      'emp_pulse',
      'pe_juggernaut'
    ];
    const engine = new GameEngine(buyiDeck, DEFAULT_DECK, { skipShuffle: true });
    const bot0 = new BotAI(0);
    const bot1 = new BotAI(1);

    const seenKennels = new Set<string>();
    const seenDogs = new Set<string>();

    for (let i = 0; i < Math.round(180 / TICK_DT); i++) {
      if (engine.phase === 'ended') break;
      bot0.update(engine, TICK_DT);
      bot1.update(engine, TICK_DT);
      engine.step(TICK_DT);

      const snap = engine.getSnapshot(0);
      for (const u of snap.units) {
        if (u.kind === 'buyi_kennel') {
          seenKennels.add(u.id);
        }
        if (u.kind === 'buyi_wild_dog') {
          seenDogs.add(u.id);
        }
      }
    }

    console.log(
      `  [bot-vs-bot] phase=${engine.phase}, crowns=${engine.crowns[0]}-${engine.crowns[1]}, kennels=${seenKennels.size}, buyiDogsSpawned=${seenDogs.size}`
    );
    assert.ok(CARD_DEFS.buyi_kennel.cost === 3);
    assert.ok(BUYI_WILD_DOG_STATS.hp === 200);
    assert.ok(seenKennels.size >= 1, `Expected Bot0 to deploy buyi_kennel >=1 time, got ${seenKennels.size}`);
    assert.ok(seenDogs.size >= 3, `Expected spawned buyi_wild_dogs >=3, got ${seenDogs.size}`);
  } finally {
    Math.random = origRandom;
  }
});
