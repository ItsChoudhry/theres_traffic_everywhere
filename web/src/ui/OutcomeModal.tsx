import React from 'react';
import type { GameState, LevelDefinition } from '../engine/types';
import type { BayGrade } from '../persistence/types';

interface OutcomeModalProps {
  level: LevelDefinition;
  state: GameState;
  isDaily?: boolean;
  dailyDateLabel?: string;
  unsolvableLocked: boolean;
  hasNextLevel: boolean;
  canUndo: boolean;
  canUnlockBay: boolean;
  elapsedSeconds?: number | null;
  onNextLevel: () => void;
  onRestart: () => void;
  onUndo: () => void;
  onUnlockBay: () => void;
  onBackToMenu?: () => void;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  if (mins > 0) {
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  return `${secs}s`;
}

export function computeBayGrade(
  baseBays: number,
  extraBaysUnlocked: number,
): {
  grade: BayGrade;
  label: string;
  stars: string;
} {
  const safeBase = Math.max(1, Math.min(5, baseBays));
  if (extraBaysUnlocked <= 0) {
    return { grade: 'A+', label: `${safeBase} Bays Only!`, stars: '★★★' };
  }
  if (extraBaysUnlocked === 1) {
    return { grade: 'A', label: `${safeBase + 1} Bays Used`, stars: '★★☆' };
  }
  if (extraBaysUnlocked === 2) {
    return { grade: 'B', label: `${safeBase + 2} Bays Used`, stars: '★☆☆' };
  }
  return { grade: 'C', label: `${safeBase + extraBaysUnlocked} Bays Used`, stars: '✓' };
}

export const OutcomeModal: React.FC<OutcomeModalProps> = ({
  level,
  state,
  isDaily = false,
  dailyDateLabel,
  unsolvableLocked,
  hasNextLevel,
  canUndo,
  canUnlockBay,
  elapsedSeconds,
  onNextLevel,
  onRestart,
  onUndo,
  onUnlockBay,
  onBackToMenu,
}) => {
  if (state.status === 'playing' && !unsolvableLocked) return null;

  if (state.status === 'won') {
    const baseBays = Math.max(1, level.bayCount);
    const gradeInfo = computeBayGrade(baseBays, state.extraBaysUnlocked);
    const totalBaysUsed = state.bays.length;
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Level Cleared">
        <div className="modal-card modal-card--win">
          <div className="modal-emoji" aria-hidden="true">
            {gradeInfo.grade}
          </div>
          <h2 className="modal-title">
            {isDaily ? `Daily Clear! (${dailyDateLabel ?? ''})` : `Level ${level.order} Clear!`}
          </h2>
          <p className="modal-subtitle">
            {isDaily
              ? `1-try Daily Challenge complete · ${gradeInfo.stars}`
              : `${level.title} · ${gradeInfo.stars}`}
          </p>

          <div className={`modal-stats${elapsedSeconds != null ? ' modal-stats--four' : ''}`}>
            <div className="stat-box">
              <span className="stat-val">{state.moveCount}</span>
              <span className="stat-key">Moves</span>
            </div>
            {elapsedSeconds != null && (
              <div className="stat-box">
                <span className="stat-val">{formatDuration(elapsedSeconds)}</span>
                <span className="stat-key">Time</span>
              </div>
            )}
            <div className="stat-box">
              <span className="stat-val">{totalBaysUsed}/7</span>
              <span className="stat-key">Bays Used</span>
            </div>
            <div className="stat-box">
              <span className="stat-val">{gradeInfo.grade}</span>
              <span className="stat-key">{gradeInfo.label}</span>
            </div>
          </div>

          <div className="modal-actions">
            {isDaily ? (
              <button
                type="button"
                className="modal-btn modal-btn--primary"
                onClick={onBackToMenu}
              >
                Back to Menu
              </button>
            ) : (
              <>
                {hasNextLevel && (
                  <button
                    type="button"
                    className="modal-btn modal-btn--primary"
                    onClick={onNextLevel}
                  >
                    Next Level →
                  </button>
                )}
                <button
                  type="button"
                  className="modal-btn modal-btn--secondary"
                  onClick={onRestart}
                >
                  Replay Level
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isAmbulanceExpired = state.lossReason === 'ambulance_expired';
  const dailyEnded = isDaily && state.status === 'lost';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isAmbulanceExpired ? 'Ambulance Expired' : 'Traffic Jammed'}
    >
      <div className="modal-card modal-card--lost">
        <div className="modal-emoji modal-emoji--lost" aria-hidden="true">
          !
        </div>
        <h2 className="modal-title">
          {dailyEnded
            ? 'Daily Try Ended!'
            : state.lossReason === 'ambulance_expired'
              ? 'Ambulance Expired!'
              : unsolvableLocked && state.status === 'playing'
                ? 'No Moves Left!'
                : 'Bays Full!'}
        </h2>
        <p className="modal-subtitle">
          {dailyEnded
            ? 'Your 1 daily attempt is finished for today. Come back tomorrow for a brand-new global Daily Challenge!'
            : state.lossReason === 'ambulance_expired'
              ? 'An emergency ambulance ran out of turns in the lot! Clear its path before its countdown hits 0.'
              : state.lossReason === 'bays_full'
                ? canUnlockBay
                  ? 'All open bays are full. Unlock a locked + bay to keep going (lowers grade) or reset for A+.'
                  : 'All 7 boarding bays are full with no matching passengers on the active loop.'
                : unsolvableLocked && state.status === 'playing'
                  ? 'This board is locked in an unsolvable state. Undo, shuffle, or unlock an extra bay.'
                  : 'No remaining vehicles have a clear exit path.'}
        </p>

        <div className="modal-actions">
          {dailyEnded ? (
            <button
              type="button"
              className="modal-btn modal-btn--primary"
              onClick={onBackToMenu}
            >
              Back to Menu
            </button>
          ) : (
            <>
              {canUnlockBay && (
                <button
                  type="button"
                  className="modal-btn modal-btn--primary"
                  onClick={onUnlockBay}
                >
                  ＋ Unlock Bay #{state.bays.length + 1}
                </button>
              )}
              {!isDaily && (
                <button
                  type="button"
                  className={`modal-btn ${canUnlockBay ? 'modal-btn--secondary' : 'modal-btn--primary'}`}
                  onClick={onRestart}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    style={{ verticalAlign: '-0.18em', marginRight: '6px' }}
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                  Reset Level
                </button>
              )}
              {canUndo && (
                <button
                  type="button"
                  className="modal-btn modal-btn--secondary"
                  onClick={onUndo}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    style={{ verticalAlign: '-0.18em', marginRight: '6px' }}
                  >
                    <path d="M9 14L4 9l5-5" />
                    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                  </svg>
                  Undo Last Move
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
