import type { GameState, LevelDefinition } from '../engine/types';

export type BayGrade = 'A+' | 'A' | 'B' | 'C';

export function normalizeBayGrade(raw?: string): BayGrade | undefined {
  if (raw === 'S+' || raw === 'A+') return 'A+';
  if (raw === 'A' || raw === 'B' || raw === 'C') return raw;
  return undefined;
}

export interface LevelRecord {
  completed: boolean;
  bestMoves: number | null;
  pureClear: boolean;
  bestGrade?: BayGrade;
  updatedAt: string;
}

export type GraphicsQuality = 'normal' | 'low';

export function normalizeGraphicsQuality(raw?: unknown): GraphicsQuality {
  if (raw === 'low') {
    return 'low';
  }
  return 'normal';
}

export interface PlayerSettings {
  speedMultiplier: 1 | 2;
  soundEnabled: boolean;
  graphicsQuality: GraphicsQuality;
}

export interface ActiveSessionSnapshot {
  levelId: string;
  levelDefinition?: LevelDefinition;
  state: GameState;
  past: GameState[];
  savedAt: string;
}

export interface DailyChallengeRecord {
  dateKey: string;
  status: 'in_progress' | 'won' | 'lost';
  moves: number | null;
  grade?: BayGrade;
  elapsedSeconds?: number | null;
  startedAt: string;
  completedAt?: string;
}

export interface DailyLeaderboardEntry {
  rank: number;
  displayName: string;
  grade: BayGrade | null;
  elapsedSeconds: number | null;
  moves: number | null;
  completedAt: string;
  isSelf: boolean;
}

export interface DailyLeaderboardResponse {
  dateKey: string;
  entries: DailyLeaderboardEntry[];
  myRank: number | null;
  totalFinishers: number;
}

export interface PlayerProgress {
  schemaVersion: 1;
  currentLevelId: string;
  levels: Record<string, LevelRecord>;
  dailyChallenges: Record<string, DailyChallengeRecord>;
  settings: PlayerSettings;
  activeSession: ActiveSessionSnapshot | null;
  activeDailySession?: ActiveSessionSnapshot | null;
  updatedAt: string;
}

export type SyncStatus = 'local_only' | 'synced' | 'syncing' | 'offline_pending';

export interface AuthSession {
  mode: 'anonymous' | 'cookie';
  authenticated: boolean;
  displayName: string | null;
}

export interface SaveProgressOptions {
  /** When true, replaces the remote progress instead of merging monotonically (e.g. Reset Cleared Levels). */
  replace?: boolean;
}

/**
 * Storage & sync abstraction separating the game client from where progress lives.
 * - Offline/static builds use `LocalStorageRepository`
 * - VPS self-hosted builds use `ApiRepository` (write-through local cache + HTTPS VPS API)
 */
export interface ProgressRepository {
  loadProgress(): Promise<PlayerProgress>;
  saveProgress(progress: PlayerProgress, options?: SaveProgressOptions): Promise<void>;
  recordLevelCompletion(
    levelId: string,
    stats: { moves: number; pureClear: boolean; grade?: BayGrade },
  ): Promise<PlayerProgress>;
  recordDailyChallenge(record: DailyChallengeRecord): Promise<PlayerProgress>;
  saveActiveSession(session: ActiveSessionSnapshot | null): Promise<PlayerProgress>;
  updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerProgress>;
  getSyncStatus(): SyncStatus;
  getAuthSession(): Promise<AuthSession>;
  supportsCloudSync?: () => boolean;
  subscribeSyncStatus?: (listener: (status: SyncStatus) => void) => () => void;
  register?: (
    name: string,
    pin: string,
  ) => Promise<{ session: AuthSession; progress: PlayerProgress }>;
  login?: (
    name: string,
    pin: string,
  ) => Promise<{ session: AuthSession; progress: PlayerProgress }>;
  changePin?: (currentPin: string, newPin: string) => Promise<void>;
  syncNow?: () => Promise<PlayerProgress>;
  signOut?: () => Promise<void>;
  fetchDailyLeaderboard?: (dateKey: string) => Promise<DailyLeaderboardResponse | null>;
}

export function createDefaultProgress(initialLevelId = 'level-01'): PlayerProgress {
  return {
    schemaVersion: 1,
    currentLevelId: initialLevelId,
    levels: {},
    dailyChallenges: {},
    settings: {
      speedMultiplier: 1,
      soundEnabled: true,
      graphicsQuality: 'normal',
    },
    activeSession: null,
    activeDailySession: null,
    updatedAt: new Date().toISOString(),
  };
}

const GRADE_RANK: Record<BayGrade, number> = {
  'A+': 4,
  A: 3,
  B: 2,
  C: 1,
};

function pickBestGrade(a?: BayGrade, b?: BayGrade): BayGrade | undefined {
  const na = normalizeBayGrade(a);
  const nb = normalizeBayGrade(b);
  if (!na) return nb;
  if (!nb) return na;
  return GRADE_RANK[na] >= GRADE_RANK[nb] ? na : nb;
}

/**
 * Monotonic merge for conflict-safe client <-> server syncing.
 * Preserves completed status, best (lowest) move count, highest bay grade (A+ > A > B > C),
 * and pureClear achievements.
 */
export function mergeLevelRecord(
  existing: LevelRecord | undefined,
  incoming: { moves: number; pureClear: boolean; grade?: BayGrade },
  nowIso: string,
): LevelRecord {
  if (!existing) {
    return {
      completed: true,
      bestMoves: incoming.moves,
      pureClear: incoming.pureClear,
      bestGrade: incoming.grade,
      updatedAt: nowIso,
    };
  }
  const bestMoves =
    existing.bestMoves === null
      ? incoming.moves
      : Math.min(existing.bestMoves, incoming.moves);

  return {
    completed: existing.completed || true,
    bestMoves,
    pureClear: existing.pureClear || incoming.pureClear,
    bestGrade: pickBestGrade(existing.bestGrade, incoming.grade),
    updatedAt: nowIso,
  };
}

function isNewerIso(candidate?: string, baseline?: string): boolean {
  if (!candidate) return false;
  if (!baseline) return true;
  const tc = Date.parse(candidate);
  const tb = Date.parse(baseline);
  if (Number.isFinite(tc) && Number.isFinite(tb)) return tc >= tb;
  return candidate >= baseline;
}

function dailyStatusRank(status?: DailyChallengeRecord['status']): number {
  if (status === 'won' || status === 'lost') return 2;
  if (status === 'in_progress') return 1;
  return 0;
}

function mergeDailyRecord(
  a: DailyChallengeRecord,
  b: DailyChallengeRecord,
): DailyChallengeRecord {
  const ra = dailyStatusRank(a.status);
  const rb = dailyStatusRank(b.status);
  // Strict 1-try invariant: finalized day ('won'/'lost') is never reopened.
  if (ra > rb) return a;
  if (rb > ra) return b;
  if (ra === 2) {
    return isNewerIso(a.completedAt, b.completedAt) && b.completedAt ? b : a;
  }
  return isNewerIso(b.startedAt, a.startedAt) ? b : a;
}

function pickFresherSession(
  a: ActiveSessionSnapshot | null | undefined,
  b: ActiveSessionSnapshot | null | undefined,
): ActiveSessionSnapshot | null {
  if (!a && !b) return null;
  if (!a) return b ?? null;
  if (!b) return a;
  return isNewerIso(b.savedAt, a.savedAt) ? b : a;
}

/**
 * Conflict-safe monotonic merge between two `PlayerProgress` snapshots.
 * Mirrors `merge_player_progress` in `crates/bus-server/src/db.rs`.
 */
export function mergePlayerProgress(
  existing: PlayerProgress,
  incoming: PlayerProgress,
): PlayerProgress {
  const incomingNewer = isNewerIso(incoming.updatedAt, existing.updatedAt);
  const primary = incomingNewer ? incoming : existing;

  const levels: Record<string, LevelRecord> = { ...existing.levels };
  for (const [id, inc] of Object.entries(incoming.levels)) {
    const prev = levels[id];
    if (!prev) {
      levels[id] = { ...inc, bestGrade: normalizeBayGrade(inc.bestGrade) };
    } else if (inc.completed || prev.completed) {
      const bestMoves =
        prev.bestMoves === null
          ? inc.bestMoves
          : inc.bestMoves === null
            ? prev.bestMoves
            : Math.min(prev.bestMoves, inc.bestMoves);
      levels[id] = {
        completed: prev.completed || inc.completed,
        bestMoves,
        pureClear: prev.pureClear || inc.pureClear,
        bestGrade: pickBestGrade(prev.bestGrade, inc.bestGrade),
        updatedAt: isNewerIso(inc.updatedAt, prev.updatedAt) ? inc.updatedAt : prev.updatedAt,
      };
    }
  }

  const dailyChallenges: Record<string, DailyChallengeRecord> = {
    ...existing.dailyChallenges,
  };
  for (const [key, inc] of Object.entries(incoming.dailyChallenges ?? {})) {
    const prev = dailyChallenges[key];
    dailyChallenges[key] = prev ? mergeDailyRecord(prev, inc) : inc;
  }

  let activeSession = pickFresherSession(existing.activeSession, incoming.activeSession);
  if (activeSession && levels[activeSession.levelId]?.completed && primary.activeSession === null) {
    activeSession = null;
  }

  let activeDailySession = pickFresherSession(
    existing.activeDailySession,
    incoming.activeDailySession,
  );
  if (activeDailySession) {
    const match = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(activeDailySession.levelId);
    if (match && dailyStatusRank(dailyChallenges[match[1]]?.status) === 2) {
      activeDailySession = null;
    }
  }

  return {
    schemaVersion: 1,
    currentLevelId: primary.currentLevelId,
    levels,
    dailyChallenges,
    settings: {
      speedMultiplier: primary.settings?.speedMultiplier === 2 ? 2 : 1,
      soundEnabled: primary.settings?.soundEnabled ?? true,
      graphicsQuality: normalizeGraphicsQuality(primary.settings?.graphicsQuality),
    },
    activeSession,
    activeDailySession,
    updatedAt: primary.updatedAt,
  };
}
