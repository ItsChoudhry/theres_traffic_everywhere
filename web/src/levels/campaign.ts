import type { LevelDefinition, TrackShape } from '../engine/types';
import type { RegionThemeId } from '../scene/RegionRegistry';
import firstLevelJson from '@levels/level-01.json';
import manifestJson from '@levels/manifest.json';

export interface CampaignLevelMeta {
  id: string;
  order: number;
  title: string;
  difficulty: LevelDefinition['difficulty'];
  bayCount: number;
  trackShape?: TrackShape;
  regionTheme?: RegionThemeId;
}

export const FIRST_CAMPAIGN_LEVEL: LevelDefinition = firstLevelJson as LevelDefinition;

export const CAMPAIGN_LEVELS: CampaignLevelMeta[] = (manifestJson as CampaignLevelMeta[]).sort(
  (a, b) => a.order - b.order,
);

const levelLoaders = import.meta.glob<LevelDefinition>('@levels/level-*.json', {
  import: 'default',
});

const loaderById = new Map<string, () => Promise<LevelDefinition>>();
for (const [path, loader] of Object.entries(levelLoaders)) {
  const match = /\/(level-\d+)\.json$/.exec(path);
  if (match) {
    loaderById.set(match[1], loader);
  }
}

const campaignLevelCache = new Map<string, LevelDefinition>([
  [FIRST_CAMPAIGN_LEVEL.id, FIRST_CAMPAIGN_LEVEL],
]);
const inflightLoads = new Map<string, Promise<LevelDefinition>>();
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
  return Number.isSafeInteger(order) && order >= 301 ? order : null;
}

export function registerEndlessLevel(lvl: LevelDefinition): void {
  endlessLevelCache.set(lvl.id, lvl);
}

export function getLevelById(id: string): LevelDefinition {
  return (
    campaignLevelCache.get(id) ??
    endlessLevelCache.get(id) ??
    dailyLevelCache.get(id) ??
    FIRST_CAMPAIGN_LEVEL
  );
}

export function prefetchLevelById(id: string | null): void {
  if (!id || campaignLevelCache.has(id) || inflightLoads.has(id)) return;
  const loader = loaderById.get(id);
  if (!loader) return;
  const promise = loader()
    .then((lvl) => {
      campaignLevelCache.set(id, lvl);
      inflightLoads.delete(id);
      return lvl;
    })
    .catch((err) => {
      inflightLoads.delete(id);
      throw err;
    });
  inflightLoads.set(id, promise);
  void promise.catch(() => {});
}

export async function loadLevelById(id: string): Promise<LevelDefinition> {
  const cached =
    campaignLevelCache.get(id) ?? endlessLevelCache.get(id) ?? dailyLevelCache.get(id);
  if (cached) {
    prefetchLevelById(getNextLevelId(id));
    return cached;
  }
  const existing = inflightLoads.get(id);
  if (existing) {
    return existing;
  }
  const loader = loaderById.get(id);
  if (!loader) {
    return FIRST_CAMPAIGN_LEVEL;
  }
  const promise = loader()
    .then((lvl) => {
      campaignLevelCache.set(id, lvl);
      inflightLoads.delete(id);
      prefetchLevelById(getNextLevelId(id));
      return lvl;
    })
    .catch((err) => {
      inflightLoads.delete(id);
      throw err;
    });
  inflightLoads.set(id, promise);
  return promise;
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
    campaignLevelCache.get(nextId) ??
    endlessLevelCache.get(nextId) ??
    null
  );
}
