import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { DEFAULT_DECK, pickBotDeck } from '../shared/cards.js';
import { TICK_DT } from '../shared/constants.js';
import {
  applyStateDelta,
  decayLocalVfx,
  hydrateSnapshot
} from '../shared/snapshotCodec.js';
import type {
  CardId,
  ClientMessage,
  GameStateSnapshot,
  ServerMessage,
  Side
} from '../shared/types.js';
import { BotAI } from '../server/botAI.js';
import {
  DEFAULT_CONFIG,
  loadConfig,
  resolveConfigPathFromArgv,
  validateConfig
} from '../server/config.js';
import { GameEngine } from '../server/gameEngine.js';
import {
  createGameServer,
  isOriginAllowed,
  resolveClientIp
} from '../server/index.js';
import {
  ReplayStore,
  verifyReplay,
  type MatchReplay
} from '../server/replayStore.js';
import { RoomManager, type SocketLike } from '../server/roomManager.js';

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MockSocket implements SocketLike {
  public readyState = 1;
  public bufferedAmount = 0;
  public sent: ServerMessage[] = [];
  public rawSent: string[] = [];

  public send(data: string): void {
    this.rawSent.push(data);
    this.sent.push(JSON.parse(data) as ServerMessage);
  }

  public close(): void {
    this.readyState = 3;
  }
}

function sendClient(manager: RoomManager, sock: MockSocket, msg: ClientMessage): void {
  manager.handleMessage(sock, JSON.stringify(msg));
}

// ---------- 1. Zero process.env & config.json Validation ----------

test('server/* contains zero process.env reads and root config.json loads & validates cleanly', () => {
  const serverDir = path.resolve(process.cwd(), 'server');
  const files = fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 6);
  for (const file of files) {
    const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
    assert.equal(
      content.includes('process.env'),
      false,
      `server/${file} must NOT reference process.env (all config must live in config.json)`
    );
  }

  // Browser-shared modules (shared/* and server/gameEngine.ts) must never import Node built-ins
  const browserSafeFiles = [
    path.resolve(process.cwd(), 'server/gameEngine.ts'),
    ...fs
      .readdirSync(path.resolve(process.cwd(), 'shared'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => path.resolve(process.cwd(), 'shared', f))
  ];
  for (const fullPath of browserSafeFiles) {
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.equal(
      /from\s+['"]node:/.test(content),
      false,
      `${path.basename(fullPath)} must remain browser-safe (zero node:* imports)`
    );
  }

  const loaded = loadConfig();
  assert.ok(loaded.configPath && loaded.configPath.endsWith('config.json'));
  assert.equal(loaded.config.server.port, 3000);
  assert.equal(loaded.config.protocol.deltaSync, true);
  assert.equal(loaded.config.protocol.keyframeIntervalTicks, 20);
  assert.equal(loaded.config.protocol.omitStaticFields, true);
  assert.equal(loaded.config.protocol.oneShotVfx, true);
  assert.equal(loaded.config.bot.defaultDifficulty, 'normal');

  assert.equal(resolveConfigPathFromArgv(['--config', 'custom.json']), 'custom.json');
  assert.equal(resolveConfigPathFromArgv(['--config=other.json']), 'other.json');
  assert.equal(resolveConfigPathFromArgv([]), undefined);

  assert.throws(() => validateConfig({ server: { port: 99999 } }), /server\.port/);
  assert.throws(() => validateConfig({ bot: { defaultDifficulty: 'godmode' } }), /defaultDifficulty/);
  assert.throws(() => validateConfig({ logging: { level: 'verbose' } }), /logging\.level/);
  assert.throws(
    () =>
      validateConfig({
        websocket: { backpressureDropBytes: 500000, backpressureCloseBytes: 100000 }
      }),
    /backpressureCloseBytes/
  );
});

// ---------- 2. Protocol v2 Full 180s Tick-by-Tick Lossless Equivalence ----------

test('Protocol v2 (STATE_DELTA + omitStaticFields + oneShotVfx + shared PvP syncer) matches full getSnapshot 100% across a 180s battle', () => {
  const deck0: CardId[] = [
    'buyi_kennel',
    'hidden_spikes',
    'wild_dog',
    'roller_charger',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'campus_tesla'
  ];
  const deck1: CardId[] = [
    'disco_zombie',
    'hidden_spikes',
    'wild_dog',
    'roller_charger',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'pe_juggernaut'
  ];

  const engine = new GameEngine(deck0, deck1, { seed: 424242 });
  const bot0 = new BotAI(0, 'hard', 11111);
  const bot1 = new BotAI(1, 'hard', 22222);
  const syncer = engine.createWireSyncer({
    deltaSync: true,
    keyframeIntervalTicks: 20,
    omitStaticFields: true,
    oneShotVfx: true
  });

  const clientState: [GameStateSnapshot | null, GameStateSnapshot | null] = [null, null];
  let keyframeCount = 0;
  let deltaCount = 0;
  let totalWireBytes = 0;
  let totalFullBytes = 0;

  const processTick = (forceKeyframe = false) => {
    const frames = syncer.buildTickPayloads([0, 1], { forceKeyframe });
    assert.equal(frames.length, 2);
    for (const frame of frames) {
      const side = frame.side;
      totalWireBytes += Buffer.byteLength(frame.json);
      const parsed = JSON.parse(frame.json) as ServerMessage;

      if (parsed.type === 'STATE_SNAPSHOT') {
        keyframeCount++;
        // Verify static fields were omitted on wire
        if (parsed.snapshot.towers.length > 0) {
          assert.equal('name' in parsed.snapshot.towers[0], false);
          assert.equal('maxHp' in parsed.snapshot.towers[0], false);
        }
        clientState[side] = hydrateSnapshot(parsed.snapshot);
      } else if (parsed.type === 'STATE_DELTA') {
        deltaCount++;
        assert.ok(clientState[side], 'Must have previous state before applying delta');
        assert.equal(parsed.delta.baseTick, clientState[side]!.tick);
        clientState[side] = applyStateDelta(clientState[side]!, parsed.delta);
      } else {
        assert.fail(`Unexpected wire message type: ${parsed.type}`);
      }

      const authoritative = engine.getSnapshot(side);
      const authoritativeJson = JSON.stringify({
        type: 'STATE_SNAPSHOT',
        snapshot: authoritative
      });
      totalFullBytes += Buffer.byteLength(authoritativeJson);

      // Exact JSON-level equivalence check on EVERY SINGLE TICK for BOTH PvP perspectives!
      assert.deepEqual(
        JSON.parse(JSON.stringify(clientState[side])),
        JSON.parse(JSON.stringify(authoritative)),
        `Mismatch at tick=${engine.tick} side=${side} (${parsed.type})`
      );
    }
  };

  processTick(true); // tick 0 keyframe
  for (let i = 0; i < 3600; i++) {
    if (engine.phase === 'ended') break;
    bot0.update(engine, TICK_DT);
    bot1.update(engine, TICK_DT);
    engine.step(TICK_DT);
    processTick(false);
  }

  assert.ok(deltaCount > keyframeCount * 10, `Expected ~19x more deltas than keyframes (deltas=${deltaCount}, kf=${keyframeCount})`);
  assert.ok(
    totalWireBytes < totalFullBytes * 0.45,
    `Expected >55% wire bandwidth savings (wire=${totalWireBytes}, full=${totalFullBytes})`
  );

  // Also test decayLocalVfx helper directly
  const sample = engine.getSnapshot(0);
  sample.vfx.push({
    id: 'local_v1',
    kind: 'callout',
    x: 5,
    y: 5,
    ttl: 0.1,
    maxTtl: 0.1
  });
  decayLocalVfx(sample, 0.05);
  assert.equal(sample.vfx.find((v) => v.id === 'local_v1')?.ttl, 0.05);
  decayLocalVfx(sample, 0.05);
  assert.equal(sample.vfx.find((v) => v.id === 'local_v1'), undefined);
});

test('RoomManager self-heals a backpressured PvP side with a fresh keyframe on the next tick', async () => {
  const manager = new RoomManager({
    config: {
      websocket: {
        backpressureDropBytes: 1024,
        backpressureCloseBytes: 1024 * 1024
      },
      protocol: {
        deltaSync: true,
        keyframeIntervalTicks: 100,
        omitStaticFields: true,
        oneShotVfx: true
      }
    }
  });
  try {
    const p0 = new MockSocket();
    const p1 = new MockSocket();
    manager.addClient(p0, '10.1.1.1');
    manager.addClient(p1, '10.1.1.2');
    sendClient(manager, p0, { type: 'QUICK_MATCH' });
    sendClient(manager, p1, { type: 'QUICK_MATCH' });

    // Cause p0 to drop frames under backpressure, then release backpressure
    p0.bufferedAmount = 2048;
    await waitMs(120);
    const kfBefore = p0.sent.filter((m) => m.type === 'STATE_SNAPSHOT').length;
    p0.bufferedAmount = 0;
    await waitMs(120);
    const kfAfter = p0.sent.filter((m) => m.type === 'STATE_SNAPSHOT').length;
    assert.ok(kfAfter > kfBefore, 'Backpressured side must receive a self-healing keyframe once buffer clears');
    assert.ok(manager.getMetrics().backpressureDroppedFrames >= 1);
  } finally {
    manager.disposeAll();
  }
});

// ---------- 3. Real IP, Origin Allowlist, IP Rate Limit, Queue Timeouts ----------

test('resolveClientIp respects trustProxy flag and isOriginAllowed enforces allowlist while allowing native clients', () => {
  const fakeReq = {
    headers: {
      'x-forwarded-for': '203.0.113.9, 10.0.0.1',
      'cf-connecting-ip': '198.51.100.7'
    },
    socket: { remoteAddress: '::ffff:127.0.0.1' }
  } as unknown as http.IncomingMessage;

  // trustProxy=false -> ignores spoofable headers
  assert.equal(resolveClientIp(fakeReq, false), '127.0.0.1');
  // trustProxy=true -> uses CF-Connecting-IP first, else X-Forwarded-For leftmost hop
  assert.equal(resolveClientIp(fakeReq, true), '198.51.100.7');
  const xffOnlyReq = {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
    socket: { remoteAddress: '127.0.0.1' }
  } as unknown as http.IncomingMessage;
  assert.equal(resolveClientIp(xffOnlyReq, true), '203.0.113.9');

  // Origin checks
  assert.equal(isOriginAllowed('https://evil.example', []), true);
  assert.equal(isOriginAllowed(undefined, ['https://quad.example']), true); // Native C++/Swift client
  assert.equal(isOriginAllowed('https://quad.example', ['https://quad.example']), true);
  assert.equal(isOriginAllowed('https://evil.example', ['https://quad.example']), false);
});

test('IP-level sliding-window rate limits persist across socket disconnect and reconnect', () => {
  const manager = new RoomManager({
    config: {
      rateLimit: {
        msgWindowMs: 10_000,
        msgMaxPerWindow: 100,
        ipMsgWindowMs: 10_000,
        ipMsgMaxPerWindow: 100,
        joinRoomWindowMs: 60_000,
        joinRoomMaxPerIp: 3
      }
    }
  });
  try {
    const s1 = new MockSocket();
    manager.addClient(s1, '192.168.50.99');
    sendClient(manager, s1, { type: 'JOIN_ROOM', roomCode: '1111' });
    sendClient(manager, s1, { type: 'JOIN_ROOM', roomCode: '2222' });
    sendClient(manager, s1, { type: 'JOIN_ROOM', roomCode: '3333' });
    s1.close();
    manager.removeClient(s1);

    // Reconnect from the SAME IP with a brand-new socket -> still blocked!
    const s2 = new MockSocket();
    manager.addClient(s2, '192.168.50.99');
    sendClient(manager, s2, { type: 'JOIN_ROOM', roomCode: '4444' });
    const last = s2.sent[s2.sent.length - 1];
    assert.ok(last && last.type === 'ERROR' && last.message.includes('频繁'));

    // Different IP is unaffected
    const s3 = new MockSocket();
    manager.addClient(s3, '192.168.50.100');
    sendClient(manager, s3, { type: 'JOIN_ROOM', roomCode: '4444' });
    const last3 = s3.sent[s3.sent.length - 1];
    assert.ok(last3 && last3.type === 'ERROR' && !last3.message.includes('频繁'));
  } finally {
    manager.disposeAll();
  }
});

test('Quick match timeout and private room idle timeout clean up waiting entries and notify clients', async () => {
  const manager = new RoomManager({
    config: {
      rooms: {
        quickMatchTimeoutSec: 1,
        privateRoomIdleTimeoutSec: 5
      }
    }
  });
  try {
    const waiter = new MockSocket();
    manager.addClient(waiter, '10.0.0.1');
    sendClient(manager, waiter, { type: 'QUICK_MATCH' });
    assert.equal(manager.getMetrics().waitingQuick, 1);

    await waitMs(1600);
    assert.equal(manager.getMetrics().waitingQuick, 0);
    assert.ok(
      waiter.sent.some((m) => m.type === 'ERROR' && m.message.includes('超时')),
      'Timed-out quick match waiter should receive timeout notice'
    );
  } finally {
    manager.disposeAll();
  }
});

// ---------- 4. Deterministic Replay Store & Verification ----------

test('ReplayStore + verifyReplay reproduces seeded Bot match 100% identically and blocks traversal IDs', () => {
  const seed = 987654321;
  const deck0 = [...DEFAULT_DECK];
  const deck1 = pickBotDeck(0);
  const engine = new GameEngine(deck0, deck1, { seed });
  const bot = new BotAI(1, 'normal', (seed ^ 0x9e3779b9) >>> 0);
  const actions: MatchReplay['actions'] = [];

  for (let i = 0; i < 3600; i++) {
    if (engine.phase === 'ended') break;
    // Script a few valid human plays during the match
    if (engine.tick === 10 || engine.tick === 200 || engine.tick === 450) {
      const res = engine.playCard(0, 0, 4.0, 21.0);
      if (res.ok) {
        actions.push({ tick: engine.tick, side: 0, slotIndex: 0, x: 4.0, y: 21.0 });
      }
    }
    bot.update(engine, TICK_DT);
    engine.step(TICK_DT);
  }

  const replay: MatchReplay = {
    replayVersion: 1,
    id: 'test_replay_1',
    seed,
    mode: 'bot',
    botDifficulty: 'normal',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    durationTicks: engine.tick,
    winner: engine.winner ?? 'draw',
    winReason: engine.winReason,
    crowns: [engine.crowns[0], engine.crowns[1]],
    deck0,
    deck1,
    actions
  };

  const store = new ReplayStore({
    enabled: true,
    maxInMemory: 2,
    saveToDisk: false,
    saveDir: 'data/replays',
    exposeApi: true
  });
  store.save(replay);
  assert.equal(store.size, 1);
  assert.equal(store.get('test_replay_1')?.seed, seed);
  assert.equal(store.get('../secret'), null, 'Path traversal replay ID must be rejected');

  // Ring buffer eviction at maxInMemory=2
  store.save({ ...replay, id: 'test_replay_2' });
  store.save({ ...replay, id: 'test_replay_3' });
  assert.equal(store.size, 2);
  assert.equal(store.get('test_replay_1'), null);

  const verified = verifyReplay(replay);
  assert.equal(verified.ok, true, `Replay mismatch: ${JSON.stringify(verified)}`);
  assert.equal(verified.finalTick, replay.durationTicks);
  assert.deepEqual(verified.actualCrowns, replay.crowns);
});

// ---------- 5. BotAI Fair Player Parity, Three Difficulties, Opposite-Lane Punish & Trap Memory ----------

test('BotAI has strict player-parity visibility (cannot see unrevealed enemy hidden_spikes), supports 3 difficulties, opposite-lane punish, and visible trap memory', () => {
  // 0. Strict information symmetry: Bot observation MUST NOT see unrevealed enemy traps or enemy deploy VFX
  const stealthEng = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true, seed: 55 });
  stealthEng.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  stealthEng.setElixirForTest(0, 10);
  assert.equal(stealthEng.playCard(0, 0, 4.0, 18.2).ok, true);

  const botView = stealthEng.getBotView(1);
  const playerSnap = stealthEng.getSnapshot(1);
  assert.equal(botView.traps.length, 0, 'Bot view MUST NOT expose unrevealed enemy hidden_spikes');
  assert.equal(botView.vfx.length, 0, 'Bot view MUST NOT expose enemy private trap deploy_ring VFX');
  assert.equal(botView.traps.length, playerSnap.traps.length);
  assert.equal(botView.vfx.length, playerSnap.vfx.length);

  // Bot must not remember or react to an unrevealed enemy trap
  const fairBot = new BotAI(1, 'hard', 55);
  stealthEng.setElixirForTest(1, 5);
  for (let i = 0; i < 30; i++) {
    fairBot.update(stealthEng, TICK_DT);
    stealthEng.step(TICK_DT);
  }
  assert.deepEqual(
    fairBot.getRememberedTrapLanes(),
    [],
    'Bot must never remember an enemy trap that has not been revealed/triggered'
  );

  // 1. Reaction speed: hard acts faster than easy
  const engEasy = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true, seed: 77 });
  const engHard = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true, seed: 77 });
  const botEasy = new BotAI(1, 'easy', 77);
  const botHard = new BotAI(1, 'hard', 77);
  engEasy.setElixirForTest(1, 10);
  engHard.setElixirForTest(1, 10);

  let easyFirstPlayTick = -1;
  let hardFirstPlayTick = -1;
  for (let i = 0; i < 60; i++) {
    botEasy.update(engEasy, TICK_DT);
    engEasy.step(TICK_DT);
    if (easyFirstPlayTick === -1 && engEasy.getSnapshot(1).units.length > 0) {
      easyFirstPlayTick = engEasy.tick;
    }
    botHard.update(engHard, TICK_DT);
    engHard.step(TICK_DT);
    if (hardFirstPlayTick === -1 && engHard.getSnapshot(1).units.length > 0) {
      hardFirstPlayTick = engHard.tick;
    }
  }
  assert.ok(hardFirstPlayTick > 0 && easyFirstPlayTick > hardFirstPlayTick);

  // 2. Opposite-lane punish: player plays visible 6-cost disco_zombie in left backfield -> Bot punishes right lane
  const punishEng = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true, seed: 101 });
  const punishBot = new BotAI(1, 'hard', 101);
  punishEng.forceHandForTest(0, ['disco_zombie', 'wild_dog', 'archery_senior', 'club_drone']);
  punishEng.setElixirForTest(0, 10);
  assert.equal(punishEng.playCard(0, 0, 4.0, 27.0).ok, true);

  punishEng.forceHandForTest(1, ['roller_charger', 'wild_dog', 'archery_senior', 'club_drone']);
  punishEng.setElixirForTest(1, 5.5); // below proactive push threshold (7.4), ONLY triggers via opposite-lane punish!
  for (let i = 0; i < 30; i++) {
    punishBot.update(punishEng, TICK_DT);
    punishEng.step(TICK_DT);
  }
  const botPunishUnits = punishEng.getSnapshot(1).units.filter((u) => u.owner === 1);
  assert.ok(botPunishUnits.length >= 1, 'Bot should launch punish attack after enemy plays heavy backline disco_zombie');
  assert.ok(
    botPunishUnits.every((u) => u.x > 9.0),
    `Expected opposite-lane (right, x>9) punish, got x=${botPunishUnits[0]?.x}`
  );

  // 3. Visible bridge trap memory: ONLY after stepping on spikes (revealed/spike_pop) does Bot remember 'left'
  const trapEng = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true, seed: 202 });
  const trapBot = new BotAI(1, 'hard', 202);
  trapEng.forceHandForTest(0, ['hidden_spikes', 'wild_dog', 'archery_senior', 'club_drone']);
  trapEng.forceHandForTest(1, ['wild_dog', 'club_drone', 'archery_senior', 'roller_charger']);
  trapEng.setElixirForTest(0, 10);
  trapEng.setElixirForTest(1, 10);
  assert.equal(trapEng.playCard(0, 0, 4.0, 18.2).ok, true);
  assert.equal(trapEng.playCard(1, 0, 4.0, 14.2).ok, true);
  for (let i = 0; i < 120; i++) {
    trapBot.update(trapEng, TICK_DT);
    trapEng.step(TICK_DT);
    if (trapBot.getRememberedTrapLanes().includes('left')) break;
  }
  assert.ok(
    trapBot.getRememberedTrapLanes().includes('left'),
    'Bot should remember left bridge trap location after spike reveal/pop'
  );
});

// ---------- 6. End-to-End HTTP + WebSocket Integration Test (createGameServer) ----------

test('createGameServer serves /healthz, /api/info, /api/replays, enforces allowedOrigins, and supports compressed WS', async () => {
  const cfg = validateConfig({
    ...DEFAULT_CONFIG,
    server: {
      ...DEFAULT_CONFIG.server,
      host: '127.0.0.1',
      port: 0,
      hideLanUrls: true,
      allowedOrigins: ['https://allowed.local']
    },
    websocket: {
      ...DEFAULT_CONFIG.websocket,
      compression: { enabled: true, thresholdBytes: 256, level: 1 }
    },
    logging: { structuredJson: false, level: 'error' }
  });

  const handle = createGameServer(cfg);
  const { port } = await handle.start();
  try {
    // 1. /healthz
    const healthRes = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(typeof healthJson.activeRooms, 'number');

    // 2. /api/info (hideLanUrls=true -> empty lanUrls)
    const infoRes = await fetch(`http://127.0.0.1:${port}/api/info`);
    assert.equal(infoRes.status, 200);
    const infoJson = (await infoRes.json()) as {
      lanUrls: string[];
      protocol: { deltaSync: boolean };
    };
    assert.deepEqual(infoJson.lanUrls, []);
    assert.equal(infoJson.protocol.deltaSync, true);

    // 3. Disallowed Origin is rejected with 403
    await assert.rejects(async () => {
      await new Promise<void>((resolve, reject) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { origin: 'https://evil.attacker' }
        });
        badWs.once('open', () => {
          badWs.close();
          resolve();
        });
        badWs.once('error', reject);
      });
    }, /403/);

    // 4. Native client (no Origin) connects over compressed WS, plays Bot match with difficulty='hard', gets STATE_DELTA
    const received: ServerMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      received.push(JSON.parse(data.toString()) as ServerMessage);
    });

    ws.send(JSON.stringify({ type: 'HELLO', sessionId: 'int-test-1' }));
    ws.send(JSON.stringify({ type: 'START_BOT', difficulty: 'hard' }));
    await waitMs(220);

    assert.equal(handle.roomManager._getRoomBotDifficultyForTest('int-test-1'), 'hard');
    assert.ok(received.some((m) => m.type === 'STATE_SNAPSHOT'));
    assert.ok(received.some((m) => m.type === 'STATE_DELTA'));

    // Finish match by forcing king HP down via engine & verify /api/replays exposes it
    const eng = handle.roomManager._getRoomEngineForTest('int-test-1')!;
    assert.ok(eng);
    eng.setInfiniteElixir(0, true);
    for (let k = 0; k < 42; k++) {
      eng.forceHandForTest(0, ['emp_pulse', 'wild_dog', 'archery_senior', 'club_drone']);
      eng.playCard(0, 0, 9.0, 3.6);
      for (let t = 0; t < 14; t++) eng.step(TICK_DT);
      if (eng.phase === 'ended') break;
    }
    await waitMs(80);
    ws.close();

    const replaysRes = await fetch(`http://127.0.0.1:${port}/api/replays`);
    assert.equal(replaysRes.status, 200);
    const replaysList = (await replaysRes.json()) as { replays: Array<{ id: string }> };
    assert.ok(replaysList.replays.length >= 1);

    const detailRes = await fetch(
      `http://127.0.0.1:${port}/api/replays/${replaysList.replays[0].id}`
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as MatchReplay;
    assert.equal(detail.replayVersion, 1);
    assert.equal(detail.botDifficulty, 'hard');
  } finally {
    await handle.shutdown('test');
  }
});

// ---------- 7. Server-Side 3D Replay Streaming (START_REPLAY / REPLAY_CONTROL / STOP_REPLAY) ----------

test('RoomManager streams deterministic 3D replay via global scheduler with pause, 4x speed, viewSide flip, end state, and auto-cleanup', async () => {
  const manager = new RoomManager();
  try {
    // Record a deterministic 40-tick (2.0s) Bot match with scripted player action
    const seed = 777123;
    const deck0 = [...DEFAULT_DECK];
    const deck1 = pickBotDeck(0);
    const simEngine = new GameEngine(deck0, deck1, { seed });
    const simBot = new BotAI(1, 'normal', (seed ^ 0x9e3779b9) >>> 0);
    const actions: MatchReplay['actions'] = [];
    for (let i = 0; i < 40; i++) {
      if (simEngine.tick === 5) {
        const res = simEngine.playCard(0, 0, 4.0, 21.0);
        if (res.ok) actions.push({ tick: 5, side: 0, slotIndex: 0, x: 4.0, y: 21.0 });
      }
      simBot.update(simEngine, TICK_DT);
      simEngine.step(TICK_DT);
    }

    const replayId = 'stream_replay_40';
    manager.replayStore.save({
      replayVersion: 1,
      id: replayId,
      seed,
      mode: 'bot',
      botDifficulty: 'normal',
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      durationTicks: simEngine.tick,
      winner: simEngine.winner ?? 'draw',
      winReason: simEngine.winReason,
      crowns: [simEngine.crowns[0], simEngine.crowns[1]],
      deck0,
      deck1,
      actions
    });

    const viewer = new MockSocket();
    manager.addClient(viewer, '10.2.0.1');

    // 1. Missing replay returns ERROR
    sendClient(manager, viewer, { type: 'START_REPLAY', replayId: 'nonexistent_id' });
    assert.ok(viewer.sent.some((m) => m.type === 'ERROR'));

    // 2. Starting replay while inside an active match returns ERROR
    sendClient(manager, viewer, { type: 'START_BOT' });
    assert.equal(manager.getStats().activeRooms, 1);
    const errBefore = viewer.sent.filter((m) => m.type === 'ERROR').length;
    sendClient(manager, viewer, { type: 'START_REPLAY', replayId });
    assert.equal(viewer.sent.filter((m) => m.type === 'ERROR').length, errBefore + 1);
    assert.equal(manager.getMetrics().activeReplays, 0);
    sendClient(manager, viewer, { type: 'LEAVE_ROOM' });
    assert.equal(manager.getStats().activeRooms, 0);

    // 3. Start valid replay at viewSide=0 -> receives REPLAY_STATE + initial STATE_SNAPSHOT + STATE_DELTA stream
    viewer.sent.length = 0;
    sendClient(manager, viewer, { type: 'START_REPLAY', replayId, viewSide: 0 });
    assert.equal(manager.getMetrics().activeReplays, 1);
    const initState = viewer.sent.find((m) => m.type === 'REPLAY_STATE');
    assert.ok(
      initState &&
        initState.type === 'REPLAY_STATE' &&
        initState.replayId === replayId &&
        initState.tick === 0 &&
        initState.totalTicks === 40 &&
        initState.speed === 1 &&
        initState.paused === false &&
        initState.viewSide === 0 &&
        initState.ended === false
    );
    const initSnap = viewer.sent.find((m) => m.type === 'STATE_SNAPSHOT');
    assert.ok(initSnap && initSnap.type === 'STATE_SNAPSHOT' && initSnap.snapshot.mySide === 0);

    await waitMs(180);
    assert.ok(
      viewer.sent.some((m) => m.type === 'STATE_DELTA'),
      'Replay should stream STATE_DELTA frames'
    );

    // 4. Pause replay -> tick must stay frozen while paused
    sendClient(manager, viewer, { type: 'REPLAY_CONTROL', paused: true });
    const pausedState = [...viewer.sent].reverse().find((m) => m.type === 'REPLAY_STATE');
    assert.ok(pausedState && pausedState.type === 'REPLAY_STATE' && pausedState.paused === true);
    const msgCountWhilePaused = viewer.sent.length;
    await waitMs(120);
    assert.equal(viewer.sent.length, msgCountWhilePaused, 'No frames should stream while paused');

    // 5. Switch viewSide to 1 -> immediately receives REPLAY_STATE(viewSide=1) + full STATE_SNAPSHOT(mySide=1)
    sendClient(manager, viewer, { type: 'REPLAY_CONTROL', viewSide: 1 });
    const flipState = [...viewer.sent].reverse().find((m) => m.type === 'REPLAY_STATE');
    const flipSnap = [...viewer.sent].reverse().find((m) => m.type === 'STATE_SNAPSHOT');
    assert.ok(flipState && flipState.type === 'REPLAY_STATE' && flipState.viewSide === 1);
    assert.ok(flipSnap && flipSnap.type === 'STATE_SNAPSHOT' && flipSnap.snapshot.mySide === 1);

    // 6. Resume at 4x speed -> reaches ended=true cleanly within ~600ms (40 ticks @ 80 ticks/s = 0.5s)
    sendClient(manager, viewer, { type: 'REPLAY_CONTROL', paused: false, speed: 4 });
    await waitMs(700);
    const endState = [...viewer.sent].reverse().find((m) => m.type === 'REPLAY_STATE');
    assert.ok(
      endState &&
        endState.type === 'REPLAY_STATE' &&
        endState.ended === true &&
        endState.tick === 40 &&
        endState.speed === 4,
      `Expected ended replay at tick 40, got ${JSON.stringify(endState)}`
    );

    // Verify full wire stream decoded cleanly without baseTick errors
    let decoded: GameStateSnapshot | null = null;
    for (const msg of viewer.sent) {
      if (msg.type === 'STATE_SNAPSHOT') {
        decoded = hydrateSnapshot(msg.snapshot);
      } else if (msg.type === 'STATE_DELTA') {
        assert.ok(decoded);
        assert.equal(msg.delta.baseTick, decoded.tick);
        decoded = applyStateDelta(decoded, msg.delta);
      }
    }
    assert.ok(decoded && decoded.tick === 40 && decoded.mySide === 1);

    // 7. STOP_REPLAY cleans up session; START_BOT / disconnect also auto-clean active replays
    sendClient(manager, viewer, { type: 'STOP_REPLAY' });
    assert.equal(manager.getMetrics().activeReplays, 0);

    sendClient(manager, viewer, { type: 'START_REPLAY', replayId });
    assert.equal(manager.getMetrics().activeReplays, 1);
    sendClient(manager, viewer, { type: 'START_BOT' });
    assert.equal(manager.getMetrics().activeReplays, 0, 'START_BOT must auto-stop active replay');
    sendClient(manager, viewer, { type: 'LEAVE_ROOM' });

    sendClient(manager, viewer, { type: 'START_REPLAY', replayId });
    assert.equal(manager.getMetrics().activeReplays, 1);
    viewer.close();
    manager.removeClient(viewer);
    assert.equal(manager.getMetrics().activeReplays, 0, 'Disconnect must auto-stop active replay');
  } finally {
    manager.disposeAll();
  }
});
