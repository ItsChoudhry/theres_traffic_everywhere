import React, { useEffect } from 'react';
import type { DailyLeaderboardResponse } from '../persistence/types';
import { formatDuration } from './OutcomeModal';

function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

function rankMedal(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `#${rank}`;
}

interface DailyLeaderboardListProps {
  board: DailyLeaderboardResponse | null;
  loading: boolean;
  authenticated: boolean;
  compact?: boolean;
  onOpenSignIn?: () => void;
}

export const DailyLeaderboardList: React.FC<DailyLeaderboardListProps> = ({
  board,
  loading,
  authenticated,
  compact = false,
  onOpenSignIn,
}) => {
  if (!authenticated) {
    return (
      <div className={`daily-lb-empty${compact ? ' daily-lb-empty--compact' : ''}`}>
        <span>Sign in to see who cleared today&apos;s Daily first.</span>
        {onOpenSignIn && (
          <button type="button" className="daily-lb-signin-btn" onClick={onOpenSignIn}>
            Sign In
          </button>
        )}
      </div>
    );
  }

  if (loading && !board) {
    return (
      <div className={`daily-lb-empty${compact ? ' daily-lb-empty--compact' : ''}`}>
        Loading Daily Board…
      </div>
    );
  }

  if (!board || board.entries.length === 0) {
    return (
      <div className={`daily-lb-empty${compact ? ' daily-lb-empty--compact' : ''}`}>
        No finishers yet today — be the first to clear it!
      </div>
    );
  }

  const visibleEntries = compact ? board.entries.slice(0, 5) : board.entries;

  return (
    <div className={`daily-lb-list${compact ? ' daily-lb-list--compact' : ''}`}>
      {visibleEntries.map((entry) => {
        const finishedClock = formatClockTime(entry.completedAt);
        return (
          <div
            key={`${entry.rank}-${entry.displayName}`}
            className={`daily-lb-row${entry.isSelf ? ' daily-lb-row--self' : ''}${
              entry.rank === 1 ? ' daily-lb-row--first' : ''
            }`}
          >
            <span className={`daily-lb-rank daily-lb-rank--r${Math.min(entry.rank, 4)}`}>
              {rankMedal(entry.rank)}
            </span>
            <span className="daily-lb-name">
              <span className="daily-lb-name-text">{entry.displayName}</span>
              {entry.isSelf && <span className="daily-lb-you">You</span>}
              {finishedClock && <span className="daily-lb-clock">{finishedClock}</span>}
            </span>
            <span className="daily-lb-meta">
              {entry.grade && (
                <span className={`daily-lb-grade daily-lb-grade--${entry.grade === 'A+' ? 'aplus' : entry.grade.toLowerCase()}`}>
                  {entry.grade}
                </span>
              )}
              <span className="daily-lb-time">
                {entry.elapsedSeconds != null ? formatDuration(entry.elapsedSeconds) : '—'}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
};

interface DailyLeaderboardModalProps {
  open: boolean;
  dateLabel: string;
  board: DailyLeaderboardResponse | null;
  loading: boolean;
  authenticated: boolean;
  canShareCard: boolean;
  onShareCard?: () => void;
  onOpenSignIn?: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

export const DailyLeaderboardModal: React.FC<DailyLeaderboardModalProps> = ({
  open,
  dateLabel,
  board,
  loading,
  authenticated,
  canShareCard,
  onShareCard,
  onOpenSignIn,
  onRefresh,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Daily Leaderboard ${dateLabel}`}
      onClick={onClose}
    >
      <div className="modal-card daily-lb-modal" onClick={(e) => e.stopPropagation()}>
        <div className="daily-lb-header">
          <div>
            <h2 className="modal-title daily-lb-title">Daily Board · {dateLabel}</h2>
            <p className="daily-lb-subtitle">Ordered by first to clear · Grade &amp; run time</p>
          </div>
          <button
            type="button"
            className="daily-lb-close"
            onClick={onClose}
            aria-label="Close Daily Leaderboard"
          >
            ✕
          </button>
        </div>

        <DailyLeaderboardList
          board={board}
          loading={loading}
          authenticated={authenticated}
          onOpenSignIn={onOpenSignIn}
        />

        <div className="modal-actions daily-lb-actions">
          {canShareCard && onShareCard && (
            <button
              type="button"
              className="modal-btn modal-btn--share"
              onClick={onShareCard}
            >
              Share Daily Card
            </button>
          )}
          {authenticated && (
            <button
              type="button"
              className="modal-btn modal-btn--secondary"
              disabled={loading}
              onClick={onRefresh}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
