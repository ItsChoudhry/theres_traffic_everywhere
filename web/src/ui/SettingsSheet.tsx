import React, { useEffect, useState } from 'react';
import type {
  AuthSession,
  GraphicsQuality,
  PlayerSettings,
  SyncStatus,
} from '../persistence/types';

const GRAPHICS_QUALITY_OPTIONS: ReadonlyArray<{
  value: GraphicsQuality;
  label: string;
}> = [
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];

interface SettingsSheetProps {
  open: boolean;
  inGame: boolean;
  settings: PlayerSettings;
  clearedCount: number;
  cloudSyncEnabled?: boolean;
  authSession?: AuthSession;
  syncStatus?: SyncStatus;
  syncBusy?: boolean;
  onRegister?: (name: string, pin: string) => Promise<void>;
  onLogin?: (name: string, pin: string) => Promise<void>;
  onChangePin?: (currentPin: string, newPin: string) => Promise<void>;
  onSyncNow?: () => Promise<void>;
  onSignOut?: () => Promise<void>;
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
  onResetProgress: () => void;
  onOpenLevels?: () => void;
  onGoMainMenu?: () => void;
  onClose: () => void;
}

function formatSyncBadge(status: SyncStatus, authenticated: boolean): {
  label: string;
  className: string;
} {
  if (!authenticated) return { label: 'Local', className: 'toggle-pill' };
  if (status === 'synced') return { label: 'Saved', className: 'toggle-pill toggle-pill--on' };
  if (status === 'syncing') return { label: 'Saving…', className: 'toggle-pill toggle-pill--syncing' };
  if (status === 'offline_pending') {
    return { label: 'Offline', className: 'toggle-pill toggle-pill--warn' };
  }
  return { label: 'Local', className: 'toggle-pill' };
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  inGame,
  settings,
  clearedCount,
  cloudSyncEnabled = false,
  authSession,
  syncStatus = 'local_only',
  syncBusy = false,
  onRegister,
  onLogin,
  onChangePin,
  onSyncNow,
  onSignOut,
  onUpdateSettings,
  onResetProgress,
  onOpenLevels,
  onGoMainMenu,
  onClose,
}) => {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [changingPin, setChangingPin] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [pinChangeError, setPinChangeError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmingReset(false);
      setAuthError(null);
      setChangingPin(false);
      setCurrentPinInput('');
      setNewPinInput('');
      setPinChangeError(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Menu & Settings"
      onClick={onClose}
    >
      <div className="sheet-panel sheet-panel--compact" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title">{inGame ? 'Menu & Settings' : 'Settings'}</h2>
            <p className="sheet-subtitle">Earn A+ using starting bays only</p>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className="settings-list">
          <button
            type="button"
            role="switch"
            aria-checked={settings.soundEnabled}
            className="setting-row"
            onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
          >
            <span className="setting-label">Sound Effects</span>
            <span className={`toggle-pill ${settings.soundEnabled ? 'toggle-pill--on' : ''}`}>
              {settings.soundEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={settings.speedMultiplier === 2}
            className="setting-row"
            onClick={() =>
              onUpdateSettings({ speedMultiplier: settings.speedMultiplier === 2 ? 1 : 2 })
            }
          >
            <span className="setting-label">Animation Speed</span>
            <span
              className={`toggle-pill ${settings.speedMultiplier === 2 ? 'toggle-pill--on' : ''}`}
            >
              {settings.speedMultiplier}x
            </span>
          </button>

          <div className="setting-group" role="group" aria-label="Graphics Quality">
            <span className="setting-label">Graphics Quality</span>
            <div className="segmented-control">
              {GRAPHICS_QUALITY_OPTIONS.map((option) => {
                const active = settings.graphicsQuality === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    className={`segmented-btn ${active ? 'segmented-btn--active' : ''}`}
                    onClick={() => onUpdateSettings({ graphicsQuality: option.value })}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {cloudSyncEnabled && (
            <div className="setting-group" role="group" aria-label="Save Progress">
              {(() => {
                const isAuthed = Boolean(authSession?.authenticated);
                const badge = formatSyncBadge(syncStatus, isAuthed);
                const submitAuth = async (mode: 'login' | 'register') => {
                  const trimmedName = nameInput.trim();
                  const trimmedPin = pinInput.trim();
                  if (trimmedName.length < 2) {
                    setAuthError('Enter a name (at least 2 letters)');
                    return;
                  }
                  if (trimmedPin.length < 4) {
                    setAuthError('Enter a PIN (at least 4 digits)');
                    return;
                  }
                  setAuthError(null);
                  try {
                    if (mode === 'register') {
                      await onRegister?.(trimmedName, trimmedPin);
                    } else {
                      await onLogin?.(trimmedName, trimmedPin);
                    }
                    setPinInput('');
                  } catch (err: unknown) {
                    setAuthError(err instanceof Error ? err.message : 'Something went wrong');
                  }
                };
                return (
                  <>
                    <div className="sync-card-header">
                      <div>
                        <span className="setting-label">Save Progress</span>
                        <p className="sync-card-meta">
                          {isAuthed
                            ? `Signed in as ${authSession?.displayName ?? 'Player'}`
                            : 'Sign in so clearing cookies never loses levels'}
                        </p>
                      </div>
                      <span className={badge.className}>{badge.label}</span>
                    </div>

                    {!isAuthed ? (
                      <form
                        className="sync-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void submitAuth('login');
                        }}
                      >
                        <div className="sync-inputs-row">
                          <input
                            type="text"
                            className="sync-text-input"
                            placeholder="Your name"
                            aria-label="Player name"
                            autoComplete="username"
                            maxLength={24}
                            value={nameInput}
                            disabled={syncBusy}
                            onChange={(e) => setNameInput(e.target.value)}
                          />
                          <input
                            type="password"
                            inputMode="numeric"
                            className="sync-text-input sync-text-input--pin"
                            placeholder="PIN (4+)"
                            aria-label="PIN"
                            autoComplete="current-password"
                            maxLength={32}
                            value={pinInput}
                            disabled={syncBusy}
                            onChange={(e) => setPinInput(e.target.value)}
                          />
                        </div>
                        {authError && (
                          <p className="sync-error-text" role="alert">
                            {authError}
                          </p>
                        )}
                        <div className="sync-actions-row">
                          <button
                            type="submit"
                            className="modal-btn modal-btn--secondary sync-action-btn"
                            disabled={syncBusy}
                          >
                            {syncBusy ? 'Please wait…' : 'Sign In'}
                          </button>
                          <button
                            type="button"
                            className="modal-btn modal-btn--secondary sync-action-btn"
                            disabled={syncBusy}
                            onClick={() => void submitAuth('register')}
                          >
                            Create Account
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="sync-actions-row">
                          <button
                            type="button"
                            className="modal-btn modal-btn--secondary sync-action-btn"
                            disabled={syncBusy}
                            onClick={() => void onSyncNow?.()}
                          >
                            Sync Now
                          </button>
                          <button
                            type="button"
                            className="modal-btn modal-btn--secondary sync-action-btn"
                            disabled={syncBusy}
                            onClick={() => {
                              setChangingPin((prev) => !prev);
                              setPinChangeError(null);
                              setCurrentPinInput('');
                              setNewPinInput('');
                            }}
                          >
                            {changingPin ? 'Cancel' : 'Change PIN'}
                          </button>
                        </div>

                        {changingPin && (
                          <form
                            className="sync-form"
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (currentPinInput.trim().length === 0) {
                                setPinChangeError('Enter your current PIN');
                                return;
                              }
                              if (newPinInput.trim().length < 4) {
                                setPinChangeError('New PIN must be at least 4 characters');
                                return;
                              }
                              setPinChangeError(null);
                              try {
                                await onChangePin?.(currentPinInput, newPinInput);
                                setChangingPin(false);
                                setCurrentPinInput('');
                                setNewPinInput('');
                              } catch (err: unknown) {
                                setPinChangeError(
                                  err instanceof Error ? err.message : 'Could not update PIN',
                                );
                              }
                            }}
                          >
                            <div className="sync-actions-row">
                              <input
                                type="password"
                                inputMode="numeric"
                                className="sync-text-input"
                                placeholder="Current PIN"
                                aria-label="Current PIN"
                                autoComplete="current-password"
                                maxLength={32}
                                value={currentPinInput}
                                disabled={syncBusy}
                                onChange={(e) => setCurrentPinInput(e.target.value)}
                              />
                              <input
                                type="password"
                                inputMode="numeric"
                                className="sync-text-input"
                                placeholder="New PIN (4+)"
                                aria-label="New PIN"
                                autoComplete="new-password"
                                maxLength={32}
                                value={newPinInput}
                                disabled={syncBusy}
                                onChange={(e) => setNewPinInput(e.target.value)}
                              />
                            </div>
                            {pinChangeError && (
                              <p className="sync-error-text" role="alert">
                                {pinChangeError}
                              </p>
                            )}
                            <button
                              type="submit"
                              className="modal-btn modal-btn--secondary sync-action-btn"
                              disabled={syncBusy}
                            >
                              {syncBusy ? 'Updating…' : 'Update PIN'}
                            </button>
                          </form>
                        )}

                        <button
                          type="button"
                          className="sync-signout-btn"
                          disabled={syncBusy}
                          onClick={() => {
                            setChangingPin(false);
                            void onSignOut?.();
                          }}
                        >
                          Sign Out
                        </button>
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {!confirmingReset ? (
            <button
              type="button"
              className="setting-row setting-row--danger"
              onClick={() => setConfirmingReset(true)}
            >
              <span className="setting-label">Reset Cleared Levels</span>
              <span className="toggle-pill toggle-pill--danger">
                {clearedCount > 0 ? `${clearedCount} cleared` : 'Reset'}
              </span>
            </button>
          ) : (
            <div className="setting-confirm-box" role="alert">
              <p className="setting-confirm-text">
                Clear all saved grades and restart from Level 1?
              </p>
              <div className="setting-confirm-actions">
                <button
                  type="button"
                  className="modal-btn modal-btn--danger"
                  onClick={() => {
                    setConfirmingReset(false);
                    onResetProgress();
                    onClose();
                  }}
                >
                  Yes, Reset All
                </button>
                <button
                  type="button"
                  className="modal-btn modal-btn--secondary"
                  onClick={() => setConfirmingReset(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {inGame && (
          <div className="settings-nav-actions">
            {onOpenLevels && (
              <button
                type="button"
                className="modal-btn modal-btn--secondary"
                onClick={() => {
                  onClose();
                  onOpenLevels();
                }}
              >
                Campaign Levels
              </button>
            )}
            {onGoMainMenu && (
              <button
                type="button"
                className="modal-btn modal-btn--secondary"
                onClick={() => {
                  onClose();
                  onGoMainMenu();
                }}
              >
                Main Menu
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
