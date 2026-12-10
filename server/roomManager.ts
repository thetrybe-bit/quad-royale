import crypto from 'node:crypto';
import { validateDeck } from '../shared/cards.js';
import { TICK_DT, TICK_HZ } from '../shared/constants.js';
import type { CardId, ClientMessage, ServerMessage, Side } from '../shared/types.js';
import { BotAI } from './botAI.js';
import { GameEngine } from './gameEngine.js';

export const DEFAULT_DISCONNECT_GRACE_MS = 18_000;

export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
}

interface ClientMeta {
  ws: SocketLike;
  sessionId: string;
  roomId?: string;
  side?: Side;
  deck: CardId[];
}

interface GameRoom {
  id: string;
  code?: string;
  mode: 'bot' | 'pvp';
  engine: GameEngine;
  bot?: BotAI;
  clients: [ClientMeta | null, ClientMeta | null];
  sessionIds: [string | null, string | null];
  disconnectTimers: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null];
  timer?: ReturnType<typeof setInterval>;
  endedNotified: boolean;
}

function generateSessionId(): string {
  return crypto.randomUUID();
}

function sanitizeSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  return trimmed;
}

export class RoomManager {
  private clients = new Map<SocketLike, ClientMeta>();
  private rooms = new Map<string, GameRoom>();
  private sessionToRoom = new Map<string, { roomId: string; side: Side }>();
  private waitingQuick: ClientMeta | null = null;
  private waitingPrivate = new Map<string, ClientMeta>();
  private nextRoomNum = 1;
  private disconnectGraceMs: number;

  constructor(opts?: { disconnectGraceMs?: number }) {
    this.disconnectGraceMs = opts?.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
  }

  public addClient(ws: SocketLike): void {
    this.clients.set(ws, {
      ws,
      sessionId: generateSessionId(),
      deck: validateDeck()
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

    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(ws, { type: 'ERROR', message: '无效消息格式' });
      return;
    }

    switch (msg.type) {
      case 'HELLO': {
        this.handleHello(meta, msg.sessionId);
        break;
      }
      case 'START_BOT': {
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        this.startBotRoom(meta, Boolean(msg.infiniteElixir));
        break;
      }
      case 'SET_INFINITE_ELIXIR': {
        if (!meta.roomId || meta.side !== 0) return;
        const room = this.rooms.get(meta.roomId);
        if (!room || room.mode !== 'bot') return;
        room.engine.setInfiniteElixir(0, Boolean(msg.enabled));
        this.send(ws, { type: 'STATE_SNAPSHOT', snapshot: room.engine.getSnapshot(0) });
        break;
      }
      case 'QUICK_MATCH': {
        this.cleanupClientWaiting(meta);
        this.leaveActiveRoom(meta, true);
        meta.deck = validateDeck(msg.deck);
        if (this.waitingQuick && this.waitingQuick.ws !== ws && this.waitingQuick.ws.readyState === 1) {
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
        this.waitingPrivate.set(code, meta);
        this.send(ws, { type: 'ROOM_CREATED', roomCode: code });
        this.send(ws, { type: 'MATCH_WAITING', mode: 'room', roomCode: code });
        break;
      }
      case 'JOIN_ROOM': {
        const code = String(msg.roomCode ?? '').trim();
        const host = this.waitingPrivate.get(code);
        if (!host || host.ws === ws || host.ws.readyState !== 1) {
          this.send(ws, { type: 'ERROR', message: `房间 ${code || '未知'} 不存在或已失效` });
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
        if (!room) return;
        const res = room.engine.playCard(meta.side, msg.slotIndex, msg.x, msg.y);
        if (!res.ok) {
          this.send(ws, { type: 'PLAY_REJECTED', reason: res.reason ?? '出牌失败' });
        }
        break;
      }
    }
  }

  private handleHello(meta: ClientMeta, rawSessionId: unknown): void {
    const sid = sanitizeSessionId(rawSessionId) ?? meta.sessionId;
    meta.sessionId = sid;

    const binding = this.sessionToRoom.get(sid);
    if (!binding) {
      this.send(meta.ws, { type: 'SESSION_READY', sessionId: sid, resumed: false });
      return;
    }

    const room = this.rooms.get(binding.roomId);
    if (!room || room.endedNotified || room.sessionIds[binding.side] !== sid) {
      this.sessionToRoom.delete(sid);
      this.send(meta.ws, { type: 'SESSION_READY', sessionId: sid, resumed: false });
      return;
    }

    const side = binding.side;
    const prevTimer = room.disconnectTimers[side];
    if (prevTimer) {
      clearTimeout(prevTimer);
      room.disconnectTimers[side] = null;
    }

    const prevClient = room.clients[side];
    if (prevClient && prevClient !== meta) {
      prevClient.roomId = undefined;
      prevClient.side = undefined;
    }

    room.clients[side] = meta;
    meta.roomId = room.id;
    meta.side = side;

    this.send(meta.ws, { type: 'SESSION_READY', sessionId: sid, resumed: true });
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

  private allocateRoomCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      if (!this.waitingPrivate.has(code)) return code;
    }
    return String(1000 + (Date.now() % 9000));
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
      if (room.clients[oldSide] === meta) {
        room.clients[oldSide] = null;
      }
    }

    if (room.mode === 'pvp' && notifyOpponent && !room.endedNotified) {
      const otherSide: Side = oldSide === 0 ? 1 : 0;
      const other = room.clients[otherSide];
      if (other && other.ws.readyState === 1) {
        room.endedNotified = true;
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
    const engine = new GameEngine(player.deck, undefined, {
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
    const id = `room_${this.nextRoomNum++}`;
    const engine = new GameEngine(p0.deck, p1.deck);
    const room: GameRoom = {
      id,
      code,
      mode: 'pvp',
      engine,
      clients: [p0, p1],
      sessionIds: [p0.sessionId, p1.sessionId],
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
    room.timer = setInterval(() => {
      // Pause solo Bot match while player is temporarily disconnected during grace period
      if (room.mode === 'bot' && !room.clients[0]) {
        return;
      }

      if (room.engine.phase !== 'ended') {
        room.bot?.update(room.engine, TICK_DT);
        room.engine.step(TICK_DT);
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
        this.clearRoomSessions(room);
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
        if (room.timer) {
          clearInterval(room.timer);
          room.timer = undefined;
        }
      }
    }, Math.round(1000 / TICK_HZ));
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
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }
}
