export interface IntroTrackConfig {
  src: string;
  volume: number;
  pitchSemitones: number;
  trimStart: number;
  trimEnd: number | null;
  delayMs?: number;
}

export interface AudioManifest {
  intro: {
    jingle: IntroTrackConfig;
    bark: IntroTrackConfig;
  };
}

const DEFAULT_MANIFEST: AudioManifest = {
  intro: {
    jingle: {
      src: '/audio/intro/jingle.mp3',
      volume: 1.0,
      pitchSemitones: -5,
      trimStart: 0,
      trimEnd: null
    },
    bark: {
      src: '/audio/intro/bark.mp3',
      delayMs: 2200,
      volume: 1.05,
      pitchSemitones: 0,
      trimStart: 0,
      trimEnd: null
    }
  }
};

function mergeTrack(
  base: IntroTrackConfig,
  raw?: Partial<IntroTrackConfig> | null
): IntroTrackConfig {
  if (!raw || typeof raw !== 'object') return { ...base };
  return {
    src: typeof raw.src === 'string' && raw.src.trim() ? raw.src : base.src,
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

export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private manifest: AudioManifest | null = null;
  private bufferCache = new Map<string, AudioBuffer | null>();
  private activeIntroNodes: AudioNode[] = [];
  private activeIntroTimers: ReturnType<typeof setTimeout>[] = [];
  private noiseBuffer: AudioBuffer | null = null;
  private barkShaperCurve: Float32Array<ArrayBuffer> | null = null;

  private getOrCreateCtx(): AudioContext | null {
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
    if (this.muted) return null;
    const ctx = this.getOrCreateCtx();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  public async unlockAudio(): Promise<boolean> {
    if (this.muted) return false;
    const ctx = this.getOrCreateCtx();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return ctx.state === 'running';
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
            jingle: mergeTrack(DEFAULT_MANIFEST.intro.jingle, raw?.intro?.jingle),
            bark: mergeTrack(DEFAULT_MANIFEST.intro.bark, raw?.intro?.bark)
          }
        };
        return this.manifest;
      }
    } catch {
      // Fallback to default manifest
    }
    this.manifest = {
      intro: {
        jingle: { ...DEFAULT_MANIFEST.intro.jingle },
        bark: { ...DEFAULT_MANIFEST.intro.bark }
      }
    };
    return this.manifest;
  }

  private async loadAudioBuffer(src: string, forceReload = false): Promise<AudioBuffer | null> {
    if (!forceReload && this.bufferCache.has(src)) {
      return this.bufferCache.get(src) ?? null;
    }
    const ctx = this.getOrCreateCtx();
    if (!ctx) return null;

    try {
      const res = await fetch(src, {
        cache: forceReload ? 'no-store' : 'default'
      });
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!res.ok || contentType.includes('text/html')) {
        this.bufferCache.set(src, null);
        return null;
      }
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        this.bufferCache.set(src, null);
        return null;
      }
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      this.bufferCache.set(src, decoded);
      return decoded;
    } catch {
      this.bufferCache.set(src, null);
      return null;
    }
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
    stage1DurationMs: number;
  }> {
    this.stopSplashIntro();

    const forceReload = Boolean(opts?.forceReload);
    const manifest = await this.loadManifest(forceReload);
    const jingleCfg = manifest.intro.jingle;
    const barkCfg = manifest.intro.bark;

    const [splashBuf, jingleBuf, barkBuf] = await Promise.all([
      this.loadAudioBuffer('/audio/intro/splash.mp3', forceReload),
      this.loadAudioBuffer(jingleCfg.src, forceReload),
      this.loadAudioBuffer(barkCfg.src, forceReload)
    ]);

    const barkDelayMs = Math.max(200, barkCfg.delayMs ?? 2200);

    if (splashBuf) {
      const stage1DurationMs = Math.max(1200, Math.round(splashBuf.duration * 1000) + 250);
      if (!this.muted) {
        await this.unlockAudio();
        this.playBuffer(splashBuf, {
          volume: 1.0,
          pitchSemitones: 0,
          trimStart: 0,
          trimEnd: null
        });
      }
      return {
        barkDelayMs,
        usedCustomJingle: true,
        usedCustomBark: true,
        stage1DurationMs
      };
    }

    const usedCustomJingle = Boolean(jingleBuf);
    const usedCustomBark = Boolean(barkBuf);
    const stage1DurationMs =
      !jingleBuf && !barkBuf
        ? barkDelayMs + 1080
        : Math.max(
            1200,
            Math.round(
              Math.max(
                jingleBuf ? this.getEffectiveDurationMs(jingleBuf, jingleCfg) : 2300,
                barkDelayMs + (barkBuf ? this.getEffectiveDurationMs(barkBuf, barkCfg) : 950)
              ) + 250
            )
          );

    if (this.muted) {
      const timer = setTimeout(() => {
        opts?.onBarkTrigger?.();
      }, barkDelayMs);
      this.activeIntroTimers.push(timer);
      return { barkDelayMs, usedCustomJingle, usedCustomBark, stage1DurationMs };
    }

    await this.unlockAudio();
    const ctx = this.ensureCtx();

    if (ctx) {
      if (jingleBuf) {
        this.playBuffer(jingleBuf, jingleCfg);
      } else {
        this.playSynthSupercellJingle(jingleCfg.pitchSemitones, jingleCfg.volume);
      }
    }

    const barkTimer = setTimeout(() => {
      opts?.onBarkTrigger?.();
      if (this.muted) return;
      if (barkBuf) {
        this.playBuffer(barkBuf, barkCfg);
      } else {
        this.playSynthDogBark(barkCfg.volume, barkCfg.pitchSemitones);
      }
    }, barkDelayMs);
    this.activeIntroTimers.push(barkTimer);

    return { barkDelayMs, usedCustomJingle, usedCustomBark, stage1DurationMs };
  }

  private playSynthSupercellJingle(pitchSemitones: number, volume: number): void {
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

    // Feedforward shimmer echo taps
    const echoSpecs = [
      { delay: 0.15, lpFreq: 2400, gain: 0.24 },
      { delay: 0.31, lpFreq: 1700, gain: 0.13 }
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

    // Phase 1 (0.00s - 0.38s * tScale): Warm low-mid punch + bubbly ascending flourish
    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(165 * rate, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(Math.max(28, 62 * rate), now + 0.2);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.6, now + 0.014);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(dryBus);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.24);
    this.trackIntroNode(thumpOsc);
    this.trackIntroNode(thumpGain);

    const flourishNotes = [523.25, 659.25, 783.99, 1046.5];
    const flourishTimes = [0.02, 0.08, 0.14, 0.21];
    flourishNotes.forEach((baseFreq, idx) => {
      const t0 = now + flourishTimes[idx] * tScale;
      const f = baseFreq * rate;

      const carrier = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const harmGain = ctx.createGain();
      const noteGain = ctx.createGain();

      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(f, t0);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(f * 2, t0);
      harmGain.gain.setValueAtTime(0.24, t0);

      mod.type = 'sine';
      mod.frequency.setValueAtTime(f * 3.01, t0);
      modGain.gain.setValueAtTime(f * 0.62, t0);
      modGain.gain.exponentialRampToValueAtTime(1, t0 + 0.13);

      noteGain.gain.setValueAtTime(0.0001, t0);
      noteGain.gain.linearRampToValueAtTime(idx === 3 ? 0.38 : 0.3, t0 + 0.01);
      noteGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.45);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(noteGain);
      harmonic.connect(harmGain);
      harmGain.connect(noteGain);
      noteGain.connect(dryBus);

      const stopAt = t0 + 0.47;
      mod.start(t0);
      carrier.start(t0);
      harmonic.start(t0);
      mod.stop(stopAt);
      carrier.stop(stopAt);
      harmonic.stop(stopAt);

      this.trackIntroNode(mod);
      this.trackIntroNode(modGain);
      this.trackIntroNode(carrier);
      this.trackIntroNode(harmonic);
      this.trackIntroNode(harmGain);
      this.trackIntroNode(noteGain);
    });

    // Phase 2 (0.48s - 0.96s * tScale): Bouncy melodic chime hook (E6 -> D6 -> C6 -> G5)
    const hookNotes = [1318.5, 1174.66, 1046.5, 783.99];
    const hookTimes = [0.48, 0.62, 0.76, 0.9];
    hookNotes.forEach((baseFreq, idx) => {
      const t0 = now + hookTimes[idx] * tScale;
      const f = baseFreq * rate;
      const decay = idx === 3 ? 0.48 : 0.36;

      const bodyOsc = ctx.createOscillator();
      const bellOsc = ctx.createOscillator();
      const bellGain = ctx.createGain();
      const noteGain = ctx.createGain();

      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(f * 0.5, t0);

      bellOsc.type = 'triangle';
      bellOsc.frequency.setValueAtTime(f, t0);
      bellGain.gain.setValueAtTime(0.7, t0);

      noteGain.gain.setValueAtTime(0.0001, t0);
      noteGain.gain.linearRampToValueAtTime(0.32, t0 + 0.012);
      noteGain.gain.exponentialRampToValueAtTime(0.001, t0 + decay);

      bodyOsc.connect(noteGain);
      bellOsc.connect(bellGain);
      bellGain.connect(noteGain);
      noteGain.connect(dryBus);

      const stopAt = t0 + decay + 0.03;
      bodyOsc.start(t0);
      bellOsc.start(t0);
      bodyOsc.stop(stopAt);
      bellOsc.stop(stopAt);

      this.trackIntroNode(bodyOsc);
      this.trackIntroNode(bellOsc);
      this.trackIntroNode(bellGain);
      this.trackIntroNode(noteGain);
    });

    // Phase 3 (1.06s - 2.30s * tScale): Iconic triumphant resolving shimmer chord
    const chordStart = now + 1.06 * tScale;
    const chordEnd = now + 2.3 * tScale;
    const padEnd = now + 2.25 * tScale;

    // Warm sub-bass root pad (C3 + C4 through 900Hz lowpass)
    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.setValueAtTime(900, chordStart);
    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, chordStart);
    padGain.gain.linearRampToValueAtTime(0.28, chordStart + 0.09);
    padGain.gain.exponentialRampToValueAtTime(0.0008, padEnd);
    padLp.connect(padGain);
    padGain.connect(dryBus);
    this.trackIntroNode(padLp);
    this.trackIntroNode(padGain);

    [130.81, 261.63].forEach((baseFreq) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq * rate, chordStart);
      osc.connect(padLp);
      osc.start(chordStart);
      osc.stop(padEnd + 0.03);
      this.trackIntroNode(osc);
    });

    // Sparkling resolving chord with dual detuned chorus (±6 cents) + bell chime attack
    const chordFreqs = [523.25, 783.99, 1046.5, 1318.5, 1567.98];
    chordFreqs.forEach((baseFreq, idx) => {
      const f = baseFreq * rate;

      [-6, 6].forEach((detuneCents) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, chordStart);
        osc.detune.setValueAtTime(detuneCents, chordStart);

        g.gain.setValueAtTime(0.0001, chordStart);
        g.gain.linearRampToValueAtTime(0.095, chordStart + 0.055);
        g.gain.exponentialRampToValueAtTime(0.0008, chordEnd);

        osc.connect(g);
        g.connect(dryBus);
        osc.start(chordStart);
        osc.stop(chordEnd + 0.04);
        this.trackIntroNode(osc);
        this.trackIntroNode(g);
      });

      // Bell chime attack accent on chord onset
      const chimeOsc = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.setValueAtTime(f, chordStart);
      chimeGain.gain.setValueAtTime(0.0001, chordStart);
      chimeGain.gain.linearRampToValueAtTime(idx >= 3 ? 0.16 : 0.12, chordStart + 0.012);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, chordStart + 0.55);
      chimeOsc.connect(chimeGain);
      chimeGain.connect(dryBus);
      chimeOsc.start(chordStart);
      chimeOsc.stop(chordStart + 0.58);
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

  public playDeploy(): void {
    this.tone(240, 420, 0.11, 'triangle', 0.07);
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
    this.tone(420, 260, 0.06, 'sawtooth', 0.04);
  }

  public playCrown(): void {
    this.tone(220, 880, 0.35, 'triangle', 0.11);
  }

  public playEnd(win: boolean): void {
    if (win) {
      this.tone(440, 660, 0.2, 'triangle', 0.09);
      setTimeout(() => this.tone(660, 880, 0.28, 'triangle', 0.09), 150);
    } else {
      this.tone(320, 140, 0.35, 'sawtooth', 0.08);
    }
  }
}
