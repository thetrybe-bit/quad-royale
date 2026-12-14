import fs from 'node:fs';
import path from 'node:path';
import { TICK_DT } from '../../shared/constants.js';
import type { BotDifficulty, CardId, Side } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import { BotAI } from '../domain/botAI.js';
import { GameEngine } from '../domain/gameEngine.js';

export type ReplayAction =
  | {
      tick: number;
      type?: 'play';
      side: Side;
      slotIndex: number;
      x: number;
      y: number;
    }
  | {
      tick: number;
      type: 'infinite_elixir';
      side: Side;
      enabled: boolean;
    };

export interface MatchReplay {
  replayVersion: 1;
  id: string;
  seed: number;
  mode: 'bot' | 'pvp';
  botDifficulty?: BotDifficulty;
  infiniteElixirSides?: Side[];
  startedAt: string;
  endedAt: string;
  durationTicks: number;
  winner: Side | 'draw';
  winReason: string;
  crowns: [number, number];
  deck0: CardId[];
  deck1: CardId[];
  actions: ReplayAction[];
}

export interface ReplaySummary {
  replayVersion: 1;
  id: string;
  seed: number;
  mode: 'bot' | 'pvp';
  botDifficulty?: BotDifficulty;
  startedAt: string;
  endedAt: string;
  durationTicks: number;
  winner: Side | 'draw';
  winReason: string;
  crowns: [number, number];
  deck0: CardId[];
  deck1: CardId[];
  actionCount: number;
}

const SAFE_REPLAY_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export class ReplayStore {
  private cfg: AppConfig['replay'];
  private ring: MatchReplay[] = [];
  private byId = new Map<string, MatchReplay>();

  constructor(cfg: AppConfig['replay']) {
    this.cfg = { ...cfg };
  }

  public get enabled(): boolean {
    return this.cfg.enabled;
  }

  public get size(): number {
    return this.ring.length;
  }

  public save(replay: MatchReplay): void {
    if (!this.cfg.enabled) return;
    if (!SAFE_REPLAY_ID_RE.test(replay.id)) return;

    this.ring.unshift(replay);
    this.byId.set(replay.id, replay);

    while (this.ring.length > this.cfg.maxInMemory) {
      const evicted = this.ring.pop();
      if (evicted) {
        this.byId.delete(evicted.id);
      }
    }

    if (this.cfg.saveToDisk) {
      try {
        const dir = path.resolve(process.cwd(), this.cfg.saveDir);
        fs.mkdirSync(dir, { recursive: true });
        const filePath = path.join(dir, `${replay.id}.json`);
        fs.writeFileSync(filePath, JSON.stringify(replay), 'utf8');
      } catch {
        // Non-fatal: in-memory store still retains the replay
      }
    }
  }

  public list(): ReplaySummary[] {
    return this.ring.map((r) => ({
      replayVersion: r.replayVersion,
      id: r.id,
      seed: r.seed,
      mode: r.mode,
      botDifficulty: r.botDifficulty,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      durationTicks: r.durationTicks,
      winner: r.winner,
      winReason: r.winReason,
      crowns: [r.crowns[0], r.crowns[1]],
      deck0: [...r.deck0],
      deck1: [...r.deck1],
      actionCount: r.actions.length
    }));
  }

  public get(id: string): MatchReplay | null {
    if (!SAFE_REPLAY_ID_RE.test(id)) return null;
    const cached = this.byId.get(id);
    if (cached) return cached;

    if (this.cfg.saveToDisk) {
      try {
        const filePath = path.join(path.resolve(process.cwd(), this.cfg.saveDir), `${id}.json`);
        if (fs.existsSync(filePath)) {
          return JSON.parse(fs.readFileSync(filePath, 'utf8')) as MatchReplay;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface ReplayVerificationResult {
  ok: boolean;
  finalTick: number;
  expectedWinner: Side | 'draw';
  actualWinner: Side | 'draw' | null;
  expectedCrowns: [number, number];
  actualCrowns: [number, number];
  failedActions: number;
}

/**
 * Deterministic tick-by-tick runner shared by both offline `verifyReplay()` and
 * live server-side 3D replay streaming sessions in `RoomManager`.
 */
export class ReplayRunner {
  public readonly replay: MatchReplay;
  public readonly engine: GameEngine;
  private readonly bot?: BotAI;
  private actionCursor = 0;
  public failedActions = 0;

  constructor(replay: MatchReplay) {
    this.replay = replay;
    this.engine = new GameEngine(replay.deck0, replay.deck1, {
      seed: replay.seed,
      infiniteElixirSides: replay.infiniteElixirSides
    });
    if (replay.mode === 'bot') {
      this.bot = new BotAI(
        1,
        replay.botDifficulty ?? 'normal',
        (replay.seed ^ 0x9e3779b9) >>> 0
      );
    }
  }

  public get isEnded(): boolean {
    return this.engine.phase === 'ended' || this.engine.tick >= this.replay.durationTicks;
  }

  public applyPendingActions(): void {
    const actions = this.replay.actions;
    while (this.actionCursor < actions.length && actions[this.actionCursor].tick <= this.engine.tick) {
      const act = actions[this.actionCursor++];
      if (act.type === 'infinite_elixir') {
        this.engine.setInfiniteElixir(act.side, act.enabled);
      } else {
        const res = this.engine.playCard(act.side, act.slotIndex, act.x, act.y);
        if (!res.ok) this.failedActions++;
      }
    }
  }

  public stepOneTick(): boolean {
    if (this.isEnded) return false;
    this.applyPendingActions();
    if (this.engine.phase === 'ended') return false;
    this.bot?.update(this.engine, TICK_DT);
    this.engine.step(TICK_DT);
    if (this.isEnded) {
      this.applyPendingActions();
    }
    return true;
  }
}

/**
 * Deterministically replays a recorded MatchReplay from tick 0 using its exact seed,
 * decks, BotAI difficulty, and recorded player action log, verifying winner & crowns match.
 */
export function verifyReplay(replay: MatchReplay): ReplayVerificationResult {
  const runner = new ReplayRunner(replay);

  for (let step = 0; step < replay.durationTicks; step++) {
    if (!runner.stepOneTick()) break;
  }
  runner.applyPendingActions();

  const engine = runner.engine;
  const crownsMatch =
    engine.crowns[0] === replay.crowns[0] && engine.crowns[1] === replay.crowns[1];
  const winnerMatch = engine.winner === replay.winner;
  const ok = runner.failedActions === 0 && crownsMatch && (engine.phase !== 'ended' || winnerMatch);

  return {
    ok,
    finalTick: engine.tick,
    expectedWinner: replay.winner,
    actualWinner: engine.winner,
    expectedCrowns: [replay.crowns[0], replay.crowns[1]],
    actualCrowns: [engine.crowns[0], engine.crowns[1]],
    failedActions: runner.failedActions
  };
}
