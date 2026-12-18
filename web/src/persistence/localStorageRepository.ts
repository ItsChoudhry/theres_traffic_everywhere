import {
  createDefaultProgress,
  mergeLevelRecord,
  normalizeBayGrade,
  normalizeGraphicsQuality,
  type ActiveSessionSnapshot,
  type AuthSession,
  type BayGrade,
  type DailyChallengeRecord,
  type LevelRecord,
  type PlayerProgress,
  type PlayerSettings,
  type ProgressRepository,
  type SyncStatus,
} from './types';

export const PROGRESS_STORAGE_KEY = 'traffic_everywhere_progress_v1';
const LEGACY_PROGRESS_STORAGE_KEYS = ['bus_traffic_fever_progress_v2'] as const;

/**
 * LocalStorage-backed implementation of `ProgressRepository`.
 * Works offline, survives mobile browser refreshes, and serves as the
 * local write-through cache for the future `ApiRepository`.
 */
export class LocalStorageRepository implements ProgressRepository {
  private readonly storage: Storage | null;
  private readonly storageKey: string;
  private readonly defaultLevelId: string;
  private cachedProgress: PlayerProgress | null = null;
  private pendingWriteProgress: PlayerProgress | null = null;
  private writeTimer: number | null = null;

  constructor(options?: {
    storage?: Storage | null;
    storageKey?: string;
    defaultLevelId?: string;
  }) {
    this.storage =
      options?.storage !== undefined
        ? options.storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    this.storageKey = options?.storageKey ?? PROGRESS_STORAGE_KEY;
    this.defaultLevelId = options?.defaultLevelId ?? 'level-01';

    if (typeof window !== 'undefined' && this.storage === window.localStorage) {
      const flush = () => this.flushPendingWrite();
      window.addEventListener('pagehide', flush);
      window.addEventListener('beforeunload', flush);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            flush();
          }
        });
      }
    }
  }

  private flushPendingWrite(): void {
    if (this.writeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    if (!this.pendingWriteProgress) return;
    const toWrite = this.pendingWriteProgress;
    this.pendingWriteProgress = null;
    this.writeNow(toWrite);
  }

  private writeNow(progress: PlayerProgress): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(progress));
    } catch {
      // Ignore quota / private-browsing write errors gracefully
    }
  }

  async loadProgress(): Promise<PlayerProgress> {
    this.flushPendingWrite();
    const fallback = createDefaultProgress(this.defaultLevelId);
    if (!this.storage) {
      this.cachedProgress = fallback;
      return fallback;
    }

    try {
      let raw = this.storage.getItem(this.storageKey);
      let migratedFromLegacy = false;
      if (!raw && this.storageKey === PROGRESS_STORAGE_KEY) {
        for (const legacyKey of LEGACY_PROGRESS_STORAGE_KEYS) {
          const legacyRaw = this.storage.getItem(legacyKey);
          if (legacyRaw) {
            raw = legacyRaw;
            migratedFromLegacy = true;
            break;
          }
        }
      }
      if (!raw) {
        this.cachedProgress = fallback;
        return fallback;
      }
      const parsed = JSON.parse(raw) as Partial<PlayerProgress>;
      if (parsed.schemaVersion !== 1 || typeof parsed.levels !== 'object' || !parsed.levels) {
        this.cachedProgress = fallback;
        return fallback;
      }
      const normalizedLevels: Record<string, LevelRecord> = {};
      for (const [lvlId, rec] of Object.entries(parsed.levels)) {
        if (!rec) continue;
        normalizedLevels[lvlId] = {
          ...rec,
          bestGrade: normalizeBayGrade(rec.bestGrade),
        };
      }
      const normalizedDaily: Record<string, DailyChallengeRecord> = {};
      if (parsed.dailyChallenges && typeof parsed.dailyChallenges === 'object') {
        for (const [dateKey, rec] of Object.entries(parsed.dailyChallenges)) {
          if (!rec || typeof rec !== 'object') continue;
          const status =
            rec.status === 'won' || rec.status === 'lost' || rec.status === 'in_progress'
              ? rec.status
              : 'in_progress';
          normalizedDaily[dateKey] = {
            dateKey,
            status,
            moves: typeof rec.moves === 'number' ? rec.moves : null,
            grade: normalizeBayGrade(rec.grade),
            elapsedSeconds:
              typeof rec.elapsedSeconds === 'number' && Number.isFinite(rec.elapsedSeconds)
                ? Math.max(0, Math.floor(rec.elapsedSeconds))
                : null,
            startedAt:
              typeof rec.startedAt === 'string' ? rec.startedAt : new Date().toISOString(),
            completedAt: typeof rec.completedAt === 'string' ? rec.completedAt : undefined,
          };
        }
      }
      const loaded: PlayerProgress = {
        schemaVersion: 1,
        currentLevelId:
          typeof parsed.currentLevelId === 'string'
            ? parsed.currentLevelId
            : this.defaultLevelId,
        levels: normalizedLevels,
        dailyChallenges: normalizedDaily,
        settings: {
          speedMultiplier: parsed.settings?.speedMultiplier === 2 ? 2 : 1,
          soundEnabled: parsed.settings?.soundEnabled ?? true,
          graphicsQuality: normalizeGraphicsQuality(parsed.settings?.graphicsQuality),
        },
        activeSession: parsed.activeSession ?? null,
        activeDailySession: parsed.activeDailySession ?? null,
        updatedAt:
          typeof parsed.updatedAt === 'string'
            ? parsed.updatedAt
            : new Date().toISOString(),
      };
      this.cachedProgress = loaded;
      if (migratedFromLegacy) {
        this.writeNow(loaded);
      }
      return loaded;
    } catch {
      this.cachedProgress = fallback;
      return fallback;
    }
  }

  async saveProgress(progress: PlayerProgress): Promise<void> {
    this.pendingWriteProgress = null;
    if (this.writeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    this.cachedProgress = progress;
    this.writeNow(progress);
  }

  async recordLevelCompletion(
    levelId: string,
    stats: { moves: number; pureClear: boolean; grade?: BayGrade },
  ): Promise<PlayerProgress> {
    const current = this.cachedProgress ?? (await this.loadProgress());
    const nowIso = new Date().toISOString();
    const next: PlayerProgress = {
      ...current,
      levels: {
        ...current.levels,
        [levelId]: mergeLevelRecord(current.levels[levelId], stats, nowIso),
      },
      activeSession:
        current.activeSession?.levelId === levelId ? null : current.activeSession,
      updatedAt: nowIso,
    };
    await this.saveProgress(next);
    return next;
  }

  async recordDailyChallenge(record: DailyChallengeRecord): Promise<PlayerProgress> {
    const current = this.cachedProgress ?? (await this.loadProgress());
    const existing = current.dailyChallenges[record.dateKey];
    // Strict 1-try invariant: once a day is finalized as 'won' or 'lost', never reopen it.
    if (existing && (existing.status === 'won' || existing.status === 'lost')) {
      return current;
    }
    const nowIso = new Date().toISOString();
    const isFinal = record.status === 'won' || record.status === 'lost';
    const merged: DailyChallengeRecord = {
      dateKey: record.dateKey,
      status: record.status,
      moves: record.moves,
      grade: normalizeBayGrade(record.grade),
      elapsedSeconds:
        typeof record.elapsedSeconds === 'number' && Number.isFinite(record.elapsedSeconds)
          ? Math.max(0, Math.floor(record.elapsedSeconds))
          : (existing?.elapsedSeconds ?? null),
      startedAt: existing?.startedAt ?? record.startedAt ?? nowIso,
      completedAt: isFinal ? (record.completedAt ?? nowIso) : undefined,
    };
    const dailyId = `daily-${record.dateKey}`;
    const next: PlayerProgress = {
      ...current,
      dailyChallenges: {
        ...current.dailyChallenges,
        [record.dateKey]: merged,
      },
      activeSession:
        isFinal && current.activeSession?.levelId === dailyId ? null : current.activeSession,
      activeDailySession:
        isFinal && current.activeDailySession?.levelId === dailyId
          ? null
          : current.activeDailySession ?? null,
      updatedAt: nowIso,
    };
    await this.saveProgress(next);
    return next;
  }

  async saveActiveSession(
    session: ActiveSessionSnapshot | null,
  ): Promise<PlayerProgress> {
    const current = this.cachedProgress ?? (await this.loadProgress());
    const nowIso = new Date().toISOString();
    // Cap persisted undo snapshots to 10 (live in-memory history stays unlimited) to avoid MB JSON spikes on tap
    const trimmedSession = session
      ? { ...session, past: session.past.slice(-10) }
      : null;

    const isDailySession = Boolean(
      trimmedSession && /^daily-\d{4}-\d{2}-\d{2}$/.test(trimmedSession.levelId),
    );
    const next: PlayerProgress = {
      ...current,
      currentLevelId: isDailySession
        ? current.currentLevelId
        : (trimmedSession?.levelId ?? current.currentLevelId),
      activeSession: isDailySession ? current.activeSession : trimmedSession,
      activeDailySession: isDailySession
        ? trimmedSession
        : (current.activeDailySession ?? null),
      updatedAt: nowIso,
    };
    this.cachedProgress = next;

    // Debounce localStorage serialization in browser sessions (flushed on pagehide/visibilitychange);
    // write synchronously in headless/unit tests using custom in-memory Storage.
    if (typeof window !== 'undefined' && this.storage === window.localStorage) {
      this.pendingWriteProgress = next;
      if (this.writeTimer !== null) {
        window.clearTimeout(this.writeTimer);
      }
      this.writeTimer = window.setTimeout(() => {
        this.writeTimer = null;
        this.flushPendingWrite();
      }, 250);
    } else {
      this.writeNow(next);
    }
    return next;
  }

  async updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerProgress> {
    const current = this.cachedProgress ?? (await this.loadProgress());
    const mergedSettings: PlayerSettings = {
      ...current.settings,
      ...patch,
    };
    mergedSettings.graphicsQuality = normalizeGraphicsQuality(mergedSettings.graphicsQuality);
    const next: PlayerProgress = {
      ...current,
      settings: mergedSettings,
      updatedAt: new Date().toISOString(),
    };
    await this.saveProgress(next);
    return next;
  }

  getSyncStatus(): SyncStatus {
    return 'local_only';
  }

  async getAuthSession(): Promise<AuthSession> {
    return {
      mode: 'anonymous',
      authenticated: false,
      displayName: null,
    };
  }
}
