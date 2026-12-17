import { describe, expect, it } from 'vitest';
import { REGION_ORDER } from './RegionRegistry';
import { REGION_AUDIO_PROFILES, SoundEngine } from './sound';

interface RecordedParamOp {
  method: string;
  value: number;
  time: number;
}

class MockAudioParam {
  value = 0;
  readonly ops: RecordedParamOp[] = [];

  setValueAtTime(value: number, time: number): void {
    expect(Number.isFinite(value), `setValueAtTime non-finite value: ${value}`).toBe(true);
    expect(Number.isFinite(time), `setValueAtTime non-finite time: ${time}`).toBe(true);
    this.value = value;
    this.ops.push({ method: 'setValueAtTime', value, time });
  }

  linearRampToValueAtTime(value: number, time: number): void {
    expect(Number.isFinite(value), `linearRamp non-finite value: ${value}`).toBe(true);
    expect(Number.isFinite(time), `linearRamp non-finite time: ${time}`).toBe(true);
    this.value = value;
    this.ops.push({ method: 'linearRampToValueAtTime', value, time });
  }

  exponentialRampToValueAtTime(value: number, time: number): void {
    // Web Audio throws RangeError if exponentialRamp value <= 0
    expect(Number.isFinite(value) && value > 0, `exponentialRamp invalid value: ${value}`).toBe(true);
    expect(Number.isFinite(time), `exponentialRamp non-finite time: ${time}`).toBe(true);
    this.value = value;
    this.ops.push({ method: 'exponentialRampToValueAtTime', value, time });
  }

  cancelScheduledValues(): void {
    // noop
  }
}

class MockNode {
  connect(): void {}
  disconnect(): void {}
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  frequency = new MockAudioParam();
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    expect(Number.isFinite(when) && when >= 0).toBe(true);
    this.startedAt = when;
  }

  stop(when = 0): void {
    expect(Number.isFinite(when)).toBe(true);
    expect(this.startedAt !== null && when > this.startedAt).toBe(true);
    this.stoppedAt = when;
    this.onended?.();
  }
}

class MockBufferSourceNode extends MockNode {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    expect(Number.isFinite(when) && when >= 0).toBe(true);
    this.startedAt = when;
  }

  stop(when = 0): void {
    expect(Number.isFinite(when)).toBe(true);
    expect(this.startedAt !== null && when > this.startedAt).toBe(true);
    this.stoppedAt = when;
    this.onended?.();
  }
}

function createMockAudioContext(): BaseAudioContext {
  const sampleRate = 44100;
  return {
    sampleRate,
    currentTime: 0,
    state: 'running',
    destination: new MockNode(),
    createGain: () => Object.assign(new MockNode(), { gain: new MockAudioParam() }),
    createBiquadFilter: () =>
      Object.assign(new MockNode(), {
        type: 'lowpass' as BiquadFilterType,
        frequency: new MockAudioParam(),
        Q: new MockAudioParam(),
        gain: new MockAudioParam(),
      }),
    createDynamicsCompressor: () =>
      Object.assign(new MockNode(), {
        threshold: new MockAudioParam(),
        knee: new MockAudioParam(),
        ratio: new MockAudioParam(),
        attack: new MockAudioParam(),
        release: new MockAudioParam(),
      }),
    createStereoPanner: () => Object.assign(new MockNode(), { pan: new MockAudioParam() }),
    createConvolver: () =>
      Object.assign(new MockNode(), {
        normalize: true,
        buffer: null,
      }),
    createOscillator: () => new MockOscillatorNode(),
    createBufferSource: () => new MockBufferSourceNode(),
    createBuffer: (channels: number, length: number, sr: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData: (ch: number) => data[ch],
      };
    },
  } as unknown as BaseAudioContext;
}

describe('SoundEngine — regional profiles, panning & cue integrity', () => {
  it('defines 6 distinct regional key centers, unique timbres, and ear-friendly ascending scales', () => {
    const tonics = new Set<number>();
    const timbres = new Set<string>();

    for (const regionId of REGION_ORDER) {
      const p = REGION_AUDIO_PROFILES[regionId];
      expect(p).toBeDefined();
      expect(p.id).toBe(regionId);
      expect(p.scale.length).toBe(9);
      expect(p.departNotes.length).toBe(4);
      expect(p.departNotesBig.length).toBe(5);
      expect(p.winNotes.length).toBeGreaterThanOrEqual(5);
      expect(p.unlockNotes.length).toBe(4);
      expect(p.gateNotes.length).toBe(3);
      expect(p.shuffleNotes.length).toBe(5);

      tonics.add(Math.round(p.scale[0]));
      timbres.add(p.timbre);

      // Strictly ascending within pleasant phone/earbud range
      for (let i = 0; i < p.scale.length; i++) {
        expect(p.scale[i]).toBeGreaterThanOrEqual(340);
        expect(p.scale[i]).toBeLessThanOrEqual(1600);
        if (i > 0) {
          expect(p.scale[i]).toBeGreaterThan(p.scale[i - 1]);
        }
      }
    }

    expect(tonics.size).toBe(6);
    expect(timbres.size).toBe(6);
  });

  it('centers 7-bay stereo panning symmetrically around bay index 3', () => {
    const engine = new SoundEngine();
    expect(engine.bayPan(3)).toBeCloseTo(0, 5);
    expect(engine.bayPan(0)).toBeCloseTo(-0.48, 5);
    expect(engine.bayPan(6)).toBeCloseTo(0.48, 5);
    expect(engine.bayPan(1)).toBeCloseTo(-engine.bayPan(5), 5);
    expect(engine.bayPan(2)).toBeCloseTo(-engine.bayPan(4), 5);
  });

  it('schedules every regional and gameplay cue cleanly with valid Web Audio parameters', () => {
    const engine = new SoundEngine();
    engine.attachOfflineContext(createMockAudioContext());

    for (const regionId of REGION_ORDER) {
      engine.setRegionTheme(regionId);
      expect(engine.getRegionTheme()).toBe(regionId);

      // 12 sequential pops covering scale wrap-around (coach 40-seat range)
      for (let i = 0; i < 12; i++) {
        engine.playUnitBoardPop(i, i % 7, i * 0.05);
      }
      engine.playSquadDetach(2, 1, 0.1);
      engine.playPark(3, 0.2);
      engine.playDepart('car', 1, 0.3);
      engine.playDepart('coach', 4, 0.5);
      engine.playWin(0.7);
      engine.playBayUnlock(5, 0.9);
      engine.playGateOpen(1.1);
      engine.playShuffle(1.3);
      engine.playMysteryReveal(1.5);
      engine.playBoulderShatter(2, 1.7);
    }

    // All vehicle dispatch profiles
    for (const kind of ['car', 'van', 'bus', 'coach', 'limo', 'ambulance'] as const) {
      engine.playDispatch(kind, 2.0);
    }

    // All blocked feedback profiles
    engine.playBlocked('obstacle', 2.2);
    engine.playBlocked('frozen', 2.4);
    engine.playBlocked('insufficient_bays', 2.6);

    // Mechanics & new cues
    engine.playBoulderCrack(1, 3, 2.8);
    engine.playBoulderCrack(1, 1, 2.9);
    engine.playIceThaw(false, 3.0);
    engine.playIceThaw(true, 3.1);
    engine.playAmbulanceTick(4, 3.2); // ignored (>3)
    engine.playAmbulanceTick(3, 3.3);
    engine.playAmbulanceTick(2, 3.4);
    engine.playAmbulanceTick(1, 3.5);
    engine.playAmbulanceTick(0, 3.6); // ignored (<=0)
    engine.playGarageSpawn(3.7);
    engine.playGarageVanish(3.8);
    engine.playUndo(3.9);
    engine.playHint(true, 4.0);
    engine.playHint(false, 4.1);
    engine.playLose('bays_full', 4.2);
    engine.playLose('ambulance_expired', 4.4);
    engine.playUiClick('tap', 4.6);
    engine.playUiClick('confirm', 4.7);

    const stats = engine.getStats();
    expect(stats.byKind.unitBoardPop).toBe(72);
    expect(stats.byKind.park).toBe(6);
    expect(stats.byKind.depart).toBe(12);
    expect(stats.byKind.win).toBe(6);
    expect(stats.byKind.dispatch).toBe(6);
    expect(stats.byKind.boulderCrack).toBe(2);
    expect(stats.byKind.ambulanceTick).toBe(3); // only 3, 2, 1
    expect(stats.byKind.hint).toBe(2);
    expect(stats.byKind.lose).toBe(2);
    expect(stats.byKind.uiClick).toBe(2);
    expect(stats.activeVoices).toBe(0);
  });

  it('mutes cleanly when disabled and suppresses playback', () => {
    const engine = new SoundEngine();
    engine.attachOfflineContext(createMockAudioContext());
    engine.setEnabled(false);
    engine.playDispatch('car', 0.1);
    engine.playWin(0.2);
    expect(engine.getStats().totalPlayed).toBe(0);
  });
});
