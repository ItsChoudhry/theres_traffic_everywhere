import React, { useEffect, useState } from 'react';

interface WelcomeSyncModalProps {
  open: boolean;
  busy: boolean;
  onRegister: (name: string, pin: string) => Promise<void>;
  onLogin: (name: string, pin: string) => Promise<void>;
  onDismiss: () => void;
}

export const WelcomeSyncModal: React.FC<WelcomeSyncModalProps> = ({
  open,
  busy,
  onRegister,
  onLogin,
  onDismiss,
}) => {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onDismiss]);

  if (!open) return null;

  const submit = async (mode: 'register' | 'login') => {
    const trimmedName = name.trim();
    const trimmedPin = pin.trim();
    if (trimmedName.length < 2) {
      setError('Enter a name (at least 2 letters)');
      return;
    }
    if (trimmedPin.length < 4) {
      setError('Enter a PIN (at least 4 digits)');
      return;
    }
    setError(null);
    try {
      if (mode === 'register') {
        await onRegister(trimmedName, trimmedPin);
      } else {
        await onLogin(trimmedName, trimmedPin);
      }
      setPin('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Save Your Progress"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onDismiss();
      }}
    >
      <div className="modal-card modal-card--sync">
        <div className="modal-emoji" aria-hidden="true">
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
            <polyline points="17 21 17 13 7 13 7 21" />
            <polyline points="7 3 7 8 15 8" />
          </svg>
        </div>

        <h2 className="modal-title">Save Your Progress</h2>
        <p className="modal-subtitle">
          Pick a name and PIN so your levels stay safe even if you clear cookies or switch devices.
        </p>

        <form
          className="sync-form sync-form--modal"
          onSubmit={(e) => {
            e.preventDefault();
            void submit('register');
          }}
        >
          <input
            type="text"
            className="sync-text-input"
            placeholder="Your name"
            aria-label="Player name"
            autoComplete="username"
            maxLength={24}
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            type="password"
            inputMode="numeric"
            className="sync-text-input"
            placeholder="PIN (4+ digits)"
            aria-label="PIN"
            autoComplete="new-password"
            maxLength={32}
            value={pin}
            disabled={busy}
            onChange={(e) => setPin(e.target.value)}
          />

          {error && (
            <p className="sync-error-text" role="alert">
              {error}
            </p>
          )}

          <div className="modal-actions">
            <button type="submit" className="modal-btn modal-btn--primary" disabled={busy}>
              {busy ? 'Please wait…' : 'Create Account'}
            </button>
            <button
              type="button"
              className="modal-btn modal-btn--secondary"
              disabled={busy}
              onClick={() => void submit('login')}
            >
              Sign In
            </button>
          </div>
        </form>

        <button type="button" className="sync-later-btn" disabled={busy} onClick={onDismiss}>
          Maybe later
        </button>
      </div>
    </div>
  );
};
