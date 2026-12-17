import React, { useEffect, useMemo, useRef } from 'react';
import type { LevelDefinition } from '../engine/types';
import { parseEndlessOrder } from '../levels/campaign';
import type { BayGrade, LevelRecord } from '../persistence/types';
import {
  getRegionForLevelOrder,
  REGION_DEFINITIONS,
  REGION_ORDER,
  type RegionThemeId,
} from '../scene/RegionRegistry';

interface LevelSelectSheetProps {
  open: boolean;
  levels: LevelDefinition[];
  currentLevelId: string;
  records: Record<string, LevelRecord>;
  onSelectLevel: (levelId: string) => void;
  onClose: () => void;
}

const GRADE_CLASS: Record<BayGrade, string> = {
  'A+': 'star-badge--aplus',
  A: 'star-badge--a',
  B: 'star-badge--b',
  C: 'star-badge--c',
};

interface TourLegGroup {
  key: string;
  regionId: RegionThemeId;
  label: string;
  items: LevelDefinition[];
}

export const LevelSelectSheet: React.FC<LevelSelectSheetProps> = ({
  open,
  levels,
  currentLevelId,
  records,
  onSelectLevel,
  onClose,
}) => {
  const currentRowRef = useRef<HTMLButtonElement | null>(null);
  const firstRegionLegRefs = useRef<Partial<Record<RegionThemeId, HTMLDivElement | null>>>({});

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open && currentRowRef.current) {
      currentRowRef.current.scrollIntoView({ block: 'center' });
    }
  }, [open, currentLevelId]);

  const tourLegs = useMemo<TourLegGroup[]>(() => {
    const sorted = [...levels].sort((a, b) => a.order - b.order);
    const legs: TourLegGroup[] = [];
    for (const lvl of sorted) {
      const regionId = getRegionForLevelOrder(lvl.order);
      const last = legs[legs.length - 1];
      if (last && last.regionId === regionId) {
        last.items.push(lvl);
      } else {
        legs.push({
          key: `${regionId}-${lvl.order}`,
          regionId,
          label: REGION_DEFINITIONS[regionId].name,
          items: [lvl],
        });
      }
    }
    return legs.map((leg) => {
      const firstOrder = leg.items[0].order;
      const lastOrder = leg.items[leg.items.length - 1].order;
      const range = firstOrder === lastOrder ? `${firstOrder}` : `${firstOrder}–${lastOrder}`;
      return {
        ...leg,
        label: `${leg.label} (${range})`,
      };
    });
  }, [levels]);

  const availableRegions = useMemo(() => {
    const seen = new Set(tourLegs.map((l) => l.regionId));
    return REGION_ORDER.filter((r) => seen.has(r));
  }, [tourLegs]);

  const nextEndlessOrder = useMemo(() => {
    let maxCompleted = 100;
    for (const [id, rec] of Object.entries(records)) {
      if (!rec?.completed) continue;
      const order = parseEndlessOrder(id);
      if (order !== null && order > maxCompleted) {
        maxCompleted = order;
      }
    }
    return maxCompleted + 1;
  }, [records]);

  if (!open) return null;

  const completedCount = levels.filter((lvl) => records[lvl.id]?.completed).length;

  const jumpToRegion = (regionId: RegionThemeId) => {
    firstRegionLegRefs.current[regionId]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const assignedRegionRefs = new Set<RegionThemeId>();

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Select Level"
      onClick={onClose}
    >
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title">World Tour Levels</h2>
            <p className="sheet-subtitle">
              {completedCount} / {levels.length} cleared · All levels solvable booster-free
            </p>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close level selector"
          >
            ✕
          </button>
        </div>

        <nav className="level-jump-bar" aria-label="Jump to region">
          {availableRegions.map((regionId) => {
            const def = REGION_DEFINITIONS[regionId];
            return (
              <button
                key={regionId}
                type="button"
                className="level-jump-chip"
                style={{
                  backgroundColor: def.badgeBg,
                  color: def.badgeFg,
                  borderColor: def.accentHex,
                }}
                onClick={() => jumpToRegion(regionId)}
              >
                {def.name}
              </button>
            );
          })}
        </nav>

        <div className="level-list">
          {tourLegs.map((leg) => {
            const def = REGION_DEFINITIONS[leg.regionId];
            const isFirstForRegion = !assignedRegionRefs.has(leg.regionId);
            if (isFirstForRegion) {
              assignedRegionRefs.add(leg.regionId);
            }
            return (
              <div
                key={leg.key}
                ref={
                  isFirstForRegion
                    ? (el) => {
                        firstRegionLegRefs.current[leg.regionId] = el;
                      }
                    : undefined
                }
                className="level-chapter"
              >
                <div
                  className="level-biome-header"
                  style={{
                    backgroundColor: def.badgeBg,
                    color: def.badgeFg,
                    borderLeft: `4px solid ${def.accentHex}`,
                  }}
                >
                  <span>{leg.label}</span>
                  <span className="level-biome-sub">{def.subtitle}</span>
                </div>
                {leg.items.map((lvl) => {
                  const rec = records[lvl.id];
                  const isCurrent = lvl.id === currentLevelId;
                  return (
                    <button
                      key={lvl.id}
                      ref={isCurrent ? currentRowRef : undefined}
                      type="button"
                      className={`level-row ${isCurrent ? 'level-row--current' : ''} ${
                        rec?.completed ? 'level-row--done' : ''
                      }`}
                      onClick={() => {
                        onSelectLevel(lvl.id);
                        onClose();
                      }}
                    >
                      <span
                        className="level-num"
                        style={
                          isCurrent
                            ? { backgroundColor: def.accentHex, color: '#ffffff' }
                            : undefined
                        }
                      >
                        {lvl.order}
                      </span>
                      <span className="level-info">
                        <span className="level-name">{lvl.title}</span>
                        <span className="level-meta">
                          <span
                            className="region-pill"
                            style={{
                              backgroundColor: def.badgeBg,
                              color: def.badgeFg,
                            }}
                          >
                            {def.name}
                          </span>
                          <span className={`diff-tag diff-tag--${lvl.difficulty}`}>
                            {lvl.difficulty}
                          </span>
                          <span>{lvl.bayCount} Bays</span>
                          {rec?.bestMoves !== null && rec?.bestMoves !== undefined && (
                            <span>Best {rec.bestMoves}m</span>
                          )}
                        </span>
                      </span>
                      <span className="level-status">
                        {rec?.bestGrade ? (
                          <span
                            className={`star-badge ${GRADE_CLASS[rec.bestGrade]}`}
                            title={`Best Grade: ${rec.bestGrade}`}
                          >
                            {rec.bestGrade}
                          </span>
                        ) : rec?.pureClear ? (
                          <span className="star-badge star-badge--aplus" title="Pure Clear (no boosters)">
                            ★
                          </span>
                        ) : rec?.completed ? (
                          <span className="check-badge" title="Cleared">
                            ✓
                          </span>
                        ) : (
                          <span className="play-arrow">›</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}

          <div className="level-chapter">
            <div
              className="level-biome-header"
              style={{
                backgroundColor: '#e0e7ff',
                color: '#312e81',
                borderLeft: '4px solid #4f46e5',
              }}
            >
              <span>Infinite World Tour (Level 101+)</span>
              <span className="level-biome-sub">Hidden · Random on Open</span>
            </div>
            <button
              type="button"
              className={`level-row ${
                parseEndlessOrder(currentLevelId) !== null ? 'level-row--current' : ''
              }`}
              style={{ minHeight: '58px' }}
              onClick={() => {
                onSelectLevel(`level-${nextEndlessOrder}`);
                onClose();
              }}
            >
              <span
                className="level-num"
                style={{ backgroundColor: '#4f46e5', color: '#ffffff' }}
              >
                ?
              </span>
              <span className="level-info">
                <span className="level-name">Play Level {nextEndlessOrder}</span>
                <span className="level-meta">
                  <span
                    className="region-pill"
                    style={{
                      backgroundColor: '#e0e7ff',
                      color: '#312e81',
                    }}
                  >
                    Mystery Region
                  </span>
                  <span>Randomly generated when opened</span>
                </span>
              </span>
              <span className="level-status">
                <span className="play-arrow">›</span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
