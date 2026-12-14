import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { pickBotDeck, validateDeck } from '../../shared/cards.js';
import { ARENA_HEIGHT, ARENA_WIDTH, TICK_DT, TICK_HZ } from '../../shared/constants.js';
import type { BotDifficulty, CardId, ReplaySpeed, ServerMessage, Side } from '../../shared/types.js';
import {
  DEFAULT_CONFIG,
  validateConfig,
  type AppConfig,
  type DeepPartial,
  type StructuredLogger
} from '../config.js';
import { BotAI } from '../domain/botAI.js';
import { EngineWireSyncer, GameEngine } from '../domain/gameEngine.js';
import { ReplayRunner, ReplayStore, type MatchReplay, type ReplayAction } from './replayStore.js';

export const DEFAULT_DISCONNECT_GRACE_MS = DEFAULT_CONFIG.rooms.disconnectGraceSec * 1000;
export const MAX_WS_BUFFERED_BYTES = DEFAULT_CONFIG.websocket.backpressureDropBytes;
export const MAX_WS_HARD_BUFFERED_BYTES = DEFAULT_CONFIG.websocket.backpressureCloseBytes;
export const DEFAULT_MAX_ACTIVE_ROOMS = DEFAULT_CONFIG.rooms.maxRooms;

const VALID_BOT_DIFFICULTIES = new Set<BotDifficulty>(['easy', 'normal', 'hard']);
const REMATCH_COOLDOWN_MS = 15_000;

export interface SocketLike {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(data: string): void;
  close?(code?: number, reason?: string): void;
}

export interface RoomManagerOptions {
  config?: AppConfig | DeepPartial<AppConfig>;
  logger?: StructuredLogger;
  replayStore?: ReplayStore;
  // Legacy convenience overrides (preserve backward compatibility with existing unit tests)
  disconnectGraceMs?: number;
  maxActiveRooms?: number;
  msgRateLimit?: number;
  msgRateWindowMs?: number;
  joinFailLimit?: number;
  joinFailWindowMs?: number;
}

interface ClientMeta {
  ws: SocketLike;
  clientIp: string;
  sessionId: string;
  resumeToken: string;
  roomId?: string;
  side?: Side;
  deck: CardId[];
  msgTimestamps: number[];
  joinFailTimestamps: number[];
  lastOpponentSessionId?: string;
  lastMatchEndedAt?: number;
}

interface QuickQueueEntry {
  meta: ClientMeta;
  enqueuedAt: number;
}

interface PrivateWaitEntry {
  host: ClientMeta;
  createdAt: number;
}

interface GameRoom {
  id: string;
  code?: string;
  mode: 'bot' | 'pvp';
  botDifficulty?: BotDifficulty;
  engine: GameEngine;
  syncer: EngineWireSyncer;
  bot?: BotAI;
  clients: [ClientMeta | null, ClientMeta | null];
  sessionIds: [string | null, string | null];
  resumeTokens: [string | null, string | null];
  disconnectTimers: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null];
  forceKeyframeSides: Set<Side>;
  lastNow: number;
  accumulatorMs: number;
  startedAtIso: string;
  initialInfiniteElixirSides: Side[];
  replayActions: ReplayAction[];
  endedNotified: boolean;
}

interface ReplaySession {
  client: ClientMeta;
  replayId: string;
  runner: ReplayRunner;
  syncer: EngineWireSyncer;
  totalTicks: number;
  viewSide: Side;
  speed: ReplaySpeed;
  paused: boolean;
  ended: boolean;
  forceKeyframe: boolean;
  lastKeyframeTick: number;
  lastNow: number;
  accumulatorMs: number;
}

export interface RoomManagerMetrics {
  activeRooms: number;
  activeReplays: number;
  botRooms: number;
  pvpRooms: number;
  onlinePlayers: number;
  waitingQuick: number;
  waitingPrivate: number;
  backpressureDroppedFrames: number;
  keyframesSent: number;
  deltasSent: number;
  replaysStored: number;
  schedulerTickMs: {
    avg: number;
    p95: number;
    p99: number;
    max: number;
  };
}

function generateSessionId(): string {
  return crypto.randomUUID();
}

function generateResumeToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function sanitizeSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeResumeToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  return trimmed;
}

function tokensMatch(expected: string | null, provided: string | null): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function pruneSlidingWindow(timestamps: number[], now: number, windowMs: number): void {
  const cutoff = now - windowMs;
  while (timestamps.length > 0 && timestamps[0] < cutoff) {
    timestamps.shift();
  }
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

const NOOP_LOGGER: StructuredLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {}
};

export class RoomManager {
  public readonly config: AppConfig;
  public readonly replayStore: ReplayStore;

  private logger: StructuredLogger;
  private clients = new Map<SocketLike, ClientMeta>();
  private rooms = new Map<string, GameRoom>();
  private replaySessions = new Map<SocketLike, ReplaySession>();
  private sessionToRoom = new Map<string, { roomId: string; side: Side }>();
  private waitingQuick: QuickQueueEntry[] = [];
  private waitingPrivate = new Map<string, PrivateWaitEntry>();
  private nextRoomNum = 1;

  // Persistent IP-level sliding windows (survive socket disconnect/reconnect)
  private ipMsgWindows = new Map<string, number[]>();
  private ipJoinFailWindows = new Map<string, number[]>();

  // Effective runtime parameters (config + optional programmatic overrides)
  private disconnectGraceMs: number;
  private maxActiveRooms: number;
  private msgRateLimit: number;
  private msgRateWindowMs: number;
  private joinFailLimit: number;
  private joinFailWindowMs: number;
  private backpressureDropBytes: number;
  private backpressureCloseBytes: number;

  // Single global scheduler + rolling telemetry
  private schedulerTimer?: ReturnType<typeof setInterval>;
  private lastMaintenanceAt = 0;
  private tickDurationSamples: number[] = [];
  private backpressureDroppedFrames = 0;
  private keyframesSent = 0;
  private deltasSent = 0;

  constructor(opts?: RoomManagerOptions) {
    this.config = validateConfig(opts?.config);
    this.logger = opts?.logger ?? NOOP_LOGGER;
    this.replayStore = opts?.replayStore ?? new ReplayStore(this.config.replay);

    this.disconnectGraceMs = opts?.disconnectGraceMs ?? this.config.rooms.disconnectGraceSec * 1000;
    this.maxActiveRooms = opts?.maxActiveRooms ?? this.config.rooms.maxRooms;
    this.msgRateLimit = opts?.msgRateLimit ?? this.config.rateLimit.msgMaxPerWindow;
    this.msgRateWindowMs = opts?.msgRateWindowMs ?? this.config.rateLimit.msgWindowMs;
    this.joinFailLimit = opts?.joinFailLimit ?? this.config.rateLimit.joinRoomMaxPerIp;
    this.joinFailWindowMs = opts?.joinFailWindowMs ?? this.config.rateLimit.joinRoomWindowMs;
    this.backpressureDropBytes = this.config.websocket.backpressureDropBytes;
    this.backpressureCloseBytes = this.config.websocket.backpressureCloseBytes;
  }

  public addClient(ws: SocketLike, clientIp = 'unknown'): void {
    this.clients.set(ws, {
      ws,
      clientIp,
      sessionId: generateSessionId(),
      resumeToken: generateResumeToken(),
      deck: validateDeck(),
      msgTimestamps: [],
      joinFailTimestamps: []
    });
  }

  public removeClient(ws: SocketLike): void {
    const meta = this.clients.get(ws);
    if (!meta) return;
    this.stopReplayForClient(ws);
    this.cleanupClientWaiting(meta);
    this.clients.delete(ws);

    if (meta.roomId && meta.side !== undefined) {
      this.handleUnexpectedDisconnect(meta);
    }
    this.stopSchedulerIfIdle();
  }

  public getStats(): { activeRooms: number; onlinePlayers: number } {
    return {
      activeRooms: this.rooms.size,
      onlinePlayers: this.clients.size
    };
  }

  public getMetrics(): RoomManagerMetrics {
    let botRooms = 0;
    let pvpRooms = 0;
    for (const r of this.rooms.values()) {
      if (r.mode === 'bot') botRooms++;
      else pvpRooms++;
    }

    let avg = 0;
    let p95 = 0;
    let p99 = 0;
    let max = 0;
    if (this.tickDurationSamples.length > 0) {
      const sorted = [...this.tickDurationSamples].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, v) => acc + v, 0);
      avg = round3(sum / sorted.length);
      p95 = round3(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]);
      p99 = round3(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]);
      max = round3(sorted[sorted.length - 1]);
    }

    return {
      activeRooms: this.rooms.size,
      activeReplays: this.replaySessions.size,
      botRooms,
      pvpRooms,
      onlinePlayers: this.clients.size,
      waitingQuick: this.waitingQuick.length,
      waitingPrivate: this.waitingPrivate.size,
      backpressureDroppedFrames: this.backpressureDroppedFrames,
      keyframesSent: this.keyframesSent,
      deltasSent: this.deltasSent,
      replaysStored: this.replayStore.size,
      schedulerTickMs: { avg, p95, p99, max }
    };
  }

  public _getRoomEngineForTest(sessionId: string): GameEngine | undefined {
    const binding = this.sessionToRoom.get(sessionId);
    if (!binding) return undefined;
    return this.rooms.get(binding.roomId)?.engine;
  }

  public _getRoomBotDifficultyForTest(sessionId: string): BotDifficulty | undefined {
    const binding = this.sessionToRoom.get(sessionId);
    if (!binding) return undefined;
    return this.rooms.get(binding.roomId)?.botDifficulty;
  }

  public notifyShutdownAndDispose(message = '服务器正在维护重启，请稍后重连'): void {
    for (const meta of this.clients.values()) {
      this.send(meta.ws, { type: 'ERROR', message });
      try {
        meta.ws.close?.(1001, 'server_shutdown');
      } catch {
        // ignore
      }
    }
    this.disposeAll();
  }

  public disposeAll(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = undefined;
    }
    for (const room of [...this.rooms.values()]) {
      this.destroyRoom(room);
    }
    this.replaySessions.clear();
    this.waitingQuick = [];
    this.waitingPrivate.clear();
    this.sessionToRoom.clear();
    this.clients.clear();
    this.ipMsgWindows.clear();
    this.ipJoinFailWindows.clear();
  }

  private getOrCreateIpWindow(map: Map<string, number[]>, ip: string): number[] {
    let arr = map.get(ip);
    if (!arr) {
      arr = [];
      map.set(ip, arr);
    }
    return arr;
  }

  public handleMessage(ws: SocketLike, raw: string): void {
    const meta = this.clients.get(ws);
    if (!meta) return;

    const now = performance.now();

    // 1. Per-socket sliding window rate limit
    pruneSlidingWindow(meta.msgTimestamps, now, this.msgRateWindowMs);
    if (meta.msgTimestamps.length >= this.msgRateLimit) {
      if (meta.msgTimestamps.length === this.msgRateLimit) {
        meta.msgTimestamps.push(now);
        this.logger.warn('rate_limit.socket', { ip: meta.clientIp, sessionId: meta.sessionId });
        this.send(ws, { type: 'ERROR', message: '请求过于频繁，请稍候再试' });
      }
      return;
    }
    meta.msgTimestamps.push(now);

    // 2. Per-IP sliding window rate limit (persists across reconnects)
    if (meta.clientIp !== 'unknown') {
      const ipWin = this.getOrCreateIpWindow(this.ipMsgWindows, meta.clientIp);
      pruneSlidingWindow(ipWin, now, this.config.rateLimit.ipMsgWindowMs);
      if (ipWin.length >= this.config.rateLimit.ipMsgMaxPerWindow) {
        if (ipWin.length === this.config.rateLimit.ipMsgMaxPerWindow) {
          ipWin.push(now);
          this.logger.warn('rate_limit.ip', { ip: meta.clientIp });
          this.send(ws, { type: 'ERROR', message: '请求过于频繁，请稍候再试' });
        }
        return;
      }
      ipWin.push(now);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.send(ws, { type: 'ERROR', message: '无效消息格式' });
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.send(ws, { type: 'ERROR', message: '无效消息格式' });
      return;
    }

    const msg = parsed as Record<string, unknown>;
    if (typeof msg.type !== 'string') {
      this.send(ws, { type: 'ERROR', message: '无效消息格式' });
      return;
    }

    switch (msg.type) {
      case 'HELLO': {
        this.handleHello(meta, msg.sessionId, msg.resumeToken);
        break;
      }
      case 'START_BOT': {
        this.stopReplayForClient(ws);
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        if (this.rooms.size >= this.maxActiveRooms) {
          this.send(ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
          return;
        }
        const difficulty: BotDifficulty =
          typeof msg.difficulty === 'string' && VALID_BOT_DIFFICULTIES.has(msg.difficulty as BotDifficulty)
            ? (msg.difficulty as BotDifficulty)
            : this.config.bot.defaultDifficulty;
        meta.deck = validateDeck(msg.deck);
        this.startBotRoom(meta, msg.infiniteElixir === true, difficulty);
        break;
      }
      case 'SET_INFINITE_ELIXIR': {
        if (typeof msg.enabled !== 'boolean') return;
        if (!meta.roomId || meta.side !== 0) return;
        const room = this.rooms.get(meta.roomId);
        if (!room || room.mode !== 'bot' || room.endedNotified) return;
        room.engine.setInfiniteElixir(0, msg.enabled);
        room.replayActions.push({
          tick: room.engine.tick,
          type: 'infinite_elixir',
          side: 0,
          enabled: msg.enabled
        });
        const frameJson = room.syncer.buildSingleKeyframePayload(0);
        if (!this.sendRaw(ws, frameJson, true)) {
          room.forceKeyframeSides.add(0);
        } else {
          this.keyframesSent++;
        }
        break;
      }
      case 'QUICK_MATCH': {
        this.stopReplayForClient(ws);
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        this.enqueueOrMatchQuick(meta, now);
        break;
      }
      case 'CREATE_ROOM': {
        this.stopReplayForClient(ws);
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        const code = this.allocateRoomCode();
        if (!code) {
          this.send(ws, { type: 'ERROR', message: '当前私有房间已满，请稍后重试' });
          return;
        }
        this.waitingPrivate.set(code, { host: meta, createdAt: now });
        this.ensureSchedulerRunning();
        this.send(ws, { type: 'ROOM_CREATED', roomCode: code });
        this.send(ws, { type: 'MATCH_WAITING', mode: 'room', roomCode: code });
        break;
      }
      case 'JOIN_ROOM': {
        if (this.isJoinRateLimited(meta, now)) {
          this.logger.warn('rate_limit.join_room', { ip: meta.clientIp, sessionId: meta.sessionId });
          this.send(ws, { type: 'ERROR', message: '尝试加入房间过于频繁，请稍候再试' });
          return;
        }

        const code = typeof msg.roomCode === 'string' ? msg.roomCode.trim() : '';
        if (!/^\d{4}$/.test(code)) {
          this.recordJoinFailure(meta, now);
          this.send(ws, { type: 'ERROR', message: '房间号格式无效（需为4位数字）' });
          return;
        }

        const entry = this.waitingPrivate.get(code);
        const host = entry?.host;
        if (host && host.ws.readyState !== 1) {
          this.waitingPrivate.delete(code);
        }
        if (!host || host.ws === ws || host.ws.readyState !== 1) {
          this.recordJoinFailure(meta, now);
          this.send(ws, { type: 'ERROR', message: `房间 ${code} 不存在或已失效` });
          return;
        }
        if (this.rooms.size >= this.maxActiveRooms) {
          this.send(ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
          return;
        }
        this.stopReplayForClient(ws);
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        this.waitingPrivate.delete(code);
        meta.deck = validateDeck(msg.deck);
        this.startPvpRoom(host, meta, code);
        break;
      }
      case 'CANCEL_MATCH': {
        this.cleanupClientWaiting(meta);
        this.stopSchedulerIfIdle();
        break;
      }
      case 'LEAVE_ROOM': {
        this.stopReplayForClient(ws);
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        this.stopSchedulerIfIdle();
        break;
      }
      case 'START_REPLAY': {
        this.handleStartReplay(meta, msg.replayId, msg.viewSide);
        break;
      }
      case 'REPLAY_CONTROL': {
        this.handleReplayControl(meta, msg.paused, msg.speed, msg.viewSide);
        break;
      }
      case 'STOP_REPLAY': {
        this.stopReplayForClient(ws);
        this.stopSchedulerIfIdle();
        break;
      }
      case 'PLAY_CARD': {
        if (!meta.roomId || meta.side === undefined) return;
        const room = this.rooms.get(meta.roomId);
        if (!room || room.endedNotified) return;

        const { slotIndex, x, y } = msg;
        if (
          typeof slotIndex !== 'number' ||
          typeof x !== 'number' ||
          typeof y !== 'number' ||
          !Number.isInteger(slotIndex) ||
          slotIndex < 0 ||
          slotIndex > 3 ||
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          x < 0 ||
          x > ARENA_WIDTH ||
          y < 0 ||
          y > ARENA_HEIGHT
        ) {
          this.send(ws, { type: 'PLAY_REJECTED', reason: '无效出牌参数' });
          return;
        }

        const res = room.engine.playCard(meta.side, slotIndex, x, y);
        if (!res.ok) {
          this.send(ws, { type: 'PLAY_REJECTED', reason: res.reason ?? '出牌失败' });
        } else {
          room.replayActions.push({
            tick: room.engine.tick,
            side: meta.side,
            slotIndex,
            x,
            y
          });
        }
        break;
      }
      default: {
        this.send(ws, { type: 'ERROR', message: '未知消息类型' });
        break;
      }
    }
  }

  private isJoinRateLimited(meta: ClientMeta, now: number): boolean {
    pruneSlidingWindow(meta.joinFailTimestamps, now, this.joinFailWindowMs);
    if (meta.joinFailTimestamps.length >= this.joinFailLimit) return true;

    if (meta.clientIp !== 'unknown') {
      const ipWin = this.getOrCreateIpWindow(this.ipJoinFailWindows, meta.clientIp);
      pruneSlidingWindow(ipWin, now, this.config.rateLimit.joinRoomWindowMs);
      if (ipWin.length >= this.config.rateLimit.joinRoomMaxPerIp) return true;
    }
    return false;
  }

  private recordJoinFailure(meta: ClientMeta, now: number): void {
    meta.joinFailTimestamps.push(now);
    if (meta.clientIp !== 'unknown') {
      const ipWin = this.getOrCreateIpWindow(this.ipJoinFailWindows, meta.clientIp);
      ipWin.push(now);
    }
  }

  private enqueueOrMatchQuick(meta: ClientMeta, now: number): void {
    // Prune closed sockets from FIFO queue
    this.waitingQuick = this.waitingQuick.filter(
      (entry) => entry.meta.ws.readyState === 1 && entry.meta.ws !== meta.ws
    );

    if (this.waitingQuick.length > 0) {
      if (this.rooms.size >= this.maxActiveRooms) {
        this.send(meta.ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
        return;
      }

      // FIFO preference: skip immediate rematch with last opponent if another waiter is available
      let pickIdx = 0;
      const inRematchCooldown =
        meta.lastOpponentSessionId !== undefined &&
        meta.lastMatchEndedAt !== undefined &&
        now - meta.lastMatchEndedAt < REMATCH_COOLDOWN_MS;

      if (inRematchCooldown && this.waitingQuick.length > 1) {
        const altIdx = this.waitingQuick.findIndex(
          (e) => e.meta.sessionId !== meta.lastOpponentSessionId
        );
        if (altIdx !== -1) {
          pickIdx = altIdx;
        }
      }

      const [matched] = this.waitingQuick.splice(pickIdx, 1);
      this.startPvpRoom(matched.meta, meta);
      return;
    }

    this.waitingQuick.push({ meta, enqueuedAt: now });
    this.ensureSchedulerRunning();
    this.send(meta.ws, { type: 'MATCH_WAITING', mode: 'quick' });
  }

  private findLiveClientBySessionId(sid: string, exclude: ClientMeta): ClientMeta | null {
    for (const c of this.clients.values()) {
      if (c !== exclude && c.sessionId === sid && c.ws.readyState === 1) {
        return c;
      }
    }
    return null;
  }

  private handleHello(meta: ClientMeta, rawSessionId: unknown, rawResumeToken: unknown): void {
    const requestedSid = sanitizeSessionId(rawSessionId);
    const providedToken = sanitizeResumeToken(rawResumeToken);
    let sid = requestedSid ?? meta.sessionId;

    const binding = this.sessionToRoom.get(sid);
    if (binding) {
      const room = this.rooms.get(binding.roomId);
      if (room && !room.endedNotified && room.sessionIds[binding.side] === sid) {
        const side = binding.side;
        const prevClient = room.clients[side];

        if (prevClient === meta) {
          this.send(meta.ws, {
            type: 'SESSION_READY',
            sessionId: sid,
            resumed: true,
            resumeToken: room.resumeTokens[side] ?? meta.resumeToken
          });
          return;
        }

        const expectedToken = room.resumeTokens[side];
        const prevIsLive = prevClient !== null && prevClient.ws.readyState === 1;

        if (prevIsLive && !tokensMatch(expectedToken, providedToken)) {
          if (meta.roomId) {
            this.send(meta.ws, { type: 'ERROR', message: '目标会话当前在线，无法接管' });
            return;
          }
          const freshSid = generateSessionId();
          meta.sessionId = freshSid;
          meta.resumeToken = generateResumeToken();
          this.send(meta.ws, {
            type: 'SESSION_READY',
            sessionId: freshSid,
            resumed: false,
            resumeToken: meta.resumeToken
          });
          return;
        }

        if (!prevIsLive && providedToken !== null && !tokensMatch(expectedToken, providedToken)) {
          if (meta.roomId) {
            this.send(meta.ws, { type: 'ERROR', message: '会话恢复凭证无效' });
            return;
          }
          const freshSid = generateSessionId();
          meta.sessionId = freshSid;
          meta.resumeToken = generateResumeToken();
          this.send(meta.ws, {
            type: 'SESSION_READY',
            sessionId: freshSid,
            resumed: false,
            resumeToken: meta.resumeToken
          });
          return;
        }

        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);

        const prevTimer = room.disconnectTimers[side];
        if (prevTimer) {
          clearTimeout(prevTimer);
          room.disconnectTimers[side] = null;
        }

        if (prevClient && prevClient !== meta) {
          prevClient.roomId = undefined;
          prevClient.side = undefined;
          try {
            prevClient.ws.close?.(4001, 'session_replaced');
          } catch {
            // ignore close error on stale socket
          }
        }

        this.stopReplayForClient(meta.ws);
        room.clients[side] = meta;
        meta.roomId = room.id;
        meta.side = side;
        meta.sessionId = sid;
        meta.resumeToken = expectedToken ?? meta.resumeToken;

        this.send(meta.ws, {
          type: 'SESSION_READY',
          sessionId: sid,
          resumed: true,
          resumeToken: meta.resumeToken
        });
        this.send(meta.ws, {
          type: 'MATCH_STARTED',
          mySide: side,
          mode: room.mode,
          roomCode: room.code,
          resumed: true
        });
        const resumeJson = room.syncer.buildSingleKeyframePayload(side);
        if (!this.sendRaw(meta.ws, resumeJson, true)) {
          room.forceKeyframeSides.add(side);
        } else {
          this.keyframesSent++;
        }

        if (room.mode === 'pvp') {
          const otherSide: Side = side === 0 ? 1 : 0;
          const other = room.clients[otherSide];
          if (other && other.ws.readyState === 1) {
            this.send(other.ws, { type: 'OPPONENT_STATUS', connected: true });
          }
        }
        return;
      }

      this.sessionToRoom.delete(sid);
    }

    if (meta.roomId) {
      this.cleanupClientWaiting(meta);
      this.leaveActiveRoom(meta, true);
    } else if (sid !== meta.sessionId) {
      this.cleanupClientWaiting(meta);
    }

    if (this.findLiveClientBySessionId(sid, meta) !== null) {
      sid = generateSessionId();
      meta.resumeToken = generateResumeToken();
    }

    meta.sessionId = sid;
    this.send(meta.ws, {
      type: 'SESSION_READY',
      sessionId: sid,
      resumed: false,
      resumeToken: meta.resumeToken
    });
  }

  private handleUnexpectedDisconnect(meta: ClientMeta): void {
    const roomId = meta.roomId;
    const side = meta.side;
    meta.roomId = undefined;
    meta.side = undefined;
    if (!roomId || side === undefined) return;

    const room = this.rooms.get(roomId);
    if (!room) return;

    if (room.endedNotified) {
      if (room.clients[side] === meta) {
        room.clients[side] = null;
      }
      if (!room.clients[0] && !room.clients[1]) {
        this.destroyRoom(room);
      }
      return;
    }

    if (room.clients[side] === meta) {
      room.clients[side] = null;
    }

    const prevTimer = room.disconnectTimers[side];
    if (prevTimer) {
      clearTimeout(prevTimer);
    }

    room.disconnectTimers[side] = setTimeout(() => {
      this.handleDisconnectTimeout(room.id, side);
    }, this.disconnectGraceMs);

    if (room.mode === 'pvp') {
      const otherSide: Side = side === 0 ? 1 : 0;
      const other = room.clients[otherSide];
      if (other && other.ws.readyState === 1) {
        this.send(other.ws, {
          type: 'OPPONENT_STATUS',
          connected: false,
          graceSeconds: Math.max(1, Math.round(this.disconnectGraceMs / 1000))
        });
      }
    }
  }

  private handleDisconnectTimeout(roomId: string, side: Side): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.disconnectTimers[side] = null;

    if (room.clients[side] !== null) return;

    const sid = room.sessionIds[side];
    if (sid) {
      this.sessionToRoom.delete(sid);
      room.sessionIds[side] = null;
      room.resumeTokens[side] = null;
    }

    if (room.mode === 'pvp' && !room.endedNotified) {
      const otherSide: Side = side === 0 ? 1 : 0;
      const other = room.clients[otherSide];
      const reason = '对手断线超时，你直接获胜！';
      room.endedNotified = true;
      this.recordRoomReplay(room, otherSide, reason);
      if (other && other.ws.readyState === 1) {
        this.send(other.ws, {
          type: 'MATCH_ENDED',
          winner: otherSide,
          crowns: room.engine.crowns,
          reason
        });
      }
      this.destroyRoom(room);
      this.stopSchedulerIfIdle();
      return;
    }

    if (
      room.mode === 'bot' ||
      (room.clients[0] === null &&
        room.clients[1] === null &&
        room.sessionIds[0] === null &&
        room.sessionIds[1] === null)
    ) {
      this.destroyRoom(room);
      this.stopSchedulerIfIdle();
    }
  }

  private pruneStaleWaitingPrivate(): void {
    for (const [code, entry] of this.waitingPrivate.entries()) {
      if (entry.host.ws.readyState !== 1) {
        this.waitingPrivate.delete(code);
      }
    }
  }

  private allocateRoomCode(): string | null {
    this.pruneStaleWaitingPrivate();
    if (this.waitingPrivate.size >= 9000) return null;

    for (let i = 0; i < 200; i++) {
      const code = String(crypto.randomInt(1000, 10000));
      if (!this.waitingPrivate.has(code)) return code;
    }
    const start = crypto.randomInt(1000, 10000);
    for (let offset = 0; offset < 9000; offset++) {
      const code = String(1000 + ((start - 1000 + offset) % 9000));
      if (!this.waitingPrivate.has(code)) return code;
    }
    return null;
  }

  private cleanupClientWaiting(meta: ClientMeta): void {
    if (this.waitingQuick.length > 0) {
      this.waitingQuick = this.waitingQuick.filter((entry) => entry.meta !== meta);
    }
    for (const [code, entry] of this.waitingPrivate.entries()) {
      if (entry.host === meta) {
        this.waitingPrivate.delete(code);
      }
    }
  }

  private clearRoomSessions(room: GameRoom): void {
    for (const side of [0, 1] as Side[]) {
      const t = room.disconnectTimers[side];
      if (t) {
        clearTimeout(t);
        room.disconnectTimers[side] = null;
      }
      const sid = room.sessionIds[side];
      if (sid) {
        this.sessionToRoom.delete(sid);
        room.sessionIds[side] = null;
      }
      room.resumeTokens[side] = null;
    }
  }

  private leaveActiveRoom(meta: ClientMeta, notifyOpponent: boolean): void {
    if (!meta.roomId) return;
    const room = this.rooms.get(meta.roomId);
    const oldSide = meta.side;
    meta.roomId = undefined;
    meta.side = undefined;
    if (!room) return;

    if (oldSide !== undefined) {
      const timer = room.disconnectTimers[oldSide];
      if (timer) {
        clearTimeout(timer);
        room.disconnectTimers[oldSide] = null;
      }
      const sid = room.sessionIds[oldSide];
      if (sid) {
        this.sessionToRoom.delete(sid);
        room.sessionIds[oldSide] = null;
      }
      room.resumeTokens[oldSide] = null;
      if (room.clients[oldSide] === meta) {
        room.clients[oldSide] = null;
      }
    }

    if (room.mode === 'pvp' && notifyOpponent && !room.endedNotified) {
      const otherSide: Side = oldSide === 0 ? 1 : 0;
      const other = room.clients[otherSide];
      const reason = '对手已离开对局，你直接获胜！';
      room.endedNotified = true;
      this.recordRoomReplay(room, otherSide, reason);
      if (other && other.ws.readyState === 1) {
        this.send(other.ws, {
          type: 'MATCH_ENDED',
          winner: otherSide,
          crowns: room.engine.crowns,
          reason
        });
      }
      this.destroyRoom(room);
      return;
    }

    const stillActive = room.clients.some((c) => c !== null) || room.sessionIds.some((s) => s !== null);
    if (!stillActive || room.mode === 'bot') {
      this.destroyRoom(room);
    }
  }

  private startBotRoom(
    player: ClientMeta,
    infiniteElixir = false,
    difficulty: BotDifficulty = this.config.bot.defaultDifficulty
  ): void {
    const id = `room_${this.nextRoomNum++}`;
    const botDeck = pickBotDeck();
    const infiniteElixirSides: Side[] = infiniteElixir ? [0] : [];
    const engine = new GameEngine(player.deck, botDeck, { infiniteElixirSides });
    const bot = new BotAI(1, difficulty, (engine.seed ^ 0x9e3779b9) >>> 0);
    const syncer = engine.createWireSyncer(this.config.protocol);
    const now = performance.now();

    const room: GameRoom = {
      id,
      mode: 'bot',
      botDifficulty: difficulty,
      engine,
      syncer,
      bot,
      clients: [player, null],
      sessionIds: [player.sessionId, null],
      resumeTokens: [player.resumeToken, null],
      disconnectTimers: [null, null],
      forceKeyframeSides: new Set<Side>(),
      lastNow: now,
      accumulatorMs: 0,
      startedAtIso: new Date().toISOString(),
      initialInfiniteElixirSides: infiniteElixirSides,
      replayActions: [],
      endedNotified: false
    };
    player.roomId = id;
    player.side = 0;
    this.rooms.set(id, room);
    this.sessionToRoom.set(player.sessionId, { roomId: id, side: 0 });

    this.logger.info('room.started', {
      roomId: id,
      mode: 'bot',
      difficulty,
      seed: engine.seed
    });

    this.send(player.ws, { type: 'MATCH_STARTED', mySide: 0, mode: 'bot' });
    const initialFrames = syncer.buildTickPayloads([0], { forceKeyframe: true });
    for (const f of initialFrames) {
      if (this.sendRaw(player.ws, f.json, f.isKeyframe)) {
        this.keyframesSent++;
      } else {
        room.forceKeyframeSides.add(0);
      }
    }
    this.ensureSchedulerRunning();
  }

  private startPvpRoom(p0: ClientMeta, p1: ClientMeta, code?: string): void {
    if (p0.sessionId === p1.sessionId) {
      p1.sessionId = generateSessionId();
      p1.resumeToken = generateResumeToken();
      this.send(p1.ws, {
        type: 'SESSION_READY',
        sessionId: p1.sessionId,
        resumed: false,
        resumeToken: p1.resumeToken
      });
    }

    const id = `room_${this.nextRoomNum++}`;
    const engine = new GameEngine(p0.deck, p1.deck);
    const syncer = engine.createWireSyncer(this.config.protocol);
    const now = performance.now();

    const room: GameRoom = {
      id,
      code,
      mode: 'pvp',
      engine,
      syncer,
      clients: [p0, p1],
      sessionIds: [p0.sessionId, p1.sessionId],
      resumeTokens: [p0.resumeToken, p1.resumeToken],
      disconnectTimers: [null, null],
      forceKeyframeSides: new Set<Side>(),
      lastNow: now,
      accumulatorMs: 0,
      startedAtIso: new Date().toISOString(),
      initialInfiniteElixirSides: [],
      replayActions: [],
      endedNotified: false
    };
    p0.roomId = id;
    p0.side = 0;
    p1.roomId = id;
    p1.side = 1;
    p0.lastOpponentSessionId = p1.sessionId;
    p1.lastOpponentSessionId = p0.sessionId;
    this.rooms.set(id, room);
    this.sessionToRoom.set(p0.sessionId, { roomId: id, side: 0 });
    this.sessionToRoom.set(p1.sessionId, { roomId: id, side: 1 });

    this.logger.info('room.started', {
      roomId: id,
      mode: 'pvp',
      privateCode: Boolean(code),
      seed: engine.seed
    });

    this.send(p0.ws, { type: 'MATCH_STARTED', mySide: 0, mode: 'pvp', roomCode: code });
    this.send(p1.ws, { type: 'MATCH_STARTED', mySide: 1, mode: 'pvp', roomCode: code });
    const initialFrames = syncer.buildTickPayloads([0, 1], { forceKeyframe: true });
    for (const f of initialFrames) {
      const targetClient = room.clients[f.side];
      if (!targetClient) continue;
      if (this.sendRaw(targetClient.ws, f.json, f.isKeyframe)) {
        this.keyframesSent++;
      } else {
        room.forceKeyframeSides.add(f.side);
      }
    }
    this.ensureSchedulerRunning();
  }

  private stopReplayForClient(ws: SocketLike): void {
    this.replaySessions.delete(ws);
  }

  private sendReplayState(session: ReplaySession): void {
    this.send(session.client.ws, {
      type: 'REPLAY_STATE',
      replayId: session.replayId,
      tick: session.runner.engine.tick,
      totalTicks: session.totalTicks,
      speed: session.speed,
      paused: session.paused,
      viewSide: session.viewSide,
      ended: session.ended
    });
  }

  private handleStartReplay(meta: ClientMeta, rawReplayId: unknown, rawViewSide: unknown): void {
    if (meta.roomId) {
      this.send(meta.ws, { type: 'ERROR', message: '对局进行中无法观看回放，请先离开当前对局' });
      return;
    }
    const replayId = typeof rawReplayId === 'string' ? rawReplayId.trim() : '';
    if (!replayId) {
      this.send(meta.ws, { type: 'ERROR', message: '战报编号无效' });
      return;
    }
    if (rawViewSide !== undefined && rawViewSide !== 0 && rawViewSide !== 1) {
      this.send(meta.ws, { type: 'ERROR', message: '回放视角参数无效' });
      return;
    }
    const viewSide: Side = rawViewSide === 1 ? 1 : 0;

    const replay = this.replayStore.get(replayId);
    if (!replay) {
      this.send(meta.ws, { type: 'ERROR', message: `战报 ${replayId} 不存在或已过期` });
      return;
    }

    this.cleanupClientWaiting(meta);
    this.stopReplayForClient(meta.ws);

    const runner = new ReplayRunner(replay);
    const syncer = runner.engine.createWireSyncer(this.config.protocol);
    const session: ReplaySession = {
      client: meta,
      replayId: replay.id,
      runner,
      syncer,
      totalTicks: replay.durationTicks,
      viewSide,
      speed: 1,
      paused: false,
      ended: runner.isEnded,
      forceKeyframe: false,
      lastKeyframeTick: 0,
      lastNow: performance.now(),
      accumulatorMs: 0
    };
    this.replaySessions.set(meta.ws, session);

    this.logger.info('replay.started', {
      replayId: replay.id,
      sessionId: meta.sessionId,
      viewSide,
      totalTicks: replay.durationTicks
    });

    this.sendReplayState(session);
    const initialFrames = syncer.buildTickPayloads([viewSide], { forceKeyframe: true });
    for (const f of initialFrames) {
      if (this.sendRaw(meta.ws, f.json, f.isKeyframe)) {
        this.keyframesSent++;
      } else {
        session.forceKeyframe = true;
      }
    }
    this.ensureSchedulerRunning();
  }

  private handleReplayControl(
    meta: ClientMeta,
    rawPaused: unknown,
    rawSpeed: unknown,
    rawViewSide: unknown
  ): void {
    const session = this.replaySessions.get(meta.ws);
    if (!session) {
      this.send(meta.ws, { type: 'ERROR', message: '当前没有正在播放的回放' });
      return;
    }

    if (rawPaused !== undefined) {
      if (typeof rawPaused !== 'boolean') {
        this.send(meta.ws, { type: 'ERROR', message: '回放暂停参数无效' });
        return;
      }
      if (session.paused && !rawPaused) {
        session.lastNow = performance.now();
        session.accumulatorMs = 0;
      }
      session.paused = rawPaused;
    }

    if (rawSpeed !== undefined) {
      if (rawSpeed !== 1 && rawSpeed !== 2 && rawSpeed !== 4) {
        this.send(meta.ws, { type: 'ERROR', message: '回放倍速仅支持 1/2/4 倍' });
        return;
      }
      session.speed = rawSpeed;
    }

    let viewSideChanged = false;
    if (rawViewSide !== undefined) {
      if (rawViewSide !== 0 && rawViewSide !== 1) {
        this.send(meta.ws, { type: 'ERROR', message: '回放视角参数无效' });
        return;
      }
      if (rawViewSide !== session.viewSide) {
        session.viewSide = rawViewSide;
        viewSideChanged = true;
      }
    }

    this.sendReplayState(session);

    if (viewSideChanged) {
      const kfJson = session.syncer.buildSingleKeyframePayload(session.viewSide);
      if (this.sendRaw(meta.ws, kfJson, true)) {
        session.forceKeyframe = false;
        session.lastKeyframeTick = session.runner.engine.tick;
        this.keyframesSent++;
      } else {
        session.forceKeyframe = true;
      }
    }
  }

  private tickReplaySession(session: ReplaySession, now: number, stepMs: number): void {
    if (session.client.ws.readyState !== 1) {
      this.replaySessions.delete(session.client.ws);
      return;
    }
    if (session.paused || session.ended) {
      session.lastNow = now;
      session.accumulatorMs = 0;
      return;
    }

    const deltaMs = Math.min(250, Math.max(0, now - session.lastNow));
    session.lastNow = now;
    session.accumulatorMs += deltaMs * session.speed;

    let stepped = false;
    let stepsThisWake = 0;
    const maxSteps = Math.max(this.config.rooms.maxCatchUpSteps, session.speed * 4);

    while (session.accumulatorMs >= stepMs && stepsThisWake < maxSteps) {
      session.accumulatorMs -= stepMs;
      stepsThisWake++;
      if (session.runner.stepOneTick()) {
        stepped = true;
      }
      if (session.runner.isEnded) {
        break;
      }
    }

    if (!stepped && !session.runner.isEnded) {
      return;
    }

    const justEnded = session.runner.isEnded && !session.ended;
    if (justEnded) {
      session.ended = true;
    }

    const currentTick = session.runner.engine.tick;
    const interval = Math.max(1, this.config.protocol.keyframeIntervalTicks);
    const crossedKeyframe =
      Math.floor(currentTick / interval) > Math.floor(session.lastKeyframeTick / interval);
    const forceKeyframe = session.forceKeyframe || justEnded || crossedKeyframe;

    const frames = session.syncer.buildTickPayloads([session.viewSide], { forceKeyframe });
    let sentKeyframe = false;
    for (const f of frames) {
      if (this.sendRaw(session.client.ws, f.json, f.isKeyframe)) {
        session.forceKeyframe = false;
        if (f.isKeyframe) {
          sentKeyframe = true;
          session.lastKeyframeTick = currentTick;
          this.keyframesSent++;
        } else {
          this.deltasSent++;
        }
      } else {
        session.forceKeyframe = true;
      }
    }

    if (justEnded || sentKeyframe) {
      this.sendReplayState(session);
    }
  }

  private ensureSchedulerRunning(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      this.runSchedulerPass();
    }, this.config.rooms.schedulerIntervalMs);
  }

  private stopSchedulerIfIdle(): void {
    if (
      this.schedulerTimer &&
      this.rooms.size === 0 &&
      this.replaySessions.size === 0 &&
      this.waitingQuick.length === 0 &&
      this.waitingPrivate.size === 0
    ) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = undefined;
    }
  }

  private runSchedulerPass(): void {
    const passStart = performance.now();
    const stepMs = 1000 / TICK_HZ;
    const maxSteps = this.config.rooms.maxCatchUpSteps;
    const maxDeltaMs = Math.max(stepMs * maxSteps + 50, 250);

    for (const room of [...this.rooms.values()]) {
      this.tickRoom(room, passStart, stepMs, maxSteps, maxDeltaMs);
    }

    for (const session of [...this.replaySessions.values()]) {
      this.tickReplaySession(session, passStart, stepMs);
    }

    // Periodic queue timeout & IP-window maintenance (~every 500ms)
    if (passStart - this.lastMaintenanceAt >= 500) {
      this.lastMaintenanceAt = passStart;
      this.runMaintenance(passStart);
    }

    const passElapsedMs = performance.now() - passStart;
    this.tickDurationSamples.push(passElapsedMs);
    if (this.tickDurationSamples.length > 200) {
      this.tickDurationSamples.shift();
    }

    this.stopSchedulerIfIdle();
  }

  private runMaintenance(now: number): void {
    // 1. Expire timed-out quick match waiters
    const quickTimeoutMs = this.config.rooms.quickMatchTimeoutSec * 1000;
    if (this.waitingQuick.length > 0) {
      const kept: QuickQueueEntry[] = [];
      for (const entry of this.waitingQuick) {
        if (entry.meta.ws.readyState !== 1) continue;
        if (now - entry.enqueuedAt >= quickTimeoutMs) {
          this.send(entry.meta.ws, {
            type: 'ERROR',
            message: '快速匹配超时，请重试或选择人机对战'
          });
          continue;
        }
        kept.push(entry);
      }
      this.waitingQuick = kept;
    }

    // 2. Expire idle private waiting rooms
    const privateIdleMs = this.config.rooms.privateRoomIdleTimeoutSec * 1000;
    for (const [code, entry] of this.waitingPrivate.entries()) {
      if (entry.host.ws.readyState !== 1) {
        this.waitingPrivate.delete(code);
        continue;
      }
      if (now - entry.createdAt >= privateIdleMs) {
        this.waitingPrivate.delete(code);
        this.send(entry.host.ws, {
          type: 'ERROR',
          message: `私有房间 ${code} 空闲超时已自动关闭`
        });
      }
    }

    // 3. Prune stale IP rate-limit maps so memory stays bounded
    for (const [ip, win] of this.ipMsgWindows.entries()) {
      pruneSlidingWindow(win, now, this.config.rateLimit.ipMsgWindowMs);
      if (win.length === 0) this.ipMsgWindows.delete(ip);
    }
    for (const [ip, win] of this.ipJoinFailWindows.entries()) {
      pruneSlidingWindow(win, now, this.config.rateLimit.joinRoomWindowMs);
      if (win.length === 0) this.ipJoinFailWindows.delete(ip);
    }
  }

  private tickRoom(
    room: GameRoom,
    now: number,
    stepMs: number,
    maxSteps: number,
    maxDeltaMs: number
  ): void {
    // Pause solo Bot match while player is temporarily disconnected during grace period
    if (room.mode === 'bot' && !room.clients[0]) {
      room.lastNow = now;
      room.accumulatorMs = 0;
      return;
    }

    const deltaMs = Math.min(maxDeltaMs, Math.max(0, now - room.lastNow));
    room.lastNow = now;
    room.accumulatorMs += deltaMs;

    let stepped = false;
    let stepsThisWake = 0;

    while (room.accumulatorMs >= stepMs && stepsThisWake < maxSteps) {
      room.accumulatorMs -= stepMs;
      stepsThisWake++;
      stepped = true;

      if (room.engine.phase !== 'ended') {
        room.bot?.update(room.engine, TICK_DT);
        room.engine.step(TICK_DT);
      }
      if (room.engine.phase === 'ended') {
        break;
      }
    }

    if (!stepped && room.engine.phase !== 'ended') {
      return;
    }

    const activeSides: Side[] = [];
    for (const side of [0, 1] as Side[]) {
      const client = room.clients[side];
      if (client && client.ws.readyState === 1) {
        activeSides.push(side);
      }
    }

    if (activeSides.length > 0) {
      const frames = room.syncer.buildTickPayloads(activeSides, {
        forceKeyframe: room.engine.phase === 'ended',
        forceKeyframeSides: room.forceKeyframeSides.size > 0 ? room.forceKeyframeSides : undefined
      });
      for (const f of frames) {
        const client = room.clients[f.side];
        if (!client) continue;
        const sent = this.sendRaw(client.ws, f.json, f.isKeyframe);
        if (sent) {
          room.forceKeyframeSides.delete(f.side);
          if (f.isKeyframe) this.keyframesSent++;
          else this.deltasSent++;
        } else {
          // Dropped under backpressure -> self-heal with full keyframe on next tick
          room.forceKeyframeSides.add(f.side);
        }
      }
    }

    if (room.engine.phase === 'ended' && !room.endedNotified) {
      room.endedNotified = true;
      const winner = room.engine.winner ?? 'draw';
      const reason = room.engine.winReason;
      this.recordRoomReplay(room, winner, reason);

      for (const side of [0, 1] as Side[]) {
        const client = room.clients[side];
        if (client && client.ws.readyState === 1) {
          this.send(client.ws, {
            type: 'MATCH_ENDED',
            winner,
            crowns: room.engine.crowns,
            reason
          });
        }
      }
      this.destroyRoom(room);
    }
  }

  private recordRoomReplay(room: GameRoom, winner: Side | 'draw', winReason: string): void {
    const replay: MatchReplay = {
      replayVersion: 1,
      id: `${room.id}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      seed: room.engine.seed,
      mode: room.mode,
      botDifficulty: room.botDifficulty,
      infiniteElixirSides:
        room.initialInfiniteElixirSides.length > 0
          ? [...room.initialInfiniteElixirSides]
          : undefined,
      startedAt: room.startedAtIso,
      endedAt: new Date().toISOString(),
      durationTicks: room.engine.tick,
      winner,
      winReason,
      crowns: [room.engine.crowns[0], room.engine.crowns[1]],
      deck0: [...room.engine.initialDeck0],
      deck1: [...room.engine.initialDeck1],
      actions: room.replayActions
    };
    this.replayStore.save(replay);
    this.logger.info('room.ended', {
      roomId: room.id,
      mode: room.mode,
      winner,
      crowns: replay.crowns,
      durationTicks: replay.durationTicks,
      replayId: replay.id
    });
  }

  private destroyRoom(room: GameRoom): void {
    const endedAt = performance.now();
    this.clearRoomSessions(room);
    for (const side of [0, 1] as Side[]) {
      const client = room.clients[side];
      if (client) {
        client.roomId = undefined;
        client.side = undefined;
        client.lastMatchEndedAt = endedAt;
        room.clients[side] = null;
      }
    }
    this.rooms.delete(room.id);
  }

  private sendRaw(ws: SocketLike, payload: string, isKeyframe: boolean): boolean {
    if (ws.readyState !== 1) return false;
    if (typeof ws.bufferedAmount === 'number') {
      if (ws.bufferedAmount > this.backpressureCloseBytes) {
        try {
          ws.close?.(1008, 'backpressure_overflow');
        } catch {
          // ignore
        }
        return false;
      }
      if (ws.bufferedAmount > this.backpressureDropBytes) {
        this.backpressureDroppedFrames++;
        return false;
      }
    }
    try {
      ws.send(payload);
      return true;
    } catch {
      if (!isKeyframe) {
        this.backpressureDroppedFrames++;
      }
      return false;
    }
  }

  private send(ws: SocketLike, msg: ServerMessage): void {
    if (ws.readyState !== 1) return;
    if (typeof ws.bufferedAmount === 'number') {
      if (ws.bufferedAmount > this.backpressureCloseBytes) {
        try {
          ws.close?.(1008, 'backpressure_overflow');
        } catch {
          // ignore
        }
        return;
      }
      if (
        (msg.type === 'STATE_SNAPSHOT' || msg.type === 'STATE_DELTA') &&
        ws.bufferedAmount > this.backpressureDropBytes
      ) {
        this.backpressureDroppedFrames++;
        return;
      }
    }
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Never let a broken client socket crash the authoritative tick loop
    }
  }
}
