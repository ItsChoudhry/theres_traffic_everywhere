import { LocalStorageRepository } from './localStorageRepository';
import {
  mergePlayerProgress,
  type ActiveSessionSnapshot,
  type AuthSession,
  type BayGrade,
  type DailyChallengeRecord,
  type DailyLeaderboardResponse,
  type PlayerProgress,
  type PlayerSettings,
  type ProgressRepository,
  type SaveProgressOptions,
  type SyncStatus,
} from './types';

export const SYNC_OPT_IN_KEY = 'tte_cloud_sync_enabled';

export interface ApiRepositoryConfig {
  /** Base URL of the VPS backend ('' for same-origin behind Caddy, or 'https://traffic.example.com') */
  apiBaseUrl: string;
  fetchImpl?: typeof fetch;
  localCache?: LocalStorageRepository;
}

function isJsonResponse(response: Response): boolean {
  const ct = response.headers.get('content-type') ?? '';
  return ct.toLowerCase().includes('application/json');
}

function markSyncOptIn(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(SYNC_OPT_IN_KEY, '1');
    } else {
      window.localStorage.removeItem(SYNC_OPT_IN_KEY);
    }
  } catch {
    // Ignore private-browsing storage errors
  }
}

/**
 * Write-through `ProgressRepository` backed by the self-hosted `bus-server` API + SQLite,
 * with a `LocalStorageRepository` cache so gameplay stays instant and 100% playable offline.
 *
 * Syncs over same-origin or CORS `HttpOnly` session cookies (`credentials: 'include'`),
 * merges monotonically on both client and server (preserving best grades/moves and strict
 * 1-try finalized Daily Challenges), and auto-retries when the browser comes back online.
 */
export class ApiRepository implements ProgressRepository {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly localCache: LocalStorageRepository;
  private syncStatus: SyncStatus = 'local_only';
  private pendingReplace = false;
  private readonly listeners = new Set<(status: SyncStatus) => void>();

  constructor(config: ApiRepositoryConfig) {
    this.baseUrl = config.apiBaseUrl.replace(/\/$/, '');
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.localCache = config.localCache ?? new LocalStorageRepository();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.syncStatus === 'offline_pending') {
          void this.syncNow();
        }
      });
    }
  }

  private setSyncStatus(next: SyncStatus): void {
    if (this.syncStatus === next) return;
    this.syncStatus = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  supportsCloudSync(): boolean {
    return true;
  }

  subscribeSyncStatus(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async loadProgress(): Promise<PlayerProgress> {
    const cached = await this.localCache.loadProgress();
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/v1/progress`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });

      if (response.status === 401) {
        this.setSyncStatus('local_only');
        return cached;
      }

      if (response.status === 404 && isJsonResponse(response)) {
        // Authenticated account with no remote progress yet -> upload local cache
        await this.pushRemote(cached, false);
        return cached;
      }

      if (!response.ok || !isJsonResponse(response)) {
        this.setSyncStatus(response.ok ? 'local_only' : 'offline_pending');
        return cached;
      }

      const remote = (await response.json()) as PlayerProgress;
      const merged = this.pendingReplace ? cached : mergePlayerProgress(cached, remote);
      await this.localCache.saveProgress(merged);

      // Push back if local had newer or richer progress than remote
      if (JSON.stringify(merged) !== JSON.stringify(remote)) {
        await this.pushRemote(merged, this.pendingReplace);
      } else {
        this.setSyncStatus('synced');
      }
      return merged;
    } catch {
      this.setSyncStatus('offline_pending');
      return cached;
    }
  }

  private async pushRemote(progress: PlayerProgress, replace: boolean): Promise<PlayerProgress> {
    this.setSyncStatus('syncing');
    const qs = replace ? '?replace=1' : '';
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/v1/progress${qs}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(progress),
      });

      if (response.status === 401) {
        this.setSyncStatus('local_only');
        return progress;
      }

      if (!response.ok || !isJsonResponse(response)) {
        if (replace) this.pendingReplace = true;
        this.setSyncStatus(response.ok ? 'local_only' : 'offline_pending');
        return progress;
      }

      this.pendingReplace = false;
      const saved = (await response.json()) as PlayerProgress;
      await this.localCache.saveProgress(saved);
      this.setSyncStatus('synced');
      return saved;
    } catch {
      if (replace) this.pendingReplace = true;
      this.setSyncStatus('offline_pending');
      return progress;
    }
  }

  async saveProgress(progress: PlayerProgress, options?: SaveProgressOptions): Promise<void> {
    await this.localCache.saveProgress(progress);
    await this.pushRemote(progress, Boolean(options?.replace));
  }

  async recordLevelCompletion(
    levelId: string,
    stats: { moves: number; pureClear: boolean; grade?: BayGrade },
  ): Promise<PlayerProgress> {
    const next = await this.localCache.recordLevelCompletion(levelId, stats);
    this.setSyncStatus('syncing');
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/v1/levels/${encodeURIComponent(levelId)}/complete`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(stats),
        },
      );
      if (response.status === 401) {
        this.setSyncStatus('local_only');
        return next;
      }
      if (!response.ok || !isJsonResponse(response)) {
        this.setSyncStatus(response.ok ? 'local_only' : 'offline_pending');
        return next;
      }
      const saved = (await response.json()) as PlayerProgress;
      const merged = mergePlayerProgress(next, saved);
      await this.localCache.saveProgress(merged);
      this.setSyncStatus('synced');
      return merged;
    } catch {
      this.setSyncStatus('offline_pending');
      return next;
    }
  }

  async recordDailyChallenge(record: DailyChallengeRecord): Promise<PlayerProgress> {
    const next = await this.localCache.recordDailyChallenge(record);
    return this.pushRemote(next, false);
  }

  async saveActiveSession(
    session: ActiveSessionSnapshot | null,
  ): Promise<PlayerProgress> {
    // Active mid-level snapshots stay debounced in local cache and ride along on next sync
    return this.localCache.saveActiveSession(session);
  }

  async updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerProgress> {
    const next = await this.localCache.updateSettings(patch);
    return this.pushRemote(next, false);
  }

  async syncNow(): Promise<PlayerProgress> {
    return this.loadProgress();
  }

  getSyncStatus(): SyncStatus {
    return this.syncStatus;
  }

  async getAuthSession(): Promise<AuthSession> {
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/me`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok || !isJsonResponse(response)) {
        return { mode: 'cookie', authenticated: false, displayName: null };
      }
      const data = (await response.json()) as { displayName?: string };
      return {
        mode: 'cookie',
        authenticated: true,
        displayName: data.displayName ?? null,
      };
    } catch {
      return { mode: 'cookie', authenticated: false, displayName: null };
    }
  }

  private async authenticate(
    endpoint: 'register' | 'login',
    name: string,
    pin: string,
  ): Promise<{ session: AuthSession; progress: PlayerProgress }> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/${endpoint}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name: name.trim(), pin: pin.trim() }),
    });
    if (!response.ok || !isJsonResponse(response)) {
      const msg = isJsonResponse(response)
        ? ((await response.json()) as { error?: string }).error
        : undefined;
      throw new Error(msg ?? 'Server is unavailable right now');
    }
    const data = (await response.json()) as { displayName?: string };
    markSyncOptIn(true);
    const progress = await this.loadProgress();
    return {
      session: {
        mode: 'cookie',
        authenticated: true,
        displayName: data.displayName ?? null,
      },
      progress,
    };
  }

  async register(
    name: string,
    pin: string,
  ): Promise<{ session: AuthSession; progress: PlayerProgress }> {
    return this.authenticate('register', name, pin);
  }

  async login(
    name: string,
    pin: string,
  ): Promise<{ session: AuthSession; progress: PlayerProgress }> {
    return this.authenticate('login', name, pin);
  }

  async changePin(currentPin: string, newPin: string): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/pin`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ currentPin: currentPin.trim(), newPin: newPin.trim() }),
    });
    if (!response.ok || !isJsonResponse(response)) {
      const msg = isJsonResponse(response)
        ? ((await response.json()) as { error?: string }).error
        : undefined;
      throw new Error(msg ?? 'Could not update PIN');
    }
  }

  async signOut(): Promise<void> {
    try {
      await this.fetchImpl(`${this.baseUrl}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // Clear local opt-in state even if offline
    }
    markSyncOptIn(false);
    this.setSyncStatus('local_only');
  }

  async fetchDailyLeaderboard(dateKey: string): Promise<DailyLeaderboardResponse | null> {
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/v1/daily/${encodeURIComponent(dateKey)}/leaderboard`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        },
      );
      if (!response.ok || !isJsonResponse(response)) {
        return null;
      }
      return (await response.json()) as DailyLeaderboardResponse;
    } catch {
      return null;
    }
  }
}

/**
 * Picks `ApiRepository` when VPS sync is configured (`VITE_SYNC_ENABLED=true`,
 * `VITE_API_BASE_URL` set, user previously opted in, or a `?sync=` magic link is opened),
 * otherwise falls back to pure offline `LocalStorageRepository` with zero network calls.
 */
export function createDefaultRepository(): ProgressRepository {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const apiBase = env.VITE_API_BASE_URL ?? '';
  const syncFlag = env.VITE_SYNC_ENABLED === 'true';

  let hasOptIn = false;
  if (typeof window !== 'undefined') {
    try {
      hasOptIn = window.localStorage.getItem(SYNC_OPT_IN_KEY) === '1';
    } catch {
      // Ignore storage access errors
    }
  }

  if (syncFlag || apiBase.length > 0 || hasOptIn) {
    return new ApiRepository({ apiBaseUrl: apiBase });
  }
  return new LocalStorageRepository();
}
