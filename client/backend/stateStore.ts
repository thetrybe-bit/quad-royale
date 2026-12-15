import type { BotDifficulty, CardId, GameStateSnapshot, Side } from '../../shared/types.js';
import type {
  GraphicsConfig,
  LobbyTabKey,
  PlayerProfileStats,
  ReplaySummaryItem,
  TrayTheme
} from './storage.js';

export const DIFF_LABEL: Record<BotDifficulty, string> = {
  easy: '简单',
  normal: '普通',
  hard: '困难'
};

export const SPLASH_TIPS: string[] = [
  '隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击',
  '布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺',
  '舞王僵尸落地就会召唤 3 只削弱野狗',
  '社团侦察机飞过河道可自动反隐排雷',
  '电磁脉冲弹即使看不见地刺也能盲扫排雷',
  '野狗血薄但攻速极快，适合低费拉扯与切后排'
];

export interface ClientAppState {
  // High-level modes
  lobbyTab: LobbyTabKey;
  has3dRenderer: boolean;
  inActiveMatch: boolean;
  previewMode: boolean;
  replayMode: boolean;
  waitingForMatch: boolean;
  waitingMode: 'quick' | 'room';
  waitingRoomCode: string;
  waitingTipText: string;
  modeModalOpen: boolean;
  settingsModalOpen: boolean;
  resultModalOpen: boolean;
  showServerConfig: boolean;

  // Connection & match identity
  wsConnected: boolean;
  reconnectAttempts: number;
  sessionId: string;
  resumeToken?: string;
  awaitingResumedSnapshot: boolean;
  currentMatchMode: 'bot' | 'pvp';
  lastMode: 'bot' | 'quick' | 'room';
  mySide: Side;

  // Player profile & preferences
  profileStats: PlayerProfileStats;
  playerName: string;
  deck: CardId[];
  inspectedCard: CardId;
  botDifficulty: BotDifficulty;
  localInfiniteElixir: boolean;
  trayTheme: TrayTheme;
  graphicsConfig: GraphicsConfig;
  lanUrls: string[];
  resolvedLanUrl: string;

  // Input state
  roomCodeInput: string;
  serverInput: string;
  activeInputField: 'room_code' | 'server_addr' | null;

  // Snapshots & hand selection
  snapshot: GameStateSnapshot | null;
  authoritativeSnapshot: GameStateSnapshot | null;
  selectedSlot: number | null;
  pendingDeploySlot: number | null;
  pendingDeployUntilMs: number;

  // Replays
  replaysLoading: boolean;
  replaySummaries: ReplaySummaryItem[];
  replayPaused: boolean;
  replaySpeed: 1 | 2 | 4;
  replayViewSide: Side;
  replayCurSec: number;
  replayTotSec: number;

  // Battle / Result callouts & card deal animations
  vsBannerActive: boolean;
  vsBannerStartAtMs: number;
  vsBannerMode: 'bot' | 'pvp';
  centerBannerTitle: string;
  centerBannerSub: string;
  centerBannerColor: string;
  centerBannerUntilMs: number;
  midfieldCrownName: string;
  midfieldCrownCount: number;
  midfieldCrownUntilMs: number;

  handCycleSlideStartMs: number[];
  handReadyFlashStartMs: number[];
  pendingOpeningCardDeal: boolean;
  openingDealStartMs: number;

  resultTitle: string;
  resultTitleColor: string;
  resultSub: string;
  resultEnemyName: string;
  resultMySub: string;
  resultDeltaText: string;
  resultMyCrowns: number;
  resultEnemyCrowns: number;
  resultStartMs: number;
  resultCanRematch: boolean;

  // Toast & UI interaction state
  toastText: string;
  toastUntilMs: number;
  scrollOffsets: Record<string, number>;
  scrollMaxOffsets: Record<string, number>;
  pressedHitId: string | null;
  pressedAtMs: number;
}

export type StateSubscriber = (state: ClientAppState) => void;

/** Centralized frontend-agnostic state store with lightweight listener subscriptions. */
export class ClientStateStore {
  private state: ClientAppState;
  private listeners = new Set<StateSubscriber>();

  constructor(initial: ClientAppState) {
    this.state = initial;
  }

  public get(): ClientAppState {
    return this.state;
  }

  public patch(partial: Partial<ClientAppState>): void {
    Object.assign(this.state, partial);
    this.notify();
  }

  public mutate(mutator: (draft: ClientAppState) => void): void {
    mutator(this.state);
    this.notify();
  }

  public subscribe(listener: StateSubscriber): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public notify(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
