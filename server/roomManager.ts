import type { WebSocket } from 'ws';
import { validateDeck } from '../shared/cards.js';
import { TICK_DT, TICK_HZ } from '../shared/constants.js';
import type { CardId, ClientMessage, ServerMessage, Side } from '../shared/types.js';
import { BotAI } from './botAI.js';
import { GameEngine } from './gameEngine.js';

interface ClientMeta {
  ws: WebSocket;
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
  timer?: ReturnType<typeof setInterval>;
  endedNotified: boolean;
}

export class RoomManager {
  private clients = new Map<WebSocket, ClientMeta>();
  private rooms = new Map<string, GameRoom>();
  private waitingQuick: ClientMeta | null = null;
  private waitingPrivate = new Map<string, ClientMeta>();
  private nextRoomNum = 1;

  public addClient(ws: WebSocket): void {
    this.clients.set(ws, { ws, deck: validateDeck() });
  }

  public removeClient(ws: WebSocket): void {
    const meta = this.clients.get(ws);
    if (!meta) return;
    this.cleanupClientWaiting(meta);
    this.leaveActiveRoom(meta, true);
    this.clients.delete(ws);
  }

  public getStats(): { activeRooms: number; onlinePlayers: number } {
    return {
      activeRooms: this.rooms.size,
      onlinePlayers: this.clients.size
    };
  }

  public handleMessage(ws: WebSocket, raw: string): void {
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

  private leaveActiveRoom(meta: ClientMeta, notifyOpponent: boolean): void {
    if (!meta.roomId) return;
    const room = this.rooms.get(meta.roomId);
    const oldSide = meta.side;
    meta.roomId = undefined;
    meta.side = undefined;
    if (!room) return;

    if (oldSide !== undefined) {
      room.clients[oldSide] = null;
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
        other.roomId = undefined;
        other.side = undefined;
      }
    }

    const stillActive = room.clients.some((c) => c !== null);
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
      endedNotified: false
    };
    player.roomId = id;
    player.side = 0;
    this.rooms.set(id, room);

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
      endedNotified: false
    };
    p0.roomId = id;
    p0.side = 0;
    p1.roomId = id;
    p1.side = 1;
    this.rooms.set(id, room);

    this.send(p0.ws, { type: 'MATCH_STARTED', mySide: 0, mode: 'pvp', roomCode: code });
    this.send(p1.ws, { type: 'MATCH_STARTED', mySide: 1, mode: 'pvp', roomCode: code });
    this.send(p0.ws, { type: 'STATE_SNAPSHOT', snapshot: engine.getSnapshot(0) });
    this.send(p1.ws, { type: 'STATE_SNAPSHOT', snapshot: engine.getSnapshot(1) });
    this.startRoomLoop(room);
  }

  private startRoomLoop(room: GameRoom): void {
    room.timer = setInterval(() => {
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
    this.rooms.delete(room.id);
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }
}
