import assert from 'node:assert/strict';
import test from 'node:test';
import { BOT_DECK_POOL, CARD_DEFS, DEFAULT_DECK, validateDeck } from '../shared/cards.js';
import {
  isOnBridgeX,
  MAX_TRAPS_PER_SIDE,
  MAX_UNITS_PER_SIDE,
  OVERTIME_DURATION,
  REGULAR_DURATION,
  RIVER_MAX_Y,
  RIVER_MIN_Y,
  TICK_DT
} from '../shared/constants.js';
import type { ClientMessage, ServerMessage } from '../shared/types.js';
import { BotAI } from '../server/botAI.js';
import { GameEngine } from '../server/gameEngine.js';
import {
  MAX_WS_BUFFERED_BYTES,
  RoomManager,
  type SocketLike
} from '../server/roomManager.js';

function advanceSeconds(engine: GameEngine, seconds: number): void {
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(TICK_DT);
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MockSocket implements SocketLike {
  public readyState = 1;
  public bufferedAmount = 0;
  public sent: ServerMessage[] = [];
  public throwOnSend = false;
  public closedCode?: number;

  public send(data: string): void {
    if (this.throwOnSend) {
      throw new Error('simulated_socket_send_failure');
    }
    this.sent.push(JSON.parse(data) as ServerMessage);
  }

  public close(code?: number): void {
    this.closedCode = code;
    this.readyState = 3;
  }
}

function sendClient(manager: RoomManager, sock: MockSocket, msg: ClientMessage): void {
  manager.handleMessage(sock, JSON.stringify(msg));
}

// ---------- 1. Security & Input Validation ----------

test('RoomManager safely rejects null, primitive, array, and malformed JSON without crashing', () => {
  const manager = new RoomManager();
  try {
    const sock = new MockSocket();
    manager.addClient(sock);

    for (const payload of ['{bad json', 'null', '123', 'true', '"hello"', '[]', '{}', '{"type":42}']) {
      manager.handleMessage(sock, payload);
    }

    const errors = sock.sent.filter((m) => m.type === 'ERROR');
    assert.equal(errors.length, 8, 'Every malformed/non-object payload should return an ERROR message');
  } finally {
    manager.disposeAll();
  }
});

test('validateDeck rejects Object.prototype keys, duplicates, and oversized arrays without NaN elixir', () => {
  const protoAttack = [
    'toString',
    'valueOf',
    'constructor',
    'hasOwnProperty',
    'wild_dog',
    'hidden_spikes',
    'club_drone',
    'emp_pulse'
  ];
  assert.deepEqual(validateDeck(protoAttack), DEFAULT_DECK);

  const dupDeck = [
    'wild_dog',
    'wild_dog',
    'hidden_spikes',
    'roller_charger',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'pe_juggernaut'
  ];
  assert.deepEqual(validateDeck(dupDeck), DEFAULT_DECK);

  const hugeDeck = new Array(500).fill('wild_dog');
  assert.deepEqual(validateDeck(hugeDeck), DEFAULT_DECK);

  const engine = new GameEngine(protoAttack as unknown as never, DEFAULT_DECK, { skipShuffle: true });
  assert.equal(Number.isFinite(engine.getPlayerElixir(0)), true);
  assert.equal(engine.playCard(0, 0, 4.0, 22.0).ok, true);
  assert.equal(Number.isFinite(engine.getPlayerElixir(0)), true);
});

test('RoomManager rejects invalid PLAY_CARD payloads and ignores SET_INFINITE_ELIXIR in PvP', () => {
  const manager = new RoomManager();
  try {
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0);
    manager.addClient(p1);
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });

    // Invalid PLAY_CARD field types & out-of-range coordinates
    manager.handleMessage(p0, JSON.stringify({ type: 'PLAY_CARD', slotIndex: 1.5, x: 4, y: 20 }));
    manager.handleMessage(p0, JSON.stringify({ type: 'PLAY_CARD', slotIndex: -1, x: 4, y: 20 }));
    manager.handleMessage(p0, JSON.stringify({ type: 'PLAY_CARD', slotIndex: 0, x: '4', y: 20 }));
    manager.handleMessage(p0, JSON.stringify({ type: 'PLAY_CARD', slotIndex: 0, x: 999, y: 20 }));

    const rejects = p0.sent.filter((m) => m.type === 'PLAY_REJECTED');
    assert.equal(rejects.length, 4);

    // Attempt to enable infinite elixir in PvP -> must be ignored
    sendClient(manager, p0, { type: 'SET_INFINITE_ELIXIR', enabled: true });
    const latestSnap = [...p0.sent].reverse().find((m) => m.type === 'STATE_SNAPSHOT');
    assert.ok(latestSnap && latestSnap.type === 'STATE_SNAPSHOT');
    assert.equal(latestSnap.snapshot.infiniteElixir, false);
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager blocks unauthenticated live session takeover, supports resumeToken, and deduplicates dual-tab sessionIds', () => {
  const manager = new RoomManager({ disconnectGraceMs: 400 });
  try {
    const victim = new MockSocket();
    const attacker = new MockSocket();
    manager.addClient(victim);
    manager.addClient(attacker);

    sendClient(manager, victim, { type: 'HELLO', sessionId: 'victim-sid' });
    const victimReady = victim.sent.find((m) => m.type === 'SESSION_READY');
    assert.ok(victimReady && victimReady.type === 'SESSION_READY' && victimReady.resumeToken);
    const validToken = victimReady.resumeToken;

    sendClient(manager, victim, { type: 'START_BOT' });
    assert.equal(manager.getStats().activeRooms, 1);

    // Attacker tries to hijack active online victim without resumeToken -> BLOCKED
    sendClient(manager, attacker, { type: 'HELLO', sessionId: 'victim-sid' });
    const attackerReady = attacker.sent.find((m) => m.type === 'SESSION_READY');
    assert.ok(attackerReady && attackerReady.type === 'SESSION_READY');
    assert.equal(attackerReady.resumed, false);
    assert.notEqual(attackerReady.sessionId, 'victim-sid');
    assert.equal(victim.readyState, 1, 'Live victim socket must remain untouched');

    // Legitimate client reconnecting with valid resumeToken CAN cleanly replace half-open socket
    const legitimateReconnect = new MockSocket();
    manager.addClient(legitimateReconnect);
    sendClient(manager, legitimateReconnect, {
      type: 'HELLO',
      sessionId: 'victim-sid',
      resumeToken: validToken
    });
    assert.ok(
      legitimateReconnect.sent.some(
        (m) => m.type === 'SESSION_READY' && m.sessionId === 'victim-sid' && m.resumed === true
      )
    );
    assert.equal(victim.closedCode, 4001);

    // Dual-tab same sessionId in lobby gets deduplicated so PvP never corrupts sessionToRoom
    const tab1 = new MockSocket();
    const tab2 = new MockSocket();
    manager.addClient(tab1);
    manager.addClient(tab2);
    sendClient(manager, tab1, { type: 'HELLO', sessionId: 'shared-tab-sid' });
    sendClient(manager, tab2, { type: 'HELLO', sessionId: 'shared-tab-sid' });
    const t1Ready = tab1.sent.find((m) => m.type === 'SESSION_READY');
    const t2Ready = tab2.sent.find((m) => m.type === 'SESSION_READY');
    assert.ok(t1Ready && t1Ready.type === 'SESSION_READY');
    assert.ok(t2Ready && t2Ready.type === 'SESSION_READY');
    assert.notEqual(t1Ready.sessionId, t2Ready.sessionId, 'Live dual tabs must receive distinct sessionIds');

    sendClient(manager, tab1, { type: 'QUICK_MATCH' });
    sendClient(manager, tab2, { type: 'QUICK_MATCH' });
    assert.equal(manager.getStats().activeRooms, 2);
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager cleans up room when match ends naturally (including when both PvP clients disconnected) and cleans Bot grace timeout', async () => {
  const manager = new RoomManager({ disconnectGraceMs: 80 });
  try {
    // 1. Both PvP players disconnect, match ends naturally before grace expires -> zero room leak
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0);
    manager.addClient(p1);
    sendClient(manager, p0, { type: 'HELLO', sessionId: 'leak-p0' });
    sendClient(manager, p1, { type: 'HELLO', sessionId: 'leak-p1' });
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });
    assert.equal(manager.getStats().activeRooms, 1);

    const engine = manager._getRoomEngineForTest('leak-p0');
    assert.ok(engine);

    p0.close();
    p1.close();
    manager.removeClient(p0);
    manager.removeClient(p1);

    // End the match naturally before the 80ms grace timer fires
    advanceSeconds(engine, REGULAR_DURATION + OVERTIME_DURATION + 1);
    assert.equal(engine.phase, 'ended');
    await waitMs(60);
    assert.equal(manager.getStats().activeRooms, 0, 'Naturally ended room with offline players must be destroyed');

    // 2. Solo Bot disconnect grace timeout destroys room cleanly
    const solo = new MockSocket();
    manager.addClient(solo);
    sendClient(manager, solo, { type: 'HELLO', sessionId: 'bot-timeout' });
    sendClient(manager, solo, { type: 'START_BOT' });
    assert.equal(manager.getStats().activeRooms, 1);
    solo.close();
    manager.removeClient(solo);
    await waitMs(140);
    assert.equal(manager.getStats().activeRooms, 0, 'Expired Bot room must be cleaned up');
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager handles private room flow, stale host eviction, rate limiting, send errors, and backpressure', () => {
  const manager = new RoomManager({ msgRateLimit: 12, msgRateWindowMs: 5_000, joinFailLimit: 3 });
  try {
    const host = new MockSocket();
    const guest = new MockSocket();
    manager.addClient(host);
    manager.addClient(guest);

    sendClient(manager, host, { type: 'CREATE_ROOM' });
    const created = host.sent.find((m) => m.type === 'ROOM_CREATED');
    assert.ok(created && created.type === 'ROOM_CREATED');
    assert.match(created.roomCode, /^\d{4}$/);

    // Invalid code format & brute force throttle
    sendClient(manager, guest, { type: 'JOIN_ROOM', roomCode: 'abc' });
    sendClient(manager, guest, { type: 'JOIN_ROOM', roomCode: '0000' });
    sendClient(manager, guest, { type: 'JOIN_ROOM', roomCode: '0001' });
    sendClient(manager, guest, { type: 'JOIN_ROOM', roomCode: created.roomCode });
    const rateLimitedJoin = guest.sent[guest.sent.length - 1];
    assert.ok(rateLimitedJoin.type === 'ERROR' && rateLimitedJoin.message.includes('频繁'));

    // Fresh guest joins valid private room cleanly
    const guest2 = new MockSocket();
    manager.addClient(guest2);
    sendClient(manager, guest2, { type: 'JOIN_ROOM', roomCode: created.roomCode });
    assert.equal(manager.getStats().activeRooms, 1);
    assert.ok(guest2.sent.some((m) => m.type === 'MATCH_STARTED' && m.roomCode === created.roomCode));

    // Socket send throw must never crash RoomManager; bufferedAmount drops snapshot frames
    guest2.throwOnSend = true;
    sendClient(manager, guest2, { type: 'PLAY_CARD', slotIndex: 0, x: 999, y: 999 });
    guest2.throwOnSend = false;

    const botPlayer = new MockSocket();
    manager.addClient(botPlayer);
    sendClient(manager, botPlayer, { type: 'START_BOT' });
    botPlayer.bufferedAmount = MAX_WS_BUFFERED_BYTES + 1024;
    const beforeSnapCount = botPlayer.sent.filter((m) => m.type === 'STATE_SNAPSHOT').length;
    sendClient(manager, botPlayer, { type: 'SET_INFINITE_ELIXIR', enabled: true });
    const afterSnapCount = botPlayer.sent.filter((m) => m.type === 'STATE_SNAPSHOT').length;
    assert.equal(afterSnapCount, beforeSnapCount, 'Snapshot must be skipped under socket backpressure');

    // Sliding window message rate limit
    const spammer = new MockSocket();
    manager.addClient(spammer);
    for (let i = 0; i < 20; i++) {
      sendClient(manager, spammer, { type: 'CANCEL_MATCH' });
    }
    assert.ok(
      spammer.sent.some((m) => m.type === 'ERROR' && m.message.includes('频繁')),
      'Message flood should trigger sliding-window rate limit'
    );
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager fixed-step accumulator runs close to true 20.0Hz on Windows (not 16Hz drift)', async () => {
  const manager = new RoomManager();
  try {
    const p0 = new MockSocket();
    manager.addClient(p0);
    sendClient(manager, p0, { type: 'HELLO', sessionId: 'hz-check' });
    sendClient(manager, p0, { type: 'START_BOT' });

    await waitMs(1000);
    const frameTicks = p0.sent
      .filter((m) => m.type === 'STATE_SNAPSHOT' || m.type === 'STATE_DELTA')
      .map((m) => (m.type === 'STATE_SNAPSHOT' ? m.snapshot.tick : m.delta.tick));
    const deltaCount = p0.sent.filter((m) => m.type === 'STATE_DELTA').length;
    assert.ok(frameTicks.length > 0);
    const lastTick = frameTicks[frameTicks.length - 1];
    assert.ok(
      lastTick >= 18 && lastTick <= 23,
      `Expected ~20 ticks in 1000ms (true 20Hz), got ${lastTick}`
    );
    assert.ok(deltaCount >= 15, `Expected majority of frames to be STATE_DELTA, got ${deltaCount}`);
  } finally {
    manager.disposeAll();
  }
});

// ---------- 2. Pathfinding, Combat, Stealth & Endgame Edge Cases ----------

test('ground unit crossing bridge toward center building never deadlocks on riverbank (y === 17.0 / 15.0)', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['pe_juggernaut', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['campus_tesla', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  // Place center campus_tesla at (9.0, 11.2) and deploy side-0 pe_juggernaut near river at (8.5, 17.3)
  assert.equal(engine.playCard(1, 0, 9.0, 11.2).ok, true);
  assert.equal(engine.playCard(0, 0, 8.5, 17.3).ok, true);

  let crossedIntoEnemyHalf = false;
  for (let i = 0; i < Math.round(16 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const jugg = engine.getSnapshot(0).units.find((u) => u.owner === 0 && u.kind === 'pe_juggernaut');
    if (!jugg) break;
    if (jugg.y > RIVER_MIN_Y && jugg.y < RIVER_MAX_Y) {
      assert.equal(
        isOnBridgeX(jugg.x),
        true,
        `Ground unit must stay on bridge inside river band (got x=${jugg.x}, y=${jugg.y})`
      );
    }
    if (jugg.y < RIVER_MIN_Y) {
      crossedIntoEnemyHalf = true;
    }
  }
  assert.equal(crossedIntoEnemyHalf, true, 'Ground unit targeting center building must cross bridge without riverbank deadlock');
});

test('buyi_wild_dog does not infinitely re-trigger 1.5x charge strike after first impact', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'pe_juggernaut', 'wild_dog', 'club_drone']);
  engine.setElixirForTest(0, 10);

  // Deploy kennel + tank so buyi_wild_dog survives multiple hits on enemy tower alongside nudging units
  assert.equal(engine.playCard(0, 1, 4.0, 17.4).ok, true);
  assert.equal(engine.playCard(0, 0, 4.0, 19.5).ok, true);

  let chargeCallouts = 0;
  const seenCallouts = new Set<string>();
  const seenDogIds = new Set<string>();
  for (let i = 0; i < Math.round(9.5 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    for (const u of snap.units) {
      if (u.kind === 'buyi_wild_dog') seenDogIds.add(u.id);
    }
    for (const v of snap.vfx) {
      if (v.kind === 'callout' && v.text === '冲锋重击!' && !seenCallouts.has(v.id)) {
        seenCallouts.add(v.id);
        chargeCallouts++;
      }
    }
  }
  assert.ok(seenDogIds.size >= 1);
  assert.ok(
    chargeCallouts <= seenDogIds.size,
    `Expected at most 1 charge strike per buyi_wild_dog (dogs=${seenDogIds.size}, strikes=${chargeCallouts})`
  );
});

test('roller_charger resets partial chargeTimer when stopping to fight', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['roller_charger', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['wild_dog', 'archery_senior', 'club_drone', 'pe_juggernaut']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(0, 0, 4.0, 21.0).ok, true);
  advanceSeconds(engine, 1.9); // ~1.0s glide after 0.9s deploy -> partial chargeProgress ~0.5
  const beforeFight = engine.getSnapshot(0).units.find((u) => u.kind === 'roller_charger')!;
  assert.ok(beforeFight.chargeProgress > 0.2 && !beforeFight.charging);

  // Drop enemy wild_dog right in front to force an attack before full charge
  assert.equal(engine.playCard(1, 0, 4.0, 14.5).ok, true);
  let sawResetDuringCombat = false;
  for (let i = 0; i < Math.round(3.5 / TICK_DT); i++) {
    engine.step(TICK_DT);
    const snap = engine.getSnapshot(0);
    const charger = snap.units.find((u) => u.kind === 'roller_charger');
    const enemyDog = snap.units.find((u) => u.owner === 1 && u.kind === 'wild_dog');
    if (charger && enemyDog && charger.attackAnim > 0 && charger.chargeProgress === 0) {
      sawResetDuringCombat = true;
      break;
    }
  }
  assert.equal(sawResetDuringCombat, true, 'Partial charge progress must reset when stopping to attack');
});

test('buildings and traps cannot overlap towers or stack on top of each other, and co-located units separate', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'campus_tesla', 'hidden_spikes', 'wild_dog']);
  engine.setElixirForTest(0, 10);

  // Building on own Princess Tower (4.0, 25.0) -> REJECTED
  assert.equal(engine.playCard(0, 0, 4.0, 25.0).ok, false);
  // Trap on own King Tower (9.0, 28.4) -> REJECTED
  assert.equal(engine.playCard(0, 2, 9.0, 28.4).ok, false);

  // Place valid buyi_kennel at (9.0, 21.0), then try stacking campus_tesla on exact same spot -> REJECTED
  assert.equal(engine.playCard(0, 0, 9.0, 21.0).ok, true);
  assert.equal(engine.playCard(0, 1, 9.0, 21.0).ok, false);

  // Place valid hidden_spikes at (4.0, 18.2), then try stacking another hidden_spikes on same spot -> REJECTED
  assert.equal(engine.playCard(0, 2, 4.0, 18.2).ok, true);
  engine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  assert.equal(engine.playCard(0, 0, 4.0, 18.2).ok, false);

  // Two mobile wild_dogs deployed at identical coordinates must separate cleanly
  assert.equal(engine.playCard(0, 1, 14.0, 20.0).ok, true);
  engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'archery_senior', 'club_drone']);
  assert.equal(engine.playCard(0, 0, 14.0, 20.0).ok, true);
  advanceSeconds(engine, 1.0);
  const dogs = engine.getSnapshot(0).units.filter((u) => u.kind === 'wild_dog');
  assert.equal(dogs.length, 2);
  assert.ok(
    Math.hypot(dogs[0].x - dogs[1].x, dogs[0].y - dogs[1].y) > 0.1,
    'Exact co-located mobile units must separate'
  );
});

test('MAX_UNITS_PER_SIDE and MAX_TRAPS_PER_SIDE reject plays WITHOUT consuming elixir or cycling hand', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, {
    skipShuffle: true,
    infiniteElixirSides: [0]
  });

  // Fill to MAX_UNITS_PER_SIDE = 50
  for (let i = 0; i < MAX_UNITS_PER_SIDE; i++) {
    engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'archery_senior', 'club_drone']);
    const x = 1.5 + (i % 10) * 1.5;
    const y = 20.0 + Math.floor(i / 10) * 1.6;
    assert.equal(engine.playCard(0, 0, x, y).ok, true);
  }

  engine.setInfiniteElixir(0, false);
  engine.setElixirForTest(0, 8);
  engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'archery_senior', 'club_drone']);
  const res = engine.playCard(0, 0, 4.0, 20.0);
  assert.equal(res.ok, false);
  assert.equal(engine.getPlayerElixir(0), 8, 'Rejected unit play must NOT deduct elixir');
  assert.equal(engine.getPlayerHand(0)[0], 'wild_dog', 'Rejected unit play must NOT cycle hand');

  // Fill to MAX_TRAPS_PER_SIDE = 12 (spaced apart to avoid trap-overlap rejection)
  engine.setInfiniteElixir(0, true);
  for (let i = 0; i < MAX_TRAPS_PER_SIDE; i++) {
    engine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
    const x = 1.5 + (i % 6) * 2.8;
    const y = 18.0 + Math.floor(i / 6) * 2.5;
    assert.equal(engine.playCard(0, 0, x, y).ok, true);
  }
  engine.setInfiniteElixir(0, false);
  engine.setElixirForTest(0, 6);
  engine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  const trapRes = engine.playCard(0, 0, 9.0, 24.0);
  assert.equal(trapRes.ok, false);
  assert.equal(engine.getPlayerElixir(0), 6, 'Rejected trap play must NOT deduct elixir');
});

test('simultaneous same-tick King destruction is a draw, and overtime + 240s tiebreaker work cleanly', () => {
  // 1. Simultaneous King Tower destruction -> draw (not biased to side 0)
  const sim = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, {
    skipShuffle: true,
    infiniteElixirSides: [0, 1]
  });
  for (let k = 0; k < 39; k++) {
    sim.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
    sim.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
    assert.equal(sim.playCard(0, 0, 9.0, 3.6).ok, true);
    assert.equal(sim.playCard(1, 0, 9.0, 28.4).ok, true);
    advanceSeconds(sim, 0.7);
  }
  assert.equal(sim.phase, 'playing');
  // 40th simultaneous EMP kills both 3400-HP kings (40 * 85 = 3400) on the exact same tick!
  sim.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  sim.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  assert.equal(sim.playCard(0, 0, 9.0, 3.6).ok, true);
  assert.equal(sim.playCard(1, 0, 9.0, 28.4).ok, true);
  advanceSeconds(sim, 0.7);
  assert.equal(sim.phase, 'ended');
  assert.equal(sim.winner, 'draw', 'Simultaneous King destruction must result in draw');

  // 2. Overtime transition at 180s + tiebreaker win at 240s based on lowest tower HP ratio
  const ot = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  ot.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  ot.setElixirForTest(0, 10);
  assert.equal(ot.playCard(0, 0, 4.0, 7.0).ok, true); // chip side 1 left princess
  advanceSeconds(ot, 121);
  assert.equal(ot.doubleElixir, true, 'Double elixir should activate after 120s');
  advanceSeconds(ot, 60); // 181s -> overtime
  assert.equal(ot.phase, 'overtime');
  advanceSeconds(ot, 60); // 241s -> tiebreaker
  assert.equal(ot.phase, 'ended');
  assert.equal(ot.winner, 0, 'Side 0 should win tiebreaker after chipping side 1 tower');
});

test('Princess Tower keeps sticky target lock on front tank until tank dies or tower is stunned', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'emp_pulse', 'club_drone']);
  engine.setElixirForTest(1, 10);

  // Drop tank in left lane so side-0 left princess locks onto it
  assert.equal(engine.playCard(1, 0, 4.0, 14.5).ok, true);
  advanceSeconds(engine, 4.5);

  const juggBefore = engine.getSnapshot(0).units.find((u) => u.kind === 'pe_juggernaut')!;
  assert.ok(juggBefore && juggBefore.hp < juggBefore.maxHp, 'Tower should already be damaging pe_juggernaut');

  // Drop fast wild_dog right next to tank so it runs closer to the tower
  engine.setElixirForTest(1, 10);
  assert.equal(engine.playCard(1, 1, 4.0, 14.5).ok, true);
  advanceSeconds(engine, 3.0);

  const after = engine.getSnapshot(0);
  const dogAfter = after.units.find((u) => u.owner === 1 && u.kind === 'wild_dog');
  const juggAfter = after.units.find((u) => u.owner === 1 && u.kind === 'pe_juggernaut');
  assert.ok(juggAfter && juggAfter.hp < juggBefore.hp, 'Tower must keep firing at locked pe_juggernaut');
  assert.ok(
    dogAfter && dogAfter.hp === dogAfter.maxHp,
    'Tower must stay locked on tank and NOT switch early to closer wild_dog'
  );
});

test('hidden_spikes does not leak public entity IDs and renders final-charge triggeredFlash before despawning', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  // Side 0 plays unit #1 -> observe its public numeric ID
  assert.equal(engine.playCard(0, 0, 4.0, 22.0).ok, true);
  const u1 = engine.getSnapshot(0).units.find((u) => u.kind === 'wild_dog')!;
  const id1 = Number(u1.id.split('_')[1]);

  // Enemy places hidden_spikes -> MUST NOT advance public nextId counter!
  assert.equal(engine.playCard(1, 0, 4.0, 13.0).ok, true);

  // Side 0 plays another unit -> ID must be strictly id1 + 2 (unit_1 + deploy_ring vfx_2 => unit_3), with zero trap gap
  engine.forceHandForTest(0, ['archery_senior', 'wild_dog', 'hidden_spikes', 'club_drone']);
  assert.equal(engine.playCard(0, 0, 14.0, 22.0).ok, true);
  const u2 = engine.getSnapshot(0).units.find((u) => u.kind === 'archery_senior')!;
  const id2 = Number(u2.id.split('_')[1]);
  assert.equal(id2, id1 + 2, 'Hidden enemy trap must not cause a jump in public entity IDs');

  // Verify final-charge triggeredFlash remains visible briefly before trap cleanup
  const trapEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  trapEngine.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  trapEngine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'archery_senior', 'club_drone']);
  trapEngine.setElixirForTest(0, 10);
  trapEngine.setElixirForTest(1, 10);
  assert.equal(trapEngine.playCard(0, 0, 4.0, 18.2).ok, true);
  assert.equal(trapEngine.playCard(1, 0, 4.0, 14.5).ok, true);

  let sawZeroChargeFlash = false;
  let despawnedAfterFlash = false;
  for (let i = 0; i < Math.round(12 / TICK_DT); i++) {
    trapEngine.step(TICK_DT);
    const snap = trapEngine.getSnapshot(1);
    const tr = snap.traps[0];
    if (tr && tr.charges === 0 && tr.triggeredFlash > 0) {
      sawZeroChargeFlash = true;
    }
    if (sawZeroChargeFlash && snap.traps.length === 0) {
      despawnedAfterFlash = true;
      break;
    }
  }
  assert.equal(sawZeroChargeFlash, true, 'Final trap trigger must remain visible during triggeredFlash');
  assert.equal(despawnedAfterFlash, true, 'Spent trap must clean up after triggeredFlash expires');
});

test('snapshot floors elixir (never rounds 2.996 up to 3.00) and clones tags/vfx arrays', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.setElixirForTest(0, 2.996);
  const snap = engine.getSnapshot(0);
  assert.equal(snap.elixir, 2.99, 'Snapshot elixir must truncate down to match authoritative affordability');

  engine.setElixirForTest(0, 5);
  engine.forceHandForTest(0, ['wild_dog', 'hidden_spikes', 'archery_senior', 'club_drone']);
  assert.equal(engine.playCard(0, 0, 4.0, 21.0).ok, true);

  const s1 = engine.getSnapshot(0);
  s1.units[0].tags.push('emp');
  s1.vfx[0].ttl = -999;

  const s2 = engine.getSnapshot(0);
  assert.equal(s2.units[0].tags.includes('emp'), false, 'Mutating snapshot tags must not mutate engine unit');
  assert.ok(s2.vfx[0].ttl > 0, 'Mutating snapshot VFX must not mutate engine VFX');
});

test('BotAI upgrades: BOT_DECK_POOL includes buyi_kennel & campus_tesla, EMPs lone buyi_kennel, and avoids bad defense/trap plays', () => {
  const allPoolCards = new Set(BOT_DECK_POOL.flat());
  assert.equal(allPoolCards.has('buyi_kennel'), true);
  assert.equal(allPoolCards.has('campus_tesla'), true);

  // Bot EMPs isolated buyi_kennel (score 4.0 >= 4.0)
  const empEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);
  empEngine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  empEngine.setElixirForTest(0, 10);
  assert.equal(empEngine.playCard(0, 0, 9.0, 22.0).ok, true);

  empEngine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  empEngine.setElixirForTest(1, 5);
  for (let i = 0; i < Math.round(2.0 / TICK_DT); i++) {
    bot.update(empEngine, TICK_DT);
    empEngine.step(TICK_DT);
  }
  const kennel = empEngine.getSnapshot(0).units.find((u) => u.kind === 'buyi_kennel');
  assert.ok(!kennel || kennel.hp < CARD_DEFS.buyi_kennel.unit!.hp - 300, 'Bot should EMP isolated buyi_kennel');

  // Bot does NOT drop bridge trap behind an enemy charger that already passed y=13.5
  const trapEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot2 = new BotAI(1);
  trapEngine.forceHandForTest(0, ['roller_charger', 'wild_dog', 'archery_senior', 'club_drone']);
  trapEngine.setElixirForTest(0, 10);
  assert.equal(trapEngine.playCard(0, 0, 4.0, 17.5).ok, true);
  // Advance until roller_charger has crossed well past y=13.5 (into y < 13.0)
  advanceSeconds(trapEngine, 3.0);
  const charger = trapEngine.getSnapshot(1).units.find((u) => u.kind === 'roller_charger')!;
  assert.ok(charger && charger.y < 13.5, `Expected charger past 13.5, got y=${charger?.y}`);

  trapEngine.forceHandForTest(1, ['hidden_spikes', 'pe_juggernaut', 'emp_pulse', 'disco_zombie']);
  trapEngine.setElixirForTest(1, 3.0);
  for (let i = 0; i < Math.round(1.8 / TICK_DT); i++) {
    bot2.update(trapEngine, TICK_DT);
    trapEngine.step(TICK_DT);
  }
  assert.equal(
    trapEngine.getSnapshot(1).traps.length,
    0,
    'Bot must not waste hidden_spikes behind an already-past charger'
  );
});

test('stun delays summoner deploy-finish spawn and disables club_drone anti-stealth radar', () => {
  // 1. Stunned buyi_kennel delays initial summon until stunTimer expires
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  engine.forceHandForTest(0, ['buyi_kennel', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
  engine.setElixirForTest(0, 10);
  engine.setElixirForTest(1, 10);

  assert.equal(engine.playCard(0, 0, 9.0, 21.0).ok, true);
  // Cast EMP at t=0.25s -> lands at t=0.80s, stunning kennel (1.2s) right across its t=1.0s deploy completion!
  advanceSeconds(engine, 0.25);
  assert.equal(engine.playCard(1, 0, 9.0, 21.0).ok, true);
  advanceSeconds(engine, 0.85); // t=1.10s: deployTimer===0, stunTimer still ~0.9s

  const midSnap = engine.getSnapshot(0);
  const stunnedKennel = midSnap.units.find((u) => u.kind === 'buyi_kennel')!;
  assert.ok(stunnedKennel && stunnedKennel.stunTimer > 0 && stunnedKennel.deployTimer === 0);
  assert.equal(
    midSnap.units.filter((u) => u.kind === 'buyi_wild_dog').length,
    0,
    'Stunned summoner must not spawn initial wave while stunned'
  );

  // Advance until stun expires -> delayed initial wave now spawns!
  advanceSeconds(engine, 1.2);
  assert.equal(
    engine.getSnapshot(0).units.filter((u) => u.kind === 'buyi_wild_dog').length,
    1,
    'Initial wave should spawn cleanly once stun wears off'
  );

  // 2. Stunned club_drone cannot reveal hidden_spikes while stunned
  const radarEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  radarEngine.forceHandForTest(0, ['hidden_spikes', 'emp_pulse', 'wild_dog', 'archery_senior']);
  radarEngine.forceHandForTest(1, ['club_drone', 'wild_dog', 'archery_senior', 'pe_juggernaut']);
  radarEngine.setElixirForTest(0, 10);
  radarEngine.setElixirForTest(1, 10);

  assert.equal(radarEngine.playCard(0, 0, 4.0, 18.0).ok, true);
  assert.equal(radarEngine.playCard(1, 0, 4.0, 14.2).ok, true); // within 4.5 detectRadius once deployed
  // Cast EMP at t=0.20s -> lands at t=0.80s (before 0.90s deploy completes), stunning drone for 1.2s
  advanceSeconds(radarEngine, 0.2);
  assert.equal(radarEngine.playCard(0, 1, 4.0, 14.2).ok, true);
  advanceSeconds(radarEngine, 0.85); // t=1.05s: deployed, but still stunned

  const snapStunned = radarEngine.getSnapshot(0);
  const stunnedDrone = snapStunned.units.find((u) => u.kind === 'club_drone')!;
  assert.ok(stunnedDrone && stunnedDrone.stunTimer > 0 && stunnedDrone.deployTimer === 0);
  assert.equal(snapStunned.traps[0].revealed, false, 'Stunned club_drone must not reveal hidden trap');

  // Once stun expires, club_drone radar resumes and reveals the trap
  advanceSeconds(radarEngine, 1.2);
  assert.equal(
    radarEngine.getSnapshot(0).traps[0].revealed,
    true,
    'club_drone should reveal hidden trap once stun expires'
  );
});

test('HELLO while in waiting queue or active room cleans up old bindings without zombie leaks', () => {
  const manager = new RoomManager({ disconnectGraceMs: 400 });
  try {
    const c1 = new MockSocket();
    const c2 = new MockSocket();
    manager.addClient(c1);
    manager.addClient(c2);

    // c1 starts a Bot room, then sends HELLO with a new sessionId -> old Bot room must be destroyed
    sendClient(manager, c1, { type: 'HELLO', sessionId: 'c1-old' });
    sendClient(manager, c1, { type: 'START_BOT' });
    assert.equal(manager.getStats().activeRooms, 1);

    sendClient(manager, c1, { type: 'HELLO', sessionId: 'c1-new' });
    assert.equal(manager.getStats().activeRooms, 0, 'Switching session via HELLO must clean up previous active room');

    // c1 creates private room then switches session via HELLO -> private room code must be cleaned up
    sendClient(manager, c1, { type: 'CREATE_ROOM' });
    const created = c1.sent.find((m) => m.type === 'ROOM_CREATED');
    assert.ok(created && created.type === 'ROOM_CREATED');

    sendClient(manager, c1, { type: 'HELLO', sessionId: 'c1-newer' });
    sendClient(manager, c2, { type: 'JOIN_ROOM', roomCode: created.roomCode });
    assert.equal(manager.getStats().activeRooms, 0, 'Old private room waiting entry must be cleaned up on session switch');
  } finally {
    manager.disposeAll();
  }
});
