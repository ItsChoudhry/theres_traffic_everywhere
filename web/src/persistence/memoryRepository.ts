import {
  createDefaultProgress,
  mergeLevelRecord,
  type ActiveSessionSnapshot,
  type AuthSession,
  type BayGrade,
  type PlayerProgress,
  type PlayerSettings,
  type ProgressRepository,
  type SyncStatus,
} from './types';

/**
 * Ephemeral in-memory `ProgressRepository` for local development & testing.
 * Keeps progress/settings within the current page load, and resets cleanly back
 * to Level 1 whenever the page reloads or the server restarts.
 */
export class MemoryRepository implements ProgressRepository {
  private progress: PlayerProgress;

  constructor(defaultLevelId = 'level-01') {
    this.progress = createDefaultProgress(defaultLevelId);
  }

  async loadProgress(): Promise<PlayerProgress> {
    return this.progress;
  }

  async saveProgress(progress: PlayerProgress): Promise<void> {
    this.progress = progress;
  }

  async recordLevelCompletion(
    levelId: string,
    stats: { moves: number; pureClear: boolean; grade?: BayGrade },
  ): Promise<PlayerProgress> {
    const nowIso = new Date().toISOString();
    this.progress = {
      ...this.progress,
      levels: {
        ...this.progress.levels,
        [levelId]: mergeLevelRecord(this.progress.levels[levelId], stats, nowIso),
      },
      activeSession:
        this.progress.activeSession?.levelId === levelId ? null : this.progress.activeSession,
      updatedAt: nowIso,
    };
    return this.progress;
  }

  async saveActiveSession(session: ActiveSessionSnapshot | null): Promise<PlayerProgress> {
    const nowIso = new Date().toISOString();
    const trimmedSession = session
      ? { ...session, past: session.past.slice(-30) }
      : null;

    this.progress = {
      ...this.progress,
      currentLevelId: trimmedSession?.levelId ?? this.progress.currentLevelId,
      activeSession: trimmedSession,
      updatedAt: nowIso,
    };
    return this.progress;
  }

  async updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerProgress> {
    this.progress = {
      ...this.progress,
      settings: {
        ...this.progress.settings,
        ...patch,
      },
      updatedAt: new Date().toISOString(),
    };
    return this.progress;
  }

  async getAuthSession(): Promise<AuthSession> {
    return {
      mode: 'anonymous',
      authenticated: false,
      displayName: null,
    };
  }

  getSyncStatus(): SyncStatus {
    return 'local_only';
  }
}
