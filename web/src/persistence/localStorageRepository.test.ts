import { describe, expect, it } from 'vitest';
import { LocalStorageRepository, PROGRESS_STORAGE_KEY } from './localStorageRepository';
import type { GameState } from '../engine/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

const dummyState: GameState = {
  levelId: 'level-01',
  grid: { width: 6, height: 6 },
  walls: [],
  vehicles: [],
  garages: [],
  vipBay: null,
  bays: [{ kind: 'empty' }],
  maxExtraBays: 1,
  extraBaysUnlocked: 0,
  loopCapacity: 48,
  activeLoop: [],
  feederQueue: [],
  totalPassengers: 4,
  boardedPassengers: 4,
  boostersRemaining: { extraBay: 1, sortQueue: 1, airLift: 1 },
  boostersUsedCount: 0,
  moveCount: 2,
  status: 'playing',
  lossReason: null,
};

describe('LocalStorageRepository', () => {
  it('returns default progress when storage is empty or corrupted', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    const initial = await repo.loadProgress();
    expect(initial.currentLevelId).toBe('level-01');
    expect(initial.settings.speedMultiplier).toBe(1);
    expect(initial.levels).toEqual({});

    storage.setItem(PROGRESS_STORAGE_KEY, '{broken json');
    const recovered = await repo.loadProgress();
    expect(recovered.currentLevelId).toBe('level-01');
  });

  it('merges best moves, preserves highest bay grade (A+ > A > B > C) and pureClear across replays', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    await repo.recordLevelCompletion('level-01', { moves: 6, pureClear: true, grade: 'A+' });
    const updated = await repo.recordLevelCompletion('level-01', {
      moves: 4,
      pureClear: false,
      grade: 'B',
    });

    expect(updated.levels['level-01']?.completed).toBe(true);
    expect(updated.levels['level-01']?.bestMoves).toBe(4);
    expect(updated.levels['level-01']?.pureClear).toBe(true);
    expect(updated.levels['level-01']?.bestGrade).toBe('A+');

    // Legacy 'S+' records in localStorage seamlessly normalize to 'A+' on load
    const raw = JSON.parse(storage.getItem(PROGRESS_STORAGE_KEY) ?? '{}');
    raw.levels['level-01'].bestGrade = 'S+';
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(raw));
    const migrated = await repo.loadProgress();
    expect(migrated.levels['level-01']?.bestGrade).toBe('A+');
  });

  it('saves settings and active mid-level sessions cleanly', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    await repo.updateSettings({ speedMultiplier: 2 });
    await repo.saveActiveSession({
      levelId: 'level-03',
      state: dummyState,
      past: [dummyState],
      savedAt: new Date().toISOString(),
    });

    const loaded = await repo.loadProgress();
    expect(loaded.settings.speedMultiplier).toBe(2);
    expect(loaded.currentLevelId).toBe('level-03');
    expect(loaded.activeSession?.levelId).toBe('level-03');
    expect(loaded.activeSession?.past.length).toBe(1);
  });

  it('clears completed levels and active session on reset while preserving player settings', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    await repo.updateSettings({ speedMultiplier: 2, soundEnabled: false });
    await repo.recordLevelCompletion('level-01', { moves: 12, pureClear: true, grade: 'A+' });
    await repo.recordLevelCompletion('level-02', { moves: 20, pureClear: true, grade: 'A' });
    await repo.saveActiveSession({
      levelId: 'level-03',
      state: dummyState,
      past: [dummyState],
      savedAt: new Date().toISOString(),
    });

    const before = await repo.loadProgress();
    await repo.saveProgress({
      schemaVersion: 1,
      currentLevelId: 'level-01',
      levels: {},
      dailyChallenges: before.dailyChallenges,
      settings: before.settings,
      activeSession: null,
      updatedAt: new Date().toISOString(),
    });

    const after = await repo.loadProgress();
    expect(after.currentLevelId).toBe('level-01');
    expect(after.levels).toEqual({});
    expect(after.activeSession).toBeNull();
    expect(after.settings).toEqual({
      speedMultiplier: 2,
      soundEnabled: false,
      graphicsQuality: 'normal',
    });
  });

  it('defaults graphicsQuality to normal, persists low/normal, and migrates legacy records', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    const initial = await repo.loadProgress();
    expect(initial.settings.graphicsQuality).toBe('normal');

    await repo.updateSettings({ graphicsQuality: 'low' });
    const reloadedLow = await new LocalStorageRepository({ storage }).loadProgress();
    expect(reloadedLow.settings.graphicsQuality).toBe('low');

    await repo.updateSettings({ graphicsQuality: 'normal' });
    const reloadedNormal = await new LocalStorageRepository({ storage }).loadProgress();
    expect(reloadedNormal.settings.graphicsQuality).toBe('normal');

    // Legacy localStorage payloads with 'high', 'balanced', or missing graphicsQuality migrate to 'normal'
    const raw = JSON.parse(storage.getItem(PROGRESS_STORAGE_KEY) ?? '{}');
    raw.settings.graphicsQuality = 'high';
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(raw));
    expect((await new LocalStorageRepository({ storage }).loadProgress()).settings.graphicsQuality).toBe('normal');

    raw.settings.graphicsQuality = 'balanced';
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(raw));
    expect((await new LocalStorageRepository({ storage }).loadProgress()).settings.graphicsQuality).toBe('normal');

    delete raw.settings.graphicsQuality;
    storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(raw));
    const migrated = await new LocalStorageRepository({ storage }).loadProgress();
    expect(migrated.settings.graphicsQuality).toBe('normal');
  });

  it('enforces 1-try daily challenge persistence and never reopens finalized days', async () => {
    const storage = createMemoryStorage();
    const repo = new LocalStorageRepository({ storage });

    const started = await repo.recordDailyChallenge({
      dateKey: '2026-12-16',
      status: 'in_progress',
      moves: 0,
      startedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(started.dailyChallenges['2026-12-16']?.status).toBe('in_progress');

    const won = await repo.recordDailyChallenge({
      dateKey: '2026-12-16',
      status: 'won',
      moves: 34,
      grade: 'A+',
      startedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(won.dailyChallenges['2026-12-16']?.status).toBe('won');
    expect(won.dailyChallenges['2026-12-16']?.grade).toBe('A+');

    // Attempt to reset the finalized day back to in_progress is ignored
    const afterAttempt = await repo.recordDailyChallenge({
      dateKey: '2026-12-16',
      status: 'in_progress',
      moves: 0,
      startedAt: '2026-12-16T11:00:00.000Z',
    });
    expect(afterAttempt.dailyChallenges['2026-12-16']?.status).toBe('won');

    const reloaded = await new LocalStorageRepository({ storage }).loadProgress();
    expect(reloaded.dailyChallenges['2026-12-16']?.status).toBe('won');
    expect(reloaded.dailyChallenges['2026-12-16']?.moves).toBe(34);
  });
});
