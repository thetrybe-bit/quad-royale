import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { pickBotDeck, validateDeck } from '../shared/cards.js';
import { ARENA_HEIGHT, ARENA_WIDTH, TICK_DT, TICK_HZ } from '../shared/constants.js';
import type { CardId, ServerMessage, Side } from '../shared/types.js';
import { BotAI } from './botAI.js';
import { GameEngine } from './gameEngine.js';

export const DEFAULT_DISCONNECT_GRACE_MS = 18_000;
export const MAX_WS_BUFFERED_BYTES = 256 * 1024;
export const MAX_WS_HARD_BUFFERED_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_ACTIVE_ROOMS = 200;
export const DEFAULT_MSG_RATE_LIMIT = 60;
export const DEFAULT_MSG_RATE_WINDOW_MS = 2_000;
export const DEFAULT_JOIN_FAIL_LIMIT = 8;
export const DEFAULT_JOIN_FAIL_WINDOW_MS = 15_000;

export interface SocketLike {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(data: string): void;
  close?(code?: number, reason?: string): void;
}

export interface RoomManagerOptions {
  disconnectGraceMs?: number;
  maxActiveRooms?: number;
  msgRateLimit?: number;
  msgRateWindowMs?: number;
  joinFailLimit?: number;
  joinFailWindowMs?: number;
}

interface ClientMeta {
  ws: SocketLike;
  sessionId: string;
  resumeToken: string;
  roomId?: string;
  side?: Side;
  deck: CardId[];
  msgTimestamps: number[];
  joinFailTimestamps: number[];
}

interface GameRoom {
  id: string;
  code?: string;
  mode: 'bot' | 'pvp';
  engine: GameEngine;
  bot?: BotAI;
  clients: [ClientMeta | null, ClientMeta | null];
  sessionIds: [string | null, string | null];
  resumeTokens: [string | null, string | null];
  disconnectTimers: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null];
  timer?: ReturnType<typeof setInterval>;
  endedNotified: boolean;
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

export class RoomManager {
  private clients = new Map<SocketLike, ClientMeta>();
  private rooms = new Map<string, GameRoom>();
  private sessionToRoom = new Map<string, { roomId: string; side: Side }>();
  private waitingQuick: ClientMeta | null = null;
  private waitingPrivate = new Map<string, ClientMeta>();
  private nextRoomNum = 1;
  private disconnectGraceMs: number;
  private maxActiveRooms: number;
  private msgRateLimit: number;
  private msgRateWindowMs: number;
  private joinFailLimit: number;
  private joinFailWindowMs: number;

  constructor(opts?: RoomManagerOptions) {
    this.disconnectGraceMs = opts?.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
    this.maxActiveRooms = opts?.maxActiveRooms ?? DEFAULT_MAX_ACTIVE_ROOMS;
    this.msgRateLimit = opts?.msgRateLimit ?? DEFAULT_MSG_RATE_LIMIT;
    this.msgRateWindowMs = opts?.msgRateWindowMs ?? DEFAULT_MSG_RATE_WINDOW_MS;
    this.joinFailLimit = opts?.joinFailLimit ?? DEFAULT_JOIN_FAIL_LIMIT;
    this.joinFailWindowMs = opts?.joinFailWindowMs ?? DEFAULT_JOIN_FAIL_WINDOW_MS;
  }

  public addClient(ws: SocketLike): void {
    this.clients.set(ws, {
      ws,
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
    this.cleanupClientWaiting(meta);
    this.clients.delete(ws);

    if (meta.roomId && meta.side !== undefined) {
      this.handleUnexpectedDisconnect(meta);
    }
  }

  public getStats(): { activeRooms: number; onlinePlayers: number } {
    return {
      activeRooms: this.rooms.size,
      onlinePlayers: this.clients.size
    };
  }

  public _getRoomEngineForTest(sessionId: string): GameEngine | undefined {
    const binding = this.sessionToRoom.get(sessionId);
    if (!binding) return undefined;
    return this.rooms.get(binding.roomId)?.engine;
  }

  public disposeAll(): void {
    for (const room of [...this.rooms.values()]) {
      this.destroyRoom(room);
    }
    this.waitingQuick = null;
    this.waitingPrivate.clear();
    this.sessionToRoom.clear();
    this.clients.clear();
  }

  public handleMessage(ws: SocketLike, raw: string): void {
    const meta = this.clients.get(ws);
    if (!meta) return;

    const now = performance.now();
    pruneSlidingWindow(meta.msgTimestamps, now, this.msgRateWindowMs);
    if (meta.msgTimestamps.length >= this.msgRateLimit) {
      if (meta.msgTimestamps.length === this.msgRateLimit) {
        meta.msgTimestamps.push(now);
        this.send(ws, { type: 'ERROR', message: '请求过于频繁，请稍候再试' });
      }
      return;
    }
    meta.msgTimestamps.push(now);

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
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        if (this.rooms.size >= this.maxActiveRooms) {
          this.send(ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
          return;
        }
        meta.deck = validateDeck(msg.deck);
        this.startBotRoom(meta, msg.infiniteElixir === true);
        break;
      }
      case 'SET_INFINITE_ELIXIR': {
        if (typeof msg.enabled !== 'boolean') return;
        if (!meta.roomId || meta.side !== 0) return;
        const room = this.rooms.get(meta.roomId);
        if (!room || room.mode !== 'bot' || room.endedNotified) return;
        room.engine.setInfiniteElixir(0, msg.enabled);
        this.send(ws, { type: 'STATE_SNAPSHOT', snapshot: room.engine.getSnapshot(0) });
        break;
      }
      case 'QUICK_MATCH': {
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        if (this.waitingQuick && this.waitingQuick.ws.readyState !== 1) {
          this.waitingQuick = null;
        }
        if (this.waitingQuick && this.waitingQuick.ws !== ws && this.waitingQuick.ws.readyState === 1) {
          if (this.rooms.size >= this.maxActiveRooms) {
            this.send(ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
            return;
          }
          const opponent = this.waitingQuick;
          this.waitingQuick = null;
          this.startPvpRoom(opponent, meta);
        } else {
          this.waitingQuick = meta;
          this.send(ws, { type: 'MATCH_WAITING', mode: 'quick' });
        }
        break;
      }
      case 'CREATE_ROOM': {
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        const code = this.allocateRoomCode();
        if (!code) {
          this.send(ws, { type: 'ERROR', message: '当前私有房间已满，请稍后重试' });
          return;
        }
        this.waitingPrivate.set(code, meta);
        this.send(ws, { type: 'ROOM_CREATED', roomCode: code });
        this.send(ws, { type: 'MATCH_WAITING', mode: 'room', roomCode: code });
        break;
      }
      case 'JOIN_ROOM': {
        pruneSlidingWindow(meta.joinFailTimestamps, now, this.joinFailWindowMs);
        if (meta.joinFailTimestamps.length >= this.joinFailLimit) {
          this.send(ws, { type: 'ERROR', message: '尝试加入房间过于频繁，请稍候再试' });
          return;
        }

        const code = typeof msg.roomCode === 'string' ? msg.roomCode.trim() : '';
        if (!/^\d{4}$/.test(code)) {
          meta.joinFailTimestamps.push(now);
          this.send(ws, { type: 'ERROR', message: '房间号格式无效（需为4位数字）' });
          return;
        }

        const host = this.waitingPrivate.get(code);
        if (host && host.ws.readyState !== 1) {
          this.waitingPrivate.delete(code);
        }
        if (!host || host.ws === ws || host.ws.readyState !== 1) {
          meta.joinFailTimestamps.push(now);
          this.send(ws, { type: 'ERROR', message: `房间 ${code} 不存在或已失效` });
          return;
        }
        if (this.rooms.size >= this.maxActiveRooms) {
          this.send(ws, { type: 'ERROR', message: '当前对局房间已满，请稍后重试' });
          return;
        }
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        this.waitingPrivate.delete(code);
        meta.deck = validateDeck(msg.deck);
        this.startPvpRoom(host, meta, code);
        break;
      }
      case 'CANCEL_MATCH': {
        this.cleanupClientWaiting(meta);
        break;
      }
      case 'LEAVE_ROOM': {
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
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
        }
        break;
      }
      default: {
        this.send(ws, { type: 'ERROR', message: '未知消息类型' });
        break;
      }
    }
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

        // Already bound to this exact seat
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

        // Block unauthenticated takeover of an active live player connection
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

        // If caller supplied a resumeToken during grace period, it must match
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

        // Clean up any existing waiting queue / active room on THIS socket before resuming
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
        this.send(meta.ws, {
          type: 'STATE_SNAPSHOT',
          snapshot: room.engine.getSnapshot(side)
        });

        if (room.mode === 'pvp') {
          const otherSide: Side = side === 0 ? 1 : 0;
          const other = room.clients[otherSide];
          if (other && other.ws.readyState === 1) {
            this.send(other.ws, { type: 'OPPONENT_STATUS', connected: true });
          }
        }
        return;
      }

      // Clean stale session binding
      this.sessionToRoom.delete(sid);
    }

    // Switching sessions while already in another room or waiting queue: clean up old bindings first
    if (meta.roomId) {
      this.cleanupClientWaiting(meta);
      this.leaveActiveRoom(meta, true);
    } else if (sid !== meta.sessionId) {
      this.cleanupClientWaiting(meta);
    }

    // Prevent two live connections (e.g. dual browser tabs sharing storage) from colliding on sessionId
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

    // Player already reconnected before timeout fired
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
      room.endedNotified = true;
      if (other && other.ws.readyState === 1) {
        this.send(other.ws, {
          type: 'MATCH_ENDED',
          winner: otherSide,
          crowns: room.engine.crowns,
          reason: '对手断线超时，你直接获胜！'
        });
      }
      this.destroyRoom(room);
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
    }
  }

  private pruneStaleWaitingPrivate(): void {
    for (const [code, host] of this.waitingPrivate.entries()) {
      if (host.ws.readyState !== 1) {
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
    if (this.waitingQuick === meta) {
      this.waitingQuick = null;
    }
    for (const [code, host] of this.waitingPrivate.entries()) {
      if (host === meta) {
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
      room.endedNotified = true;
      if (other && other.ws.readyState === 1) {
        this.send(other.ws, {
          type: 'MATCH_ENDED',
          winner: otherSide,
          crowns: room.engine.crowns,
          reason: '对手已离开对局，你直接获胜！'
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

  private startBotRoom(player: ClientMeta, infiniteElixir = false): void {
    const id = `room_${this.nextRoomNum++}`;
    const botDeck = pickBotDeck();
    const engine = new GameEngine(player.deck, botDeck, {
      infiniteElixirSides: infiniteElixir ? [0] : []
    });
    const bot = new BotAI(1);
    const room: GameRoom = {
      id,
      mode: 'bot',
      engine,
      bot,
      clients: [player, null],
      sessionIds: [player.sessionId, null],
      resumeTokens: [player.resumeToken, null],
      disconnectTimers: [null, null],
      endedNotified: false
    };
    player.roomId = id;
    player.side = 0;
    this.rooms.set(id, room);
    this.sessionToRoom.set(player.sessionId, { roomId: id, side: 0 });

    this.send(player.ws, { type: 'MATCH_STARTED', mySide: 0, mode: 'bot' });
    this.send(player.ws, { type: 'STATE_SNAPSHOT', snapshot: engine.getSnapshot(0) });
    this.startRoomLoop(room);
  }

  private startPvpRoom(p0: ClientMeta, p1: ClientMeta, code?: string): void {
    // Defense-in-depth: guarantee both seats always have distinct sessionIds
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
    const room: GameRoom = {
      id,
      code,
      mode: 'pvp',
      engine,
      clients: [p0, p1],
      sessionIds: [p0.sessionId, p1.sessionId],
      resumeTokens: [p0.resumeToken, p1.resumeToken],
      disconnectTimers: [null, null],
      endedNotified: false
    };
    p0.roomId = id;
    p0.side = 0;
    p1.roomId = id;
    p1.side = 1;
    this.rooms.set(id, room);
    this.sessionToRoom.set(p0.sessionId, { roomId: id, side: 0 });
    this.sessionToRoom.set(p1.sessionId, { roomId: id, side: 1 });

    this.send(p0.ws, { type: 'MATCH_STARTED', mySide: 0, mode: 'pvp', roomCode: code });
    this.send(p1.ws, { type: 'MATCH_STARTED', mySide: 1, mode: 'pvp', roomCode: code });
    this.send(p0.ws, { type: 'STATE_SNAPSHOT', snapshot: engine.getSnapshot(0) });
    this.send(p1.ws, { type: 'STATE_SNAPSHOT', snapshot: engine.getSnapshot(1) });
    this.startRoomLoop(room);
  }

  private startRoomLoop(room: GameRoom): void {
    const stepMs = 1000 / TICK_HZ;
    let lastNow = performance.now();
    let accumulatorMs = 0;

    // 16ms wakeups + fixed-step accumulator eliminate Windows 15.6ms timer drift (16Hz -> exact 20.0Hz)
    room.timer = setInterval(() => {
      // Pause solo Bot match while player is temporarily disconnected during grace period
      if (room.mode === 'bot' && !room.clients[0]) {
        lastNow = performance.now();
        accumulatorMs = 0;
        return;
      }

      const now = performance.now();
      const deltaMs = Math.min(250, Math.max(0, now - lastNow));
      lastNow = now;
      accumulatorMs += deltaMs;

      let stepped = false;
      let stepsThisWake = 0;
      const maxStepsPerWake = 4;

      while (accumulatorMs >= stepMs && stepsThisWake < maxStepsPerWake) {
        accumulatorMs -= stepMs;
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

      for (const side of [0, 1] as Side[]) {
        const client = room.clients[side];
        if (!client || client.ws.readyState !== 1) continue;
        this.send(client.ws, {
          type: 'STATE_SNAPSHOT',
          snapshot: room.engine.getSnapshot(side)
        });
      }

      if (room.engine.phase === 'ended' && !room.endedNotified) {
        room.endedNotified = true;
        for (const side of [0, 1] as Side[]) {
          const client = room.clients[side];
          if (client && client.ws.readyState === 1) {
            this.send(client.ws, {
              type: 'MATCH_ENDED',
              winner: room.engine.winner ?? 'draw',
              crowns: room.engine.crowns,
              reason: room.engine.winReason
            });
          }
        }
        // Destroy immediately after sending final snapshot + MATCH_ENDED to prevent room leaks
        this.destroyRoom(room);
      }
    }, 16);
  }

  private destroyRoom(room: GameRoom): void {
    if (room.timer) {
      clearInterval(room.timer);
      room.timer = undefined;
    }
    this.clearRoomSessions(room);
    for (const side of [0, 1] as Side[]) {
      const client = room.clients[side];
      if (client) {
        client.roomId = undefined;
        client.side = undefined;
        room.clients[side] = null;
      }
    }
    this.rooms.delete(room.id);
  }

  private send(ws: SocketLike, msg: ServerMessage): void {
    if (ws.readyState !== 1) return;
    if (typeof ws.bufferedAmount === 'number') {
      if (ws.bufferedAmount > MAX_WS_HARD_BUFFERED_BYTES) {
        try {
          ws.close?.(1008, 'backpressure_overflow');
        } catch {
          // ignore
        }
        return;
      }
      if (msg.type === 'STATE_SNAPSHOT' && ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
        // Drop non-critical intermediate snapshot frame under network backpressure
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
