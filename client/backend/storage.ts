import { DEFAULT_DECK, validateDeck } from '../../shared/cards.js';
import type { BotDifficulty, CardId, Side } from '../../shared/types.js';

export type LobbyTabKey = 'battle' | 'deck' | 'ency' | 'replays';
export type TrayTheme = 'wood' | 'royal' | 'obsidian';
export type QualityPreset = 'ultra' | 'high' | 'medium' | 'low' | 'custom';

export interface GraphicsConfig {
  preset: QualityPreset;
  shadowQuality: 'high' | 'medium' | 'off';
  dprCap: 2 | 1.5 | 1;
  antialias: boolean;
  glassBlur: boolean;
  particleDensity: 'full' | 'reduced';
}

export interface PlayerProfileStats {
  wins: number;
  losses: number;
  draws: number;
  totalCrowns: number;
  trophies: number;
  xp: number;
}

export interface ReplayActionItem {
  tick: number;
  type?: 'play' | 'infinite_elixir';
  side: Side;
  slotIndex?: number;
  x?: number;
  y?: number;
  enabled?: boolean;
}

export interface ReplaySummaryItem {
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

export interface MatchReplayItem extends Omit<ReplaySummaryItem, 'actionCount'> {
  infiniteElixirSides?: Side[];
  actions: ReplayActionItem[];
}

export const GRAPHICS_CONFIG_KEY = 'quad_royale_graphics_v1';

export const GRAPHICS_PRESET_MAP: Record<Exclude<QualityPreset, 'custom'>, GraphicsConfig> = {
  ultra: { preset: 'ultra', shadowQuality: 'high', dprCap: 2, antialias: true, glassBlur: true, particleDensity: 'full' },
  high: { preset: 'high', shadowQuality: 'high', dprCap: 2, antialias: true, glassBlur: true, particleDensity: 'full' },
  medium: { preset: 'medium', shadowQuality: 'medium', dprCap: 1.5, antialias: true, glassBlur: true, particleDensity: 'full' },
  low: { preset: 'low', shadowQuality: 'off', dprCap: 1, antialias: false, glassBlur: false, particleDensity: 'reduced' }
};

function getLocalStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function getSessionStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

function readLocal(key: string): string | null {
  try {
    return getLocalStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, val: string): void {
  try {
    getLocalStorage()?.setItem(key, val);
  } catch {
    // Ignore quota / privacy mode restrictions
  }
}

/** Pure storage persistence service for player stats, preferences, and WS session credentials. */
export class ClientStorage {
  public loadProfileStats(): PlayerProfileStats {
    const fallback: PlayerProfileStats = {
      wins: 0,
      losses: 0,
      draws: 0,
      totalCrowns: 0,
      trophies: 0,
      xp: 0
    };
    const raw = readLocal('quad_royale_profile_v1');
    if (!raw) return fallback;
    try {
      const p = JSON.parse(raw) as Partial<PlayerProfileStats>;
      return {
        wins: Math.max(0, Math.trunc(Number(p.wins) || 0)),
        losses: Math.max(0, Math.trunc(Number(p.losses) || 0)),
        draws: Math.max(0, Math.trunc(Number(p.draws) || 0)),
        totalCrowns: Math.max(0, Math.trunc(Number(p.totalCrowns) || 0)),
        trophies: Math.max(0, Math.trunc(Number(p.trophies) || 0)),
        xp: Math.max(0, Math.trunc(Number(p.xp) || 0))
      };
    } catch {
      return fallback;
    }
  }

  public saveProfileStats(stats: PlayerProfileStats): void {
    writeLocal('quad_royale_profile_v1', JSON.stringify(stats));
  }

  public loadPlayerName(): string {
    const saved = readLocal('qr_player_name')?.trim();
    return saved ? saved.slice(0, 18) : '校园战术家';
  }

  public savePlayerName(name: string): void {
    const trimmed = name.trim().slice(0, 18);
    if (trimmed) writeLocal('qr_player_name', trimmed);
  }

  public loadServerAddress(defaultHost: string): string {
    const saved = readLocal('qr_server_addr')?.trim();
    return saved || defaultHost || '127.0.0.1:3000';
  }

  public saveServerAddress(addr: string): void {
    const trimmed = addr.trim().slice(0, 64);
    if (trimmed) writeLocal('qr_server_addr', trimmed);
  }

  public loadDeck(): CardId[] {
    const raw = readLocal('campus_royale_deck');
    if (!raw) return [...DEFAULT_DECK];
    try {
      return validateDeck(JSON.parse(raw));
    } catch {
      return [...DEFAULT_DECK];
    }
  }

  public saveDeck(deck: CardId[]): void {
    if (deck.length === 8) {
      writeLocal('campus_royale_deck', JSON.stringify(deck));
    }
  }

  public loadBotDifficulty(): BotDifficulty {
    const saved = readLocal('campus_royale_bot_difficulty');
    return saved === 'easy' || saved === 'normal' || saved === 'hard' ? saved : 'normal';
  }

  public saveBotDifficulty(difficulty: BotDifficulty): void {
    writeLocal('campus_royale_bot_difficulty', difficulty);
  }

  public loadInfiniteElixir(): boolean {
    return readLocal('campus_royale_infinite_elixir') === 'true';
  }

  public saveInfiniteElixir(enabled: boolean): void {
    writeLocal('campus_royale_infinite_elixir', String(enabled));
  }

  public loadTrayTheme(): TrayTheme {
    const saved = readLocal('qr_tray_theme');
    return saved === 'wood' || saved === 'royal' || saved === 'obsidian' ? saved : 'wood';
  }

  public saveTrayTheme(theme: TrayTheme): void {
    writeLocal('qr_tray_theme', theme);
  }

  public loadGraphicsConfig(): GraphicsConfig {
    const fallback: GraphicsConfig = { ...GRAPHICS_PRESET_MAP.high };
    const raw = readLocal(GRAPHICS_CONFIG_KEY);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as Partial<GraphicsConfig> | null;
      if (!parsed || typeof parsed !== 'object') return fallback;
      const preset =
        parsed.preset === 'ultra' ||
        parsed.preset === 'high' ||
        parsed.preset === 'medium' ||
        parsed.preset === 'low' ||
        parsed.preset === 'custom'
          ? parsed.preset
          : fallback.preset;
      const shadowQuality =
        parsed.shadowQuality === 'high' ||
        parsed.shadowQuality === 'medium' ||
        parsed.shadowQuality === 'off'
          ? parsed.shadowQuality
          : fallback.shadowQuality;
      const dprCap =
        parsed.dprCap === 2 || parsed.dprCap === 1.5 || parsed.dprCap === 1
          ? parsed.dprCap
          : fallback.dprCap;
      const particleDensity =
        parsed.particleDensity === 'full' || parsed.particleDensity === 'reduced'
          ? parsed.particleDensity
          : fallback.particleDensity;
      return {
        preset,
        shadowQuality,
        dprCap,
        antialias: typeof parsed.antialias === 'boolean' ? parsed.antialias : fallback.antialias,
        glassBlur: typeof parsed.glassBlur === 'boolean' ? parsed.glassBlur : fallback.glassBlur,
        particleDensity
      };
    } catch {
      return fallback;
    }
  }

  public saveGraphicsConfig(cfg: GraphicsConfig): void {
    writeLocal(GRAPHICS_CONFIG_KEY, JSON.stringify(cfg));
  }

  public normalizeGraphicsConfig(
    next: GraphicsConfig,
    explicitPreset?: Exclude<QualityPreset, 'custom'>
  ): GraphicsConfig {
    const matches = (a: GraphicsConfig, b: GraphicsConfig): boolean =>
      a.shadowQuality === b.shadowQuality &&
      a.dprCap === b.dprCap &&
      a.antialias === b.antialias &&
      a.glassBlur === b.glassBlur &&
      a.particleDensity === b.particleDensity;

    const preferred = explicitPreset ?? (next.preset !== 'custom' ? next.preset : undefined);
    if (preferred && matches(next, GRAPHICS_PRESET_MAP[preferred])) {
      return { ...next, preset: preferred };
    }
    const order: Array<Exclude<QualityPreset, 'custom'>> = ['high', 'ultra', 'medium', 'low'];
    for (const name of order) {
      if (matches(next, GRAPHICS_PRESET_MAP[name])) {
        return { ...next, preset: name };
      }
    }
    return { ...next, preset: 'custom' };
  }

  public loadOrCreateSessionId(): string {
    const key = 'campus_royale_session_id';
    const ss = getSessionStorage();
    try {
      const existing = ss?.getItem(key)?.trim();
      if (existing) return existing;
    } catch {
      // Ignore
    }
    const generated =
      typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    try {
      ss?.setItem(key, generated);
    } catch {
      // Ignore
    }
    return generated;
  }

  public loadResumeToken(): string | undefined {
    try {
      const trimmed = getSessionStorage()?.getItem('campus_royale_resume_token')?.trim();
      return trimmed || undefined;
    } catch {
      return undefined;
    }
  }

  public saveSessionCredentials(sessionId: string, resumeToken?: string): void {
    const ss = getSessionStorage();
    try {
      ss?.setItem('campus_royale_session_id', sessionId);
      if (resumeToken) {
        ss?.setItem('campus_royale_resume_token', resumeToken);
      }
    } catch {
      // Ignore
    }
  }

  public loadLastBgmSrc(track: string): string | null {
    return readLocal(`campus_royale_last_bgm_${track}`);
  }

  public saveLastBgmSrc(track: string, src: string): void {
    writeLocal(`campus_royale_last_bgm_${track}`, src);
  }
}
