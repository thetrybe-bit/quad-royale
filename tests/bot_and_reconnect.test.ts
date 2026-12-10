import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DECK } from '../shared/cards.js';
import { ARENA_WIDTH, TICK_DT } from '../shared/constants.js';
import type { ClientMessage, ServerMessage } from '../shared/types.js';
import { BotAI } from '../server/botAI.js';
import { GameEngine } from '../server/gameEngine.js';
import { RoomManager, type SocketLike } from '../server/roomManager.js';

function advanceSeconds(engine: GameEngine, seconds: number): void {
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(TICK_DT);
  }
}

function tickBot(bot: BotAI, engine: GameEngine, seconds: number): void {
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    bot.update(engine, TICK_DT);
    engine.step(TICK_DT);
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MockSocket implements SocketLike {
  public readyState = 1;
  public sent: ServerMessage[] = [];

  public send(data: string): void {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }

  public close(): void {
    this.readyState = 3;
  }
}

function sendClient(manager: RoomManager, sock: MockSocket, msg: ClientMessage): void {
  manager.handleMessage(sock, JSON.stringify(msg));
}

test('BotAI defends against air unit (club_drone) using anti-air archery_senior instead of wild_dog', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);

  engine.forceHandForTest(0, ['club_drone', 'wild_dog', 'hidden_spikes', 'roller_charger']);
  engine.setElixirForTest(0, 10);
  assert.equal(engine.playCard(0, 0, 4.0, 17.5).ok, true);

  // Advance until the drone crosses into side 1's half (y <= 17.5)
  advanceSeconds(engine, 2.5);

  engine.forceHandForTest(1, ['wild_dog', 'roller_charger', 'archery_senior', 'pe_juggernaut']);
  engine.setElixirForTest(1, 5);
  tickBot(bot, engine, 2.0);

  const snap = engine.getSnapshot(1);
  const botUnits = snap.units.filter((u) => u.owner === 1);
  assert.ok(
    botUnits.some((u) => u.kind === 'archery_senior'),
    'Bot should deploy anti-air archery_senior'
  );
  assert.equal(
    botUnits.some((u) => u.kind === 'wild_dog'),
    false,
    'Bot must NOT feed ground-only wild_dog to an air drone'
  );
});

test('BotAI holds elixir instead of wasting ground cards when defending an air threat without anti-air', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);

  engine.forceHandForTest(0, ['club_drone', 'wild_dog', 'hidden_spikes', 'roller_charger']);
  engine.setElixirForTest(0, 10);
  assert.equal(engine.playCard(0, 0, 4.0, 17.5).ok, true);
  advanceSeconds(engine, 2.5);

  engine.forceHandForTest(1, ['wild_dog', 'roller_charger', 'pe_juggernaut', 'hidden_spikes']);
  engine.setElixirForTest(1, 5);
  tickBot(bot, engine, 2.0);

  const snap = engine.getSnapshot(1);
  const botUnits = snap.units.filter((u) => u.owner === 1);
  assert.equal(botUnits.length, 0, 'Bot should hold elixir when no anti-air card is available');
});

test('BotAI finishes low-HP enemy tower directly with emp_pulse', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);

  // Bring side 0 left princess tower (1850 HP) down to 65 HP (<= 85 EMP towerDamage)
  for (let i = 0; i < 21; i++) {
    engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'pe_juggernaut']);
    engine.setElixirForTest(1, 10);
    assert.equal(engine.playCard(1, 0, 4.0, 25.0).ok, true);
    advanceSeconds(engine, 0.7);
  }

  const before = engine
    .getSnapshot(1)
    .towers.find((t) => t.owner === 0 && t.x < ARENA_WIDTH / 2 && t.role !== 'king')!;
  assert.ok(before.hp > 0 && before.hp <= 85, `Expected finisher HP range, got ${before.hp}`);

  engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'pe_juggernaut']);
  engine.setElixirForTest(1, 4.5);
  tickBot(bot, engine, 2.0);

  // Wait for projectile impact
  advanceSeconds(engine, 0.8);
  const after = engine
    .getSnapshot(1)
    .towers.find((t) => t.owner === 0 && t.x < ARENA_WIDTH / 2 && t.role !== 'king')!;
  assert.equal(after.destroyed, true, 'Bot should finish the low-HP princess tower with emp_pulse');
});

test('BotAI pushes the weaker enemy princess tower lane when no threats exist', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);

  // Chip left enemy princess tower so left HP < right HP by > 100
  for (let i = 0; i < 5; i++) {
    engine.forceHandForTest(1, ['emp_pulse', 'wild_dog', 'archery_senior', 'pe_juggernaut']);
    engine.setElixirForTest(1, 10);
    assert.equal(engine.playCard(1, 0, 4.0, 25.0).ok, true);
    advanceSeconds(engine, 0.7);
  }

  engine.forceHandForTest(1, ['pe_juggernaut', 'roller_charger', 'archery_senior', 'wild_dog']);
  engine.setElixirForTest(1, 9.0);
  tickBot(bot, engine, 2.0);

  const botUnits = engine.getSnapshot(1).units.filter((u) => u.owner === 1);
  assert.ok(botUnits.length > 0, 'Bot should initiate a proactive push');
  assert.ok(
    botUnits.every((u) => u.x < ARENA_WIDTH / 2),
    'Bot should target the weaker left princess tower lane'
  );
});

test('BotAI reinforces an existing frontliner with ranged support in the same lane', () => {
  const engine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
  const bot = new BotAI(1);

  // Bot drops a tank in the right lane
  engine.forceHandForTest(1, ['pe_juggernaut', 'wild_dog', 'hidden_spikes', 'roller_charger']);
  engine.setElixirForTest(1, 10);
  assert.equal(engine.playCard(1, 0, 14.0, 10.0).ok, true);
  advanceSeconds(engine, 1.2);

  engine.forceHandForTest(1, ['archery_senior', 'wild_dog', 'hidden_spikes', 'roller_charger']);
  engine.setElixirForTest(1, 4.0);
  tickBot(bot, engine, 2.0);

  const archer = engine.getSnapshot(1).units.find((u) => u.owner === 1 && u.kind === 'archery_senior');
  assert.ok(archer, 'Bot should spawn archery_senior support behind its frontliner');
  assert.ok(archer.x > ARENA_WIDTH / 2, 'Support must be placed in the right lane with the tank');
});

test('RoomManager preserves PvP match across disconnect and resumes seamlessly on HELLO', async () => {
  const manager = new RoomManager({ disconnectGraceMs: 400 });
  try {
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0);
    manager.addClient(p1);

    sendClient(manager, p0, { type: 'HELLO', sessionId: 'sess-p0' });
    sendClient(manager, p1, { type: 'HELLO', sessionId: 'sess-p1' });
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });

    assert.equal(manager.getStats().activeRooms, 1);
    assert.ok(p0.sent.some((m) => m.type === 'MATCH_STARTED' && m.mySide === 0 && !m.resumed));

    // P0 unexpectedly disconnects
    p0.close();
    manager.removeClient(p0);

    // P1 should receive OPPONENT_STATUS(connected: false), NOT MATCH_ENDED
    assert.equal(
      p1.sent.some((m) => m.type === 'OPPONENT_STATUS' && m.connected === false),
      true
    );
    assert.equal(
      p1.sent.some((m) => m.type === 'MATCH_ENDED'),
      false
    );
    assert.equal(manager.getStats().activeRooms, 1);

    // P0 reconnects with the same sessionId before grace period expires
    const p0Reconnected = new MockSocket();
    manager.addClient(p0Reconnected);
    sendClient(manager, p0Reconnected, { type: 'HELLO', sessionId: 'sess-p0' });

    assert.ok(
      p0Reconnected.sent.some(
        (m) => m.type === 'SESSION_READY' && m.sessionId === 'sess-p0' && m.resumed === true
      )
    );
    assert.ok(
      p0Reconnected.sent.some(
        (m) => m.type === 'MATCH_STARTED' && m.mySide === 0 && m.mode === 'pvp' && m.resumed === true
      )
    );
    assert.ok(p0Reconnected.sent.some((m) => m.type === 'STATE_SNAPSHOT'));
    assert.ok(p1.sent.some((m) => m.type === 'OPPONENT_STATUS' && m.connected === true));

    // Wait past the original grace window and ensure room stays alive because timer was cleared
    await waitMs(480);
    assert.equal(manager.getStats().activeRooms, 1);
    assert.equal(
      p1.sent.some((m) => m.type === 'MATCH_ENDED'),
      false
    );
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager awards PvP win when disconnected player exceeds grace timeout', async () => {
  const manager = new RoomManager({ disconnectGraceMs: 60 });
  try {
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0);
    manager.addClient(p1);

    sendClient(manager, p0, { type: 'HELLO', sessionId: 'timeout-p0' });
    sendClient(manager, p1, { type: 'HELLO', sessionId: 'timeout-p1' });
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });

    p0.close();
    manager.removeClient(p0);

    await waitMs(120);
    assert.ok(
      p1.sent.some((m) => m.type === 'MATCH_ENDED' && m.winner === 1),
      'Opponent should win after grace period expires'
    );
    assert.equal(manager.getStats().activeRooms, 0);
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager explicit LEAVE_ROOM immediately ends PvP match without grace delay', () => {
  const manager = new RoomManager({ disconnectGraceMs: 5000 });
  try {
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0);
    manager.addClient(p1);

    sendClient(manager, p0, { type: 'HELLO', sessionId: 'leave-p0' });
    sendClient(manager, p1, { type: 'HELLO', sessionId: 'leave-p1' });
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });

    sendClient(manager, p0, { type: 'LEAVE_ROOM' });

    assert.ok(p1.sent.some((m) => m.type === 'MATCH_ENDED' && m.winner === 1));
    assert.equal(manager.getStats().activeRooms, 0);
  } finally {
    manager.disposeAll();
  }
});

test('RoomManager pauses solo Bot match during disconnect grace period and resumes cleanly', async () => {
  const manager = new RoomManager({ disconnectGraceMs: 400 });
  try {
    const p0 = new MockSocket();
    manager.addClient(p0);
    sendClient(manager, p0, { type: 'HELLO', sessionId: 'bot-p0' });
    sendClient(manager, p0, { type: 'START_BOT' });

    const initialSnap = p0.sent.find((m) => m.type === 'STATE_SNAPSHOT');
    assert.ok(initialSnap && initialSnap.type === 'STATE_SNAPSHOT');
    const tickAtStart = initialSnap.snapshot.tick;

    // Disconnect during solo Bot match
    p0.close();
    manager.removeClient(p0);

    await waitMs(150);
    assert.equal(manager.getStats().activeRooms, 1, 'Bot room should survive inside grace period');

    const p0Back = new MockSocket();
    manager.addClient(p0Back);
    sendClient(manager, p0Back, { type: 'HELLO', sessionId: 'bot-p0' });

    const resumedMsg = p0Back.sent.find((m) => m.type === 'MATCH_STARTED');
    const resumedSnap = p0Back.sent.find((m) => m.type === 'STATE_SNAPSHOT');
    assert.ok(resumedMsg && resumedMsg.type === 'MATCH_STARTED' && resumedMsg.resumed === true);
    assert.ok(resumedSnap && resumedSnap.type === 'STATE_SNAPSHOT');
    assert.ok(
      resumedSnap.snapshot.tick - tickAtStart <= 2,
      `Bot match should pause while disconnected (delta ticks: ${resumedSnap.snapshot.tick - tickAtStart})`
    );
  } finally {
    manager.disposeAll();
  }
});
