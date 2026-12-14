export interface SplashDelegate {
  isMatchActive: () => boolean;
  isDisposed: () => boolean;
  isAudioUnlocked: () => boolean;
  unlockAudio: (timeoutMs: number) => Promise<boolean>;
  stopBgm: (fadeOutMs: number, clearDesired: boolean) => void;
  playSplashIntro: (opts: { forceReload: boolean; onBarkTrigger: () => void }) => Promise<{
    stage1CutMs: number;
    totalDurationMs: number;
    beatScale: number;
  }>;
  stopSplashIntro: () => void;
  preloadSfx: (forceReload?: boolean) => Promise<void>;
  preloadModelsWithProgress: (onProgress: (loaded: number, total: number) => void) => Promise<void>;
  onSplashFinished: () => void;
}

const SPLASH_TIPS: string[] = [
  '隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击',
  '布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺',
  '舞王僵尸落地就会召唤 3 只削弱野狗',
  '社团侦察机飞过河道可自动反隐排雷',
  '电磁脉冲弹即使看不见地刺也能盲扫排雷',
  '野狗血薄但攻速极快，适合低费拉扯与切后排'
];

/**
 * Original two-stage opening ceremony:
 * Stage 1: monochrome 2x2 character emblem ("野/狗/战/争") + sweep glint
 * Stage 2: key-art loading screen (loading-splash.jpg) + random tip + real warmup progress bar
 * Preserves strictly 0 skip buttons.
 */
export class SplashController {
  private readonly overlayEl = document.getElementById('splash-overlay')!;
  private readonly gateEl = document.getElementById('splash-gate')!;
  private readonly stageLogoEl = document.getElementById('splash-stage-logo')!;
  private readonly stageLoadingEl = document.getElementById('splash-stage-loading')!;
  private readonly progressFillEl = document.getElementById('splash-progress-fill')!;
  private readonly progressPctEl = document.getElementById('splash-progress-pct')!;
  private readonly tipEl = document.getElementById('splash-tip')!;

  private readonly delegate: SplashDelegate;
  private splashTimers: ReturnType<typeof setTimeout>[] = [];
  private splashProgressInterval: ReturnType<typeof setInterval> | null = null;
  private splashExitTimer: ReturnType<typeof setTimeout> | null = null;
  private splashActive = false;
  private splashRunId = 0;
  private animRafMap = new WeakMap<HTMLElement, Map<string, number>>();
  private gateCleanup: (() => void) | null = null;

  constructor(delegate: SplashDelegate) {
    this.delegate = delegate;
  }

  public isVisible(): boolean {
    return !this.overlayEl.classList.contains('hidden');
  }

  private restartCssAnimation(el: HTMLElement, cls: string): void {
    let map = this.animRafMap.get(el);
    if (!map) {
      map = new Map<string, number>();
      this.animRafMap.set(el, map);
    }
    const prevRaf = map.get(cls);
    if (prevRaf !== undefined) {
      cancelAnimationFrame(prevRaf);
      map.delete(cls);
    }
    el.classList.remove(cls);
    const id = requestAnimationFrame(() => {
      map?.delete(cls);
      el.classList.add(cls);
    });
    map.set(cls, id);
  }

  private clearSplashTimers(): void {
    for (const timer of this.splashTimers) clearTimeout(timer);
    this.splashTimers = [];
    if (this.splashProgressInterval) {
      clearInterval(this.splashProgressInterval);
      this.splashProgressInterval = null;
    }
  }

  private scheduleSplashTimer(fn: () => void, ms: number): void {
    this.splashTimers.push(setTimeout(fn, ms));
  }

  public async init(): Promise<void> {
    this.overlayEl.classList.remove('hidden', 'exiting');
    this.stageLogoEl.classList.add('hidden');
    this.stageLoadingEl.classList.add('hidden');

    const unlocked = this.delegate.isAudioUnlocked() || (await this.delegate.unlockAudio(120));
    if (this.delegate.isDisposed()) return;
    if (this.delegate.isMatchActive()) {
      this.finish(false);
      return;
    }
    if (unlocked) {
      void this.startSequence(false);
      return;
    }

    this.gateEl.classList.remove('hidden');
    let launched = false;
    const cleanup = (): void => {
      this.gateEl.removeEventListener('pointerdown', onTap);
      this.gateEl.removeEventListener('touchend', onTap);
      this.gateEl.removeEventListener('click', onTap);
      this.gateEl.removeEventListener('keydown', onKey);
      this.gateCleanup = null;
    };
    const launch = (): void => {
      if (launched || this.delegate.isDisposed()) return;
      launched = true;
      cleanup();
      void this.delegate.unlockAudio(250);
      if (this.delegate.isMatchActive()) {
        this.finish(false);
        return;
      }
      void this.startSequence(false);
    };
    const onTap = (): void => launch();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        launch();
      }
    };
    this.gateEl.addEventListener('pointerdown', onTap);
    this.gateEl.addEventListener('touchend', onTap);
    this.gateEl.addEventListener('click', onTap);
    this.gateEl.addEventListener('keydown', onKey);
    this.gateCleanup = cleanup;
  }

  public async startSequence(forceReload: boolean): Promise<void> {
    const runId = ++this.splashRunId;
    this.clearSplashTimers();
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    this.splashActive = true;
    this.delegate.stopBgm(220, true);

    this.gateEl.classList.add('hidden');
    this.overlayEl.classList.remove('hidden', 'exiting');
    this.stageLoadingEl.classList.add('hidden');
    this.stageLoadingEl.classList.remove('active', 'bark-accent');
    this.progressFillEl.style.width = '0%';
    this.progressPctEl.textContent = '0%';
    this.tipEl.textContent = SPLASH_TIPS[Math.floor(Math.random() * SPLASH_TIPS.length)];
    this.stageLogoEl.classList.remove('hidden', 'active', 'blackout');

    let glbLoaded = 0;
    let glbTotal = 14;
    let sfxDone = false;
    let assetsReady = false;
    let minDurationDone = false;
    let loadingStageShown = false;
    let stage2ShownAtMs = 0;
    let stage2DurationMs = 1800;
    let displayedPct = 0;

    const computeRealPct = (): number => {
      const glbFrac = glbTotal > 0 ? Math.min(1, glbLoaded / glbTotal) : 1;
      const pct = Math.round(glbFrac * 85 + (sfxDone ? 15 : 0));
      return assetsReady ? 100 : Math.min(99, pct);
    };

    const pushProgressUi = (minFloor = 0): void => {
      if (this.splashRunId !== runId || !this.splashActive || !loadingStageShown) return;
      const bothDone = minDurationDone && assetsReady;
      const elapsed = Math.max(0, Date.now() - stage2ShownAtMs);
      const timeCap = bothDone ? 100 : Math.min(98, Math.max(minFloor, Math.round((elapsed / stage2DurationMs) * 98)));
      const realFloor = assetsReady ? 98 : computeRealPct();
      const target = bothDone
        ? 100
        : Math.max(displayedPct, Math.min(98, Math.min(realFloor, timeCap)));
      if (target !== displayedPct) {
        displayedPct = target;
        this.progressFillEl.style.width = `${target}%`;
        this.progressPctEl.textContent = `${target}%`;
      }
    };

    const tryFinishSplash = (): void => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      if (minDurationDone && assetsReady) {
        pushProgressUi(100);
        this.finish(false);
      }
    };

    const glbWarmup = this.delegate
      .preloadModelsWithProgress((loaded, total) => {
        glbLoaded = loaded;
        glbTotal = Math.max(1, total);
        pushProgressUi();
      })
      .catch(() => {});

    const sfxWarmup = this.delegate
      .preloadSfx(forceReload)
      .then(() => {
        sfxDone = true;
        pushProgressUi();
      })
      .catch(() => {
        sfxDone = true;
        pushProgressUi();
      });

    void Promise.all([glbWarmup, sfxWarmup]).then(() => {
      assetsReady = true;
      pushProgressUi(100);
      tryFinishSplash();
    });

    const info = await this.delegate.playSplashIntro({
      forceReload,
      onBarkTrigger: () => {
        if (this.splashRunId !== runId || !this.splashActive) return;
        this.stageLoadingEl.classList.add('bark-accent');
      }
    });

    if (this.splashRunId !== runId || !this.splashActive) return;

    this.stageLogoEl.style.setProperty('--beat-scale', String(info.beatScale));
    this.restartCssAnimation(this.stageLogoEl, 'active');

    const blackoutMs = Math.max(900, info.stage1CutMs - 260);
    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      this.stageLogoEl.classList.add('blackout');
    }, blackoutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      loadingStageShown = true;
      stage2ShownAtMs = Date.now();
      stage2DurationMs = Math.max(1200, info.totalDurationMs - info.stage1CutMs - 100);
      this.stageLogoEl.classList.add('hidden');
      this.stageLoadingEl.classList.remove('hidden');
      this.restartCssAnimation(this.stageLoadingEl, 'active');
      pushProgressUi(8);
      if (this.splashProgressInterval) clearInterval(this.splashProgressInterval);
      this.splashProgressInterval = setInterval(() => pushProgressUi(8), 80);
    }, info.stage1CutMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      minDurationDone = true;
      tryFinishSplash();
    }, info.totalDurationMs);

    this.scheduleSplashTimer(() => {
      if (this.splashRunId !== runId || !this.splashActive) return;
      assetsReady = true;
      minDurationDone = true;
      tryFinishSplash();
    }, info.totalDurationMs + 4000);
  }

  public finish(stopAudio = false): void {
    if (!this.splashActive && this.overlayEl.classList.contains('hidden')) return;
    this.splashRunId++;
    this.splashActive = false;
    this.clearSplashTimers();
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    if (stopAudio) {
      this.delegate.stopSplashIntro();
    }
    this.gateEl.classList.add('hidden');
    this.delegate.onSplashFinished();

    if (stopAudio && this.delegate.isMatchActive()) {
      this.overlayEl.classList.add('hidden');
      this.overlayEl.classList.remove('exiting');
      return;
    }

    this.overlayEl.classList.add('exiting');
    this.splashExitTimer = setTimeout(() => {
      this.splashExitTimer = null;
      if (this.splashActive) return;
      this.overlayEl.classList.add('hidden');
      this.overlayEl.classList.remove('exiting');
    }, 360);
  }

  public dispose(): void {
    this.splashRunId++;
    this.splashActive = false;
    this.clearSplashTimers();
    if (this.splashExitTimer) {
      clearTimeout(this.splashExitTimer);
      this.splashExitTimer = null;
    }
    this.gateCleanup?.();
  }
}
