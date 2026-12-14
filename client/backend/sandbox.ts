import type { BotAI } from '../../server/botAI.js';
import type { GameEngine } from '../../server/gameEngine.js';
import {
  BUYI_WILD_DOG_STATS,
  DEFAULT_DECK,
  WEAK_WILD_DOG_STATS
} from '../../shared/cards.js';
import {
  getTowerTemplates,
  MAX_ELIXIR,
  REGULAR_DURATION,
  START_ELIXIR,
  TICK_DT,
  TOWER_TEMPLATES_SIDE_0
} from '../../shared/constants.js';
import type { CardDef, CardId, GameStateSnapshot, Side } from '../../shared/types.js';
import type { QuadUiRepeatItem } from '../../shared/ui/schema.js';
import type { MatchReplayItem } from './storage.js';

export const KIND_LABEL: Record<CardDef['kind'], string> = {
  unit: '部队单位',
  building: '防御/召唤建筑',
  trap: '隐形陷阱',
  spell: '战局法术'
};

export const RARITY_LABEL: Record<CardDef['rarity'], string> = {
  common: '普通卡',
  rare: '稀有卡',
  epic: '史诗卡',
  legendary: '传奇卡'
};

export function createShowcaseSnapshot(): GameStateSnapshot {
  const towers = ([0, 1] as Side[]).flatMap((side) =>
    getTowerTemplates(side).map((tpl) => ({
      id: `tower_${side}_${tpl.role}`,
      owner: side,
      role: tpl.role,
      name: tpl.name,
      x: tpl.x,
      y: tpl.y,
      hp: tpl.maxHp,
      maxHp: tpl.maxHp,
      radius: tpl.radius,
      range: tpl.range,
      awake: tpl.role !== 'king',
      destroyed: false,
      attackAnim: 0
    }))
  );
  return {
    tick: 0,
    timeRemaining: REGULAR_DURATION,
    elapsed: 0,
    phase: 'playing',
    doubleElixir: false,
    infiniteElixir: false,
    mySide: 0,
    elixir: START_ELIXIR,
    maxElixir: MAX_ELIXIR,
    hand: DEFAULT_DECK.slice(0, 4),
    nextCard: DEFAULT_DECK[4],
    crowns: [0, 0],
    winner: null,
    winReason: '',
    towers,
    units: [],
    traps: [],
    projectiles: [],
    vfx: []
  };
}

export function buildEncySpecItems(card: CardDef): QuadUiRepeatItem[] {
  const out: QuadUiRepeatItem[] = [];
  const push = (label: string, sub: string): void => {
    out.push({ id: `spec_${out.length}`, label, sub });
  };
  if (card.unit) {
    const u = card.unit;
    const targetLabel =
      u.targets === 'buildings' ? '仅建筑 / 塔' : u.targets === 'both' ? '地面与空中' : '仅地面';
    push('生命值', String(u.hp));
    if (u.damage > 0) {
      const dps = Math.round(u.damage / u.attackInterval);
      push('单次伤害 / DPS', `${u.damage} / ${dps}`);
      push('攻击间隔', `${u.attackInterval}s`);
      push('射程', String(u.range));
      push('攻击目标', targetLabel);
    } else if (u.summonInterval) {
      push('召唤间隔', `${u.summonInterval}s / ${u.summonCount ?? 1}只`);
      push('存在时长', `${u.lifetime ?? 28}s`);
      push('布依野狗', `HP ${BUYI_WILD_DOG_STATS.hp} · 攻 ${BUYI_WILD_DOG_STATS.damage}`);
    }
    if (u.moveSpeed > 0) {
      push('移速', String(u.moveSpeed));
    }
    if (u.chargeDamageMultiplier) {
      push('冲锋伤害', String(Math.round(u.damage * u.chargeDamageMultiplier)));
    } else if (u.detectRadius) {
      push('反隐半径', String(u.detectRadius));
    } else if (u.lifetime && u.damage > 0) {
      push('存在时长', `${u.lifetime}s`);
    } else if (u.summonCount && u.summonInterval) {
      push(
        '伴随召唤',
        `${u.summonCount}只削弱野狗 (HP ${WEAK_WILD_DOG_STATS.hp}/每${u.summonInterval}s)`
      );
    }
  } else if (card.trap) {
    const t = card.trap;
    push('触发次数', `${t.charges} 次`);
    push('存在时长', `${t.lifetime}s`);
    push('基础伤害', String(t.damage));
    push('破冲锋伤害', String(Math.round(t.damage * t.counterChargerMultiplier)));
    push('触发半径', String(t.triggerRadius));
    push('减速效果', `${Math.round((1 - t.slowFactor) * 100)}%`);
  } else if (card.spell) {
    const s = card.spell;
    push('范围伤害', String(s.damage));
    push('对塔伤害', String(s.towerDamage));
    push('机械/建筑', `${Math.round(s.damage * s.empMechMultiplier)} (1.6×)`);
    push('作用半径', String(s.radius));
    push('眩晕时长', `${s.stunDuration}s / 机械 ${s.empStunDuration}s`);
  }
  const king = TOWER_TEMPLATES_SIDE_0.find((t) => t.role === 'king');
  if (out.length < 6 && king) {
    push('卡牌类型', KIND_LABEL[card.kind]);
  }
  return out.slice(0, 6);
}

/**
 * Pure offline simulation driver for 3D map sandbox & deterministic 3D replay playback.
 * Zero Three.js or DOM dependencies.
 */
export class LocalSandboxRunner {
  private engineModPromise: Promise<typeof import('../../server/gameEngine.js')> | null = null;
  private botModPromise: Promise<typeof import('../../server/botAI.js')> | null = null;

  private previewEngine: GameEngine | null = null;
  private previewTimer: ReturnType<typeof setInterval> | null = null;
  private previewToggleIdx = 0;

  private replayData: MatchReplayItem | null = null;
  private replayEngine: GameEngine | null = null;
  private replayBot: BotAI | null = null;
  private replayActionCursor = 0;
  private replayTimer: ReturnType<typeof setInterval> | null = null;
  private replayPaused = false;
  private replaySpeed: 1 | 2 | 4 = 1;
  private replayViewSide: Side = 0;

  private visible = true;

  public setAppVisible(visible: boolean): void {
    this.visible = visible;
  }

  private loadGameEngineModule(): Promise<typeof import('../../server/gameEngine.js')> {
    if (!this.engineModPromise) {
      this.engineModPromise = import('../../server/gameEngine.js');
    }
    return this.engineModPromise;
  }

  private loadBotAIModule(): Promise<typeof import('../../server/botAI.js')> {
    if (!this.botModPromise) {
      this.botModPromise = import('../../server/botAI.js');
    }
    return this.botModPromise;
  }

  public isPreviewRunning(): boolean {
    return this.previewEngine !== null || this.previewTimer !== null;
  }

  public async startPreview(
    onSnapshot: (snap: GameStateSnapshot) => void,
    isStillActive: () => boolean
  ): Promise<void> {
    this.stopPreview();
    this.stopReplay();
    this.previewToggleIdx = 0;

    const { GameEngine } = await this.loadGameEngineModule();
    if (!isStillActive()) return;

    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    await this.spawnPreviewTarget(onSnapshot, isStillActive);

    if (this.previewTimer) clearInterval(this.previewTimer);
    this.previewTimer = setInterval(() => {
      if (!this.previewEngine || !this.visible) return;
      this.previewEngine.step(TICK_DT);
      onSnapshot(this.previewEngine.getSnapshot(0));
    }, 50);
  }

  public async resetPreview(
    onSnapshot: (snap: GameStateSnapshot) => void,
    isStillActive: () => boolean
  ): Promise<void> {
    const { GameEngine } = await this.loadGameEngineModule();
    if (!isStillActive()) return;
    this.previewToggleIdx = 0;
    this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    await this.spawnPreviewTarget(onSnapshot, isStillActive);
  }

  public async spawnPreviewTarget(
    onSnapshot: (snap: GameStateSnapshot) => void,
    isStillActive: () => boolean
  ): Promise<void> {
    if (!this.previewEngine) return;
    if (this.previewEngine.phase === 'ended') {
      const { GameEngine } = await this.loadGameEngineModule();
      if (!isStillActive()) return;
      this.previewEngine = new GameEngine(DEFAULT_DECK, DEFAULT_DECK, { skipShuffle: true });
    }
    const laneX = this.previewToggleIdx % 2 === 0 ? 4.0 : 14.0;
    const showcaseCards: CardId[] = [
      'wild_dog',
      'buyi_kennel',
      'pe_juggernaut',
      'disco_zombie',
      'roller_charger',
      'archery_senior',
      'club_drone'
    ];
    const card = showcaseCards[this.previewToggleIdx % showcaseCards.length];
    this.previewToggleIdx++;
    this.previewEngine.forceHandForTest(1, [card, 'wild_dog', 'pe_juggernaut', 'roller_charger']);
    this.previewEngine.setElixirForTest(1, 10);
    this.previewEngine.playCard(1, 0, laneX, 14.5);
    onSnapshot(this.previewEngine.getSnapshot(0));
  }

  public stopPreview(): void {
    this.previewEngine = null;
    if (this.previewTimer) {
      clearInterval(this.previewTimer);
      this.previewTimer = null;
    }
  }

  public getReplayStatus(): {
    paused: boolean;
    speed: 1 | 2 | 4;
    viewSide: Side;
    curSec: number;
    totSec: number;
  } {
    const curSec = this.replayEngine ? this.replayEngine.tick * TICK_DT : 0;
    const totSec = this.replayData ? Math.max(curSec, this.replayData.durationTicks * TICK_DT) : 180;
    return {
      paused: this.replayPaused,
      speed: this.replaySpeed,
      viewSide: this.replayViewSide,
      curSec,
      totSec
    };
  }

  public async startReplay(
    replay: MatchReplayItem,
    callbacks: {
      isStillActive: () => boolean;
      onSnapshot: (snap: GameStateSnapshot, fromTick: boolean) => void;
      onEnded: (reason: string) => void;
    }
  ): Promise<void> {
    this.stopPreview();
    this.stopReplay();
    this.replayData = replay;
    this.replayActionCursor = 0;
    this.replayPaused = false;
    this.replaySpeed = 1;
    this.replayViewSide = 0;

    const [{ GameEngine }, { BotAI }] = await Promise.all([
      this.loadGameEngineModule(),
      this.loadBotAIModule()
    ]);
    if (!callbacks.isStillActive()) return;

    this.replayEngine = new GameEngine(replay.deck0, replay.deck1, {
      seed: replay.seed,
      infiniteElixirSides: replay.infiniteElixirSides
    });
    this.replayBot =
      replay.mode === 'bot'
        ? new BotAI(1, replay.botDifficulty ?? 'normal', (replay.seed ^ 0x9e3779b9) >>> 0)
        : null;

    callbacks.onSnapshot(this.replayEngine.getSnapshot(this.replayViewSide), false);

    if (this.replayTimer) clearInterval(this.replayTimer);
    this.replayTimer = setInterval(() => {
      if (!this.replayEngine || !this.replayData || this.replayPaused || !this.visible) return;
      const actions = this.replayData.actions ?? [];
      const applyActionsAtTick = (tick: number): void => {
        while (
          this.replayActionCursor < actions.length &&
          actions[this.replayActionCursor].tick <= tick
        ) {
          const act = actions[this.replayActionCursor++];
          if (act.type === 'infinite_elixir') {
            this.replayEngine?.setInfiniteElixir(act.side, Boolean(act.enabled));
          } else if (
            typeof act.slotIndex === 'number' &&
            typeof act.x === 'number' &&
            typeof act.y === 'number'
          ) {
            this.replayEngine?.playCard(act.side, act.slotIndex, act.x, act.y);
          }
        }
      };

      for (let i = 0; i < this.replaySpeed; i++) {
        if (
          this.replayEngine.phase === 'ended' ||
          this.replayEngine.tick >= this.replayData.durationTicks
        ) {
          applyActionsAtTick(this.replayEngine.tick);
          this.replayPaused = true;
          callbacks.onSnapshot(this.replayEngine.getSnapshot(this.replayViewSide), false);
          callbacks.onEnded(this.replayData.winReason || '对局结束');
          return;
        }
        applyActionsAtTick(this.replayEngine.tick);
        this.replayBot?.update(this.replayEngine, TICK_DT);
        this.replayEngine.step(TICK_DT);
      }

      callbacks.onSnapshot(this.replayEngine.getSnapshot(this.replayViewSide), true);
    }, 50);
  }

  public toggleReplayPause(
    restartCallbacks: {
      isStillActive: () => boolean;
      onSnapshot: (snap: GameStateSnapshot, fromTick: boolean) => void;
      onEnded: (reason: string) => void;
    }
  ): void {
    if (!this.replayData) return;
    if (
      this.replayEngine &&
      (this.replayEngine.phase === 'ended' ||
        this.replayEngine.tick >= this.replayData.durationTicks)
    ) {
      void this.startReplay(this.replayData, restartCallbacks);
      return;
    }
    this.replayPaused = !this.replayPaused;
  }

  public cycleReplaySpeed(): void {
    this.replaySpeed = this.replaySpeed === 1 ? 2 : this.replaySpeed === 2 ? 4 : 1;
  }

  public flipReplaySide(): { viewSide: Side; snapshot: GameStateSnapshot | null } {
    this.replayViewSide = this.replayViewSide === 0 ? 1 : 0;
    return {
      viewSide: this.replayViewSide,
      snapshot: this.replayEngine ? this.replayEngine.getSnapshot(this.replayViewSide) : null
    };
  }

  public stopReplay(): void {
    this.replayData = null;
    this.replayEngine = null;
    this.replayBot = null;
    this.replayActionCursor = 0;
    this.replayPaused = false;
    if (this.replayTimer) {
      clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
  }
}
