import type { LevelDefinition } from '../engine/types';

const levelModules = import.meta.glob<LevelDefinition>('@levels/level-*.json', {
  eager: true,
  import: 'default',
});

export const CAMPAIGN_LEVELS: LevelDefinition[] = Object.values(levelModules).sort(
  (a, b) => a.order - b.order,
);

const endlessLevelCache = new Map<string, LevelDefinition>();
const dailyLevelCache = new Map<string, LevelDefinition>();

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function getTodayUtcDateKey(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dateKeyToYmd(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return 20261216;
  return Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]);
}

export function parseDailyDateKey(levelId: string): string | null {
  const match = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(levelId.trim());
  return match ? match[1] : null;
}

export function formatDailyShortLabel(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return dateKey;
  const monthIdx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  const day = Number(match[3]);
  return `${SHORT_MONTHS[monthIdx]} ${day}`;
}

export function registerDailyLevel(lvl: LevelDefinition): void {
  dailyLevelCache.set(lvl.id, lvl);
}

export function parseEndlessOrder(levelId: string): number | null {
  const match = /^level-(\d+)$/.exec(levelId.trim());
  if (!match) return null;
  const order = Number(match[1]);
  return Number.isSafeInteger(order) && order >= 101 ? order : null;
}

export function registerEndlessLevel(lvl: LevelDefinition): void {
  endlessLevelCache.set(lvl.id, lvl);
}

export function getLevelById(id: string): LevelDefinition {
  return (
    CAMPAIGN_LEVELS.find((lvl) => lvl.id === id) ??
    endlessLevelCache.get(id) ??
    dailyLevelCache.get(id) ??
    CAMPAIGN_LEVELS[0]
  );
}

export function getNextLevelId(currentId: string): string | null {
  if (parseDailyDateKey(currentId) !== null) {
    return null;
  }
  const idx = CAMPAIGN_LEVELS.findIndex((lvl) => lvl.id === currentId);
  if (idx !== -1) {
    if (idx + 1 < CAMPAIGN_LEVELS.length) {
      return CAMPAIGN_LEVELS[idx + 1].id;
    }
    return `level-${CAMPAIGN_LEVELS[idx].order + 1}`;
  }
  const endlessOrder = parseEndlessOrder(currentId);
  if (endlessOrder !== null) {
    return `level-${endlessOrder + 1}`;
  }
  return null;
}

export function getNextLevel(currentId: string): LevelDefinition | null {
  const nextId = getNextLevelId(currentId);
  if (!nextId) return null;
  return (
    CAMPAIGN_LEVELS.find((lvl) => lvl.id === nextId) ??
    endlessLevelCache.get(nextId) ??
    null
  );
}
