import {
  createDefaultProgress,
  mergeLevelRecord,
  normalizeBayGrade,
  normalizeGraphicsQuality,
  type ActiveSessionSnapshot,
  type AuthSession,
  type BayGrade,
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
      const rawCurrentId =
        typeof parsed.currentLevelId === 'string' && !parsed.currentLevelId.startsWith('daily-')
          ? parsed.currentLevelId
          : this.defaultLevelId;
      const rawSession =
        parsed.activeSession && !parsed.activeSession.levelId.startsWith('daily-')
          ? parsed.activeSession
          : null;
      const loaded: PlayerProgress = {
        schemaVersion: 1,
        currentLevelId: rawCurrentId,
        levels: normalizedLevels,
        settings: {
          speedMultiplier: parsed.settings?.speedMultiplier === 2 ? 2 : 1,
          soundEnabled: parsed.settings?.soundEnabled ?? true,
          graphicsQuality: normalizeGraphicsQuality(parsed.settings?.graphicsQuality),
        },
        activeSession: rawSession,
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

  async saveActiveSession(
    session: ActiveSessionSnapshot | null,
  ): Promise<PlayerProgress> {
    const current = this.cachedProgress ?? (await this.loadProgress());
    const nowIso = new Date().toISOString();
    // Cap persisted undo snapshots to 10 (live in-memory history stays unlimited) to avoid MB JSON spikes on tap
    const trimmedSession = session
      ? { ...session, past: session.past.slice(-10) }
      : null;

    const next: PlayerProgress = {
      ...current,
      currentLevelId: trimmedSession?.levelId ?? current.currentLevelId,
      activeSession: trimmedSession,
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
