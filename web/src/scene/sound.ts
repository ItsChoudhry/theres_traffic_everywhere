import type { BlockReason, LossReason, VehicleKind } from '../engine/types';
import type { RegionThemeId } from './RegionRegistry';

export interface AudioStatsSnapshot {
  enabled: boolean;
  unlocked: boolean;
  regionTheme: RegionThemeId | null;
  totalPlayed: number;
  activeVoices: number;
  maxConcurrentVoices: number;
  byKind: Record<string, number>;
}

export type RegionalInstrumentTimbre =
  | 'bamboo_koto'
  | 'santoor'
  | 'oud_qanun'
  | 'kalimba_balafon'
  | 'marimba_clave'
  | 'rhodes_vibes';

export interface RegionAudioProfile {
  readonly id: RegionThemeId;
  readonly timbre: RegionalInstrumentTimbre;
  /** 9-note consonant scale in Hz for sequential unit boarding pops. */
  readonly scale: readonly number[];
  readonly popDetuneSpread: number;
  /** Primary & big-vehicle departure arpeggios (4-note and 5-note). */
  readonly departNotes: readonly number[];
  readonly departNotesBig: readonly number[];
  readonly departShimmerRatio: number;
  /** Low tonic bass accent (Hz) layered softly on big vehicle departs & wins. */
  readonly bassRootHz: number;
  /** Warm harmony fifth (Hz) paired with bassRootHz on win fanfare pad. */
  readonly bassFifthHz: number;
  /** Victory fanfare melodic phrase (5–6 notes). */
  readonly winNotes: readonly number[];
  /** Extra-bay unlock 4-note fanfare. */
  readonly unlockNotes: readonly number[];
  /** Boom-gate open 3-note fanfare. */
  readonly gateNotes: readonly number[];
  /** Shuffle stereo riff (5 notes). */
  readonly shuffleNotes: readonly number[];
}

const DEFAULT_SCALE: readonly number[] = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
];

/**
 * Six region-distinct musical identities across the World Tour:
 * - Distinct key centers (C, D, Bb, G, A, F) so rotating worlds feels immediately fresh.
 * - Ear-friendly register (~349 Hz .. 1568 Hz) avoiding shrill highs on phone speakers/earbuds.
 * - Consonant multi-bus polyphony (no muddy clashes during simultaneous boarding cascades).
 */
export const REGION_AUDIO_PROFILES: Record<RegionThemeId, RegionAudioProfile> = {
  east_asia: {
    id: 'east_asia',
    timbre: 'bamboo_koto',
    // C Yo Pentatonic: C5, D5, F5, G5, A5, C6, D6, F6, G6
    scale: [523.25, 587.33, 698.46, 783.99, 880.0, 1046.5, 1174.66, 1396.91, 1567.98],
    popDetuneSpread: 0.0045,
    departNotes: [523.25, 587.33, 783.99, 1046.5],
    departNotesBig: [523.25, 698.46, 783.99, 1046.5, 1174.66],
    departShimmerRatio: 1.5, // Pure temple-bell fifth shimmer
    bassRootHz: 130.81, // C3 soft taiko/gong body
    bassFifthHz: 196.0, // G3
    winNotes: [523.25, 587.33, 698.46, 783.99, 1046.5],
    unlockNotes: [523.25, 698.46, 783.99, 1046.5],
    gateNotes: [587.33, 783.99, 1046.5],
    shuffleNotes: [523.25, 587.33, 698.46, 880.0, 783.99],
  },
  south_asia: {
    id: 'south_asia',
    timbre: 'santoor',
    // D Bhopali / Hamsadhwani brightness: D5, E5, F#5, A5, B5, C#6, D6, E6, F#6
    scale: [587.33, 659.25, 739.99, 880.0, 987.77, 1108.73, 1174.66, 1318.51, 1479.98],
    popDetuneSpread: 0.006,
    // Luminous Raga Kalyan resolution (G#5 -> A5 -> D6)
    departNotes: [587.33, 739.99, 830.61, 880.0],
    departNotesBig: [587.33, 739.99, 830.61, 880.0, 1174.66],
    departShimmerRatio: 2.006, // Sympathetic santoor/sitar octave shimmer
    bassRootHz: 146.83, // D3 tanpura/tabla body
    bassFifthHz: 220.0, // A3
    winNotes: [587.33, 659.25, 739.99, 830.61, 880.0, 1174.66],
    unlockNotes: [587.33, 739.99, 880.0, 1174.66],
    gateNotes: [659.25, 880.0, 1174.66],
    shuffleNotes: [587.33, 739.99, 880.0, 1174.66, 987.77],
  },
  middle_east: {
    id: 'middle_east',
    timbre: 'oud_qanun',
    // Sunny Bb Hijaz hexatonic: Bb4, B4, D5, F5, G5, Bb5, B5, D6, F6
    scale: [466.16, 493.88, 587.33, 698.46, 783.99, 932.33, 987.77, 1174.66, 1396.91],
    popDetuneSpread: 0.0055,
    departNotes: [466.16, 493.88, 587.33, 698.46],
    departNotesBig: [466.16, 493.88, 587.33, 698.46, 932.33],
    departShimmerRatio: 2.0, // Crisp qanun octave pluck
    bassRootHz: 116.54, // Bb2 warm oud body
    bassFifthHz: 174.61, // F3
    winNotes: [466.16, 493.88, 587.33, 698.46, 932.33],
    unlockNotes: [466.16, 587.33, 698.46, 932.33],
    gateNotes: [587.33, 698.46, 932.33],
    shuffleNotes: [466.16, 493.88, 587.33, 783.99, 698.46],
  },
  africa: {
    id: 'africa',
    timbre: 'kalimba_balafon',
    // Warm G Savanna Pentatonic: G4, A4, B4, D5, E5, G5, A5, B5, D6
    scale: [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77, 1174.66],
    popDetuneSpread: 0.0055,
    departNotes: [392.0, 493.88, 587.33, 783.99],
    departNotesBig: [392.0, 493.88, 587.33, 659.25, 783.99],
    departShimmerRatio: 2.0, // Resonant balafon octave ring
    bassRootHz: 196.0, // G3 warm gourd/djembe resonance
    bassFifthHz: 293.66, // D4
    winNotes: [392.0, 493.88, 587.33, 659.25, 783.99],
    unlockNotes: [392.0, 493.88, 587.33, 783.99],
    gateNotes: [493.88, 587.33, 783.99],
    shuffleNotes: [392.0, 493.88, 587.33, 783.99, 659.25],
  },
  latin_america: {
    id: 'latin_america',
    timbre: 'marimba_clave',
    // Sunny A Fiesta Major 6/9: A4, C#5, E5, F#5, G#5, A5, B5, C#6, E6
    scale: [440.0, 554.37, 659.25, 739.99, 830.61, 880.0, 987.77, 1108.73, 1318.51],
    popDetuneSpread: 0.0065,
    departNotes: [440.0, 554.37, 659.25, 880.0],
    departNotesBig: [440.0, 554.37, 659.25, 880.0, 1108.73],
    departShimmerRatio: 2.0, // Bright rosewood marimba octave
    bassRootHz: 110.0, // A2 warm fiesta bass
    bassFifthHz: 164.81, // E3
    winNotes: [440.0, 554.37, 659.25, 739.99, 880.0, 1108.73],
    unlockNotes: [440.0, 554.37, 659.25, 880.0],
    gateNotes: [554.37, 659.25, 880.0],
    shuffleNotes: [440.0, 554.37, 659.25, 880.0, 739.99],
  },
  america: {
    id: 'america',
    timbre: 'rhodes_vibes',
    // Upbeat F Soul-Jazz / Major-9: F4, G4, Ab4, A4, C5, D5, F5, G5, A5
    scale: [349.23, 392.0, 415.3, 440.0, 523.25, 587.33, 698.46, 783.99, 880.0],
    popDetuneSpread: 0.0055,
    // Luscious Fmaj7 / Fmaj9 metro jazz stingers
    departNotes: [349.23, 440.0, 523.25, 659.25],
    departNotesBig: [349.23, 440.0, 523.25, 659.25, 783.99],
    departShimmerRatio: 2.0, // Silky vibes bell shimmer
    bassRootHz: 174.61, // F3 warm electric-piano bass
    bassFifthHz: 261.63, // C4
    winNotes: [349.23, 440.0, 523.25, 659.25, 783.99, 1046.5],
    unlockNotes: [349.23, 440.0, 523.25, 698.46],
    gateNotes: [440.0, 523.25, 698.46],
    shuffleNotes: [349.23, 440.0, 523.25, 659.25, 587.33],
  },
};

const MAX_SOFT_VOICES = 28;
const MASTER_GAIN_ENABLED = 1.18;
const BAY_DETUNE_OFFSETS = [-1, 0.85, -0.5, 0, 0.5, -0.85, 1] as const;

/** Deterministic PRNG (Mulberry32) so cached noise & stereo room IR are 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Mobile-bulletproof, polyphonic Web Audio synthesizer with 6 regional acoustic palettes.
 *
 * Key mobile browser invariant (iOS Safari + Android Chrome):
 * AudioContext MUST be created, resumed, and triggered with a silent buffer
 * SYNCHRONOUSLY inside a user gesture (`touchstart` / `pointerdown` / `click`),
 * never lazily inside an async React `useEffect`.
 *
 * Acoustic design:
 * - Master chain: dry bus + subtle 0.24s warm stereo room convolver (13% wet)
 *   -> 48 Hz sub-rumble highpass -> gentle -2.8 dB @ 5.2 kHz warmth shelf
 *   -> punchy DynamicsCompressor -> destination (zero clipping, silky over earbuds).
 * - True-pitch onset scooping on boarding pops: fast 14ms scoop into exact scale frequency
 *   so regional scales (Yo, Bhopali/Kalyan, Hijaz, Kalimba, Marimba 6/9, Soul-Jazz) sing clearly.
 * - Symmetric 7-bay stereo panning centered cleanly on bay index 3.
 * - Zero per-sound buffer allocation (cached noise + stereo IR) & automatic node cleanup.
 */
export class SoundEngine {
  private ctx: BaseAudioContext | null = null;
  private dryBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private unlocked = false;
  private offlineMode = false;
  private listenersInstalled = false;
  private regionTheme: RegionThemeId | null = null;

  private activeVoices = 0;
  private maxConcurrentVoices = 0;
  private totalPlayed = 0;
  private readonly byKind: Record<string, number> = {};
  private readonly lastBayPopMs = new Map<number, number>();
  private lastDetachMs = 0;
  private lastUiClickMs = 0;
  private lastAmbulanceTickMs = 0;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      const target = enabled ? MASTER_GAIN_ENABLED : 0.0;
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.linearRampToValueAtTime(target, now + 0.015);
      } catch {
        this.masterGain.gain.setValueAtTime(target, now);
      }
    }
  }

  setRegionTheme(region: RegionThemeId | null): void {
    this.regionTheme = region;
  }

  getRegionTheme(): RegionThemeId | null {
    return this.regionTheme;
  }

  isUnlocked(): boolean {
    if (this.offlineMode) return true;
    return this.unlocked && this.ctx?.state === 'running';
  }

  getStats(): AudioStatsSnapshot {
    return {
      enabled: this.enabled,
      unlocked: this.isUnlocked(),
      regionTheme: this.regionTheme,
      totalPlayed: this.totalPlayed,
      activeVoices: this.activeVoices,
      maxConcurrentVoices: this.maxConcurrentVoices,
      byKind: { ...this.byKind },
    };
  }

  resetStats(): void {
    this.totalPlayed = 0;
    this.maxConcurrentVoices = this.activeVoices;
    for (const k of Object.keys(this.byKind)) {
      delete this.byKind[k];
    }
  }

  /**
   * Bind an external `BaseAudioContext` (such as `OfflineAudioContext` for acoustic
   * verification & WAV previews) using the exact same master bus & synthesis code.
   */
  attachOfflineContext(ctx: BaseAudioContext): void {
    this.ctx = ctx;
    this.offlineMode = true;
    this.unlocked = true;
    this.enabled = true;
    this.buildMasterGraph(ctx);
  }

  /**
   * Call once at app startup so the very first finger tap anywhere on screen
   * synchronously unlocks mobile audio (both iOS Safari and Android Chrome).
   */
  installAutoUnlock(): void {
    if (this.listenersInstalled || typeof window === 'undefined') return;
    this.listenersInstalled = true;

    const unlockHandler = () => {
      this.unlockSync();
    };

    window.addEventListener('touchstart', unlockHandler, { capture: true, passive: true });
    window.addEventListener('pointerdown', unlockHandler, { capture: true, passive: true });
    window.addEventListener('click', unlockHandler, { capture: true, passive: true });
    window.addEventListener('keydown', unlockHandler, { capture: true, passive: true });
  }

  /**
   * Synchronous user-gesture unlock ritual for iOS Safari & Android Chrome.
   */
  unlockSync(): void {
    if (typeof window === 'undefined' || this.offlineMode) return;
    const ctx = this.getOrCreateContext();
    if (!ctx) return;

    if (
      'resume' in ctx &&
      typeof ctx.resume === 'function' &&
      (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')
    ) {
      void ctx.resume().catch(() => {});
    }

    if (!this.unlocked) {
      try {
        // Play a 1-sample silent buffer inside the synchronous gesture stack to unlock iOS WebKit
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
        this.unlocked = true;
      } catch {
        // Ignore if browser rejects before gesture
      }
    }
  }

  private buildMasterGraph(ctx: BaseAudioContext): void {
    const sampleRate = ctx.sampleRate || 44100;
    const now = ctx.currentTime;

    // 1. Sub-rumble HPF -> gentle warmth high-shelf -> punchy glue compressor
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.setValueAtTime(48, now);
    hpf.Q.setValueAtTime(0.707, now);

    const warmthShelf = ctx.createBiquadFilter();
    warmthShelf.type = 'highshelf';
    warmthShelf.frequency.setValueAtTime(6500, now);
    warmthShelf.gain.setValueAtTime(-1.6, now);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-8.5, now);
    compressor.knee.setValueAtTime(10, now);
    compressor.ratio.setValueAtTime(5.0, now);
    compressor.attack.setValueAtTime(0.003, now);
    compressor.release.setValueAtTime(0.105, now);

    const master = ctx.createGain();
    master.gain.setValueAtTime(this.enabled ? MASTER_GAIN_ENABLED : 0.0, now);

    const dry = ctx.createGain();
    dry.gain.setValueAtTime(1.0, now);

    dry.connect(master);

    // 2. Subtle warm stereo room micro-reverb (one shared ConvolverNode on master bus)
    if (typeof ctx.createConvolver === 'function') {
      try {
        const irDurSec = 0.24;
        const irLen = Math.max(64, Math.floor(sampleRate * irDurSec));
        const preDelaySamples = Math.floor(sampleRate * 0.006);
        const irBuf = ctx.createBuffer(2, irLen, sampleRate);
        const rng = mulberry32(0x54524146); // "TRAF"
        for (let ch = 0; ch < 2; ch++) {
          const chData = irBuf.getChannelData(ch);
          let lp = 0;
          const alpha = 0.26; // Warm ~3.2 kHz roll-off baked straight into IR
          for (let i = preDelaySamples; i < irLen; i++) {
            const tSec = (i - preDelaySamples) / sampleRate;
            const env = Math.exp(-tSec * 15.5) * (1 - Math.exp(-tSec * 180));
            const white = rng() * 2 - 1;
            lp += alpha * (white - lp);
            chData[i] = lp * env * 0.62;
          }
        }
        const convolver = ctx.createConvolver();
        convolver.normalize = true;
        convolver.buffer = irBuf;

        const wetGain = ctx.createGain();
        wetGain.gain.setValueAtTime(0.1, now);

        dry.connect(convolver);
        convolver.connect(wetGain);
        wetGain.connect(master);
      } catch {
        // Fallback silently to crisp dry path if ConvolverNode unavailable
      }
    }

    master.connect(hpf);
    hpf.connect(warmthShelf);
    warmthShelf.connect(compressor);
    compressor.connect(ctx.destination);

    this.dryBus = dry;
    this.masterGain = master;

    // 3. Cached 0.5s deterministic white noise buffer reused across all noise bursts
    const noiseLen = Math.max(64, Math.floor(sampleRate * 0.5));
    const buf = ctx.createBuffer(1, noiseLen, sampleRate);
    const data = buf.getChannelData(0);
    const noiseRng = mulberry32(0x42555331);
    for (let i = 0; i < noiseLen; i++) {
      data[i] = noiseRng() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private getOrCreateContext(): BaseAudioContext | null {
    if (this.offlineMode) return this.ctx;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.buildMasterGraph(this.ctx);
    }
    return this.ctx;
  }

  private readyOutput(kind: string, priority: 'high' | 'normal' = 'normal'): {
    ctx: BaseAudioContext;
    out: GainNode;
  } | null {
    if (!this.enabled || !this.unlocked) return null;
    const ctx = this.getOrCreateContext();
    if (!ctx || !this.dryBus) return null;
    if (!this.offlineMode) {
      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        if ('resume' in ctx && typeof ctx.resume === 'function') {
          void ctx.resume().catch(() => {});
        }
        return null;
      }
      if (ctx.state !== 'running') {
        return null;
      }
      if (priority === 'normal' && this.activeVoices >= MAX_SOFT_VOICES) {
        return null;
      }
    }
    this.totalPlayed += 1;
    this.byKind[kind] = (this.byKind[kind] ?? 0) + 1;
    return { ctx, out: this.dryBus };
  }

  private connectWithOptionalPan(
    ctx: BaseAudioContext,
    node: AudioNode,
    out: GainNode,
    pan = 0,
  ): AudioNode | null {
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.65, Math.min(0.65, pan)), ctx.currentTime);
      node.connect(panner);
      panner.connect(out);
      return panner;
    }
    node.connect(out);
    return null;
  }

  private trackVoice(src: OscillatorNode | AudioBufferSourceNode, cleanupNodes: AudioNode[]): void {
    this.activeVoices += 1;
    if (this.activeVoices > this.maxConcurrentVoices) {
      this.maxConcurrentVoices = this.activeVoices;
    }
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      for (const n of cleanupNodes) {
        try {
          n.disconnect();
        } catch {
          // Ignore already disconnected nodes
        }
      }
    };
  }

  private safeStart(ctx: BaseAudioContext, startTime: number): number {
    return this.offlineMode ? Math.max(0, startTime) : Math.max(ctx.currentTime + 0.001, startTime);
  }

  private scheduleTone(
    ctx: BaseAudioContext,
    out: GainNode,
    opts: {
      type: OscillatorType;
      startTime: number;
      duration: number;
      freqStart: number;
      /** Optional fast onset pitch target (reached at `pitchScoopSec`, then held cleanly on pitch). */
      freqScoopTo?: number;
      pitchScoopSec?: number;
      freqEnd?: number;
      peakGain: number;
      attack?: number;
      pan?: number;
      lowpassHz?: number;
      lowpassEndHz?: number;
    },
  ): void {
    const start = this.safeStart(ctx, opts.startTime);
    const dur = Math.max(0.015, opts.duration);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const cleanup: AudioNode[] = [osc, gain];

    osc.type = opts.type;
    const fStart = Math.max(30, opts.freqStart);
    osc.frequency.setValueAtTime(fStart, start);

    if (opts.freqScoopTo !== undefined && opts.pitchScoopSec !== undefined) {
      const scoopEnd = start + Math.min(dur * 0.55, Math.max(0.005, opts.pitchScoopSec));
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, opts.freqScoopTo), scoopEnd);
      if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqScoopTo) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(30, opts.freqEnd),
          start + dur * 0.9,
        );
      }
    } else if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(30, opts.freqEnd),
        start + dur * 0.86,
      );
    }

    const attack = Math.min(dur * 0.45, Math.max(0.002, opts.attack ?? 0.007));
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(opts.peakGain, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0005, start + dur);
    gain.gain.linearRampToValueAtTime(0.00001, start + dur + 0.008);

    if (opts.lowpassHz) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.max(80, opts.lowpassHz), start);
      if (opts.lowpassEndHz !== undefined && opts.lowpassEndHz !== opts.lowpassHz) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(80, opts.lowpassEndHz),
          start + dur * 0.85,
        );
      }
      osc.connect(filter);
      filter.connect(gain);
      cleanup.push(filter);
    } else {
      osc.connect(gain);
    }

    const panner = this.connectWithOptionalPan(ctx, gain, out, opts.pan ?? 0);
    if (panner) cleanup.push(panner);

    this.trackVoice(osc, cleanup);
    osc.start(start);
    osc.stop(start + dur + 0.012);
  }

  private scheduleNoiseBurst(
    ctx: BaseAudioContext,
    out: GainNode,
    opts: {
      startTime: number;
      duration: number;
      peakGain: number;
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q?: number;
      pan?: number;
    },
  ): void {
    if (!this.noiseBuffer) return;
    const start = this.safeStart(ctx, opts.startTime);
    const maxBufDur = Math.max(0.05, this.noiseBuffer.duration - 0.02);
    const dur = Math.min(Math.max(0.012, opts.duration), maxBufDur);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.frequency.setValueAtTime(Math.max(60, opts.freqStart), start);
    if (opts.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(60, opts.freqEnd),
        start + dur,
      );
    }
    if (opts.q !== undefined) {
      filter.Q.setValueAtTime(opts.q, start);
    }

    const gain = ctx.createGain();
    const attack = Math.min(dur * 0.35, 0.006);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(opts.peakGain, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0005, start + dur);
    gain.gain.linearRampToValueAtTime(0.00001, start + dur + 0.008);

    const cleanup: AudioNode[] = [src, filter, gain];
    src.connect(filter);
    filter.connect(gain);
    const panner = this.connectWithOptionalPan(ctx, gain, out, opts.pan ?? 0);
    if (panner) cleanup.push(panner);

    this.trackVoice(src, cleanup);
    src.start(start);
    src.stop(start + dur + 0.012);
  }

  private activeProfile(): RegionAudioProfile | null {
    return this.regionTheme ? REGION_AUDIO_PROFILES[this.regionTheme] : null;
  }

  /**
   * Symmetric 7-bay stereo pan centered at index 3:
   * bay 0 -> -0.48, bay 1 -> -0.32, bay 2 -> -0.16, bay 3 -> 0.0,
   * bay 4 -> +0.16, bay 5 -> +0.32, bay 6 -> +0.48.
   */
  bayPan(apronIndex: number): number {
    return Math.max(-0.48, Math.min(0.48, (apronIndex - 3) * 0.16));
  }

  /**
   * Signature crisp bubble-marimba pop fired right as each individual unit hops into a bus!
   * Uses a fast 14ms onset pitch scoop into the exact regional scale pitch so players
   * feel both tactile pop bite AND hear the regional musical scale sing clearly.
   */
  playUnitBoardPop(unitIndex = 0, apronIndex = 0, scheduledTime?: number): void {
    if (!this.offlineMode) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const prevBayMs = this.lastBayPopMs.get(apronIndex) ?? 0;
      if (nowMs - prevBayMs < 18) return;
      this.lastBayPopMs.set(apronIndex, nowMs);
    }

    const audio = this.readyOutput('unitBoardPop', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;

    // Tiny micro-jitter (0..8ms) keeps simultaneous multi-bay arrivals sparkling instead of phasing
    const jitter = (Math.abs(apronIndex) % 3) * 0.004;
    const t = (scheduledTime ?? ctx.currentTime) + jitter;
    const pan = this.bayPan(apronIndex);

    // Smoothly wrap higher waves so 40-seat coaches stay sweet & musical without getting shrill
    const profile = this.activeProfile();
    const scale = profile ? profile.scale : DEFAULT_SCALE;
    const step =
      unitIndex < scale.length
        ? unitIndex
        : 3 + ((unitIndex - scale.length) % (scale.length - 3));
    const spread = profile ? profile.popDetuneSpread : 0.0055;
    const bayIdx = Math.max(0, Math.min(6, Math.round(apronIndex)));
    const bayDetune = 1 + BAY_DETUNE_OFFSETS[bayIdx] * spread;
    const base = scale[step] * bayDetune;

    const timbre: RegionalInstrumentTimbre = profile?.timbre ?? 'marimba_clave';

    switch (timbre) {
      case 'bamboo_koto': {
        // East Asia: crisp bamboo bar + silky koto octave pluck + micro wooden knock
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.084,
          freqStart: base * 0.91,
          freqScoopTo: base,
          pitchScoopSec: 0.012,
          peakGain: 0.22,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.028,
          freqStart: base * 2.76, // Authentic struck bamboo woodbar 2nd partial
          peakGain: 0.068,
          attack: 0.002,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t + 0.002,
          duration: 0.052,
          freqStart: base * 2.0,
          peakGain: 0.052,
          attack: 0.003,
          lowpassHz: Math.min(5400, base * 4.2),
          pan,
        });
        this.scheduleNoiseBurst(ctx, out, {
          startTime: t,
          duration: 0.014,
          peakGain: 0.032,
          filterType: 'bandpass',
          freqStart: 2450,
          freqEnd: 1850,
          q: 2.2,
          pan,
        });
        break;
      }

      case 'santoor': {
        // South Asia: hammered-dulcimer fundamental + shimmering double-course jawari chorus
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t,
          duration: 0.088,
          freqStart: base * 0.91,
          freqScoopTo: base,
          pitchScoopSec: 0.012,
          peakGain: 0.2,
          attack: 0.004,
          lowpassHz: Math.min(5400, base * 3.8),
          pan,
        });
        // Sympathetic double-string chorus (+10 cents)
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t + 0.002,
          duration: 0.094,
          freqStart: base * 1.006,
          peakGain: 0.088,
          attack: 0.005,
          pan,
        });
        // Bright hammered octave ping
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.056,
          freqStart: base * 2.008,
          peakGain: 0.064,
          attack: 0.002,
          pan,
        });
        break;
      }

      case 'oud_qanun': {
        // Middle East: crisp plucked oud string (dynamic lowpass sweep) + warm fifth resonance
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t,
          duration: 0.092,
          freqStart: base * 0.91,
          freqScoopTo: base,
          pitchScoopSec: 0.012,
          peakGain: 0.23,
          attack: 0.0025,
          lowpassHz: Math.min(6200, base * 5.2),
          lowpassEndHz: Math.min(2800, base * 1.75),
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.05,
          freqStart: base * 1.5, // Warm oud fifth resonance
          peakGain: 0.072,
          attack: 0.003,
          pan,
        });
        this.scheduleNoiseBurst(ctx, out, {
          startTime: t,
          duration: 0.012,
          peakGain: 0.028,
          filterType: 'bandpass',
          freqStart: 2050,
          freqEnd: 1400,
          q: 1.8,
          pan,
        });
        break;
      }

      case 'kalimba_balafon': {
        // Africa: warm woody thumb-piano fundamental + metallic ~2.96x kalimba tine ring
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.095,
          freqStart: base * 0.92,
          freqScoopTo: base,
          pitchScoopSec: 0.012,
          peakGain: 0.23,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.044,
          freqStart: base * 2.96, // Authentic kalimba tine harmonic
          peakGain: 0.074,
          attack: 0.002,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t,
          duration: 0.052,
          freqStart: base * 2.0,
          peakGain: 0.05,
          attack: 0.003,
          lowpassHz: base * 3.0,
          pan,
        });
        break;
      }

      case 'marimba_clave': {
        // Latin America: warm rosewood marimba fundamental + concert-bar 4.0x 2nd mode + warm octave
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.086,
          freqStart: base * 0.91,
          freqScoopTo: base,
          pitchScoopSec: 0.012,
          peakGain: 0.23,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.026,
          freqStart: Math.min(5200, base * 4.0), // Concert marimba arch-tuned 2-octave overtone
          peakGain: 0.058,
          attack: 0.002,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t,
          duration: 0.044,
          freqStart: base * 2.0,
          peakGain: 0.055,
          attack: 0.003,
          lowpassHz: base * 3.5,
          pan,
        });
        break;
      }

      case 'rhodes_vibes': {
        // America: silky electric-piano Rhodes fundamental + glossy bell 2.0x + gentle 3.0x tine
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.1,
          freqStart: base * 0.93,
          freqScoopTo: base,
          pitchScoopSec: 0.011,
          peakGain: 0.24,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.072,
          freqStart: base * 2.0,
          peakGain: 0.098,
          attack: 0.003,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: t,
          duration: 0.038,
          freqStart: base * 3.0,
          peakGain: 0.05,
          attack: 0.002,
          lowpassHz: 4600,
          pan,
        });
        break;
      }
    }
  }

  /**
   * Subtle soft footstep/hop "plip" when a squad peels off the loop toward a bay.
   */
  playSquadDetach(stepIndex = 0, apronIndex = 0, scheduledTime?: number): void {
    if (!this.offlineMode) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (nowMs - this.lastDetachMs < 35) return;
      this.lastDetachMs = nowMs;
    }

    const audio = this.readyOutput('squadDetach', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const t = scheduledTime ?? ctx.currentTime;
    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;
    const base = scale[Math.abs(stepIndex) % 5] * 0.75;

    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: t,
      duration: 0.045,
      freqStart: base * 0.9,
      freqScoopTo: base,
      pitchScoopSec: 0.014,
      peakGain: 0.065,
      attack: 0.004,
      pan: this.bayPan(apronIndex) * 0.6,
    });
  }

  /** Legacy alias kept for compatibility — plays a celebratory boarding pop. */
  playBoardPop(stepIndex = 0, apronIndex = 0): void {
    this.playUnitBoardPop(stepIndex, apronIndex);
  }

  /**
   * Tactile vehicle tap + pitch-scaled engine pop (higher for cars, deeper for buses/coaches,
   * friendly rescue double-chirp for ambulances, sleek champagne shimmer for VIP limos).
   */
  playDispatch(kind: VehicleKind = 'car', scheduledTime?: number): void {
    const audio = this.readyOutput('dispatch', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    const profile: Record<VehicleKind, { f0: number; f1: number; dur: number }> = {
      car: { f0: 295, f1: 620, dur: 0.115 },
      van: { f0: 240, f1: 510, dur: 0.128 },
      bus: { f0: 192, f1: 415, dur: 0.145 },
      coach: { f0: 158, f1: 355, dur: 0.165 },
      limo: { f0: 228, f1: 500, dur: 0.145 },
      ambulance: { f0: 305, f1: 650, dur: 0.125 },
      bulldozer: { f0: 150, f1: 310, dur: 0.165 },
      fireTruck: { f0: 205, f1: 455, dur: 0.155 },
    };
    const p = profile[kind] ?? profile.car;

    // Punchy cheerful rising pop (warmly lowpassed so triangle harmonics stay silky)
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now,
      duration: p.dur,
      freqStart: p.f0,
      freqEnd: p.f1,
      peakGain: 0.23,
      attack: 0.007,
      lowpassHz: 2600,
    });

    // Crisp tactile tap click layered at onset
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.032,
      peakGain: 0.08,
      filterType: 'bandpass',
      freqStart: 1550,
      freqEnd: 2400,
      q: 1.5,
    });

    if (kind === 'ambulance') {
      // Friendly rescue double-chirp!
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.028,
        duration: 0.075,
        freqStart: 783.99,
        freqEnd: 987.77,
        peakGain: 0.13,
        attack: 0.005,
      });
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.105,
        duration: 0.085,
        freqStart: 987.77,
        freqEnd: 783.99,
        peakGain: 0.1,
        attack: 0.005,
      });
    } else if (kind === 'coach') {
      // Warm double-decker two-note brassy air-horn mini-toot
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + 0.024,
        duration: 0.11,
        freqStart: 261.63,
        freqEnd: 268.0,
        peakGain: 0.095,
        attack: 0.01,
        lowpassHz: 1100,
      });
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + 0.028,
        duration: 0.11,
        freqStart: 329.63,
        freqEnd: 336.0,
        peakGain: 0.085,
        attack: 0.01,
        lowpassHz: 1200,
      });
    } else if (kind === 'limo') {
      // Sleek obsidian-and-gold champagne shimmer
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.026,
        duration: 0.125,
        freqStart: 880.0,
        freqEnd: 1174.66,
        peakGain: 0.1,
        attack: 0.006,
      });
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.062,
        duration: 0.12,
        freqStart: 1318.51,
        peakGain: 0.075,
        attack: 0.006,
      });
    }
  }

  /**
   * Region-flavored percussive suspension landing sound when a vehicle parks in its bay:
   * Taiko+woodblock (East Asia), Tabla bayan scoop (South Asia), Darbuka doum-tek (Middle East),
   * Djembe bass+slap (Africa), Conga+clave (Latin America), warm Jazz kick+brush rim (America).
   */
  playPark(apronIndex = 0, scheduledTime?: number): void {
    const audio = this.readyOutput('park', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const pan = this.bayPan(apronIndex);
    const timbre: RegionalInstrumentTimbre = this.activeProfile()?.timbre ?? 'marimba_clave';

    switch (timbre) {
      case 'bamboo_koto': {
        // Soft taiko thump + crisp wooden hyoshigi accent
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.085,
          freqStart: 215,
          freqEnd: 124,
          peakGain: 0.18,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now + 0.014,
          duration: 0.032,
          freqStart: 760,
          freqEnd: 820,
          peakGain: 0.06,
          attack: 0.002,
          pan,
        });
        break;
      }

      case 'santoor': {
        // Authentic tabla bayan pitch-scoop (142 -> 190 -> 132 Hz) + dayan harmonic tap
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.095,
          freqStart: 142,
          freqScoopTo: 190,
          pitchScoopSec: 0.024,
          freqEnd: 132,
          peakGain: 0.19,
          attack: 0.005,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: now + 0.014,
          duration: 0.048,
          freqStart: 587.33,
          freqEnd: 615,
          peakGain: 0.065,
          attack: 0.003,
          lowpassHz: 2200,
          pan,
        });
        break;
      }

      case 'oud_qanun': {
        // Darbuka goblet-drum "doum" + snappy rim "tek"
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.092,
          freqStart: 192,
          freqEnd: 104,
          peakGain: 0.19,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: now + 0.018,
          duration: 0.036,
          freqStart: 580,
          freqEnd: 460,
          peakGain: 0.068,
          attack: 0.002,
          lowpassHz: 2400,
          pan,
        });
        this.scheduleNoiseBurst(ctx, out, {
          startTime: now + 0.018,
          duration: 0.022,
          peakGain: 0.045,
          filterType: 'bandpass',
          freqStart: 2800,
          freqEnd: 1900,
          q: 2.0,
          pan,
        });
        break;
      }

      case 'kalimba_balafon': {
        // Deep resonant djembe thump + crisp open palm slap
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.098,
          freqStart: 168,
          freqEnd: 88,
          peakGain: 0.2,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          startTime: now + 0.015,
          duration: 0.042,
          freqStart: 370,
          freqEnd: 430,
          peakGain: 0.065,
          attack: 0.003,
          lowpassHz: 1800,
          pan,
        });
        this.scheduleNoiseBurst(ctx, out, {
          startTime: now + 0.012,
          duration: 0.028,
          peakGain: 0.055,
          filterType: 'bandpass',
          freqStart: 1500,
          freqEnd: 920,
          q: 1.4,
          pan,
        });
        break;
      }

      case 'marimba_clave': {
        // Tuned fiesta conga open tone + crisp wooden clave micro-tap
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.084,
          freqStart: 235,
          freqEnd: 148,
          peakGain: 0.18,
          attack: 0.004,
          pan,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now + 0.015,
          duration: 0.024,
          freqStart: 2450,
          peakGain: 0.042,
          attack: 0.002,
          pan,
        });
        break;
      }

      case 'rhodes_vibes': {
        // Warm cushioned metro jazz kick + soft brush rim tap
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: now,
          duration: 0.086,
          freqStart: 180,
          freqEnd: 96,
          peakGain: 0.19,
          attack: 0.004,
          pan,
        });
        this.scheduleNoiseBurst(ctx, out, {
          startTime: now + 0.014,
          duration: 0.032,
          peakGain: 0.052,
          filterType: 'bandpass',
          freqStart: 2200,
          freqEnd: 3400,
          q: 1.1,
          pan,
        });
        break;
      }
    }
  }

  /**
   * Tactile feedback on blocked taps: frosty crystal clink for frozen ice,
   * soft double-boop for full bays, cushioned rubbery bumper thud for vehicle obstacles.
   */
  playBlocked(reason: BlockReason | 'obstacle' = 'obstacle', scheduledTime?: number): void {
    const audio = this.readyOutput('blocked', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    if (reason === 'frozen') {
      // Frosty glass crystal clink
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now,
        duration: 0.09,
        freqStart: 1480,
        freqEnd: 1360,
        peakGain: 0.15,
        attack: 0.003,
      });
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + 0.012,
        duration: 0.072,
        freqStart: 2220,
        freqEnd: 2040,
        peakGain: 0.085,
        attack: 0.003,
        lowpassHz: 4800,
      });
      return;
    }

    if (reason === 'insufficient_bays') {
      // Soft cushioned double-boop
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now,
        duration: 0.08,
        freqStart: 275,
        freqEnd: 210,
        peakGain: 0.17,
        attack: 0.006,
        lowpassHz: 1100,
      });
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + 0.084,
        duration: 0.09,
        freqStart: 220,
        freqEnd: 165,
        peakGain: 0.15,
        attack: 0.006,
        lowpassHz: 950,
      });
      return;
    }

    // Tactile low bouncy bumper thud
    this.scheduleTone(ctx, out, {
      type: 'sawtooth',
      startTime: now,
      duration: 0.14,
      freqStart: 174,
      freqEnd: 96,
      peakGain: 0.25,
      attack: 0.008,
      lowpassHz: 480,
    });
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.048,
      peakGain: 0.105,
      filterType: 'lowpass',
      freqStart: 620,
      freqEnd: 210,
    });
  }

  /**
   * Joyful full-vehicle departure celebration: regional arpeggio + warm harmonic shimmer
   * + crisp confetti pop fizz + quick zoom-away whoosh! Big vehicles (bus/coach/limo)
   * get a fuller 5-note cadence and a warm low tonic body accent.
   */
  playDepart(kind: VehicleKind = 'car', apronIndex = 2, scheduledTime?: number): void {
    const audio = this.readyOutput('depart', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const pan = this.bayPan(apronIndex) * 0.7;

    const isBig = kind === 'coach' || kind === 'bus' || kind === 'limo';
    const profile = this.activeProfile();
    const notes = profile
      ? isBig
        ? profile.departNotesBig
        : profile.departNotes
      : isBig
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
        : [523.25, 659.25, 783.99, 1046.5];
    const shimmerRatio = profile ? profile.departShimmerRatio : 2.0;

    // Warm low tonic body accent on big vehicle departures (taiko/oud/bass punch)
    if (isBig) {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now,
        duration: 0.22,
        freqStart: profile ? profile.bassRootHz : 130.81,
        peakGain: 0.14,
        attack: 0.008,
        pan: pan * 0.4,
      });
    }

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.036;
      const isLast = idx === notes.length - 1;
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: t,
        duration: isBig ? (isLast ? 0.28 : 0.21) : isLast ? 0.22 : 0.16,
        freqStart: freq,
        peakGain: isLast ? 0.22 : 0.19,
        attack: 0.007,
        lowpassHz: Math.min(4800, freq * 3.8),
        pan,
      });
      // Soft regional harmonic bell shimmer on final note
      if (isLast) {
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.28,
          freqStart: Math.min(4200, freq * shimmerRatio),
          peakGain: 0.08,
          attack: 0.006,
          pan,
        });
      }
    });

    // Crisp confetti burst pop!
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.11,
      peakGain: 0.14,
      filterType: 'bandpass',
      freqStart: 2500,
      freqEnd: 5600,
      q: 0.9,
      pan,
    });

    // Cheerful zoom-away whoosh
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now + 0.09,
      duration: 0.145,
      peakGain: 0.075,
      filterType: 'bandpass',
      freqStart: 700,
      freqEnd: 2300,
      q: 1.4,
      pan: 0.32,
    });
  }

  /** Gritty stone fracture clack when a boulder bay cracks down toward shattering. */
  playBoulderCrack(apronIndex = 2, remainingDepartures = 1, scheduledTime?: number): void {
    const audio = this.readyOutput('boulderCrack', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const pan = this.bayPan(apronIndex);
    // Slightly higher pitch as boulder approaches final break!
    const pitchBoost = Math.max(0, Math.min(4, 4 - remainingDepartures)) * 28;

    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.095,
      peakGain: 0.21,
      filterType: 'bandpass',
      freqStart: 960 + pitchBoost * 5,
      freqEnd: 340,
      q: 1.15,
      pan,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now,
      duration: 0.08,
      freqStart: 210 + pitchBoost,
      freqEnd: 118 + pitchBoost * 0.5,
      peakGain: 0.18,
      attack: 0.004,
      lowpassHz: 740,
      pan,
    });
  }

  /** Crunchy rock crumble + bright regional 2-note unlock chime when a boulder bay shatters! */
  playBoulderShatter(apronIndex = 2, scheduledTime?: number): void {
    const audio = this.readyOutput('boulderShatter', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const pan = this.bayPan(apronIndex);
    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;

    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.175,
      peakGain: 0.24,
      filterType: 'lowpass',
      freqStart: 950,
      freqEnd: 180,
      pan,
    });
    this.scheduleTone(ctx, out, {
      type: 'sawtooth',
      startTime: now,
      duration: 0.12,
      freqStart: 135,
      freqEnd: 62,
      peakGain: 0.2,
      attack: 0.005,
      lowpassHz: 320,
      pan,
    });
    // Bright bay-unlocked regional chime right after crunch
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now + 0.07,
      duration: 0.16,
      freqStart: scale[3],
      peakGain: 0.17,
      attack: 0.006,
      lowpassHz: 3400,
      pan,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now + 0.13,
      duration: 0.22,
      freqStart: scale[5],
      peakGain: 0.19,
      attack: 0.006,
      lowpassHz: 3800,
      pan,
    });
  }

  /** Crystalline sparkle when a frozen vehicle cracks (still icy) or fully thaws! */
  playIceThaw(fullyMelted: boolean, scheduledTime?: number): void {
    const audio = this.readyOutput(
      fullyMelted ? 'iceThaw' : 'iceCrack',
      fullyMelted ? 'high' : 'normal',
    );
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    if (!fullyMelted) {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now,
        duration: 0.08,
        freqStart: 1680,
        freqEnd: 1975,
        peakGain: 0.105,
        attack: 0.003,
      });
      return;
    }

    // Full ice shatter + joyful crystalline shimmer aligned with active region!
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.115,
      peakGain: 0.14,
      filterType: 'highpass',
      freqStart: 3200,
      freqEnd: 5400,
    });
    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;
    const notes = [scale[3] * 1.5, scale[5], scale[6], scale[8]];
    notes.forEach((freq, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + idx * 0.032,
        duration: 0.18,
        freqStart: Math.min(2400, freq),
        peakGain: 0.14,
        attack: 0.004,
      });
    });
  }

  /**
   * Subtle urgent rescue pulse when an ambulance countdown drops to <= 3 turns left.
   * Escalates gently at 3 -> 2 -> 1 turn remaining without ever becoming harsh.
   */
  playAmbulanceTick(remainingTurns: number, scheduledTime?: number): void {
    if (remainingTurns <= 0 || remainingTurns > 3) return;
    if (!this.offlineMode) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (nowMs - this.lastAmbulanceTickMs < 140) return;
      this.lastAmbulanceTickMs = nowMs;
    }

    const audio = this.readyOutput('ambulanceTick', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    const fLow = remainingTurns === 1 ? 830.61 : remainingTurns === 2 ? 739.99 : 659.25;
    const fHigh = remainingTurns === 1 ? 1046.5 : remainingTurns === 2 ? 987.77 : 880.0;

    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now,
      duration: 0.075,
      freqStart: fLow,
      freqEnd: fHigh,
      peakGain: remainingTurns === 1 ? 0.13 : 0.095,
      attack: 0.005,
    });
    if (remainingTurns === 1) {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.085,
        duration: 0.085,
        freqStart: fHigh,
        freqEnd: fLow,
        peakGain: 0.11,
        attack: 0.005,
      });
    }
  }

  /** Mechanical ratchet + bright upward regional fanfare as a feeder boom gate lifts! */
  playGateOpen(scheduledTime?: number): void {
    const audio = this.readyOutput('gateOpen', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const gateNotes = this.activeProfile()?.gateNotes ?? [587.33, 880.0, 1174.66];

    [0, 0.04, 0.08].forEach((offset, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + offset,
        duration: 0.048,
        freqStart: 350 + idx * 115,
        freqEnd: 445 + idx * 130,
        peakGain: 0.13,
        attack: 0.004,
        lowpassHz: 1800,
      });
    });
    gateNotes.forEach((freq, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + 0.1 + idx * 0.045,
        duration: 0.22,
        freqStart: freq,
        peakGain: 0.19,
        attack: 0.007,
        lowpassHz: 3600,
      });
    });
  }

  /** Soft hydraulic roll-out swoosh when a hidden bus emerges from a garage. */
  playGarageSpawn(scheduledTime?: number): void {
    const audio = this.readyOutput('garageSpawn', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.11,
      peakGain: 0.085,
      filterType: 'bandpass',
      freqStart: 500,
      freqEnd: 1350,
      q: 1.4,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now,
      duration: 0.11,
      freqStart: 255,
      freqEnd: 430,
      peakGain: 0.125,
      attack: 0.01,
    });
  }

  /** Magical confetti poof + regional twinkle when an empty garage vanishes! */
  playGarageVanish(scheduledTime?: number): void {
    const audio = this.readyOutput('garageVanish', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;

    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.1,
      peakGain: 0.12,
      filterType: 'bandpass',
      freqStart: 1800,
      freqEnd: 4000,
      q: 1.0,
    });
    [scale[2], scale[4], scale[7]].forEach((freq, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + idx * 0.035,
        duration: 0.17,
        freqStart: freq,
        peakGain: 0.145,
        attack: 0.005,
      });
    });
  }

  /** Bright two-note regional sparkle ding when a mystery '?' vehicle reveals its color! */
  playMysteryReveal(scheduledTime?: number): void {
    const audio = this.readyOutput('mysteryReveal', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;

    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now,
      duration: 0.105,
      freqStart: scale[4],
      freqEnd: scale[4] * 1.04,
      peakGain: 0.135,
      attack: 0.004,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now + 0.048,
      duration: 0.165,
      freqStart: scale[7],
      peakGain: 0.15,
      attack: 0.005,
      lowpassHz: 3800,
    });
  }

  /** Cheerful rising regional power-up fanfare + confetti fizz on extra '+' bay unlock. */
  playBayUnlock(apronIndex = 3, scheduledTime?: number): void {
    const audio = this.readyOutput('bayUnlock', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const pan = this.bayPan(apronIndex);
    const notes = this.activeProfile()?.unlockNotes ?? [440, 554.37, 659.25, 880];

    notes.forEach((freq, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + idx * 0.04,
        duration: 0.21,
        freqStart: freq,
        peakGain: 0.19,
        attack: 0.006,
        lowpassHz: 3600,
        pan,
      });
    });
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now + 0.04,
      duration: 0.12,
      peakGain: 0.11,
      filterType: 'bandpass',
      freqStart: 2300,
      freqEnd: 4600,
      pan,
    });
  }

  /** Playful stereo deck-riffle swoosh voiced in the active region when shuffling lot colors. */
  playShuffle(scheduledTime?: number): void {
    const audio = this.readyOutput('shuffle', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    const riff = this.activeProfile()?.shuffleNotes ?? [392, 493.88, 587.33, 783.99, 659.25];
    riff.forEach((freq, idx) => {
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: now + idx * 0.028,
        duration: 0.068,
        freqStart: freq * 0.92,
        freqScoopTo: freq,
        pitchScoopSec: 0.016,
        peakGain: 0.14,
        attack: 0.004,
        lowpassHz: 3200,
        pan: (idx - 2) * 0.18,
      });
    });
    this.scheduleNoiseBurst(ctx, out, {
      startTime: now,
      duration: 0.145,
      peakGain: 0.095,
      filterType: 'bandpass',
      freqStart: 1200,
      freqEnd: 3000,
      q: 1.2,
    });
  }

  /** Crisp downward rewind bwoop when pressing Undo. */
  playUndo(scheduledTime?: number): void {
    const audio = this.readyOutput('undo', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now,
      duration: 0.115,
      freqStart: 560,
      freqEnd: 285,
      peakGain: 0.2,
      attack: 0.006,
      lowpassHz: 2200,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now + 0.042,
      duration: 0.09,
      freqStart: 410,
      freqEnd: 235,
      peakGain: 0.135,
      attack: 0.005,
    });
  }

  /**
   * Bright encouraging "aha!" chime when the WASM Hint highlights a winning move,
   * or a soft neutral muted double-tap when no winning move exists from the current state.
   */
  playHint(found: boolean, scheduledTime?: number): void {
    const audio = this.readyOutput('hint', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    if (!found) {
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now,
        duration: 0.07,
        freqStart: 310,
        freqEnd: 270,
        peakGain: 0.12,
        attack: 0.005,
      });
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.08,
        duration: 0.08,
        freqStart: 270,
        freqEnd: 235,
        peakGain: 0.1,
        attack: 0.005,
      });
      return;
    }

    const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now,
      duration: 0.14,
      freqStart: scale[3],
      peakGain: 0.16,
      attack: 0.005,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: now + 0.055,
      duration: 0.24,
      freqStart: scale[5],
      peakGain: 0.18,
      attack: 0.006,
      lowpassHz: 3800,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now + 0.055,
      duration: 0.28,
      freqStart: Math.min(3600, scale[5] * 2.0),
      peakGain: 0.065,
      attack: 0.006,
    });
  }

  /**
   * Joyful region-tailored multi-voice victory fanfare!
   * Distinct two-part cadence (brisk regional lead-in -> blooming 3-voice chord + shimmering bell tail)
   * so clearing a level feels unmistakably grander than a regular vehicle departure.
   */
  playWin(scheduledTime?: number): void {
    const audio = this.readyOutput('win', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;
    const profile = this.activeProfile();

    const melody = profile?.winNotes ?? [523.25, 659.25, 783.99, 1046.5, 1318.51];
    const shimmerRatio = profile?.departShimmerRatio ?? 1.5;
    const bassRoot = profile?.bassRootHz ?? 130.81;
    const bassFifth = profile?.bassFifthHz ?? 196.0;
    const leadNotes = melody.slice(0, -1);
    const climaxNote = melody[melody.length - 1];
    const subClimaxNote = melody[Math.max(0, melody.length - 2)];
    const leadStep = leadNotes.length >= 5 ? 0.056 : 0.064;
    const climaxTime = now + leadNotes.length * leadStep + 0.032;

    // 1. Brisk joyful melodic lead-in
    leadNotes.forEach((freq, idx) => {
      const t = now + idx * leadStep;
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: t,
        duration: 0.22,
        freqStart: freq,
        peakGain: 0.19,
        attack: 0.008,
        lowpassHz: Math.min(5200, freq * 4.2),
        pan: (idx - (leadNotes.length - 1) / 2) * 0.1,
      });
    });

    // 2. Triumphant blooming regional chord on the climax beat!
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: climaxTime,
      duration: 0.64,
      freqStart: bassRoot,
      peakGain: 0.16,
      attack: 0.014,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: climaxTime + 0.012,
      duration: 0.6,
      freqStart: bassFifth,
      peakGain: 0.125,
      attack: 0.016,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: climaxTime,
      duration: 0.52,
      freqStart: subClimaxNote,
      peakGain: 0.15,
      attack: 0.01,
      lowpassHz: 3800,
      pan: -0.18,
    });
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      startTime: climaxTime,
      duration: 0.58,
      freqStart: climaxNote,
      peakGain: 0.25,
      attack: 0.009,
      lowpassHz: Math.min(5600, climaxNote * 4.2),
      pan: 0.14,
    });
    // Sparkling high harmonic bell flourish crowning the chord
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: climaxTime + 0.015,
      duration: 0.58,
      freqStart: Math.min(3800, climaxNote * shimmerRatio),
      peakGain: 0.105,
      attack: 0.008,
      pan: 0.22,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: climaxTime + 0.085,
      duration: 0.48,
      freqStart: Math.min(4000, climaxNote * 2.0),
      peakGain: 0.075,
      attack: 0.008,
      pan: -0.22,
    });

    // Celebratory stereo confetti pop right on the chord bloom
    this.scheduleNoiseBurst(ctx, out, {
      startTime: climaxTime,
      duration: 0.19,
      peakGain: 0.135,
      filterType: 'bandpass',
      freqStart: 2500,
      freqEnd: 5800,
      q: 0.8,
    });
  }

  /**
   * Warm, sympathetic descending cadence on level loss (never harsh or punishing).
   * Ambulance expirations play a gentle fading rescue sigh.
   */
  playLose(reason?: LossReason | null, scheduledTime?: number): void {
    const audio = this.readyOutput('lose', 'high');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    const notes =
      reason === 'ambulance_expired'
        ? [783.99, 659.25, 523.25, 392.0]
        : [440.0, 392.0, 329.63, 261.63];

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.112;
      const isLast = idx === notes.length - 1;
      this.scheduleTone(ctx, out, {
        type: 'triangle',
        startTime: t,
        duration: isLast ? 0.42 : 0.2,
        freqStart: freq,
        freqEnd: isLast ? freq * 0.96 : freq,
        peakGain: isLast ? 0.19 : 0.16,
        attack: 0.01,
        lowpassHz: 1500,
      });
      if (isLast) {
        this.scheduleTone(ctx, out, {
          type: 'sine',
          startTime: t,
          duration: 0.45,
          freqStart: freq * 0.5,
          peakGain: 0.12,
          attack: 0.014,
        });
      }
    });
  }

  /** Subtle tactile UI click (`tap`) or cheerful enable chime (`confirm`). */
  playUiClick(variant: 'tap' | 'confirm' = 'tap', scheduledTime?: number): void {
    if (!this.offlineMode) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (nowMs - this.lastUiClickMs < 40) return;
      this.lastUiClickMs = nowMs;
    }

    const audio = this.readyOutput('uiClick', 'normal');
    if (!audio) return;
    const { ctx, out } = audio;
    const now = scheduledTime ?? ctx.currentTime;

    if (variant === 'confirm') {
      const scale = this.activeProfile()?.scale ?? DEFAULT_SCALE;
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now,
        duration: 0.075,
        freqStart: scale[0],
        peakGain: 0.11,
        attack: 0.004,
      });
      this.scheduleTone(ctx, out, {
        type: 'sine',
        startTime: now + 0.045,
        duration: 0.11,
        freqStart: scale[3],
        peakGain: 0.12,
        attack: 0.004,
      });
      return;
    }

    this.scheduleTone(ctx, out, {
      type: 'sine',
      startTime: now,
      duration: 0.026,
      freqStart: 640,
      freqEnd: 820,
      peakGain: 0.065,
      attack: 0.002,
    });
  }
}

export const soundEngine = new SoundEngine();
