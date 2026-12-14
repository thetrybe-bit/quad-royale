export interface IntroTrackConfig {
  src: string;
  volume: number;
  pitchSemitones: number;
  trimStart: number;
  trimEnd: number | null;
  delayMs?: number;
}

export type BgmTrackId = 'lobby' | 'battle' | 'overtime' | 'win' | 'lose';

export interface BgmTrackConfig {
  src: string | string[];
  volume: number;
  loop: boolean;
}

export interface SfxConfig {
  src: string | string[];
  volume: number;
  pitchSemitones?: number;
  pitchJitter?: number;
  cooldownMs?: number;
}

export interface AudioManifest {
  intro: {
    splashSrc?: string;
    jingle: IntroTrackConfig;
    bark: IntroTrackConfig;
  };
  bgm: Record<BgmTrackId, BgmTrackConfig>;
  sfx: Record<string, SfxConfig>;
}

const DEFAULT_SFX: Record<string, SfxConfig> = {
  princess_fire: {
    src: '/audio/sfx/towers/princess_fire.mp3',
    volume: 0.62,
    pitchSemitones: 1.0,
    pitchJitter: 0.65,
    cooldownMs: 70
  },
  princess_hit: {
    src: '/audio/sfx/towers/princess_hit.mp3',
    volume: 0.44,
    pitchSemitones: 0.5,
    pitchJitter: 0.8,
    cooldownMs: 60
  },
  king_fire: {
    src: '/audio/sfx/towers/princess_fire.mp3',
    volume: 0.76,
    pitchSemitones: -3.5,
    pitchJitter: 0.5,
    cooldownMs: 90
  },
  king_hit: {
    src: '/audio/sfx/towers/princess_hit.mp3',
    volume: 0.56,
    pitchSemitones: -3.0,
    pitchJitter: 0.6,
    cooldownMs: 70
  }
};

const DEFAULT_MANIFEST: AudioManifest = {
  intro: {
    splashSrc: '',
    jingle: {
      src: '/audio/intro/jingle.mp3',
      volume: 1.0,
      pitchSemitones: -4,
      trimStart: 0,
      trimEnd: null
    },
    bark: {
      src: '/audio/intro/bark.mp3',
      delayMs: 3590,
      volume: 1.05,
      pitchSemitones: 0,
      trimStart: 0,
      trimEnd: null
    }
  },
  bgm: {
    lobby: { src: ['/audio/bgm/lobby.mp3', '/audio/bgm/lobby_2.mp3'], volume: 0.42, loop: true },
    battle: { src: '/audio/bgm/battle.mp3', volume: 0.4, loop: true },
    overtime: { src: '/audio/bgm/overtime.mp3', volume: 0.46, loop: true },
    win: { src: '/audio/bgm/win.mp3', volume: 0.55, loop: false },
    lose: { src: '/audio/bgm/lose.mp3', volume: 0.5, loop: false }
  },
  sfx: DEFAULT_SFX
};

function mergeSfxTrack(base: SfxConfig | undefined, raw?: Partial<SfxConfig> | null): SfxConfig | null {
  if (!raw || typeof raw !== 'object') {
    return base ? { ...base, src: Array.isArray(base.src) ? [...base.src] : base.src } : null;
  }
  let mergedSrc: string | string[] = base
    ? Array.isArray(base.src)
      ? [...base.src]
      : base.src
    : '';
  if (typeof raw.src === 'string') {
    mergedSrc = raw.src.trim();
  } else if (Array.isArray(raw.src)) {
    mergedSrc = normalizeSrcList(raw.src);
  }
  if (!mergedSrc || (Array.isArray(mergedSrc) && mergedSrc.length === 0)) {
    return null;
  }
  return {
    src: mergedSrc,
    volume:
      typeof raw.volume === 'number' && Number.isFinite(raw.volume)
        ? raw.volume
        : (base?.volume ?? 0.6),
    pitchSemitones:
      typeof raw.pitchSemitones === 'number' && Number.isFinite(raw.pitchSemitones)
        ? raw.pitchSemitones
        : (base?.pitchSemitones ?? 0),
    pitchJitter:
      typeof raw.pitchJitter === 'number' && Number.isFinite(raw.pitchJitter)
        ? Math.max(0, raw.pitchJitter)
        : (base?.pitchJitter ?? 0),
    cooldownMs:
      typeof raw.cooldownMs === 'number' && Number.isFinite(raw.cooldownMs)
        ? Math.max(0, raw.cooldownMs)
        : (base?.cooldownMs ?? 60)
  };
}

function mergeSfxMap(raw?: Record<string, Partial<SfxConfig>> | null): Record<string, SfxConfig> {
  const out: Record<string, SfxConfig> = {};
  for (const [k, def] of Object.entries(DEFAULT_SFX)) {
    out[k] = { ...def, src: Array.isArray(def.src) ? [...def.src] : def.src };
  }
  if (raw && typeof raw === 'object') {
    for (const [k, item] of Object.entries(raw)) {
      const merged = mergeSfxTrack(out[k], item);
      if (merged) {
        out[k] = merged;
      } else if (item && typeof item === 'object' && 'src' in item) {
        delete out[k];
      }
    }
  }
  return out;
}

function normalizeSrcList(src: string | string[]): string[] {
  const arr = Array.isArray(src) ? src : [src];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

function mergeBgmTrack(
  base: BgmTrackConfig,
  raw?: Partial<BgmTrackConfig> | null
): BgmTrackConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      src: Array.isArray(base.src) ? [...base.src] : base.src
    };
  }
  let mergedSrc: string | string[] = Array.isArray(base.src) ? [...base.src] : base.src;
  if (typeof raw.src === 'string') {
    mergedSrc = raw.src.trim();
  } else if (Array.isArray(raw.src)) {
    mergedSrc = normalizeSrcList(raw.src);
  }
  return {
    src: mergedSrc,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? raw.volume : base.volume,
    loop: typeof raw.loop === 'boolean' ? raw.loop : base.loop
  };
}

function mergeTrack(
  base: IntroTrackConfig,
  raw?: Partial<IntroTrackConfig> | null
): IntroTrackConfig {
  if (!raw || typeof raw !== 'object') return { ...base };
  return {
    src: typeof raw.src === 'string' ? raw.src.trim() : base.src,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? raw.volume : base.volume,
    pitchSemitones:
      typeof raw.pitchSemitones === 'number' && Number.isFinite(raw.pitchSemitones)
        ? raw.pitchSemitones
        : base.pitchSemitones,
    trimStart:
      typeof raw.trimStart === 'number' && Number.isFinite(raw.trimStart)
        ? Math.max(0, raw.trimStart)
        : base.trimStart,
    trimEnd:
      raw.trimEnd === null
        ? null
        : typeof raw.trimEnd === 'number' && Number.isFinite(raw.trimEnd)
          ? raw.trimEnd
          : base.trimEnd,
    delayMs:
      typeof raw.delayMs === 'number' && Number.isFinite(raw.delayMs)
        ? raw.delayMs
        : base.delayMs
  };
}

interface BgmSlot {
  audio: HTMLAudioElement;
  src: string;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  pauseTimer: ReturnType<typeof setTimeout> | null;
}

interface AvailabilityEntry {
  ok: boolean;
  permanent: boolean;
  checkedAt: number;
}

interface BufferCacheEntry {
  buffer: AudioBuffer | null;
  permanentMiss: boolean;
  checkedAt: number;
}

const TRANSIENT_RETRY_MS = 10_000;

export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;
  public bgmMuted = false;

  private manifest: AudioManifest | null = null;
  private bufferCache = new Map<string, BufferCacheEntry>();
  private pendingBufferLoads = new Map<string, Promise<AudioBuffer | null>>();
  private activeIntroNodes: AudioNode[] = [];
  private activeIntroTimers: ReturnType<typeof setTimeout>[] = [];
  private introCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private introSeq = 0;
  private endJingleTimer: ReturnType<typeof setTimeout> | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private barkShaperCurve: Float32Array<ArrayBuffer> | null = null;

  private bgmAvailability = new Map<string, AvailabilityEntry>();
  private pendingAvailabilityChecks = new Map<string, Promise<boolean>>();
  private bgmSlots = new Map<string, BgmSlot>();
  private bgmRequestSeq = 0;
  private activeBgmTrack: BgmTrackId | null = null;
  private activeBgmSrc: string | null = null;
  private desiredBgmTrack: BgmTrackId | null = null;
  private desiredBgmSrc: string | null = null;
  private lastPickedBgmSrc = new Map<BgmTrackId, string>();
  private sfxLastPlayed = new Map<string, number>();
  private sfxPreloaded = false;
  private pausedByVisibility = false;
  private disposed = false;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      document.addEventListener('click', this.onGestureResume, { passive: true });
      document.addEventListener('touchend', this.onGestureResume, { passive: true });
      document.addEventListener('keydown', this.onGestureResume, { passive: true });
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (document.hidden) {
      if (this.activeBgmSrc) {
        this.pausedByVisibility = true;
        this.bgmRequestSeq++;
        this.fadeOutActiveBgm(120);
      }
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else {
      if (!this.muted && this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      if (this.pausedByVisibility) {
        this.pausedByVisibility = false;
        if (!this.muted && !this.bgmMuted && this.desiredBgmTrack) {
          void this.playBgm(this.desiredBgmTrack, { fadeInMs: 320, resumeCurrent: true });
        }
      }
    }
  };

  private readonly onGestureResume = (): void => {
    if (this.disposed || this.muted || (typeof document !== 'undefined' && document.hidden)) return;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        if (
          !this.disposed &&
          !this.muted &&
          !this.bgmMuted &&
          this.desiredBgmTrack &&
          !this.activeBgmSrc
        ) {
          void this.playBgm(this.desiredBgmTrack, { fadeInMs: 420, resumeCurrent: true });
        }
      }).catch(() => {});
    } else if (!this.bgmMuted && this.desiredBgmTrack && !this.activeBgmSrc && this.isAudioUnlocked()) {
      void this.playBgm(this.desiredBgmTrack, { fadeInMs: 420, resumeCurrent: true });
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bgmRequestSeq++;
    this.stopSplashIntro();
    if (this.endJingleTimer) {
      clearTimeout(this.endJingleTimer);
      this.endJingleTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      document.removeEventListener('click', this.onGestureResume);
      document.removeEventListener('touchend', this.onGestureResume);
      document.removeEventListener('keydown', this.onGestureResume);
    }
    for (const slot of this.bgmSlots.values()) {
      if (slot.pauseTimer) {
        clearTimeout(slot.pauseTimer);
        slot.pauseTimer = null;
      }
      try {
        slot.audio.pause();
        slot.audio.removeAttribute('src');
        slot.audio.load();
      } catch {
        // Ignore media teardown errors
      }
      try {
        slot.source.disconnect();
        slot.gain.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    }
    this.bgmSlots.clear();
    this.bufferCache.clear();
    this.pendingBufferLoads.clear();
    this.bgmAvailability.clear();
    this.pendingAvailabilityChecks.clear();
    this.activeBgmTrack = null;
    this.activeBgmSrc = null;
    this.desiredBgmTrack = null;
    this.desiredBgmSrc = null;
    if (this.ctx) {
      const ctxToClose = this.ctx;
      this.ctx = null;
      void ctxToClose.close().catch(() => {});
    }
  }

  private getOrCreateCtx(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    return this.ctx;
  }

  private ensureCtx(): AudioContext | null {
    if (this.disposed || this.muted) return null;
    const ctx = this.getOrCreateCtx();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  public async unlockAudio(timeoutMs = 150): Promise<boolean> {
    if (this.disposed || this.muted) return false;
    const ctx = this.getOrCreateCtx();
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    if (ctx.state === 'suspended') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise<void>((resolve) => setTimeout(resolve, Math.max(20, timeoutMs)))
        ]);
      } catch {
        return false;
      }
    }
    return this.isAudioUnlocked();
  }

  public isAudioUnlocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public async loadManifest(forceReload = false): Promise<AudioManifest> {
    if (this.manifest && !forceReload) {
      return this.manifest;
    }
    try {
      const res = await fetch('/audio/manifest.json', {
        cache: forceReload ? 'no-store' : 'default'
      });
      const contentType = res.headers.get('content-type') ?? '';
      if (res.ok && contentType.includes('json')) {
        const raw = (await res.json()) as Partial<AudioManifest> | null;
        this.manifest = {
          intro: {
            splashSrc: typeof raw?.intro?.splashSrc === 'string' ? raw.intro.splashSrc.trim() : '',
            jingle: mergeTrack(DEFAULT_MANIFEST.intro.jingle, raw?.intro?.jingle),
            bark: mergeTrack(DEFAULT_MANIFEST.intro.bark, raw?.intro?.bark)
          },
          bgm: {
            lobby: mergeBgmTrack(DEFAULT_MANIFEST.bgm.lobby, raw?.bgm?.lobby),
            battle: mergeBgmTrack(DEFAULT_MANIFEST.bgm.battle, raw?.bgm?.battle),
            overtime: mergeBgmTrack(DEFAULT_MANIFEST.bgm.overtime, raw?.bgm?.overtime),
            win: mergeBgmTrack(DEFAULT_MANIFEST.bgm.win, raw?.bgm?.win),
            lose: mergeBgmTrack(DEFAULT_MANIFEST.bgm.lose, raw?.bgm?.lose)
          },
          sfx: mergeSfxMap(raw?.sfx)
        };
        return this.manifest;
      }
    } catch {
      // Fallback to default manifest
    }
    this.manifest = {
      intro: {
        splashSrc: DEFAULT_MANIFEST.intro.splashSrc,
        jingle: { ...DEFAULT_MANIFEST.intro.jingle },
        bark: { ...DEFAULT_MANIFEST.intro.bark }
      },
      bgm: {
        lobby: { ...DEFAULT_MANIFEST.bgm.lobby },
        battle: { ...DEFAULT_MANIFEST.bgm.battle },
        overtime: { ...DEFAULT_MANIFEST.bgm.overtime },
        win: { ...DEFAULT_MANIFEST.bgm.win },
        lose: { ...DEFAULT_MANIFEST.bgm.lose }
      },
      sfx: mergeSfxMap(null)
    };
    return this.manifest;
  }

  public async preloadSfx(forceReload = false): Promise<void> {
    if (this.disposed || (this.sfxPreloaded && !forceReload)) return;
    const manifest = await this.loadManifest(forceReload);
    const urls = new Set<string>();
    for (const cfg of Object.values(manifest.sfx)) {
      for (const u of normalizeSrcList(cfg.src)) {
        urls.add(u);
      }
    }
    await Promise.all(Array.from(urls).map((u) => this.loadAudioBuffer(u, forceReload)));
    const hasTransientFailure = Array.from(urls).some((u) => {
      const entry = this.bufferCache.get(u);
      return !entry || (!entry.buffer && !entry.permanentMiss);
    });
    if (!hasTransientFailure) {
      this.sfxPreloaded = true;
    }
  }

  public playSfx(
    id: string,
    opts?: {
      pan?: number;
      volumeScale?: number;
      pitchOffset?: number;
      fallback?: () => void;
    }
  ): void {
    if (this.disposed || this.muted) return;
    const cfg = this.manifest ? this.manifest.sfx[id] : DEFAULT_MANIFEST.sfx[id];
    if (!cfg) {
      opts?.fallback?.();
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cooldown = cfg.cooldownMs ?? 60;
    const lastMs = this.sfxLastPlayed.get(id) ?? -Infinity;
    if (nowMs - lastMs < cooldown) return;
    this.sfxLastPlayed.set(id, nowMs);

    const candidates = normalizeSrcList(cfg.src);
    if (candidates.length === 0) {
      opts?.fallback?.();
      return;
    }

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    const cached = this.bufferCache.get(chosen);
    if (!cached) {
      void this.loadAudioBuffer(chosen);
      opts?.fallback?.();
      return;
    }

    if (!cached.buffer) {
      if (!cached.permanentMiss && Date.now() - cached.checkedAt >= TRANSIENT_RETRY_MS) {
        void this.loadAudioBuffer(chosen, false);
      }
      opts?.fallback?.();
      return;
    }

    const buffer = cached.buffer;

    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const jitter = cfg.pitchJitter ?? 0;
    const semitones =
      (cfg.pitchSemitones ?? 0) +
      (opts?.pitchOffset ?? 0) +
      (jitter > 0 ? (Math.random() * 2 - 1) * jitter : 0);
    source.playbackRate.value = Math.min(4, Math.max(0.25, Math.pow(2, semitones / 12)));

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0, cfg.volume * (opts?.volumeScale ?? 1)), now);

    source.connect(gain);
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.8, Math.min(0.8, opts?.pan ?? 0));
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    source.start(now);
  }

  public playTowerFire(
    role: 'king' | 'princess_left' | 'princess_right',
    opts?: { pan?: number; isMine?: boolean }
  ): void {
    const isKing = role === 'king';
    this.playSfx(isKing ? 'king_fire' : 'princess_fire', {
      pan: opts?.pan,
      volumeScale: opts?.isMine === false ? 0.74 : 1.0,
      fallback: () => this.playSynthCannonFire(isKing, opts?.pan)
    });
  }

  public playTowerHit(
    role: 'king' | 'princess_left' | 'princess_right',
    opts?: { pan?: number; isMine?: boolean }
  ): void {
    const isKing = role === 'king';
    this.playSfx(isKing ? 'king_hit' : 'princess_hit', {
      pan: opts?.pan,
      volumeScale: opts?.isMine === false ? 0.74 : 1.0,
      fallback: () => this.playSynthCannonHit(isKing, opts?.pan)
    });
  }

  private playSynthCannonFire(isKing: boolean, pan = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const out = ctx.createGain();
    out.gain.setValueAtTime(isKing ? 0.22 : 0.16, now);
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.8, Math.min(0.8, pan));
      out.connect(panner);
      panner.connect(ctx.destination);
    } else {
      out.connect(ctx.destination);
    }

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isKing ? 120 : 155, now);
    osc.frequency.exponentialRampToValueAtTime(isKing ? 38 : 48, now + 0.16);
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.85, now + 0.008);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(now);
    osc.stop(now + 0.22);

    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isKing ? 900 : 1200, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.18);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.55, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    noise.connect(lp);
    lp.connect(ng);
    ng.connect(out);
    noise.start(now);
    noise.stop(now + 0.21);
  }

  private playSynthCannonHit(isKing: boolean, pan = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isKing ? 95 : 120, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.12);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, now);
    gain.gain.setValueAtTime(isKing ? 0.14 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(lp);
    lp.connect(gain);
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.8, Math.min(0.8, pan));
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private async checkAudioAvailable(src: string): Promise<boolean> {
    const trimmed = src.trim();
    if (!trimmed) return false;

    const cached = this.bgmAvailability.get(trimmed);
    if (cached) {
      if (cached.ok || cached.permanent) return cached.ok;
      if (Date.now() - cached.checkedAt < TRANSIENT_RETRY_MS) return false;
    }

    const inflight = this.pendingAvailabilityChecks.get(trimmed);
    if (inflight) return inflight;

    const req = (async (): Promise<boolean> => {
      try {
        const res = await fetch(trimmed, { method: 'HEAD' });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        const isHtmlFallback = ct.includes('text/html');
        const ok = res.ok && !isHtmlFallback;
        const permanent = ok || res.status === 404 || res.status === 410 || isHtmlFallback;
        this.bgmAvailability.set(trimmed, { ok, permanent, checkedAt: Date.now() });
        return ok;
      } catch {
        this.bgmAvailability.set(trimmed, { ok: false, permanent: false, checkedAt: Date.now() });
        return false;
      } finally {
        this.pendingAvailabilityChecks.delete(trimmed);
      }
    })();

    this.pendingAvailabilityChecks.set(trimmed, req);
    return req;
  }

  private getLastPickedBgmSrc(track: BgmTrackId): string | null {
    const inMem = this.lastPickedBgmSrc.get(track);
    if (inMem) return inMem;
    try {
      const saved = window.localStorage.getItem(`campus_royale_last_bgm_${track}`);
      return saved || null;
    } catch {
      return null;
    }
  }

  private setLastPickedBgmSrc(track: BgmTrackId, src: string): void {
    this.lastPickedBgmSrc.set(track, src);
    try {
      window.localStorage.setItem(`campus_royale_last_bgm_${track}`, src);
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  private pickBgmSrc(track: BgmTrackId, available: string[]): string {
    if (available.length === 1) {
      this.setLastPickedBgmSrc(track, available[0]);
      return available[0];
    }
    const last = this.getLastPickedBgmSrc(track);
    const candidates = last ? available.filter((s) => s !== last) : available;
    const pool = candidates.length > 0 ? candidates : available;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    this.setLastPickedBgmSrc(track, chosen);
    return chosen;
  }

  private getOrCreateBgmSlot(src: string, loop: boolean, ctx: AudioContext): BgmSlot {
    const existing = this.bgmSlots.get(src);
    if (existing) {
      existing.audio.loop = loop;
      return existing;
    }

    const audio = new Audio(src);
    audio.loop = loop;
    audio.preload = 'auto';
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    source.connect(gain);
    gain.connect(ctx.destination);

    const slot: BgmSlot = {
      audio,
      src,
      source,
      gain,
      pauseTimer: null
    };
    this.bgmSlots.set(src, slot);
    return slot;
  }

  private fadeOutSlot(slot: BgmSlot, fadeOutMs: number): void {
    if (slot.pauseTimer) {
      clearTimeout(slot.pauseTimer);
      slot.pauseTimer = null;
    }

    const ctx = this.ctx;
    if (ctx) {
      const now = ctx.currentTime;
      const fadeSec = Math.max(0.02, fadeOutMs / 1000);
      slot.gain.gain.cancelScheduledValues(now);
      slot.gain.gain.setValueAtTime(slot.gain.gain.value, now);
      slot.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
    }

    slot.pauseTimer = setTimeout(() => {
      slot.pauseTimer = null;
      slot.audio.pause();
    }, Math.max(20, fadeOutMs) + 40);
  }

  private fadeOutActiveBgm(fadeOutMs: number, exceptSrc?: string | null): void {
    if (!exceptSrc || this.activeBgmSrc !== exceptSrc) {
      this.activeBgmTrack = null;
      this.activeBgmSrc = null;
    }
    for (const [src, slot] of this.bgmSlots.entries()) {
      if (exceptSrc && src === exceptSrc) continue;
      if (!slot.audio.paused || slot.gain.gain.value > 0.0005 || slot.pauseTimer) {
        this.fadeOutSlot(slot, fadeOutMs);
      }
    }
  }

  public async playBgm(
    track: BgmTrackId,
    opts?: {
      fadeInMs?: number;
      fadeOutMs?: number;
      keepCurrentIfMissing?: boolean;
      restart?: boolean;
      resumeCurrent?: boolean;
    }
  ): Promise<boolean> {
    if (this.disposed) return false;
    const seq = ++this.bgmRequestSeq;

    const manifest = await this.loadManifest();
    if (this.disposed || seq !== this.bgmRequestSeq) return false;

    const cfg = manifest.bgm[track];
    const candidates = normalizeSrcList(cfg.src);
    if (candidates.length === 0) {
      if (opts?.keepCurrentIfMissing) return false;
      this.desiredBgmTrack = track;
      this.desiredBgmSrc = null;
      this.fadeOutActiveBgm(opts?.fadeOutMs ?? 400);
      return false;
    }

    const checks = await Promise.all(
      candidates.map(async (src) => ((await this.checkAudioAvailable(src)) ? src : null))
    );
    if (this.disposed || seq !== this.bgmRequestSeq) return false;

    const available = checks.filter((s): s is string => s !== null);

    if (available.length === 0) {
      if (opts?.keepCurrentIfMissing) return false;
      this.desiredBgmTrack = track;
      this.desiredBgmSrc = null;
      this.fadeOutActiveBgm(opts?.fadeOutMs ?? 400);
      return false;
    }

    let targetSrc: string;
    if (
      opts?.resumeCurrent &&
      this.desiredBgmTrack === track &&
      this.desiredBgmSrc &&
      available.includes(this.desiredBgmSrc)
    ) {
      targetSrc = this.desiredBgmSrc;
    } else if (
      this.activeBgmTrack === track &&
      this.activeBgmSrc &&
      available.includes(this.activeBgmSrc) &&
      !opts?.restart
    ) {
      targetSrc = this.activeBgmSrc;
    } else {
      targetSrc = this.pickBgmSrc(track, available);
    }

    this.desiredBgmTrack = track;
    this.desiredBgmSrc = targetSrc;
    if (this.muted || this.bgmMuted || (typeof document !== 'undefined' && document.hidden)) {
      if (typeof document !== 'undefined' && document.hidden && !this.muted && !this.bgmMuted) {
        this.pausedByVisibility = true;
      }
      this.fadeOutActiveBgm(opts?.fadeOutMs ?? 200);
      return true;
    }

    await this.unlockAudio();
    if (this.disposed || seq !== this.bgmRequestSeq || this.muted || this.bgmMuted) return false;

    const ctx = this.ensureCtx();
    if (!ctx) return false;

    const slot = this.getOrCreateBgmSlot(targetSrc, cfg.loop, ctx);
    if (slot.pauseTimer) {
      clearTimeout(slot.pauseTimer);
      slot.pauseTimer = null;
    }

    const now = ctx.currentTime;
    const fadeInSec = Math.max(0.04, (opts?.fadeInMs ?? 700) / 1000);

    // Ensure no other orphaned BGM slot remains playing
    this.fadeOutActiveBgm(opts?.fadeOutMs ?? 450, targetSrc);

    if (this.activeBgmSrc === targetSrc && !slot.audio.paused && !opts?.restart) {
      slot.gain.gain.cancelScheduledValues(now);
      slot.gain.gain.setValueAtTime(slot.gain.gain.value, now);
      slot.gain.gain.linearRampToValueAtTime(cfg.volume, now + fadeInSec);
      this.activeBgmTrack = track;
      return true;
    }

    if (!cfg.loop || opts?.restart || slot.audio.paused) {
      try {
        slot.audio.currentTime = 0;
      } catch {
        // Ignore seek errors before metadata load
      }
    }

    const wasPaused = slot.audio.paused;
    try {
      await slot.audio.play();
    } catch {
      return false;
    }

    if (
      this.disposed ||
      seq !== this.bgmRequestSeq ||
      this.muted ||
      this.bgmMuted ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      slot.audio.pause();
      if (this.ctx) {
        const stopT = this.ctx.currentTime;
        slot.gain.gain.cancelScheduledValues(stopT);
        slot.gain.gain.setValueAtTime(0, stopT);
      }
      return false;
    }

    const t = ctx.currentTime;
    const startVal = wasPaused ? 0.0001 : Math.max(0.0001, slot.gain.gain.value);
    slot.gain.gain.cancelScheduledValues(t);
    slot.gain.gain.setValueAtTime(startVal, t);
    slot.gain.gain.linearRampToValueAtTime(cfg.volume, t + fadeInSec);

    this.activeBgmTrack = track;
    this.activeBgmSrc = targetSrc;
    return true;
  }

  public stopBgm(fadeOutMs = 350, clearDesired = true): void {
    this.bgmRequestSeq++;
    this.pausedByVisibility = false;
    if (clearDesired) {
      this.desiredBgmTrack = null;
      this.desiredBgmSrc = null;
    }
    this.fadeOutActiveBgm(fadeOutMs);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopSplashIntro();
      if (this.endJingleTimer) {
        clearTimeout(this.endJingleTimer);
        this.endJingleTimer = null;
      }
    }
    this.syncBgmMuteState();
  }

  public setBgmMuted(muted: boolean): void {
    this.bgmMuted = muted;
    this.syncBgmMuteState();
  }

  private syncBgmMuteState(): void {
    if (this.muted || this.bgmMuted) {
      this.bgmRequestSeq++;
      this.pausedByVisibility = false;
      this.fadeOutActiveBgm(160);
    } else if (this.desiredBgmTrack && !(typeof document !== 'undefined' && document.hidden)) {
      void this.playBgm(this.desiredBgmTrack, { fadeInMs: 450, resumeCurrent: true });
    }
  }

  private async loadAudioBuffer(src: string, forceReload = false): Promise<AudioBuffer | null> {
    if (this.disposed) return null;
    const trimmed = src.trim();
    if (!trimmed) {
      return null;
    }
    if (!forceReload) {
      const cached = this.bufferCache.get(trimmed);
      if (cached) {
        if (cached.buffer || cached.permanentMiss) {
          return cached.buffer;
        }
        if (Date.now() - cached.checkedAt < TRANSIENT_RETRY_MS) {
          return null;
        }
      }
      const inflight = this.pendingBufferLoads.get(trimmed);
      if (inflight) return inflight;
    }

    const ctx = this.getOrCreateCtx();
    if (!ctx) return null;

    const req = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(trimmed, {
          cache: forceReload ? 'no-store' : 'default'
        });
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        const isHtmlFallback = contentType.includes('text/html');
        if (!res.ok || isHtmlFallback) {
          const permanentMiss = res.status === 404 || res.status === 410 || isHtmlFallback;
          this.bufferCache.set(trimmed, {
            buffer: null,
            permanentMiss,
            checkedAt: Date.now()
          });
          return null;
        }
        const arrayBuf = await res.arrayBuffer();
        if (arrayBuf.byteLength === 0) {
          this.bufferCache.set(trimmed, {
            buffer: null,
            permanentMiss: true,
            checkedAt: Date.now()
          });
          return null;
        }
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        this.bufferCache.set(trimmed, {
          buffer: decoded,
          permanentMiss: false,
          checkedAt: Date.now()
        });
        return decoded;
      } catch {
        this.bufferCache.set(trimmed, {
          buffer: null,
          permanentMiss: false,
          checkedAt: Date.now()
        });
        return null;
      } finally {
        this.pendingBufferLoads.delete(trimmed);
      }
    })();

    this.pendingBufferLoads.set(trimmed, req);
    return req;
  }

  private trackIntroNode(node: AudioNode): void {
    this.activeIntroNodes.push(node);
  }

  private playBuffer(
    buffer: AudioBuffer,
    opts: {
      volume: number;
      pitchSemitones: number;
      trimStart?: number;
      trimEnd?: number | null;
    }
  ): AudioBufferSourceNode | null {
    const ctx = this.ensureCtx();
    if (!ctx) return null;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const rate = Math.min(4, Math.max(0.25, Math.pow(2, opts.pitchSemitones / 12)));
    source.playbackRate.value = rate;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0, opts.volume), now);

    source.connect(gain);
    gain.connect(ctx.destination);

    const offset = Math.max(0, Math.min(buffer.duration, opts.trimStart ?? 0));
    const hasEnd = typeof opts.trimEnd === 'number' && opts.trimEnd > offset;
    const duration = hasEnd ? Math.min(buffer.duration - offset, opts.trimEnd! - offset) : undefined;

    if (duration !== undefined && duration > 0) {
      source.start(now, offset, duration);
    } else {
      source.start(now, offset);
    }

    this.trackIntroNode(source);
    this.trackIntroNode(gain);
    return source;
  }

  public stopSplashIntro(): void {
    this.introSeq++;
    if (this.introCleanupTimer) {
      clearTimeout(this.introCleanupTimer);
      this.introCleanupTimer = null;
    }
    for (const timer of this.activeIntroTimers) {
      clearTimeout(timer);
    }
    this.activeIntroTimers = [];

    for (const node of this.activeIntroNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
      } catch {
        // Ignore already stopped sources
      }
      try {
        node.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    }
    this.activeIntroNodes = [];
  }

  private getEffectiveDurationMs(
    buffer: AudioBuffer,
    opts: { pitchSemitones?: number; trimStart?: number; trimEnd?: number | null }
  ): number {
    const offset = Math.max(0, Math.min(buffer.duration, opts.trimStart ?? 0));
    const end =
      typeof opts.trimEnd === 'number' && opts.trimEnd > offset
        ? Math.min(buffer.duration, opts.trimEnd)
        : buffer.duration;
    const rate = Math.min(4, Math.max(0.25, Math.pow(2, (opts.pitchSemitones ?? 0) / 12)));
    return Math.max(0, ((end - offset) / rate) * 1000);
  }

  public async playSplashIntro(opts?: {
    forceReload?: boolean;
    onBarkTrigger?: () => void;
  }): Promise<{
    barkDelayMs: number;
    usedCustomJingle: boolean;
    usedCustomBark: boolean;
    stage1CutMs: number;
    totalDurationMs: number;
    beatScale: number;
  }> {
    this.stopSplashIntro();
    const seq = this.introSeq;

    const forceReload = Boolean(opts?.forceReload);
    const manifest = await this.loadManifest(forceReload);
    const jingleCfg = manifest.intro.jingle;
    const barkCfg = manifest.intro.bark;
    const splashSrc = (manifest.intro.splashSrc ?? '').trim();

    const [splashBuf, jingleBuf, barkBuf] = await Promise.all([
      splashSrc ? this.loadAudioBuffer(splashSrc, forceReload) : Promise.resolve(null),
      this.loadAudioBuffer(jingleCfg.src, forceReload),
      this.loadAudioBuffer(barkCfg.src, forceReload)
    ]);

    const barkDelayMs = Math.max(200, barkCfg.delayMs ?? 2150);

    if (this.disposed || seq !== this.introSeq) {
      return {
        barkDelayMs,
        usedCustomJingle: Boolean(jingleBuf),
        usedCustomBark: Boolean(barkBuf),
        stage1CutMs: 2100,
        totalDurationMs: 3900,
        beatScale: 1.0
      };
    }

    if (splashBuf) {
      const totalMs = Math.max(2400, Math.round(splashBuf.duration * 1000));
      const stage1CutMs = Math.min(2400, Math.round(totalMs * 0.48));
      if (!this.muted) {
        await this.unlockAudio();
        if (this.disposed || seq !== this.introSeq || this.muted) {
          return {
            barkDelayMs,
            usedCustomJingle: true,
            usedCustomBark: true,
            stage1CutMs,
            totalDurationMs: totalMs,
            beatScale: 1.0
          };
        }
        this.playBuffer(splashBuf, {
          volume: 1.0,
          pitchSemitones: 0,
          trimStart: 0,
          trimEnd: null
        });
        this.introCleanupTimer = setTimeout(() => {
          if (seq === this.introSeq) this.stopSplashIntro();
        }, totalMs + 500);
      }
      return {
        barkDelayMs,
        usedCustomJingle: true,
        usedCustomBark: true,
        stage1CutMs,
        totalDurationMs: totalMs,
        beatScale: 1.0
      };
    }

    const usedCustomJingle = Boolean(jingleBuf);
    const usedCustomBark = Boolean(barkBuf);
    const jingleRate = Math.min(4, Math.max(0.25, Math.pow(2, jingleCfg.pitchSemitones / 12)));
    const beatScale = usedCustomJingle
      ? Number((Math.pow(2, -4 / 12) / jingleRate).toFixed(3))
      : 1.0;
    const stage1CutMs = jingleBuf
      ? Math.max(1200, Math.round((1.79 / jingleRate) * 1000))
      : 2100;

    const jingleEndMs = jingleBuf ? this.getEffectiveDurationMs(jingleBuf, jingleCfg) : 2100;
    const barkEndMs = barkDelayMs + (barkBuf ? this.getEffectiveDurationMs(barkBuf, barkCfg) : 950);
    const totalDurationMs = Math.max(
      stage1CutMs + 1800,
      Math.round(Math.max(jingleEndMs, barkEndMs) - 180)
    );

    if (this.muted) {
      const timer = setTimeout(() => {
        if (seq !== this.introSeq) return;
        opts?.onBarkTrigger?.();
      }, barkDelayMs);
      this.activeIntroTimers.push(timer);
      return {
        barkDelayMs,
        usedCustomJingle,
        usedCustomBark,
        stage1CutMs,
        totalDurationMs,
        beatScale
      };
    }

    await this.unlockAudio();
    if (this.disposed || seq !== this.introSeq || this.muted) {
      return {
        barkDelayMs,
        usedCustomJingle,
        usedCustomBark,
        stage1CutMs,
        totalDurationMs,
        beatScale
      };
    }
    const ctx = this.ensureCtx();

    if (ctx) {
      if (jingleBuf) {
        this.playBuffer(jingleBuf, jingleCfg);
      } else {
        this.playSynthCampusFanfare(jingleCfg.pitchSemitones, jingleCfg.volume);
      }
    }

    const barkTimer = setTimeout(() => {
      if (this.disposed || seq !== this.introSeq) return;
      opts?.onBarkTrigger?.();
      if (this.muted) return;
      if (barkBuf) {
        this.playBuffer(barkBuf, barkCfg);
      } else {
        this.playSynthDogBark(barkCfg.volume, barkCfg.pitchSemitones);
      }
    }, barkDelayMs);
    this.activeIntroTimers.push(barkTimer);

    const cleanupDelayMs = Math.max(totalDurationMs, Math.round(Math.max(jingleEndMs, barkEndMs))) + 550;
    this.introCleanupTimer = setTimeout(() => {
      if (seq === this.introSeq) this.stopSplashIntro();
    }, cleanupDelayMs);

    return {
      barkDelayMs,
      usedCustomJingle,
      usedCustomBark,
      stage1CutMs,
      totalDurationMs,
      beatScale
    };
  }

  /**
   * Original WebAudio campus chime + bell fanfare synced to the 4-character logo reveal.
   */
  private playSynthCampusFanfare(pitchSemitones: number, volume: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const rate = Math.min(4, Math.max(0.25, Math.pow(2, pitchSemitones / 12)));
    const tScale = pitchSemitones < 0 ? Math.min(1.25, 1 / Math.sqrt(rate)) : 1;

    const master = ctx.createGain();
    master.gain.setValueAtTime(Math.max(0.01, Math.min(1.8, volume)) * 0.44, now);
    master.connect(ctx.destination);
    this.trackIntroNode(master);

    const dryBus = ctx.createGain();
    dryBus.gain.setValueAtTime(1.0, now);
    dryBus.connect(master);
    this.trackIntroNode(dryBus);

    // Light courtyard stereo-feel delay taps
    const echoSpecs = [
      { delay: 0.14, lpFreq: 2600, gain: 0.22 },
      { delay: 0.29, lpFreq: 1850, gain: 0.11 }
    ];
    for (const tap of echoSpecs) {
      const delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.setValueAtTime(tap.delay, now);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(tap.lpFreq, now);
      const tapGain = ctx.createGain();
      tapGain.gain.setValueAtTime(tap.gain, now);

      dryBus.connect(delayNode);
      delayNode.connect(lp);
      lp.connect(tapGain);
      tapGain.connect(master);

      this.trackIntroNode(delayNode);
      this.trackIntroNode(lp);
      this.trackIntroNode(tapGain);
    }

    // Beat 1: Crisp snare/kick campus punch
    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(185 * rate, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(Math.max(32, 68 * rate), now + 0.18);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.55, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(dryBus);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.22);
    this.trackIntroNode(thumpOsc);
    this.trackIntroNode(thumpGain);

    // Phase 1 (0.02s - 0.36s): 4-note ascending campus bell arpeggio (D5 -> F#5 -> A5 -> D6)
    const chimeNotes = [587.33, 739.99, 880.0, 1174.66];
    const chimeTimes = [0.02, 0.12, 0.22, 0.34];
    chimeNotes.forEach((baseFreq, idx) => {
      const t0 = now + chimeTimes[idx] * tScale;
      const f = baseFreq * rate;

      const carrier = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const overGain = ctx.createGain();
      const noteGain = ctx.createGain();

      carrier.type = 'triangle';
      carrier.frequency.setValueAtTime(f, t0);

      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(f * 2, t0);
      overGain.gain.setValueAtTime(0.28, t0);

      noteGain.gain.setValueAtTime(0.0001, t0);
      noteGain.gain.linearRampToValueAtTime(idx === 3 ? 0.42 : 0.3, t0 + 0.01);
      noteGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.44);

      carrier.connect(noteGain);
      overtone.connect(overGain);
      overGain.connect(noteGain);
      noteGain.connect(dryBus);

      const stopAt = t0 + 0.47;
      carrier.start(t0);
      overtone.start(t0);
      carrier.stop(stopAt);
      overtone.stop(stopAt);

      this.trackIntroNode(carrier);
      this.trackIntroNode(overtone);
      this.trackIntroNode(overGain);
      this.trackIntroNode(noteGain);
    });

    // Phase 2 (0.50s - 0.90s): Playful campus marimba turnaround (B5 -> A5 -> F#5)
    const bounceNotes = [987.77, 880.0, 739.99];
    const bounceTimes = [0.5, 0.64, 0.78];
    bounceNotes.forEach((baseFreq, idx) => {
      const t0 = now + bounceTimes[idx] * tScale;
      const f = baseFreq * rate;
      const decay = 0.34;

      const woodOsc = ctx.createOscillator();
      const bellOsc = ctx.createOscillator();
      const bellGain = ctx.createGain();
      const noteGain = ctx.createGain();

      woodOsc.type = 'sine';
      woodOsc.frequency.setValueAtTime(f * 0.5, t0);

      bellOsc.type = 'triangle';
      bellOsc.frequency.setValueAtTime(f, t0);
      bellGain.gain.setValueAtTime(0.62, t0);

      noteGain.gain.setValueAtTime(0.0001, t0);
      noteGain.gain.linearRampToValueAtTime(0.28, t0 + 0.012);
      noteGain.gain.exponentialRampToValueAtTime(0.001, t0 + decay);

      woodOsc.connect(noteGain);
      bellOsc.connect(bellGain);
      bellGain.connect(noteGain);
      noteGain.connect(dryBus);

      const stopAt = t0 + decay + 0.03;
      woodOsc.start(t0);
      bellOsc.start(t0);
      woodOsc.stop(stopAt);
      bellOsc.stop(stopAt);

      this.trackIntroNode(woodOsc);
      this.trackIntroNode(bellOsc);
      this.trackIntroNode(bellGain);
      this.trackIntroNode(noteGain);
    });

    // Phase 3 (0.98s - 2.08s): Triumphant resolving D-major-9th campus chord
    const chordStart = now + 0.98 * tScale;
    const chordEnd = now + 2.08 * tScale;
    const padEnd = now + 2.02 * tScale;

    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.setValueAtTime(950, chordStart);
    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, chordStart);
    padGain.gain.linearRampToValueAtTime(0.28, chordStart + 0.08);
    padGain.gain.exponentialRampToValueAtTime(0.0008, padEnd);
    padLp.connect(padGain);
    padGain.connect(dryBus);
    this.trackIntroNode(padLp);
    this.trackIntroNode(padGain);

    [146.83, 293.66].forEach((baseFreq) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq * rate, chordStart);
      osc.connect(padLp);
      osc.start(chordStart);
      osc.stop(padEnd + 0.03);
      this.trackIntroNode(osc);
    });

    const chordFreqs = [587.33, 739.99, 880.0, 1174.66, 1318.51];
    chordFreqs.forEach((baseFreq, idx) => {
      const f = baseFreq * rate;

      [-5, 5].forEach((detuneCents) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, chordStart);
        osc.detune.setValueAtTime(detuneCents, chordStart);

        g.gain.setValueAtTime(0.0001, chordStart);
        g.gain.linearRampToValueAtTime(0.09, chordStart + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0008, chordEnd);

        osc.connect(g);
        g.connect(dryBus);
        osc.start(chordStart);
        osc.stop(chordEnd + 0.04);
        this.trackIntroNode(osc);
        this.trackIntroNode(g);
      });

      const chimeOsc = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.setValueAtTime(f, chordStart);
      chimeGain.gain.setValueAtTime(0.0001, chordStart);
      chimeGain.gain.linearRampToValueAtTime(idx >= 3 ? 0.16 : 0.11, chordStart + 0.012);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, chordStart + 0.52);
      chimeOsc.connect(chimeGain);
      chimeGain.connect(dryBus);
      chimeOsc.start(chordStart);
      chimeOsc.stop(chordStart + 0.55);
      this.trackIntroNode(chimeOsc);
      this.trackIntroNode(chimeGain);
    });
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  private getBarkShaperCurve(): Float32Array<ArrayBuffer> {
    if (this.barkShaperCurve) return this.barkShaperCurve;
    const samples = 256;
    const buf = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buf);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * 2.4);
    }
    this.barkShaperCurve = curve;
    return curve;
  }

  private playSynthDogBark(volume: number, pitchSemitones = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const rate = Math.min(2.5, Math.max(0.4, Math.pow(2, pitchSemitones / 12)));
    const master = ctx.createGain();
    master.gain.setValueAtTime(Math.max(0.01, Math.min(2.0, volume)) * 0.56, now);
    master.connect(ctx.destination);
    this.trackIntroNode(master);

    const barkBus = ctx.createGain();
    barkBus.gain.setValueAtTime(1.0, now);
    barkBus.connect(master);
    this.trackIntroNode(barkBus);

    // Subtle courtyard echo
    const echoDelay = ctx.createDelay(0.5);
    echoDelay.delayTime.setValueAtTime(0.095, now);
    const echoLp = ctx.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.setValueAtTime(1450, now);
    const echoGain = ctx.createGain();
    echoGain.gain.setValueAtTime(0.22, now);
    barkBus.connect(echoDelay);
    echoDelay.connect(echoLp);
    echoLp.connect(echoGain);
    echoGain.connect(master);
    this.trackIntroNode(echoDelay);
    this.trackIntroNode(echoLp);
    this.trackIntroNode(echoGain);

    const barks = [
      { offset: 0.0, lowFreq: 165, peakFreq: 275, endFreq: 112, dur: 0.21, formantScale: 1.0, amp: 0.95 },
      { offset: 0.27, lowFreq: 185, peakFreq: 310, endFreq: 128, dur: 0.2, formantScale: 1.08, amp: 0.88 },
      { offset: 0.57, lowFreq: 155, peakFreq: 265, endFreq: 98, dur: 0.32, formantScale: 0.95, amp: 1.0 }
    ];

    for (const b of barks) {
      const t0 = now + b.offset;
      const fScale = rate * b.formantScale;

      // Glottal sawtooth source with natural canine pitch envelope
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(b.lowFreq * rate, t0);
      osc.frequency.linearRampToValueAtTime(b.peakFreq * rate, t0 + 0.026);
      osc.frequency.exponentialRampToValueAtTime(Math.max(55, b.endFreq * rate), t0 + b.dur);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.getBarkShaperCurve();

      // 3 parallel bandpass formant filters (F1, F2, F3)
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(520 * fScale, t0);
      f1.frequency.exponentialRampToValueAtTime(285 * fScale, t0 + b.dur);
      f1.Q.value = 3.2;
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(1.0, t0);

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(1180 * fScale, t0);
      f2.frequency.exponentialRampToValueAtTime(640 * fScale, t0 + b.dur);
      f2.Q.value = 4.0;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.72, t0);

      const f3 = ctx.createBiquadFilter();
      f3.type = 'bandpass';
      f3.frequency.setValueAtTime(2400 * fScale, t0);
      f3.frequency.exponentialRampToValueAtTime(1500 * fScale, t0 + b.dur);
      f3.Q.value = 3.5;
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.32, t0);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, t0);
      env.gain.linearRampToValueAtTime(0.85 * b.amp, t0 + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, t0 + b.dur);

      osc.connect(shaper);
      shaper.connect(f1);
      shaper.connect(f2);
      shaper.connect(f3);
      f1.connect(g1);
      f2.connect(g2);
      f3.connect(g3);
      g1.connect(env);
      g2.connect(env);
      g3.connect(env);
      env.connect(barkBus);

      osc.start(t0);
      osc.stop(t0 + b.dur + 0.02);

      // Chest sub-oscillator for medium/large dog weight
      const chestOsc = ctx.createOscillator();
      chestOsc.type = 'triangle';
      chestOsc.frequency.setValueAtTime(b.lowFreq * 0.5 * rate, t0);
      chestOsc.frequency.linearRampToValueAtTime(b.peakFreq * 0.5 * rate, t0 + 0.026);
      chestOsc.frequency.exponentialRampToValueAtTime(Math.max(35, b.endFreq * 0.5 * rate), t0 + b.dur);
      const chestLp = ctx.createBiquadFilter();
      chestLp.type = 'lowpass';
      chestLp.frequency.setValueAtTime(360, t0);
      const chestGain = ctx.createGain();
      chestGain.gain.setValueAtTime(0.001, t0);
      chestGain.gain.linearRampToValueAtTime(0.25 * b.amp, t0 + 0.012);
      chestGain.gain.exponentialRampToValueAtTime(0.001, t0 + b.dur);
      chestOsc.connect(chestLp);
      chestLp.connect(chestGain);
      chestGain.connect(barkBus);
      chestOsc.start(t0);
      chestOsc.stop(t0 + b.dur + 0.02);

      // Filtered breathy snarl / attack noise burst
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.getNoiseBuffer(ctx);
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(1350 * fScale, t0);
      noiseFilter.Q.value = 1.5;
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, t0);
      noiseGain.gain.linearRampToValueAtTime(0.32 * b.amp, t0 + 0.007);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.048);

      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(barkBus);
      noiseSrc.start(t0);
      noiseSrc.stop(t0 + 0.055);

      this.trackIntroNode(osc);
      this.trackIntroNode(shaper);
      this.trackIntroNode(f1);
      this.trackIntroNode(g1);
      this.trackIntroNode(f2);
      this.trackIntroNode(g2);
      this.trackIntroNode(f3);
      this.trackIntroNode(g3);
      this.trackIntroNode(env);
      this.trackIntroNode(chestOsc);
      this.trackIntroNode(chestLp);
      this.trackIntroNode(chestGain);
      this.trackIntroNode(noiseSrc);
      this.trackIntroNode(noiseFilter);
      this.trackIntroNode(noiseGain);
    }
  }

  private tone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.08
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  public playMatchStartHorn(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Timpani double-hit base (authentic Clash Royale arena intro pulse)
    [
      { t: 0.0, f0: 122, f1: 44, amp: 0.25 },
      { t: 0.14, f0: 146, f1: 52, amp: 0.2 }
    ].forEach((hit) => {
      const t0 = now + hit.t;
      const drumOsc = ctx.createOscillator();
      const drumGain = ctx.createGain();
      drumOsc.type = 'triangle';
      drumOsc.frequency.setValueAtTime(hit.f0, t0);
      drumOsc.frequency.exponentialRampToValueAtTime(hit.f1, t0 + 0.24);
      drumGain.gain.setValueAtTime(0.001, t0);
      drumGain.gain.linearRampToValueAtTime(hit.amp, t0 + 0.01);
      drumGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      drumOsc.connect(drumGain);
      drumGain.connect(ctx.destination);
      drumOsc.start(t0);
      drumOsc.stop(t0 + 0.3);
    });

    const hitNoise = ctx.createBufferSource();
    hitNoise.buffer = this.getNoiseBuffer(ctx);
    const hitLp = ctx.createBiquadFilter();
    hitLp.type = 'lowpass';
    hitLp.frequency.setValueAtTime(920, now);
    hitLp.frequency.exponentialRampToValueAtTime(190, now + 0.15);
    const hitGain = ctx.createGain();
    hitGain.gain.setValueAtTime(0.14, now);
    hitGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    hitNoise.connect(hitLp);
    hitLp.connect(hitGain);
    hitGain.connect(ctx.destination);
    hitNoise.start(now);
    hitNoise.stop(now + 0.17);

    // Rising major-triad stadium brass fanfare (C4 -> E4 -> G4 -> C5)
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2050, now);
    lp.frequency.exponentialRampToValueAtTime(1280, now + 0.82);
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.17, now);
    lp.connect(bus);
    bus.connect(ctx.destination);

    const notes: Array<{ t: number; f: number; dur: number; amp: number }> = [
      { t: 0.02, f: 261.63, dur: 0.12, amp: 0.78 },
      { t: 0.13, f: 329.63, dur: 0.12, amp: 0.85 },
      { t: 0.24, f: 392.0, dur: 0.14, amp: 0.92 },
      { t: 0.36, f: 523.25, dur: 0.48, amp: 1.0 },
      { t: 0.36, f: 392.0, dur: 0.45, amp: 0.54 },
      { t: 0.36, f: 261.63, dur: 0.44, amp: 0.46 }
    ];

    for (const n of notes) {
      const t0 = now + n.t;
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(n.f, t0);
        osc.detune.setValueAtTime(detune, t0);
        g.gain.setValueAtTime(0.0005, t0);
        g.gain.linearRampToValueAtTime(0.28 * n.amp, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + n.dur);
        osc.connect(g);
        g.connect(lp);
        osc.start(t0);
        osc.stop(t0 + n.dur + 0.03);
      }
    }
  }

  public playDeploy(weight: 'heavy' | 'light' | 'spell' = 'light'): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (weight === 'heavy') {
      // Heavy unit / building slam: deep sub thud + stone crunch
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(112, now);
      sub.frequency.exponentialRampToValueAtTime(34, now + 0.22);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.24, now + 0.01);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      sub.connect(subGain);
      subGain.connect(ctx.destination);
      sub.start(now);
      sub.stop(now + 0.28);

      const punch = ctx.createOscillator();
      const punchGain = ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(180, now);
      punch.frequency.exponentialRampToValueAtTime(52, now + 0.16);
      punchGain.gain.setValueAtTime(0.14, now);
      punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      punch.connect(punchGain);
      punchGain.connect(ctx.destination);
      punch.start(now);
      punch.stop(now + 0.2);

      const noise = ctx.createBufferSource();
      noise.buffer = this.getNoiseBuffer(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now);
      lp.frequency.exponentialRampToValueAtTime(210, now + 0.2);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.15, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      noise.connect(lp);
      lp.connect(ng);
      ng.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.23);
      return;
    }

    if (weight === 'spell') {
      // Spell / trap release: crisp electric shimmer whoosh
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(920, now + 0.14);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.014);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);

      const noise = ctx.createBufferSource();
      noise.buffer = this.getNoiseBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100, now);
      bp.frequency.exponentialRampToValueAtTime(2600, now + 0.13);
      bp.Q.value = 2.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.08, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.15);
      return;
    }

    // Light unit deploy: crisp bright pop + subtle bell overtone
    const pop = ctx.createOscillator();
    const popGain = ctx.createGain();
    pop.type = 'triangle';
    pop.frequency.setValueAtTime(310, now);
    pop.frequency.exponentialRampToValueAtTime(560, now + 0.095);
    popGain.gain.setValueAtTime(0.001, now);
    popGain.gain.linearRampToValueAtTime(0.085, now + 0.008);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    pop.connect(popGain);
    popGain.connect(ctx.destination);
    pop.start(now);
    pop.stop(now + 0.12);

    const chime = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(880, now + 0.012);
    chime.frequency.exponentialRampToValueAtTime(1046.5, now + 0.09);
    chimeGain.gain.setValueAtTime(0.0008, now + 0.012);
    chimeGain.gain.linearRampToValueAtTime(0.042, now + 0.022);
    chimeGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
    chime.connect(chimeGain);
    chimeGain.connect(ctx.destination);
    chime.start(now + 0.012);
    chime.stop(now + 0.12);
  }

  public playCardCycle(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = this.sfxLastPlayed.get('__card_cycle') ?? -Infinity;
    if (nowMs - lastMs < 75) return;
    this.sfxLastPlayed.set('__card_cycle', nowMs);

    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Crisp card-flick slide
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1750, now);
    bp.frequency.exponentialRampToValueAtTime(3100, now + 0.06);
    bp.Q.value = 1.9;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.055, now + 0.01);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.075);

    const tick = ctx.createOscillator();
    const tg = ctx.createGain();
    tick.type = 'sine';
    tick.frequency.setValueAtTime(587.33, now + 0.012);
    tick.frequency.exponentialRampToValueAtTime(880, now + 0.07);
    tg.gain.setValueAtTime(0.0008, now + 0.012);
    tg.gain.linearRampToValueAtTime(0.036, now + 0.022);
    tg.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);
    tick.connect(tg);
    tg.connect(ctx.destination);
    tick.start(now + 0.012);
    tick.stop(now + 0.085);
  }

  public playElixirFull(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = this.sfxLastPlayed.get('__elixir_full') ?? -Infinity;
    if (nowMs - lastMs < 900) return;
    this.sfxLastPlayed.set('__elixir_full', nowMs);

    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    [
      { f: 880, amp: 0.048, dur: 0.22 },
      { f: 1318.51, amp: 0.036, dur: 0.26 }
    ].forEach((p, idx) => {
      const t0 = now + idx * 0.035;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.f, t0);
      g.gain.setValueAtTime(0.0008, t0);
      g.gain.linearRampToValueAtTime(p.amp, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + p.dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + p.dur + 0.02);
    });
  }

  public playDoubleElixirGong(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Deep resonant bronze arena gong (Clash Royale 60s remaining)
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.22, now);
    master.connect(ctx.destination);

    const partials: Array<{ f: number; endF: number; type: OscillatorType; amp: number; dur: number }> = [
      { f: 146.83, endF: 143.5, type: 'sine', amp: 0.62, dur: 1.35 },
      { f: 293.66, endF: 289.0, type: 'triangle', amp: 0.34, dur: 1.05 },
      { f: 415.0, endF: 408.0, type: 'sine', amp: 0.22, dur: 0.85 },
      { f: 587.33, endF: 582.0, type: 'sine', amp: 0.16, dur: 0.72 },
      { f: 822.0, endF: 810.0, type: 'sine', amp: 0.1, dur: 0.52 }
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.f, now);
      osc.frequency.exponentialRampToValueAtTime(p.endF, now + p.dur);
      g.gain.setValueAtTime(0.0008, now);
      g.gain.linearRampToValueAtTime(p.amp, now + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0008, now + p.dur);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + p.dur + 0.03);
    }

    // Metallic striker shimmer
    const strike = ctx.createBufferSource();
    strike.buffer = this.getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, now);
    bp.Q.value = 3.2;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.32, now + 0.008);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    strike.connect(bp);
    bp.connect(sg);
    sg.connect(master);
    strike.start(now);
    strike.stop(now + 0.24);
  }

  public playKingWake(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = this.sfxLastPlayed.get('__king_wake') ?? -Infinity;
    if (nowMs - lastMs < 650) return;
    this.sfxLastPlayed.set('__king_wake', nowMs);

    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Mechanical cannon lift whir + lock clank
    const lift = ctx.createOscillator();
    const liftLp = ctx.createBiquadFilter();
    const liftGain = ctx.createGain();
    lift.type = 'sawtooth';
    lift.frequency.setValueAtTime(140, now);
    lift.frequency.exponentialRampToValueAtTime(340, now + 0.17);
    liftLp.type = 'lowpass';
    liftLp.frequency.setValueAtTime(880, now);
    liftGain.gain.setValueAtTime(0.001, now);
    liftGain.gain.linearRampToValueAtTime(0.08, now + 0.025);
    liftGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    lift.connect(liftLp);
    liftLp.connect(liftGain);
    liftGain.connect(ctx.destination);
    lift.start(now);
    lift.stop(now + 0.21);

    // Metallic latch click at 0.16s
    const clank = ctx.createBufferSource();
    clank.buffer = this.getNoiseBuffer(ctx);
    const clankBp = ctx.createBiquadFilter();
    clankBp.type = 'bandpass';
    clankBp.frequency.setValueAtTime(2200, now + 0.16);
    clankBp.Q.value = 3.5;
    const clankGain = ctx.createGain();
    clankGain.gain.setValueAtTime(0.001, now + 0.16);
    clankGain.gain.linearRampToValueAtTime(0.11, now + 0.168);
    clankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
    clank.connect(clankBp);
    clankBp.connect(clankGain);
    clankGain.connect(ctx.destination);
    clank.start(now + 0.16);
    clank.stop(now + 0.24);

    // 2. Royal brass wake horn (G3 + D4 + G4)
    const hornStart = now + 0.14;
    const hornLp = ctx.createBiquadFilter();
    hornLp.type = 'lowpass';
    hornLp.frequency.setValueAtTime(1500, hornStart);
    hornLp.frequency.exponentialRampToValueAtTime(980, hornStart + 0.5);
    const hornBus = ctx.createGain();
    hornBus.gain.setValueAtTime(0.14, hornStart);
    hornLp.connect(hornBus);
    hornBus.connect(ctx.destination);

    [196.0, 293.66, 392.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, hornStart);
      osc.detune.setValueAtTime(idx === 1 ? 5 : -4, hornStart);
      g.gain.setValueAtTime(0.0008, hornStart);
      g.gain.linearRampToValueAtTime(idx === 2 ? 0.32 : 0.26, hornStart + 0.035);
      g.gain.exponentialRampToValueAtTime(0.0008, hornStart + 0.5);
      osc.connect(g);
      g.connect(hornLp);
      osc.start(hornStart);
      osc.stop(hornStart + 0.53);
    });
  }

  public playCrownStamp(index: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const clampedIdx = Math.max(0, Math.min(2, Math.trunc(index)));
    const roots = [523.25, 659.25, 783.99];
    const root = roots[clampedIdx];

    // Heavy metallic stamp thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(145 + clampedIdx * 18, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.13);
    thudGain.gain.setValueAtTime(0.001, now);
    thudGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.17);

    // Metallic stamp clang noise
    const clang = ctx.createBufferSource();
    clang.buffer = this.getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2100 + clampedIdx * 420, now);
    bp.Q.value = 3.2;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.11, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    clang.connect(bp);
    bp.connect(cg);
    cg.connect(ctx.destination);
    clang.start(now);
    clang.stop(now + 0.1);

    // Triumphant rising brassy bell harmonic chord
    const freqs = clampedIdx === 2 ? [root, root * 1.25, root * 1.5, root * 2] : [root, root * 1.5];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      const dur = clampedIdx === 2 ? 0.42 : 0.28;
      g.gain.setValueAtTime(0.0008, now);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.07, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    });
  }

  public playTrapPop(): void {
    this.tone(540, 180, 0.16, 'sawtooth', 0.09);
  }

  public playEmpBlast(): void {
    this.tone(360, 75, 0.25, 'square', 0.09);
  }

  public playSummon(): void {
    this.tone(330, 660, 0.18, 'sine', 0.08);
  }

  public playBite(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = this.sfxLastPlayed.get('__bite') ?? -Infinity;
    if (nowMs - lastMs < 130) return;
    this.sfxLastPlayed.set('__bite', nowMs);

    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.05);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    gain.gain.setValueAtTime(0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playCardReady(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = this.sfxLastPlayed.get('__card_ready') ?? -Infinity;
    if (nowMs - lastMs < 90) return;
    this.sfxLastPlayed.set('__card_ready', nowMs);

    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    [
      { t: 0, f: 1046.5, amp: 0.044, dur: 0.12 },
      { t: 0.026, f: 1567.98, amp: 0.032, dur: 0.14 }
    ].forEach((n) => {
      const t0 = now + n.t;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, t0);
      g.gain.setValueAtTime(0.0008, t0);
      g.gain.linearRampToValueAtTime(n.amp, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + n.dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.02);
    });
  }

  public playCrown(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Stone tower collapse rumble + debris crunch
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(102, now);
    boom.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(0.26, now + 0.012);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    boom.connect(boomGain);
    boomGain.connect(ctx.destination);
    boom.start(now);
    boom.stop(now + 0.4);

    const rubble = ctx.createBufferSource();
    rubble.buffer = this.getNoiseBuffer(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1450, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.34);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.22, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    rubble.connect(lp);
    lp.connect(rg);
    rg.connect(ctx.destination);
    rubble.start(now);
    rubble.stop(now + 0.38);

    // 2. Short triumphant brass crown-scored stinger (G4 -> C5)
    const hornLp = ctx.createBiquadFilter();
    hornLp.type = 'lowpass';
    hornLp.frequency.setValueAtTime(1800, now + 0.08);
    const hornBus = ctx.createGain();
    hornBus.gain.setValueAtTime(0.14, now + 0.08);
    hornLp.connect(hornBus);
    hornBus.connect(ctx.destination);

    [
      { t: 0.08, f: 392.0, dur: 0.14 },
      { t: 0.2, f: 523.25, dur: 0.34 },
      { t: 0.2, f: 659.25, dur: 0.34 }
    ].forEach((n) => {
      const t0 = now + n.t;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.f, t0);
      g.gain.setValueAtTime(0.0008, t0);
      g.gain.linearRampToValueAtTime(0.26, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + n.dur);
      osc.connect(g);
      g.connect(hornLp);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.03);
    });
  }

  public playCrownLand(): void {
    this.tone(660, 1046, 0.16, 'sine', 0.085);
  }

  public playCountdownTick(urgent = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Crisp clock tick woodblock click + tuned chime
    const click = ctx.createBufferSource();
    click.buffer = this.getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(urgent ? 2600 : 1900, now);
    bp.Q.value = 4.0;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(urgent ? 0.11 : 0.075, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    click.connect(bp);
    bp.connect(cg);
    cg.connect(ctx.destination);
    click.start(now);
    click.stop(now + 0.05);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = urgent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(urgent ? 1046.5 : 740, now);
    osc.frequency.exponentialRampToValueAtTime(urgent ? 880 : 620, now + 0.085);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(urgent ? 0.105 : 0.07, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);

    if (urgent) {
      const hi = ctx.createOscillator();
      const hg = ctx.createGain();
      hi.type = 'sine';
      hi.frequency.setValueAtTime(1567.98, now);
      hg.gain.setValueAtTime(0.05, now);
      hg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      hi.connect(hg);
      hg.connect(ctx.destination);
      hi.start(now);
      hi.stop(now + 0.09);
    }
  }

  public playEnd(win: boolean): void {
    if (this.endJingleTimer) {
      clearTimeout(this.endJingleTimer);
      this.endJingleTimer = null;
    }
    if (win) {
      this.tone(440, 660, 0.2, 'triangle', 0.09);
      this.endJingleTimer = setTimeout(() => {
        this.endJingleTimer = null;
        if (!this.disposed && !this.muted) {
          this.tone(660, 880, 0.28, 'triangle', 0.09);
        }
      }, 150);
    } else {
      this.tone(320, 140, 0.35, 'sawtooth', 0.08);
    }
  }
}
