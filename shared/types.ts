export type Side = 0 | 1;

export type BotDifficulty = 'easy' | 'normal' | 'hard';

export type CardId =
  | 'wild_dog'
  | 'disco_zombie'
  | 'hidden_spikes'
  | 'roller_charger'
  | 'club_drone'
  | 'pe_juggernaut'
  | 'archery_senior'
  | 'emp_pulse'
  | 'campus_tesla'
  | 'buyi_kennel';

export type UnitKind = CardId | 'weak_wild_dog' | 'buyi_wild_dog';

export type CardKind = 'unit' | 'building' | 'trap' | 'spell';

export type CardRarity = 'common' | 'rare' | 'epic' | 'legendary';

export type LayerType = 'ground' | 'air' | 'building';

export type TargetMode = 'ground' | 'both' | 'buildings';

export type CardTag =
  | 'ground'
  | 'air'
  | 'building'
  | 'stealth_trap'
  | 'charger'
  | 'detector'
  | 'mech'
  | 'emp'
  | 'summoner'
  | 'spell';

export interface UnitStats {
  kind: UnitKind;
  name: string;
  layer: LayerType;
  hp: number;
  damage: number;
  attackInterval: number;
  range: number;
  moveSpeed: number;
  targets: TargetMode;
  radius: number;
  deployTime: number;
  tags: CardTag[];
  projectileSpeed?: number;
  projectileStyle?: 'arrow' | 'soccer' | 'emp_bolt';
  chargeTime?: number;
  chargeSpeedMultiplier?: number;
  chargeDamageMultiplier?: number;
  detectRadius?: number;
  lifetime?: number;
  summonInterval?: number;
  summonCount?: number;
  summonUnitKind?: UnitKind;
  chargeOnEnemyHalf?: boolean;
}

export interface TrapStats {
  armTime: number;
  lifetime: number;
  charges: number;
  rearmCooldown: number;
  triggerRadius: number;
  damageRadius: number;
  damage: number;
  slowFactor: number;
  slowDuration: number;
  counterChargerMultiplier: number;
  counterSlowFactor: number;
  counterSlowDuration: number;
  tags: CardTag[];
}

export interface SpellStats {
  radius: number;
  damage: number;
  towerDamage: number;
  travelTime: number;
  stunDuration: number;
  empMechMultiplier: number;
  empStunDuration: number;
  destroysHiddenTraps: boolean;
  tags: CardTag[];
}

export interface CardDef {
  id: CardId;
  name: string;
  cost: number;
  kind: CardKind;
  rarity: CardRarity;
  summary: string;
  counterTip: string;
  accentColor: string;
  tags: CardTag[];
  unit?: UnitStats;
  trap?: TrapStats;
  spell?: SpellStats;
}

export type TowerRole = 'king' | 'princess_left' | 'princess_right';

export interface TowerSnapshot {
  id: string;
  owner: Side;
  role: TowerRole;
  name: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  range: number;
  awake: boolean;
  destroyed: boolean;
  attackAnim: number;
  targetX?: number;
  targetY?: number;
}

export interface UnitSnapshot {
  id: string;
  owner: Side;
  kind: UnitKind;
  name: string;
  layer: LayerType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  facing: number;
  charging: boolean;
  chargeProgress: number;
  attackAnim: number;
  bitePhase: number;
  dancePhase: number;
  slowTimer: number;
  stunTimer: number;
  deployTimer: number;
  maxDeployTime: number;
  summonTimer: number;
  tags: CardTag[];
  detectRadius?: number;
}

export interface TrapSnapshot {
  id: string;
  owner: Side;
  cardId: 'hidden_spikes';
  x: number;
  y: number;
  revealed: boolean;
  charges: number;
  maxCharges: number;
  armTimer: number;
  lifeTimer: number;
  maxLife: number;
  triggerRadius: number;
  damageRadius: number;
  triggeredFlash: number;
}

export interface ProjectileSnapshot {
  id: string;
  owner: Side;
  style: 'arrow' | 'soccer' | 'tower_shot' | 'emp_bolt' | 'emp_pulse';
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  progress: number;
  radius?: number;
}

export type VfxKind =
  | 'callout'
  | 'spike_pop'
  | 'emp_blast'
  | 'bite_slash'
  | 'summon_burst'
  | 'crown_explosion'
  | 'reveal_ping'
  | 'deploy_ring';

export interface VfxEvent {
  id: string;
  kind: VfxKind;
  x: number;
  y: number;
  radius?: number;
  text?: string;
  color?: string;
  ttl: number;
  maxTtl: number;
  visibleTo?: Side;
}

export type MatchPhase = 'playing' | 'overtime' | 'ended';

export interface GameStateSnapshot {
  tick: number;
  timeRemaining: number;
  elapsed: number;
  phase: MatchPhase;
  doubleElixir: boolean;
  infiniteElixir?: boolean;
  mySide: Side;
  elixir: number;
  maxElixir: number;
  hand: CardId[];
  nextCard: CardId;
  crowns: [number, number];
  winner: Side | 'draw' | null;
  winReason?: string;
  towers: TowerSnapshot[];
  units: UnitSnapshot[];
  traps: TrapSnapshot[];
  projectiles: ProjectileSnapshot[];
  vfx: VfxEvent[];
}

// ---------- Protocol v2 Compact Wire & Delta Types ----------

export interface WireTowerSnapshot {
  id: string;
  owner: Side;
  role: TowerRole;
  x: number;
  y: number;
  hp: number;
  awake?: boolean;
  destroyed?: boolean;
  attackAnim?: number;
  targetX?: number;
  targetY?: number;
  // Static fields omitted when protocol.omitStaticFields === true
  name?: string;
  maxHp?: number;
  radius?: number;
  range?: number;
}

export interface WireUnitSnapshot {
  id: string;
  owner: Side;
  kind: UnitKind;
  x: number;
  y: number;
  hp: number;
  facing: number;
  charging?: boolean;
  chargeProgress?: number;
  attackAnim?: number;
  bitePhase?: number;
  dancePhase?: number;
  slowTimer?: number;
  stunTimer?: number;
  deployTimer?: number;
  summonTimer?: number;
  // Static fields omitted when protocol.omitStaticFields === true
  name?: string;
  layer?: LayerType;
  maxHp?: number;
  radius?: number;
  maxDeployTime?: number;
  tags?: CardTag[];
  detectRadius?: number;
}

export interface WireTrapSnapshot {
  id: string;
  owner: Side;
  cardId?: 'hidden_spikes';
  x: number;
  y: number;
  charges: number;
  lifeTimer: number;
  revealed?: boolean;
  armTimer?: number;
  triggeredFlash?: number;
  // Static fields omitted when protocol.omitStaticFields === true
  maxCharges?: number;
  maxLife?: number;
  triggerRadius?: number;
  damageRadius?: number;
}

export interface WireProjectileSnapshot {
  id: string;
  owner: Side;
  style: 'arrow' | 'soccer' | 'tower_shot' | 'emp_bolt' | 'emp_pulse';
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  progress: number;
  radius?: number;
}

export interface WireGameStateSnapshot {
  tick: number;
  timeRemaining: number;
  elapsed: number;
  phase: MatchPhase;
  doubleElixir: boolean;
  infiniteElixir?: boolean;
  mySide: Side;
  elixir: number;
  maxElixir?: number;
  hand: CardId[];
  nextCard: CardId;
  crowns: [number, number];
  winner: Side | 'draw' | null;
  winReason?: string;
  towers: WireTowerSnapshot[];
  units: WireUnitSnapshot[];
  traps: WireTrapSnapshot[];
  projectiles: WireProjectileSnapshot[];
  vfx: VfxEvent[];
  oneShotVfx?: boolean;
}

export interface GameStateDelta {
  baseTick: number;
  tick: number;
  elapsed: number;
  timeRemaining: number;
  phase?: MatchPhase;
  doubleElixir?: boolean;
  infiniteElixir?: boolean;
  elixir?: number;
  hand?: CardId[];
  nextCard?: CardId;
  crowns?: [number, number];
  winner?: Side | 'draw' | null;
  winReason?: string;
  towers?: WireTowerSnapshot[];
  units?: WireUnitSnapshot[];
  removedUnitIds?: string[];
  traps?: WireTrapSnapshot[];
  removedTrapIds?: string[];
  projectiles?: WireProjectileSnapshot[];
  removedProjectileIds?: string[];
  vfx?: VfxEvent[];
  vfxReplace?: boolean;
}

export type ReplaySpeed = 1 | 2 | 4;

export type ClientMessage =
  | { type: 'HELLO'; sessionId: string; resumeToken?: string }
  | { type: 'START_BOT'; deck?: CardId[]; infiniteElixir?: boolean; difficulty?: BotDifficulty }
  | { type: 'SET_INFINITE_ELIXIR'; enabled: boolean }
  | { type: 'QUICK_MATCH'; deck?: CardId[] }
  | { type: 'CREATE_ROOM'; deck?: CardId[] }
  | { type: 'JOIN_ROOM'; roomCode: string; deck?: CardId[] }
  | { type: 'CANCEL_MATCH' }
  | { type: 'PLAY_CARD'; slotIndex: number; x: number; y: number }
  | { type: 'LEAVE_ROOM' }
  | { type: 'START_REPLAY'; replayId: string; viewSide?: Side }
  | { type: 'REPLAY_CONTROL'; paused?: boolean; speed?: ReplaySpeed; viewSide?: Side }
  | { type: 'STOP_REPLAY' };

export type ServerMessage =
  | { type: 'SESSION_READY'; sessionId: string; resumed: boolean; resumeToken?: string }
  | { type: 'OPPONENT_STATUS'; connected: boolean; graceSeconds?: number }
  | { type: 'ROOM_CREATED'; roomCode: string }
  | { type: 'MATCH_WAITING'; mode: 'quick' | 'room'; roomCode?: string }
  | { type: 'MATCH_STARTED'; mySide: Side; mode: 'bot' | 'pvp'; roomCode?: string; resumed?: boolean }
  | { type: 'STATE_SNAPSHOT'; snapshot: WireGameStateSnapshot | GameStateSnapshot }
  | { type: 'STATE_DELTA'; delta: GameStateDelta }
  | {
      type: 'REPLAY_STATE';
      replayId: string;
      tick: number;
      totalTicks: number;
      speed: ReplaySpeed;
      paused: boolean;
      viewSide: Side;
      ended: boolean;
    }
  | { type: 'PLAY_REJECTED'; reason: string }
  | { type: 'MATCH_ENDED'; winner: Side | 'draw'; crowns: [number, number]; reason: string }
  | { type: 'ERROR'; message: string };
