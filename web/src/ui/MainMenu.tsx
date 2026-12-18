import React, { useEffect, useState } from 'react';
import type { LevelDefinition } from '../engine/types';
import {
  formatDailyShortLabel,
  parseDailyDateKey,
  parseEndlessOrder,
} from '../levels/campaign';
import type { DailyChallengeRecord, LevelRecord } from '../persistence/types';
import { getRegionForLevelOrder, REGION_DEFINITIONS } from '../scene/RegionRegistry';

interface MainMenuProps {
  currentLevel: LevelDefinition;
  hasActiveSession: boolean;
  totalLevels: number;
  records: Record<string, LevelRecord>;
  todayDateKey: string;
  todayDailyRecord?: DailyChallengeRecord;
  dailyFinishersCount?: number | null;
  onPlay: () => void;
  onPlayDaily: () => void;
  onOpenDailyLeaderboard: () => void;
  onShareDailyCard?: () => void;
  onOpenLevels: () => void;
  onOpenSettings: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  currentLevel,
  hasActiveSession,
  totalLevels,
  records,
  todayDateKey,
  todayDailyRecord,
  dailyFinishersCount,
  onPlay,
  onPlayDaily,
  onOpenDailyLeaderboard,
  onShareDailyCard,
  onOpenLevels,
  onOpenSettings,
}) => {
  const [howToPlayOpen, setHowToPlayOpen] = useState(false);

  const recordList = Object.values(records);
  const clearedCount = recordList.filter((r) => r.completed).length;
  const aPlusCount = recordList.filter((r) => r.bestGrade === 'A+').length;

  const dailyDateOfCurrent = parseDailyDateKey(currentLevel.id);
  const isEndless = parseEndlessOrder(currentLevel.id) !== null;
  const currentRegion =
    isEndless || dailyDateOfCurrent !== null
      ? currentLevel.regionTheme
        ? REGION_DEFINITIONS[currentLevel.regionTheme]
        : null
      : REGION_DEFINITIONS[getRegionForLevelOrder(currentLevel.order)];
  const ctaTitle =
    dailyDateOfCurrent !== null
      ? `Resume Daily (${formatDailyShortLabel(dailyDateOfCurrent)})`
      : hasActiveSession
        ? `Resume Level ${currentLevel.order}`
        : `Play Level ${currentLevel.order}`;
  const ctaSubtitle =
    isEndless && !hasActiveSession
      ? 'Mystery Region · Random on Open'
      : `${currentRegion?.name ?? 'Mystery Region'} · ${currentLevel.title}`;

  const dailyDateLabel = formatDailyShortLabel(todayDateKey);
  const dailyFinalized =
    todayDailyRecord?.status === 'won' || todayDailyRecord?.status === 'lost';
  const dailyBadgeText =
    todayDailyRecord?.status === 'won'
      ? `CLEARED · ${todayDailyRecord.grade ?? '★'}`
      : todayDailyRecord?.status === 'lost'
        ? 'TRY USED'
        : todayDailyRecord?.status === 'in_progress'
          ? 'RESUME'
          : '1 TRY';
  const dailySubtitle =
    todayDailyRecord?.status === 'won'
      ? `Cleared in ${todayDailyRecord.moves ?? 0} moves · Back tomorrow`
      : todayDailyRecord?.status === 'lost'
        ? '1 try used today · Come back tomorrow'
        : todayDailyRecord?.status === 'in_progress'
          ? 'Your 1 daily attempt is in progress'
          : 'Same global puzzle for everyone · 1 try only';

  useEffect(() => {
    if (!howToPlayOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHowToPlayOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [howToPlayOpen]);

  return (
    <div className="main-menu" role="region" aria-label="Main Menu">
      {/* World Tour Traffic hero illustration */}
      <div className="menu-sky" aria-hidden="true">
        <svg className="menu-hero-svg" viewBox="0 0 360 310" preserveAspectRatio="xMidYMax slice">
          <defs>
            <linearGradient id="tourSkyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0284c7" />
              <stop offset="50%" stopColor="#7dd3fc" />
              <stop offset="100%" stopColor="#fef3c7" />
            </linearGradient>
            <linearGradient id="globeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#86efac" />
              <stop offset="100%" stopColor="#4ade80" />
            </linearGradient>
          </defs>

          <rect width="360" height="310" fill="url(#tourSkyGrad)" />

          {/* Warm sun */}
          <circle cx="294" cy="60" r="28" fill="#fde047" opacity="0.92" />
          <circle cx="294" cy="60" r="38" fill="#fef08a" opacity="0.32" />

          {/* Fluffy clouds */}
          <g fill="#ffffff" opacity="0.88">
            <ellipse cx="64" cy="54" rx="34" ry="13" />
            <ellipse cx="86" cy="48" rx="22" ry="11" />
            <ellipse cx="196" cy="42" rx="28" ry="10" />
            <ellipse cx="218" cy="38" rx="18" ry="9" />
            <ellipse cx="268" cy="84" rx="30" ry="11" />
          </g>

          {/* World skyline silhouettes along the curving horizon */}
          {/* East Asia Pagoda (left) */}
          <g transform="translate(54, 118)" fill="#dc2626" opacity="0.88">
            <rect x="14" y="34" width="24" height="44" rx="2" fill="#fca5a5" />
            <polygon points="8,36 44,36 38,26 14,26" />
            <polygon points="11,24 41,24 35,15 17,15" />
            <polygon points="15,13 37,13 26,3" />
            <rect x="24" y="0" width="4" height="5" fill="#fbbf24" />
          </g>

          {/* Middle East Pyramids (mid-left) */}
          <g transform="translate(96, 136)" opacity="0.88">
            <polygon points="0,56 32,12 64,56" fill="#f59e0b" />
            <polygon points="32,12 64,56 44,56" fill="#d97706" />
            <polygon points="46,56 68,26 90,56" fill="#fbbf24" />
          </g>

          {/* America / Metro Skyline (center) */}
          <g transform="translate(154, 78)" opacity="0.85">
            <rect x="0" y="34" width="24" height="74" rx="3" fill="#60a5fa" />
            <rect x="28" y="12" width="30" height="96" rx="4" fill="#3b82f6" />
            <rect x="40" y="0" width="6" height="14" rx="2" fill="#1d4ed8" />
            <rect x="62" y="42" width="22" height="66" rx="3" fill="#93c5fd" />
            <rect x="34" y="22" width="6" height="8" rx="1" fill="#dbeafe" />
            <rect x="46" y="22" width="6" height="8" rx="1" fill="#dbeafe" />
            <rect x="34" y="38" width="6" height="8" rx="1" fill="#dbeafe" />
            <rect x="46" y="38" width="6" height="8" rx="1" fill="#dbeafe" />
          </g>

          {/* Tropical Palm Trees (right) */}
          <g transform="translate(242, 120)">
            <path d="M22,68 Q26,42 20,24" stroke="#92400e" strokeWidth="5" fill="none" strokeLinecap="round" />
            <path d="M20,24 Q4,14 0,28" stroke="#16a34a" strokeWidth="5" fill="none" strokeLinecap="round" />
            <path d="M20,24 Q14,6 28,8" stroke="#22c55e" strokeWidth="5" fill="none" strokeLinecap="round" />
            <path d="M20,24 Q38,14 42,28" stroke="#15803d" strokeWidth="5" fill="none" strokeLinecap="round" />
            <path d="M54,68 Q52,48 56,34" stroke="#92400e" strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M56,34 Q42,26 38,38" stroke="#22c55e" strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M56,34 Q68,24 74,36" stroke="#16a34a" strokeWidth="4" fill="none" strokeLinecap="round" />
          </g>

          {/* Curving Globe Horizon */}
          <ellipse cx="180" cy="300" rx="260" ry="136" fill="url(#globeGrad)" />

          {/* Sweeping World Tour Road */}
          <path
            d="M-10,256 Q180,174 370,256 L370,310 L-10,310 Z"
            fill="#475569"
          />
          <path
            d="M-10,256 Q180,174 370,256"
            fill="none"
            stroke="#e2e8f0"
            strokeWidth="4"
          />
          <path
            d="M12,280 Q180,204 348,280"
            fill="none"
            stroke="#fde047"
            strokeWidth="4"
            strokeDasharray="14 12"
            strokeLinecap="round"
          />

          {/* Cute South Asia Tuk-Tuk (left) */}
          <g transform="translate(62, 198) rotate(-8)">
            <ellipse cx="26" cy="46" rx="22" ry="5" fill="rgba(15,23,42,0.25)" />
            <circle cx="13" cy="40" r="6" fill="#1e293b" />
            <circle cx="40" cy="40" r="6" fill="#1e293b" />
            <path d="M6,24 Q8,8 26,8 L42,10 Q48,14 48,28 L46,38 L6,38 Z" fill="#16a34a" />
            <rect x="6" y="25" width="42" height="12" rx="4" fill="#facc15" />
            <rect x="14" y="13" width="14" height="10" rx="3" fill="#e0f2fe" />
            <circle cx="45" cy="30" r="3" fill="#fef08a" />
          </g>

          {/* Iconic Yellow School/Metro Bus (center) */}
          <g transform="translate(132, 168)">
            <ellipse cx="48" cy="70" rx="44" ry="8" fill="rgba(15,23,42,0.24)" />
            <circle cx="22" cy="62" r="9" fill="#1e293b" />
            <circle cx="22" cy="62" r="4" fill="#94a3b8" />
            <circle cx="74" cy="62" r="9" fill="#1e293b" />
            <circle cx="74" cy="62" r="4" fill="#94a3b8" />
            <rect x="6" y="12" width="84" height="48" rx="12" fill="#f59e0b" />
            <rect x="6" y="42" width="84" height="7" fill="#1e293b" />
            <rect x="14" y="19" width="15" height="16" rx="3" fill="#e0f2fe" />
            <rect x="33" y="19" width="15" height="16" rx="3" fill="#e0f2fe" />
            <rect x="52" y="19" width="15" height="16" rx="3" fill="#e0f2fe" />
            <rect x="71" y="19" width="13" height="16" rx="3" fill="#bae6fd" />
            <circle cx="86" cy="52" r="3.5" fill="#fef08a" />
            {/* Roof destination arrow */}
            <path d="M40 4 L56 4 L48 11 Z" fill="#ffffff" />
          </g>

          {/* Cute Red Kei Car (right) */}
          <g transform="translate(236, 198) rotate(9)">
            <ellipse cx="32" cy="44" rx="26" ry="5" fill="rgba(15,23,42,0.24)" />
            <circle cx="16" cy="37" r="6.5" fill="#1e293b" />
            <circle cx="48" cy="37" r="6.5" fill="#1e293b" />
            <rect x="6" y="18" width="52" height="18" rx="8" fill="#ef4444" />
            <path d="M15,18 L21,6 L43,6 L49,18 Z" fill="#f87171" />
            <rect x="21" y="9" width="10" height="8" rx="2" fill="#e0f2fe" />
            <rect x="34" y="9" width="10" height="8" rx="2" fill="#e0f2fe" />
            <circle cx="10" cy="27" r="3" fill="#fef08a" />
          </g>
        </svg>
      </div>

      <div className="menu-content">
        <div className="menu-title-block">
          <span className="menu-badge">WORLD TOUR · 6 REGIONS</span>
          <h1 className="menu-title">
            <span className="menu-title-top">There&apos;s</span>{' '}
            <span className="menu-title-traffic">Traffic</span>{' '}
            <span className="menu-title-everywhere">Everywhere</span>
          </h1>
          <div className="menu-stats-row">
            <span className="menu-stat-pill">
              Cleared {clearedCount}/{totalLevels}
            </span>
            <span className="menu-stat-pill menu-stat-pill--aplus">
              ★ {aPlusCount} A+ Grades
            </span>
          </div>
        </div>

        <div className="menu-buttons">
          <button
            type="button"
            className="menu-cta-primary"
            onClick={onPlay}
          >
            <span className="menu-cta-main">{ctaTitle}</span>
            <span className="menu-cta-sub">{ctaSubtitle}</span>
          </button>

          <div className="menu-daily-group">
            <button
              type="button"
              className={`menu-daily-card ${dailyFinalized ? 'menu-daily-card--done' : ''}`}
              disabled={dailyFinalized}
              onClick={onPlayDaily}
            >
              <span className="menu-daily-left">
                <span className="menu-daily-title">Daily Challenge · {dailyDateLabel}</span>
                <span className="menu-daily-sub">{dailySubtitle}</span>
              </span>
              <span
                className={`menu-daily-pill ${
                  todayDailyRecord?.status === 'won'
                    ? 'menu-daily-pill--won'
                    : todayDailyRecord?.status === 'lost'
                      ? 'menu-daily-pill--lost'
                      : ''
                }`}
              >
                {dailyBadgeText}
              </span>
            </button>
            <div className="menu-daily-actions">
              <button
                type="button"
                className="menu-daily-subbtn"
                onClick={onOpenDailyLeaderboard}
              >
                Daily Board{dailyFinishersCount != null ? ` (${dailyFinishersCount})` : ''}
              </button>
              {todayDailyRecord?.status === 'won' && onShareDailyCard && (
                <button
                  type="button"
                  className="menu-daily-subbtn menu-daily-subbtn--share"
                  onClick={onShareDailyCard}
                >
                  Share Card
                </button>
              )}
            </div>
          </div>

          <div className="menu-secondary-row">
            <button
              type="button"
              className="menu-cta-secondary"
              onClick={onOpenLevels}
            >
              Levels ({clearedCount}/{totalLevels})
            </button>
            <button
              type="button"
              className="menu-cta-secondary"
              onClick={() => setHowToPlayOpen(true)}
            >
              How to Play
            </button>
            <button
              type="button"
              className="menu-cta-secondary"
              onClick={onOpenSettings}
            >
              Settings
            </button>
          </div>
        </div>
      </div>

      {howToPlayOpen && (
        <div
          className="modal-backdrop menu-howto-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="How to Play"
          onClick={() => setHowToPlayOpen(false)}
        >
          <div className="menu-howto-card" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <div>
                <h2 className="sheet-title">How to Play</h2>
                <p className="sheet-subtitle">Clear the jam across 6 world regions</p>
              </div>
              <button
                type="button"
                className="icon-close-btn"
                onClick={() => setHowToPlayOpen(false)}
                aria-label="Close How to Play"
              >
                ✕
              </button>
            </div>

            <ol className="howto-steps">
              <li className="howto-step">
                <span className="howto-step-num" aria-hidden="true">1</span>
                <div className="howto-step-body">
                  <strong>Tap unblocked vehicles</strong>
                  <span>Send cars, tuk-tuks, and buses onto open boarding bays.</span>
                </div>
              </li>
              <li className="howto-step">
                <span className="howto-step-num" aria-hidden="true">2</span>
                <div className="howto-step-body">
                  <strong>Match the crowd loop</strong>
                  <span>Color-matched passengers board automatically until each vehicle departs.</span>
                </div>
              </li>
              <li className="howto-step">
                <span className="howto-step-num" aria-hidden="true">3</span>
                <div className="howto-step-body">
                  <strong>Earn A+ using starting bays only</strong>
                  <span>Every level is 100% solvable without extra bays or boosters.</span>
                </div>
              </li>
            </ol>

            <button
              type="button"
              className="menu-howto-done"
              onClick={() => setHowToPlayOpen(false)}
            >
              Got it!
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
