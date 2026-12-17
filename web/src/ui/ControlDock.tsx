import React from 'react';

interface ControlDockProps {
  canUndo: boolean;
  canRestart?: boolean;
  canShuffle: boolean;
  canHint: boolean;
  hintLoading?: boolean;
  onUndo: () => void;
  onRestart: () => void;
  onShuffleLot: () => void;
  onHint: () => void;
}

/**
 * Glossy 3D circular mobile-game medallions with crisp labels underneath:
 * Undo, Reset (disabled on 1-try Daily Challenge), Shuffle (lot car colors only), and Hint.
 */
export const ControlDock: React.FC<ControlDockProps> = ({
  canUndo,
  canRestart = true,
  canShuffle,
  canHint,
  hintLoading = false,
  onUndo,
  onRestart,
  onShuffleLot,
  onHint,
}) => {
  return (
    <footer className="candy-dock" aria-label="Puzzle Controls">
      <div className="candy-slot">
        <button
          type="button"
          className="candy-btn candy-btn--medallion-blue"
          disabled={!canUndo}
          onClick={onUndo}
          title="Undo last move"
          aria-label="Undo last move"
        >
          <svg className="candy-svg" viewBox="0 0 40 40" aria-hidden="true">
            <path
              d="M17.5 8.5 L6.5 18.5 L17.5 28.5 V22.5 C24.5 22.5 29.2 25.2 32.8 30.8 C31.6 20.6 26.2 14.5 17.5 14.5 Z"
              fill="#4ef244"
              stroke="#102a54"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            <path
              d="M15.8 12.2 L10.2 17.2 L15.8 17.2 C22.4 17.2 26.8 19.6 29.8 23.6 C27.8 16.8 23.2 13.8 15.8 13.8 Z"
              fill="rgba(255,255,255,0.45)"
            />
          </svg>
        </button>
        <span className="candy-label">Undo</span>
      </div>

      <div className="candy-slot">
        <button
          type="button"
          className="candy-btn candy-btn--medallion-blue"
          disabled={!canRestart}
          onClick={onRestart}
          title={canRestart ? 'Restart level' : 'Daily Challenge is 1 try only'}
          aria-label={canRestart ? 'Restart level' : 'Restart unavailable on Daily Challenge'}
        >
          <svg className="candy-svg" viewBox="0 0 40 40" aria-hidden="true">
            <path
              d="M31.5 20.5 A11.5 11.5 0 1 1 28.2 11.8 L32.2 7.8 V18.8 H21.2 L24.9 15.1 A6.8 6.8 0 1 0 26.7 20.5 Z"
              fill="#ffae1a"
              stroke="#102a54"
              strokeWidth="2.7"
              strokeLinejoin="round"
            />
            <path
              d="M11.6 15.2 A9.2 9.2 0 0 1 25.4 10.6"
              fill="none"
              stroke="rgba(255,255,255,0.55)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <span className="candy-label">Reset</span>
      </div>

      <div className="candy-slot">
        <button
          type="button"
          className="candy-btn candy-btn--medallion-gold"
          disabled={!canShuffle}
          onClick={onShuffleLot}
          title="Shuffle colors of remaining lot cars only"
          aria-label="Shuffle lot vehicle colors"
        >
          <svg className="candy-svg" viewBox="0 0 40 40" aria-hidden="true">
            <path
              d="M6.5 13 H13.5 L23.5 25.5 H28.5 V21.2 L35 27.5 L28.5 33.8 V29.5 H21.5 L11.5 17 H6.5 Z"
              fill="#ff48b0"
              stroke="#102a54"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <path
              d="M6.5 25.5 H11.5 L21.5 13 H28.5 V8.7 L35 15 L28.5 21.3 V17 H23.5 L13.5 29.5 H6.5 Z"
              fill="#38d9ff"
              stroke="#102a54"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <span className="candy-label">Shuffle</span>
      </div>

      <div className="candy-slot">
        <button
          type="button"
          className="candy-btn candy-btn--medallion-green"
          disabled={!canHint || hintLoading}
          onClick={onHint}
          title="Highlight a winning next move"
          aria-label="Show hint for next move"
        >
          <svg className="candy-svg" viewBox="0 0 40 40" aria-hidden="true">
            <path
              d="M20 7 C13.8 7 9.5 11.4 9.5 17.2 C9.5 20.8 11.5 23.6 14 25.8 C14.9 26.6 15.4 27.6 15.6 28.8 H24.4 C24.6 27.6 25.1 26.6 26 25.8 C28.5 23.6 30.5 20.8 30.5 17.2 C30.5 11.4 26.2 7 20 7 Z"
              fill="#fef08a"
              stroke="#102a54"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            <rect
              x="15.5"
              y="29"
              width="9"
              height="4.2"
              rx="1.8"
              fill="#e2e8f0"
              stroke="#102a54"
              strokeWidth="2.2"
            />
            <path
              d="M17.2 33.4 H22.8"
              stroke="#102a54"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <path
              d="M15.2 15.6 C15.8 12.8 17.8 11.4 20.2 11.4"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <span className="candy-label">{hintLoading ? '…' : 'Hint'}</span>
      </div>
    </footer>
  );
};
