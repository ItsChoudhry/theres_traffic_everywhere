import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GameAction,
  GameState,
  LevelDefinition,
  PuzzleEngine,
  SimulationEvent,
} from './engine/types';
import { DeadlockProbeClient } from './engine/deadlockProbeClient';
import { formatClock, LevelTimer } from './engine/levelTimer';
import { loadWasmEngine } from './engine/wasmEngine';
import {
  CAMPAIGN_LEVELS,
  FIRST_CAMPAIGN_LEVEL,
  dateKeyToYmd,
  formatDailyShortLabel,
  getLevelById,
  getNextLevelId,
  getTodayUtcDateKey,
  loadLevelById,
  parseDailyDateKey,
  parseEndlessOrder,
  registerDailyLevel,
  registerEndlessLevel,
} from './levels/campaign';
import { createDefaultRepository } from './persistence/apiRepository';
import {
  createDefaultProgress,
  type AuthSession,
  type DailyLeaderboardResponse,
  type PlayerProgress,
  type PlayerSettings,
  type ProgressRepository,
  type SyncStatus,
} from './persistence/types';
import { BusSceneCanvas } from './scene/BusSceneCanvas';
import type { SceneDebugSnapshot, SceneSyncKind } from './scene/BusSceneController';
import { getRegionForLevelOrder } from './scene/RegionRegistry';
import { REGION_AUDIO_PROFILES, SoundEngine, soundEngine } from './scene/sound';
import { installDebugHarness, isDebugHarnessEnabled } from './eval/debugHarness';
import { ControlDock } from './ui/ControlDock';
import { DailyLeaderboardModal } from './ui/DailyLeaderboardPanel';
import { LevelSelectSheet } from './ui/LevelSelectSheet';
import { MainMenu } from './ui/MainMenu';
import { computeBayGrade, OutcomeModal } from './ui/OutcomeModal';
import { SettingsSheet } from './ui/SettingsSheet';
import { shareVictoryCard, type VictoryCardInput } from './ui/victoryCard';
import { WelcomeSyncModal } from './ui/WelcomeSyncModal';

const defaultRepository: ProgressRepository = createDefaultRepository();
const WELCOME_SYNC_DISMISSED_KEY = 'tte_welcome_sync_dismissed';

export interface AppProps {
  repository?: ProgressRepository;
}

type ScreenView = 'menu' | 'playing';

const LEVEL_ONBOARDING_HINTS: Record<number, string> = {
  1: 'Tap a clear bus matching the crowd!',
  2: '40-seat jumbo coaches board in waves — watch your bays!',
  5: "Mystery '?' cars reveal their color once unblocked!",
  6: 'Clear the car in front of a garage to release hidden buses!',
  15: 'Boulder bays shatter automatically as full buses depart!',
  23: 'Stretch Limos carry 24 Suit Guys across 2 waves!',
  26: 'Rescue white Ambulances before their countdown hits 0!',
  33: 'Frozen cars thaw as full buses depart!',
  35: 'Spin ↻ cars rotate 180° every time you park a vehicle in a bay!',
  38: 'Boom gates lift once enough riders board!',
  55: 'Clear vehicles blocking a Pull-Pin’s ring first, then tap the gleaming pin to slide it out!',
  70: 'Clear every vehicle off a striped Lift Deck to raise Layer 2!',
  80: 'Fog clouds lift when a nearby vehicle leaves the lot!',
  90: 'Dispatch yellow Bulldozers to smash a boulder bay (uses no bay)!',
  100: 'World Tour Finale — 4-lane Mega-Tunnel + 2-Layer Lift + Bulldozers!',
  110: 'Dispatch red Fire Trucks to clear all fog & thaw ice (uses no bay)!',
  120: 'Orange Wheel Clamps release once enough full buses depart!',
};

/**
 * Repairs legacy saved Endless/Daily sessions created when BoosterBudget::default()
 * set extraBay to 0 despite maxExtraBays > 0, so players can unlock '+' bays immediately.
 */
function normalizeExtraBayBudget(state: GameState): GameState {
  if (
    parseEndlessOrder(state.levelId) === null &&
    parseDailyDateKey(state.levelId) === null
  ) {
    return state;
  }
  const remainingSlots = Math.max(0, state.maxExtraBays - state.extraBaysUnlocked);
  if (state.boostersRemaining.extraBay >= remainingSlots) {
    return state;
  }
  return {
    ...state,
    boostersRemaining: {
      ...state.boostersRemaining,
      extraBay: remainingSlots,
    },
  };
}

export const App: React.FC<AppProps> = ({ repository = defaultRepository }) => {
  const [screen, setScreen] = useState<ScreenView>('menu');
  const [engine, setEngine] = useState<PuzzleEngine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [progress, setProgress] = useState<PlayerProgress>(() =>
    createDefaultProgress(CAMPAIGN_LEVELS[0].id),
  );
  const [currentLevel, setCurrentLevel] = useState<LevelDefinition>(FIRST_CAMPAIGN_LEVEL);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [history, setHistory] = useState<GameState[]>([]);

  const [lastEvents, setLastEvents] = useState<SimulationEvent[]>([]);
  const [syncKind, setSyncKind] = useState<SceneSyncKind>('level');
  const [eventTick, setEventTick] = useState(0);

  const [levelSheetOpen, setLevelSheetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const [unsolvableLocked, setUnsolvableLocked] = useState(false);
  const [outcomeReady, setOutcomeReady] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [displayedSeconds, setDisplayedSeconds] = useState(0);
  const [completionSeconds, setCompletionSeconds] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [hintVehicleId, setHintVehicleId] = useState<string | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => repository.getSyncStatus());
  const [authSession, setAuthSession] = useState<AuthSession>({
    mode: 'anonymous',
    authenticated: false,
    displayName: null,
  });
  const [syncBusy, setSyncBusy] = useState(false);
  const [welcomeSyncOpen, setWelcomeSyncOpen] = useState(false);
  const [dailyLeaderboardOpen, setDailyLeaderboardOpen] = useState(false);
  const [dailyLeaderboard, setDailyLeaderboard] = useState<DailyLeaderboardResponse | null>(null);
  const [dailyLeaderboardLoading, setDailyLeaderboardLoading] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const outcomeFallbackRef = useRef<number | null>(null);
  const levelTimerRef = useRef<LevelTimer>(new LevelTimer());
  const deadlockProbeClientRef = useRef<DeadlockProbeClient | null>(null);
  const startRequestIdRef = useRef(0);
  const shuffleNonceRef = useRef(1);
  const sceneTelemetryRef = useRef<(() => SceneDebugSnapshot | null) | null>(null);
  const vehicleScreenPointRef = useRef<((id: string) => { x: number; y: number } | null) | null>(
    null,
  );

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 1700);
  }, []);

  const refreshDailyLeaderboard = useCallback(
    async (dateKey: string) => {
      if (!repository.fetchDailyLeaderboard) return;
      setDailyLeaderboardLoading(true);
      try {
        const board = await repository.fetchDailyLeaderboard(dateKey);
        if (board) {
          setDailyLeaderboard(board);
        }
      } finally {
        setDailyLeaderboardLoading(false);
      }
    },
    [repository],
  );

  const handleShareCard = useCallback(
    async (input: VictoryCardInput) => {
      try {
        const outcome = await shareVictoryCard(input);
        if (outcome === 'downloaded') {
          showToast('Victory card saved!');
        }
      } catch {
        showToast('Could not create victory card.');
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (!authSession.authenticated) {
      setDailyLeaderboard(null);
      return;
    }
    void refreshDailyLeaderboard(getTodayUtcDateKey());
  }, [authSession.authenticated, refreshDailyLeaderboard]);

  // Pause the completion timer whenever manually paused, tab is hidden, or in the menu.
  useEffect(() => {
    const syncTimer = () => {
      const shouldRun =
        screen === 'playing' &&
        !document.hidden &&
        !manualPaused &&
        gameState?.status === 'playing';
      levelTimerRef.current.sync(shouldRun);
      const secs = Math.floor(levelTimerRef.current.getElapsedMs() / 1000);
      setDisplayedSeconds((prev) => (prev === secs ? prev : secs));
    };
    syncTimer();
    document.addEventListener('visibilitychange', syncTimer);
    return () => document.removeEventListener('visibilitychange', syncTimer);
  }, [screen, manualPaused, gameState?.status]);

  // Tick the visible HUD clock while actively playing and unpaused.
  useEffect(() => {
    if (screen !== 'playing' || manualPaused || gameState?.status !== 'playing') {
      return;
    }
    const id = window.setInterval(() => {
      const secs = Math.floor(levelTimerRef.current.getElapsedMs() / 1000);
      setDisplayedSeconds((prev) => (prev === secs ? prev : secs));
    }, 250);
    return () => window.clearInterval(id);
  }, [screen, manualPaused, gameState?.status]);

  // Allow pressing Escape to resume from manual pause.
  useEffect(() => {
    if (!manualPaused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setManualPaused(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [manualPaused]);

  // Subscribe to write-through sync status & load current session cookie if present
  useEffect(() => {
    setSyncStatus(repository.getSyncStatus());
    const unsub = repository.subscribeSyncStatus?.((next) => setSyncStatus(next));

    let cancelled = false;
    if (repository.supportsCloudSync?.()) {
      void repository.getAuthSession().then((session) => {
        if (cancelled) return;
        setAuthSession(session);
        if (!session.authenticated) {
          try {
            const params = new URLSearchParams(window.location.search);
            const isDebugOrPlay = params.has('debug') || params.has('play');
            const dismissed = window.localStorage.getItem(WELCOME_SYNC_DISMISSED_KEY) === '1';
            if (!isDebugOrPlay && !dismissed) {
              setWelcomeSyncOpen(true);
            }
          } catch {
            // Ignore storage access errors
          }
        }
      });
    }

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [repository]);
  useEffect(() => {
    const client = new DeadlockProbeClient();
    deadlockProbeClientRef.current = client;
    return () => {
      client.dispose();
      deadlockProbeClientRef.current = null;
    };
  }, []);

  // Load Rust/WASM engine + saved progress once on startup
  useEffect(() => {
    let cancelled = false;

    Promise.all([loadWasmEngine(), repository.loadProgress()])
      .then(async ([loadedEngine, savedProgress]) => {
        if (cancelled) return;

        const params = new URLSearchParams(window.location.search);
        const playParam = params.get('play');
        const hasClearedAny = Object.values(savedProgress.levels).some((r) => r.completed);
        const hasActiveMoves = (savedProgress.activeSession?.state.moveCount ?? 0) > 0;
        let resolvedLevelId =
          playParam ??
          (hasClearedAny || hasActiveMoves ? savedProgress.currentLevelId : CAMPAIGN_LEVELS[0].id);

        const todayKey = getTodayUtcDateKey();
        const savedDailyKey = parseDailyDateKey(resolvedLevelId);
        if (savedDailyKey !== null) {
          const dailyRec = savedProgress.dailyChallenges?.[savedDailyKey];
          const canResumeTodayDaily =
            savedDailyKey === todayKey &&
            dailyRec?.status === 'in_progress' &&
            savedProgress.activeSession?.levelId === resolvedLevelId &&
            savedProgress.activeSession.state.status === 'playing';
          if (canResumeTodayDaily) {
            if (savedProgress.activeSession?.levelDefinition) {
              registerDailyLevel(savedProgress.activeSession.levelDefinition);
            } else {
              const client = deadlockProbeClientRef.current;
              if (client) {
                const dailyLvl = await client.generateDailyLevel(dateKeyToYmd(savedDailyKey));
                if (cancelled) return;
                registerDailyLevel(dailyLvl);
              }
            }
          } else {
            resolvedLevelId = CAMPAIGN_LEVELS[0].id;
          }
        }

        const endlessOrder = parseEndlessOrder(resolvedLevelId);
        if (endlessOrder !== null && getLevelById(resolvedLevelId).id !== resolvedLevelId) {
          if (
            savedProgress.activeSession?.levelId === resolvedLevelId &&
            savedProgress.activeSession.levelDefinition
          ) {
            registerEndlessLevel(savedProgress.activeSession.levelDefinition);
          } else {
            const client = deadlockProbeClientRef.current;
            if (client) {
              const endlessLvl = await client.generateEndlessLevel(endlessOrder);
              if (cancelled) return;
              registerEndlessLevel(endlessLvl);
            }
          }
        }

        const targetLevel = await loadLevelById(resolvedLevelId);
        if (cancelled) return;
        setEngine(loadedEngine);
        setProgress(savedProgress);
        soundEngine.setEnabled(savedProgress.settings.soundEnabled);
        setCurrentLevel(targetLevel);

        const expectedTotalPassengers =
          targetLevel.passengerRuns.reduce((sum, run) => sum + run.count, 0) +
          (targetLevel.gatedPassengerRuns ?? []).reduce((sum, run) => sum + run.count, 0);
        if (playParam) {
          setGameState(loadedEngine.initLevel(targetLevel));
          setHistory([]);
          setScreen('playing');
        } else if (
          savedProgress.activeSession &&
          savedProgress.activeSession.levelId === targetLevel.id &&
          savedProgress.activeSession.state.status === 'playing' &&
          Array.isArray(savedProgress.activeSession.state.activeLoop) &&
          savedProgress.activeSession.state.bays.length ===
            targetLevel.bayCount + (savedProgress.activeSession.state.extraBaysUnlocked ?? 0) &&
          savedProgress.activeSession.state.bays.length <=
            targetLevel.bayCount + targetLevel.maxExtraBays &&
          savedProgress.activeSession.state.totalPassengers === expectedTotalPassengers
        ) {
          setGameState(normalizeExtraBayBudget(savedProgress.activeSession.state));
          setHistory(savedProgress.activeSession.past.map(normalizeExtraBayBudget));
        } else {
          setGameState(loadedEngine.initLevel(targetLevel));
          setHistory([]);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setEngineError(
          err instanceof Error ? err.message : 'Failed to initialize Rust/WASM puzzle engine',
        );
      });

    return () => {
      cancelled = true;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (outcomeFallbackRef.current !== null) {
        window.clearTimeout(outcomeFallbackRef.current);
      }
    };
  }, [repository]);

  const persistActiveSession = useCallback(
    (
      level: LevelDefinition,
      nextState: GameState,
      nextHistory: GameState[],
      syncUiProgress = false,
    ) => {
      const promise = repository.saveActiveSession(
        nextState.status === 'playing'
          ? {
              levelId: level.id,
              levelDefinition:
                parseEndlessOrder(level.id) !== null || parseDailyDateKey(level.id) !== null
                  ? level
                  : undefined,
              state: nextState,
              past: nextHistory,
              savedAt: new Date().toISOString(),
            }
          : null,
      );
      if (syncUiProgress) {
        void promise.then(setProgress);
      } else {
        void promise;
      }
    },
    [repository],
  );

  const activateLevel = useCallback(
    (lvl: LevelDefinition, openGameScreen = true) => {
      if (!engine) return;
      const fresh = engine.initLevel(lvl);
      setCurrentLevel(lvl);
      setGameState(fresh);
      setHistory([]);
      setLastEvents([]);
      setSyncKind('level');
      setEventTick((n) => n + 1);
      setUnsolvableLocked(false);
      setOutcomeReady(false);
      setManualPaused(false);
      setDisplayedSeconds(0);
      setCompletionSeconds(null);
      levelTimerRef.current.reset();
      setConfirmRestartOpen(false);
      setHintVehicleId(null);
      setHintLoading(false);
      if (outcomeFallbackRef.current !== null) {
        window.clearTimeout(outcomeFallbackRef.current);
        outcomeFallbackRef.current = null;
      }
      deadlockProbeClientRef.current?.cancelPending();
      deadlockProbeClientRef.current?.cancelPendingHint();
      const hint = LEVEL_ONBOARDING_HINTS[lvl.order];
      if (hint && openGameScreen) {
        showToast(hint);
      } else {
        setToast(null);
      }
      if (openGameScreen) {
        setScreen('playing');
      }
      persistActiveSession(lvl, fresh, [], true);
    },
    [engine, persistActiveSession, showToast],
  );

  const startLevel = useCallback(
    async (
      levelId: string,
      openGameScreen = true,
      options?: { reuseCurrent?: boolean },
    ): Promise<void> => {
      if (!engine) return;
      const reqId = ++startRequestIdRef.current;
      const endlessOrder = parseEndlessOrder(levelId);
      const existing = getLevelById(levelId);
      if (endlessOrder !== null && !(options?.reuseCurrent && existing.id === levelId)) {
        const client = deadlockProbeClientRef.current;
        if (!client) return;
        try {
          const generated = await client.generateEndlessLevel(endlessOrder);
          if (startRequestIdRef.current !== reqId) return;
          registerEndlessLevel(generated);
          activateLevel(generated, openGameScreen);
        } catch {
          if (startRequestIdRef.current === reqId) {
            showToast('Failed to generate endless level. Please try again.');
          }
        }
        return;
      }
      const loaded = await loadLevelById(levelId);
      if (startRequestIdRef.current !== reqId) return;
      activateLevel(loaded, openGameScreen);
    },
    [engine, activateLevel, showToast],
  );

  const startDailyChallenge = useCallback(async (): Promise<void> => {
    if (!engine) return;
    const todayKey = getTodayUtcDateKey();
    const dailyId = `daily-${todayKey}`;
    const existingRec = progress.dailyChallenges?.[todayKey];
    if (existingRec && (existingRec.status === 'won' || existingRec.status === 'lost')) {
      showToast("Today's Daily Challenge try is already used — come back tomorrow!");
      return;
    }

    // If today's daily attempt is already loaded and active in memory, resume without resetting!
    if (currentLevel.id === dailyId && gameState && gameState.status === 'playing') {
      setScreen('playing');
      return;
    }

    // If today's daily attempt is saved in activeDailySession (even if user switched to campaign),
    // restore its exact mid-game state so 1-try cannot be reset!
    const savedDailySnap =
      progress.activeDailySession?.levelId === dailyId
        ? progress.activeDailySession
        : progress.activeSession?.levelId === dailyId
          ? progress.activeSession
          : null;
    if (savedDailySnap && savedDailySnap.state.status === 'playing') {
      let dailyLvl = savedDailySnap.levelDefinition ?? null;
      if (!dailyLvl) {
        const client = deadlockProbeClientRef.current;
        if (!client) return;
        dailyLvl = await client.generateDailyLevel(dateKeyToYmd(todayKey));
      }
      registerDailyLevel(dailyLvl);
      setCurrentLevel(dailyLvl);
      setGameState(normalizeExtraBayBudget(savedDailySnap.state));
      setHistory(savedDailySnap.past.map(normalizeExtraBayBudget));
      setLastEvents([]);
      setSyncKind('level');
      setEventTick((n) => n + 1);
      setUnsolvableLocked(false);
      setOutcomeReady(false);
      setManualPaused(false);
      setDisplayedSeconds(0);
      setCompletionSeconds(null);
      levelTimerRef.current.reset();
      setHintVehicleId(null);
      setHintLoading(false);
      setScreen('playing');
      return;
    }

    const reqId = ++startRequestIdRef.current;
    const client = deadlockProbeClientRef.current;
    if (!client) return;
    try {
      const dailyLvl = await client.generateDailyLevel(dateKeyToYmd(todayKey));
      if (startRequestIdRef.current !== reqId) return;
      registerDailyLevel(dailyLvl);
      const updated = await repository.recordDailyChallenge({
        dateKey: todayKey,
        status: 'in_progress',
        moves: 0,
        startedAt: new Date().toISOString(),
      });
      setProgress(updated);
      activateLevel(dailyLvl, true);
      showToast(`Daily Challenge (${formatDailyShortLabel(todayKey)}) · 1 try only!`);
    } catch {
      if (startRequestIdRef.current === reqId) {
        showToast('Failed to load Daily Challenge. Please try again.');
      }
    }
  }, [
    engine,
    progress.dailyChallenges,
    progress.activeDailySession,
    progress.activeSession,
    currentLevel.id,
    gameState,
    repository,
    activateLevel,
    showToast,
  ]);

  const dispatchAction = useCallback(
    (action: GameAction) => {
      if (!engine || !gameState) return;
      setHintVehicleId(null);
      setHintLoading(false);
      deadlockProbeClientRef.current?.cancelPendingHint();
      const result = engine.applyAction(gameState, action);

      setLastEvents(result.events);
      setSyncKind('action');
      setEventTick((n) => n + 1);

      for (const evt of result.events) {
        if (evt.type === 'VEHICLE_BLOCKED') {
          if (evt.reason === 'insufficient_bays') {
            showToast('Not enough open bays for that convoy!');
          } else if (evt.reason === 'frozen') {
            showToast('Frozen in ice! Depart full buses to thaw it.');
          } else if (evt.reason === 'clamped') {
            showToast('Clamped! Depart more buses to break it free.');
          } else {
            showToast('Blocked! Clear the vehicle ahead first.');
          }
        } else if (evt.type === 'PIN_BLOCKED') {
          showToast('Pin blocked — clear a path for the ring!');
        } else if (evt.type === 'LIFT_TRIGGERED') {
          showToast('Underground deck raised!');
        } else if (evt.type === 'CLAMP_RELEASED') {
          showToast('Clamp released!');
        } else if (evt.type === 'UTILITY_DISPATCHED') {
          if (evt.kind === 'bulldozer') {
            showToast(
              evt.affectedCount > 0
                ? 'Bulldozer smashed a boulder!'
                : 'Bulldozer cleared the lane!',
            );
          } else {
            showToast(
              evt.affectedCount > 0
                ? 'Fire truck cleared fog & melted ice!'
                : 'Fire truck cleared the lane!',
            );
          }
        } else if (evt.type === 'MYSTERY_REVEALED') {
          showToast('Mystery bus revealed!');
        } else if (evt.type === 'BOULDER_SHATTERED') {
          showToast('Boulder shattered! Boarding bay unlocked!');
        } else if (evt.type === 'VEHICLE_THAWED' && evt.remainingDepartures === 0) {
          showToast('Ice melted! Vehicle is ready to roll!');
        } else if (evt.type === 'FEEDER_GATE_OPENED') {
          showToast('Feeder barrier lifted! More riders incoming!');
        } else if (evt.type === 'QUEUE_SORTED') {
          showToast(`Sorted ${evt.movedCount} matching riders onto the loop!`);
        } else if (evt.type === 'LOT_SHUFFLED') {
          showToast('Shuffled lot car colors only!');
        } else if (evt.type === 'EXTRA_BAY_UNLOCKED') {
          showToast(`Unlocked Bay #${evt.newBayCount}! (Fewer bays = higher grade)`);
        }
      }

      if (!result.changed) {
        return;
      }

      let wonElapsedSecs: number | null = null;
      if (result.state.status === 'playing') {
        levelTimerRef.current.start();
        setManualPaused(false);
      } else if (result.state.status === 'won') {
        const finalSecs = levelTimerRef.current.finishSeconds();
        wonElapsedSecs = finalSecs;
        setDisplayedSeconds(finalSecs);
        setCompletionSeconds(finalSecs);
        setManualPaused(false);
      } else if (result.state.status === 'lost') {
        levelTimerRef.current.pause();
        setDisplayedSeconds(Math.floor(levelTimerRef.current.getElapsedMs() / 1000));
        setManualPaused(false);
      }

      const nextHistory = [...history, gameState];
      setGameState(result.state);
      setHistory(nextHistory);
      setOutcomeReady(false);
      if (outcomeFallbackRef.current !== null) {
        window.clearTimeout(outcomeFallbackRef.current);
        outcomeFallbackRef.current = null;
      }
      deadlockProbeClientRef.current?.cancelPending();

      // Do not prematurely interrupt players with a "No Moves Left!" popup while open bays still
      // exist (e.g. after 1 move on 2-open-bay boulder stages like Level 42). The Rust engine
      // detects real terminal states (bays_full, grid_deadlock, ambulance_expired), and players
      // can tap Hint anytime to check solvability or Undo / Shuffle / unlock a '+' bay freely.
      setUnsolvableLocked(false);

      // Show outcome promptly when an ambulance expires instead of waiting ~5s for boarding to finish;
      // keep the generous safety fallback for wins and normal bays-full losses so animations settle.
      if (result.state.status !== 'playing') {
        const isAmbulanceExpired =
          result.state.status === 'lost' && result.state.lossReason === 'ambulance_expired';
        const fallbackMs = isAmbulanceExpired ? 450 : 15000;
        outcomeFallbackRef.current = window.setTimeout(() => {
          setOutcomeReady((prev) => {
            if (!prev) {
              if (result.state.status === 'won') {
                soundEngine.playWin();
              } else if (result.state.status === 'lost') {
                soundEngine.playLose(result.state.lossReason);
              }
            }
            return true;
          });
          outcomeFallbackRef.current = null;
        }, fallbackMs);
      }

      const dailyDateKey = parseDailyDateKey(currentLevel.id);
      if (result.state.status === 'won') {
        const earnedGrade = computeBayGrade(
          currentLevel.bayCount,
          result.state.extraBaysUnlocked,
        ).grade;
        if (dailyDateKey) {
          void repository
            .recordDailyChallenge({
              dateKey: dailyDateKey,
              status: 'won',
              moves: result.state.moveCount,
              grade: earnedGrade,
              elapsedSeconds: wonElapsedSecs,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
            })
            .then((saved) => {
              setProgress(saved);
              void refreshDailyLeaderboard(dailyDateKey);
            });
        } else {
          void repository
            .recordLevelCompletion(currentLevel.id, {
              moves: result.state.moveCount,
              pureClear: result.state.boostersUsedCount === 0,
              grade: earnedGrade,
            })
            .then(setProgress);
        }
      } else if (result.state.status === 'lost' && dailyDateKey) {
        void repository
          .recordDailyChallenge({
            dateKey: dailyDateKey,
            status: 'lost',
            moves: result.state.moveCount,
            startedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
          })
          .then(setProgress);
      } else {
        persistActiveSession(currentLevel, result.state, nextHistory);
      }
    },
    [
      engine,
      gameState,
      history,
      currentLevel,
      repository,
      persistActiveSession,
      refreshDailyLeaderboard,
      showToast,
    ],
  );

  const handleTapVehicle = useCallback(
    (vehicleId: string) => {
      if (manualPaused) return;
      dispatchAction({ type: 'DISPATCH_VEHICLE', vehicleId });
    },
    [dispatchAction, manualPaused],
  );

  const handlePullPin = useCallback(
    (pinId: string) => {
      if (manualPaused) return;
      dispatchAction({ type: 'PULL_PIN', pinId });
    },
    [dispatchAction, manualPaused],
  );

  const handleTogglePause = useCallback(() => {
    if (!gameState || gameState.status !== 'playing') return;
    soundEngine.unlockSync();
    soundEngine.playUiClick('confirm');
    setManualPaused((prev) => {
      const next = !prev;
      if (next) {
        levelTimerRef.current.pause();
      } else {
        levelTimerRef.current.resume();
      }
      setDisplayedSeconds(Math.floor(levelTimerRef.current.getElapsedMs() / 1000));
      return next;
    });
  }, [gameState]);

  const handleAnimationsIdle = useCallback(() => {
    if (!gameState) return;
    if (gameState.status !== 'playing' || unsolvableLocked) {
      if (outcomeFallbackRef.current !== null) {
        window.clearTimeout(outcomeFallbackRef.current);
        outcomeFallbackRef.current = null;
      }
      setOutcomeReady((prev) => {
        if (!prev) {
          if (gameState.status === 'won') {
            soundEngine.playWin();
          } else if (gameState.status === 'lost' || unsolvableLocked) {
            soundEngine.playLose(gameState.lossReason ?? 'grid_deadlock');
          }
        }
        return true;
      });
    }
  }, [gameState, unsolvableLocked]);

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    soundEngine.unlockSync();
    soundEngine.playUndo();
    const previous = history[history.length - 1];
    const nextHistory = history.slice(0, -1);
    setGameState(previous);
    setHistory(nextHistory);
    setLastEvents([]);
    setSyncKind('undo');
    setEventTick((n) => n + 1);
    setUnsolvableLocked(false);
    setOutcomeReady(false);
    levelTimerRef.current.resume();
    setHintVehicleId(null);
    setHintLoading(false);
    if (outcomeFallbackRef.current !== null) {
      window.clearTimeout(outcomeFallbackRef.current);
      outcomeFallbackRef.current = null;
    }
    deadlockProbeClientRef.current?.cancelPending();
    deadlockProbeClientRef.current?.cancelPendingHint();
    persistActiveSession(currentLevel, previous, nextHistory);
  }, [history, currentLevel, persistActiveSession]);

  const dismissWelcomeSync = useCallback(() => {
    setWelcomeSyncOpen(false);
    try {
      window.localStorage.setItem(WELCOME_SYNC_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleRegister = useCallback(
    async (name: string, pin: string) => {
      if (!repository.register) return;
      setSyncBusy(true);
      try {
        const res = await repository.register(name, pin);
        setAuthSession(res.session);
        setProgress(res.progress);
        dismissWelcomeSync();
        showToast(`Welcome, ${res.session.displayName ?? name}! Progress saved.`);
      } finally {
        setSyncBusy(false);
      }
    },
    [repository, dismissWelcomeSync, showToast],
  );

  const handleLogin = useCallback(
    async (name: string, pin: string) => {
      if (!repository.login) return;
      setSyncBusy(true);
      try {
        const res = await repository.login(name, pin);
        setAuthSession(res.session);
        setProgress(res.progress);
        soundEngine.setEnabled(res.progress.settings.soundEnabled);
        dismissWelcomeSync();
        showToast(`Welcome back, ${res.session.displayName ?? name}!`);
      } finally {
        setSyncBusy(false);
      }
    },
    [repository, dismissWelcomeSync, showToast],
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<PlayerSettings>) => {
      if (patch.soundEnabled !== undefined) {
        if (patch.soundEnabled) {
          soundEngine.unlockSync();
          soundEngine.setEnabled(true);
          soundEngine.playUiClick('confirm');
        } else {
          soundEngine.setEnabled(false);
        }
      } else {
        soundEngine.unlockSync();
        soundEngine.playUiClick('tap');
      }
      void repository.updateSettings(patch).then(setProgress);
    },
    [repository],
  );

  const handleResetProgress = useCallback(() => {
    const firstId = CAMPAIGN_LEVELS[0].id;
    const resetProgress: PlayerProgress = {
      schemaVersion: 1,
      currentLevelId: firstId,
      levels: {},
      dailyChallenges: progress.dailyChallenges,
      settings: progress.settings,
      activeSession: null,
      activeDailySession: progress.activeDailySession ?? null,
      updatedAt: new Date().toISOString(),
    };
    setProgress(resetProgress);
    void repository.saveProgress(resetProgress, { replace: true });
    if (screen === 'playing') {
      startLevel(firstId, true);
    } else if (engine) {
      const lvl = FIRST_CAMPAIGN_LEVEL;
      setCurrentLevel(lvl);
      const fresh = engine.initLevel(lvl);
      setGameState(fresh);
      setHistory([]);
      setLastEvents([]);
      setSyncKind('level');
      setEventTick((n) => n + 1);
      setOutcomeReady(false);
      setUnsolvableLocked(false);
      if (outcomeFallbackRef.current !== null) {
        window.clearTimeout(outcomeFallbackRef.current);
        outcomeFallbackRef.current = null;
      }
      deadlockProbeClientRef.current?.cancelPending();
    }
    showToast('Cleared levels reset');
  }, [
    repository,
    progress.dailyChallenges,
    progress.activeDailySession,
    progress.settings,
    screen,
    startLevel,
    engine,
    showToast,
  ]);

  const handleUnlockBay = useCallback(() => {
    soundEngine.unlockSync();
    dispatchAction({ type: 'USE_EXTRA_BAY' });
  }, [dispatchAction]);

  const handleShuffle = useCallback(() => {
    const seed = Date.now() + shuffleNonceRef.current * 7919;
    shuffleNonceRef.current += 1;
    dispatchAction({ type: 'USE_SHUFFLE', seed });
  }, [dispatchAction]);

  const handleRequestHint = useCallback(async (): Promise<string | null> => {
    if (!engine || !gameState || gameState.status !== 'playing') return null;
    const client = deadlockProbeClientRef.current;
    if (!client) return null;
    soundEngine.unlockSync();
    setHintLoading(true);
    try {
      const outcome = await client.findHint(gameState, 12_000, engine);
      if (!outcome) return null;

      if (outcome.vehicleId) {
        setHintVehicleId(outcome.vehicleId);
        soundEngine.playHint(true);
        showToast(
          outcome.vehicleId.startsWith('pin:')
            ? 'Hint: tap the highlighted golden pin!'
            : 'Hint: tap the highlighted vehicle!',
        );
        return outcome.vehicleId;
      }

      if (!outcome.exhaustedBudget) {
        setHintVehicleId(null);
        soundEngine.playHint(false);
        showToast('No winning move from here — try Undo or Shuffle!');
        return null;
      }

      // Deep board hit search budget: suggest the best immediate safe unblocked move
      const unblockedIds = engine.getUnblockedVehicles(gameState);
      if (unblockedIds.length === 0) {
        const pullablePins = engine.getPullablePinIds?.(gameState) ?? [];
        if (pullablePins.length > 0) {
          const pinHint = `pin:${pullablePins[0]}`;
          setHintVehicleId(pinHint);
          soundEngine.playHint(true);
          showToast('Hint: tap the highlighted golden pin!');
          return pinHint;
        }
        setHintVehicleId(null);
        soundEngine.playHint(false);
        showToast('No clear vehicles right now!');
        return null;
      }
      const activeLoopColors = new Set(gameState.activeLoop);
      const unblockedSet = new Set(unblockedIds);
      const candidates = gameState.vehicles.filter((v) => unblockedSet.has(v.id));
      candidates.sort((a, b) => {
        const aAmb = a.ambulanceCountdown !== undefined ? 0 : 1;
        const bAmb = b.ambulanceCountdown !== undefined ? 0 : 1;
        if (aAmb !== bAmb) return aAmb - bAmb;
        const aMatch = activeLoopColors.has(a.color) ? 0 : 1;
        const bMatch = activeLoopColors.has(b.color) ? 0 : 1;
        return aMatch - bMatch;
      });
      const fallbackId = candidates[0]?.id ?? null;
      if (fallbackId) {
        setHintVehicleId(fallbackId);
        soundEngine.playHint(true);
        showToast('Hint: try the highlighted vehicle!');
      }
      return fallbackId;
    } finally {
      setHintLoading(false);
    }
  }, [engine, gameState, showToast]);

  const nextLevelId = useMemo(() => getNextLevelId(currentLevel.id), [currentLevel.id]);

  // Expose dev-only (?debug=1 or DEV mode) evaluation & replay harness
  useEffect(() => {
    if (!isDebugHarnessEnabled()) {
      installDebugHarness(null);
      return;
    }
    if (!gameState || !engine) {
      installDebugHarness(null);
      return;
    }
    const unblocked = engine.getUnblockedVehicles(gameState);
    const unblockedSet = new Set(unblocked);
    const blocked = gameState.vehicles.filter((v) => !unblockedSet.has(v.id)).map((v) => v.id);
    const pullablePins = engine.getPullablePinIds?.(gameState) ?? [];

    installDebugHarness({
      screen,
      levelId: currentLevel.id,
      state: gameState,
      status: gameState.status,
      moveCount: gameState.moveCount,
      boarded: gameState.boardedPassengers,
      total: gameState.totalPassengers,
      unblocked,
      blocked,
      pullablePins,
      audioUnlocked: () => soundEngine.isUnlocked(),
      getAudioStats: () => soundEngine.getStats(),
      createOfflineSoundEngine: (ctx: BaseAudioContext) => {
        const offline = new SoundEngine();
        offline.attachOfflineContext(ctx);
        return offline;
      },
      regionAudioProfiles: REGION_AUDIO_PROFILES,
      getSceneTelemetry: () => sceneTelemetryRef.current?.() ?? null,
      getVehicleScreenPoint: (id: string) => vehicleScreenPointRef.current?.(id) ?? null,
      dispatchVehicle: (id: string) => handleTapVehicle(id),
      pullPin: (pinId: string) => handlePullPin(pinId),
      dispatchAction: (action: GameAction) => dispatchAction(action),
      undo: () => handleUndo(),
      restart: () => {
        void startLevel(currentLevel.id);
      },
      startLevel: (lvlId: string) => {
        void startLevel(lvlId, true);
      },
      startEndlessLevel: (order: number) => startLevel(`level-${order}`, true),
      startDailyChallenge: () => startDailyChallenge(),
      requestHint: () => handleRequestHint(),
      hintVehicleId,
      setSpeed: (speed: 1 | 2) => handleUpdateSettings({ speedMultiplier: speed }),
      solveCurrent: (maxStates = 25000) => engine.solveFromState(gameState, maxStates),
    });

    return () => installDebugHarness(null);
  }, [
    screen,
    currentLevel.id,
    gameState,
    engine,
    hintVehicleId,
    handleTapVehicle,
    handlePullPin,
    dispatchAction,
    handleUndo,
    startLevel,
    startDailyChallenge,
    handleRequestHint,
    handleUpdateSettings,
  ]);

  useEffect(() => {
    if (!confirmRestartOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmRestartOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmRestartOpen]);

  if (engineError) {
    return (
      <div className="app-viewport">
        <main className="phone-shell phone-shell--center">
          <div className="loading-card">
            <h1>Engine Error</h1>
            <p>{engineError}</p>
          </div>
        </main>
      </div>
    );
  }

  if (!engine || !gameState) {
    return (
      <div className="app-viewport">
        <main className="phone-shell phone-shell--center">
          <div className="loading-card">
            <div className="loading-dot" />
            <p>Loading There&apos;s Traffic Everywhere…</p>
          </div>
        </main>
      </div>
    );
  }

  const canUnlockBay =
    gameState.extraBaysUnlocked < gameState.maxExtraBays &&
    gameState.boostersRemaining.extraBay > 0 &&
    gameState.lossReason !== 'ambulance_expired' &&
    (gameState.status === 'playing' || gameState.status === 'lost');
  const canShuffle = gameState.status === 'playing' && gameState.vehicles.length >= 2;
  const speedMultiplier = progress.settings.speedMultiplier;
  const todayDateKey = getTodayUtcDateKey();
  const currentDailyDateKey = parseDailyDateKey(currentLevel.id);
  const isDailyLevel = currentDailyDateKey !== null;
  const currentDailyLabel = currentDailyDateKey
    ? formatDailyShortLabel(currentDailyDateKey)
    : undefined;

  const todayDailyRecord = progress.dailyChallenges?.[todayDateKey];
  const todayBoard = dailyLeaderboard?.dateKey === todayDateKey ? dailyLeaderboard : null;
  const activeDailyBoard =
    currentDailyDateKey && dailyLeaderboard?.dateKey === currentDailyDateKey
      ? dailyLeaderboard
      : null;

  const shareTodayDailyCardFromMenu = () => {
    if (!todayDailyRecord || todayDailyRecord.status !== 'won') return;
    const grade = todayDailyRecord.grade ?? 'A+';
    const gradeLabel =
      grade === 'A+'
        ? 'Base Bays Only!'
        : grade === 'A'
          ? '+1 Extra Bay'
          : grade === 'B'
            ? '+2 Extra Bays'
            : 'Cleared';
    void handleShareCard({
      isDaily: true,
      dailyDateKey: todayDateKey,
      dailyDateLabel: formatDailyShortLabel(todayDateKey),
      dailyRank: todayBoard?.myRank ?? null,
      dailyTotalFinishers: todayBoard?.totalFinishers ?? null,
      levelOrder: 1,
      levelTitle: 'Daily Challenge',
      difficulty: 'expert',
      regionId: 'america',
      grade,
      gradeLabel,
      moves: todayDailyRecord.moves,
      elapsedSeconds: todayDailyRecord.elapsedSeconds ?? null,
      playerName: authSession.displayName,
    });
  };

  return (
    <div className="app-viewport">
      <main className="phone-shell">
        {screen === 'menu' ? (
          <MainMenu
            currentLevel={currentLevel}
            hasActiveSession={history.length > 0 && gameState.status === 'playing'}
            totalLevels={CAMPAIGN_LEVELS.length}
            records={progress.levels}
            todayDateKey={todayDateKey}
            todayDailyRecord={todayDailyRecord}
            dailyFinishersCount={todayBoard ? todayBoard.totalFinishers : null}
            onPlay={() => {
              soundEngine.unlockSync();
              if (
                parseEndlessOrder(currentLevel.id) !== null &&
                !(history.length > 0 && gameState.status === 'playing')
              ) {
                void startLevel(currentLevel.id, true);
              } else {
                setScreen('playing');
              }
            }}
            onPlayDaily={() => {
              soundEngine.unlockSync();
              void startDailyChallenge();
            }}
            onOpenDailyLeaderboard={() => {
              setDailyLeaderboardOpen(true);
              if (authSession.authenticated) {
                void refreshDailyLeaderboard(todayDateKey);
              }
            }}
            onShareDailyCard={shareTodayDailyCardFromMenu}
            onOpenLevels={() => setLevelSheetOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : (
          <div className="game-stage">
            {/* Full-bleed Three.js 2.5D low-poly scene */}
            <BusSceneCanvas
              gameState={gameState}
              lastEvents={lastEvents}
              syncKind={syncKind}
              eventTick={eventTick}
              speedMultiplier={speedMultiplier}
              graphicsQuality={progress.settings.graphicsQuality}
              hintVehicleId={hintVehicleId}
              onTapVehicle={handleTapVehicle}
              onPullPin={handlePullPin}
              onUnlockBay={handleUnlockBay}
              onBaysVisuallyBusy={() => showToast('Bays busy — wait for a car to clear!')}
              onGarageCleared={() => showToast('Garage emptied — path unblocked!')}
              onAnimationsIdle={handleAnimationsIdle}
              telemetryRef={sceneTelemetryRef}
              screenPointRef={vehicleScreenPointRef}
            />

            {/* Original-inspired clean Top Bar: 1x/2x (left), centered LEVEL N over plaza, Menu (right) */}
            <header className="hud-top">
              <button
                type="button"
                className={`hud-circle hud-circle--speed ${
                  speedMultiplier === 2 ? 'hud-circle--speed-on' : ''
                }`}
                onClick={() => {
                  soundEngine.unlockSync();
                  handleUpdateSettings({ speedMultiplier: speedMultiplier === 2 ? 1 : 2 });
                }}
                aria-label={`Speed ${speedMultiplier}x`}
              >
                {speedMultiplier}x
              </button>

              <div className="hud-center">
                <button
                  type="button"
                  className="hud-level-title"
                  onClick={() => {
                    soundEngine.unlockSync();
                    setLevelSheetOpen(true);
                  }}
                  aria-label={
                    isDailyLevel
                      ? `Daily Challenge ${currentDailyLabel}: ${currentLevel.title}`
                      : `Level ${currentLevel.order}: ${currentLevel.title}`
                  }
                >
                  {isDailyLevel ? (
                    <>
                      <span className="hud-diff-tag hud-diff-tag--daily">1 TRY</span>
                      <span>DAILY · {currentDailyLabel}</span>
                    </>
                  ) : (
                    <>
                      {(currentLevel.difficulty === 'easy' ||
                        currentLevel.difficulty === 'hard' ||
                        currentLevel.difficulty === 'expert') && (
                        <span
                          className={`hud-diff-tag ${
                            currentLevel.difficulty === 'expert'
                              ? 'hud-diff-tag--super'
                              : currentLevel.difficulty === 'hard'
                                ? 'hud-diff-tag--hard'
                                : 'hud-diff-tag--easy'
                          }`}
                        >
                          {currentLevel.difficulty === 'expert'
                            ? 'SUPER HARD'
                            : currentLevel.difficulty === 'hard'
                              ? 'HARD'
                              : 'EASY'}
                        </span>
                      )}
                      <span>LEVEL {currentLevel.order}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className={`hud-timer-pill${manualPaused ? ' hud-timer-pill--paused' : ''}`}
                  onClick={handleTogglePause}
                  aria-label={
                    manualPaused
                      ? `Resume timer (${formatClock(displayedSeconds)})`
                      : `Pause timer (${formatClock(displayedSeconds)})`
                  }
                  aria-pressed={manualPaused}
                >
                  {manualPaused ? (
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 2.5L13.5 8L4 13.5V2.5Z" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="3.2" y="2.5" width="3.4" height="11" rx="1" fill="currentColor" />
                      <rect x="9.4" y="2.5" width="3.4" height="11" rx="1" fill="currentColor" />
                    </svg>
                  )}
                  <span className="hud-timer-text">{formatClock(displayedSeconds)}</span>
                </button>
              </div>

              <button
                type="button"
                className="hud-circle hud-circle--menu"
                onClick={() => {
                  soundEngine.unlockSync();
                  setSettingsOpen(true);
                }}
                aria-label="Open menu and settings"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="4" y="6" width="16" height="2.8" rx="1.4" fill="currentColor" />
                  <rect x="4" y="10.6" width="16" height="2.8" rx="1.4" fill="currentColor" />
                  <rect x="4" y="15.2" width="16" height="2.8" rx="1.4" fill="currentColor" />
                </svg>
              </button>
            </header>

            {/* Bigger Chunky Mobile Candy Bottom Buttons */}
            <ControlDock
              canUndo={history.length > 0}
              canRestart={!isDailyLevel}
              canShuffle={canShuffle}
              canHint={gameState.status === 'playing' && gameState.vehicles.length > 0}
              hintLoading={hintLoading}
              onUndo={handleUndo}
              onRestart={() => {
                if (isDailyLevel) {
                  showToast('Daily Challenge is 1 try only!');
                  return;
                }
                if (
                  history.length === 0 &&
                  gameState.moveCount === 0 &&
                  gameState.extraBaysUnlocked === 0
                ) {
                  startLevel(currentLevel.id, true, { reuseCurrent: true });
                } else {
                  setConfirmRestartOpen(true);
                }
              }}
              onShuffleLot={handleShuffle}
              onHint={() => {
                void handleRequestHint();
              }}
            />

            {confirmRestartOpen && (
              <div
                className="modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Confirm Restart"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setConfirmRestartOpen(false);
                }}
              >
                <div className="modal-card modal-card--confirm">
                  <div className="modal-emoji modal-emoji--lost" aria-hidden="true">
                    <svg
                      width="28"
                      height="28"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                      <polyline points="21 3 21 9 15 9" />
                    </svg>
                  </div>
                  <h2 className="modal-title">Restart Level {currentLevel.order}?</h2>
                  <p className="modal-subtitle">
                    Are you sure you want to reset your progress on this level?
                  </p>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn modal-btn--danger"
                      onClick={() => startLevel(currentLevel.id, true, { reuseCurrent: true })}
                    >
                      Yes, Restart
                    </button>
                    <button
                      type="button"
                      className="modal-btn modal-btn--secondary"
                      onClick={() => setConfirmRestartOpen(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {manualPaused && gameState.status === 'playing' && !outcomeReady && (
              <div
                className="modal-backdrop modal-backdrop--pause"
                role="dialog"
                aria-modal="true"
                aria-label="Game Paused"
              >
                <div className="modal-card">
                  <div className="modal-emoji modal-emoji--pause" aria-hidden="true">
                    <svg width="24" height="24" viewBox="0 0 16 16">
                      <rect x="3" y="2.5" width="3.5" height="11" rx="1" fill="currentColor" />
                      <rect x="9.5" y="2.5" width="3.5" height="11" rx="1" fill="currentColor" />
                    </svg>
                  </div>
                  <h2 className="modal-title">Paused</h2>
                  <p className="modal-subtitle">
                    {isDailyLevel
                      ? `Daily · ${currentDailyLabel}`
                      : `Level ${currentLevel.order} · ${currentLevel.title}`}
                  </p>
                  <div className="pause-clock">{formatClock(displayedSeconds)}</div>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn modal-btn--primary"
                      onClick={handleTogglePause}
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      className="modal-btn modal-btn--secondary"
                      onClick={() => {
                        setManualPaused(false);
                        setScreen('menu');
                      }}
                    >
                      Back to Menu
                    </button>
                  </div>
                </div>
              </div>
            )}

            {outcomeReady && (
              <OutcomeModal
                level={currentLevel}
                state={gameState}
                isDaily={isDailyLevel}
                dailyDateLabel={currentDailyLabel}
                dailyLeaderboard={activeDailyBoard}
                dailyLeaderboardLoading={dailyLeaderboardLoading}
                authenticated={authSession.authenticated}
                unsolvableLocked={unsolvableLocked}
                hasNextLevel={nextLevelId !== null}
                canUndo={history.length > 0}
                canUnlockBay={canUnlockBay}
                elapsedSeconds={completionSeconds}
                onOpenSignIn={() => {
                  setOutcomeReady(false);
                  setScreen('menu');
                  setSettingsOpen(true);
                }}
                onShareCard={() => {
                  const gradeInfo = computeBayGrade(
                    Math.max(1, currentLevel.bayCount),
                    gameState.extraBaysUnlocked,
                  );
                  const totalPassengers =
                    currentLevel.passengerRuns.reduce((sum, r) => sum + r.count, 0) +
                    (currentLevel.gatedPassengerRuns ?? []).reduce((sum, r) => sum + r.count, 0);
                  return handleShareCard({
                    isDaily: isDailyLevel,
                    dailyDateKey: currentDailyDateKey,
                    dailyDateLabel: currentDailyLabel ?? null,
                    dailyRank: activeDailyBoard?.myRank ?? null,
                    dailyTotalFinishers: activeDailyBoard?.totalFinishers ?? null,
                    levelOrder: currentLevel.order,
                    levelTitle: currentLevel.title,
                    difficulty: currentLevel.difficulty,
                    regionId: currentLevel.regionTheme ?? getRegionForLevelOrder(currentLevel.order),
                    grade: gradeInfo.grade,
                    gradeLabel: gradeInfo.label,
                    moves: gameState.moveCount,
                    elapsedSeconds: completionSeconds,
                    totalPassengers,
                    pureClear: gameState.boostersUsedCount === 0,
                    playerName: authSession.displayName,
                  });
                }}
                onNextLevel={() => {
                  if (nextLevelId) void startLevel(nextLevelId);
                }}
                onRestart={() => {
                  if (!isDailyLevel) {
                    void startLevel(currentLevel.id, true, { reuseCurrent: true });
                  }
                }}
                onUndo={handleUndo}
                onUnlockBay={handleUnlockBay}
                onBackToMenu={() => {
                  setOutcomeReady(false);
                  if (isDailyLevel) {
                    const fallbackCampaignId =
                      CAMPAIGN_LEVELS.find((l) => !progress.levels[l.id]?.completed)?.id ??
                      CAMPAIGN_LEVELS[0].id;
                    void startLevel(fallbackCampaignId, false);
                  }
                  setScreen('menu');
                }}
              />
            )}
          </div>
        )}

        {/* Floating Micro-Toast */}
        <div className="hud-banner-slot" aria-live="polite">
          {toast && <div className="hud-toast">{toast}</div>}
        </div>

        <LevelSelectSheet
          open={levelSheetOpen}
          levels={CAMPAIGN_LEVELS}
          currentLevelId={currentLevel.id}
          records={progress.levels}
          onSelectLevel={(id) => startLevel(id, true)}
          onClose={() => setLevelSheetOpen(false)}
        />

        <SettingsSheet
          open={settingsOpen}
          inGame={screen === 'playing'}
          settings={progress.settings}
          clearedCount={Object.values(progress.levels).filter((r) => r.completed).length}
          cloudSyncEnabled={Boolean(repository.supportsCloudSync?.())}
          authSession={authSession}
          syncStatus={syncStatus}
          syncBusy={syncBusy}
          onRegister={handleRegister}
          onLogin={handleLogin}
          onChangePin={async (currentPin: string, newPin: string) => {
            if (!repository.changePin) return;
            setSyncBusy(true);
            try {
              await repository.changePin(currentPin, newPin);
              showToast('PIN updated!');
            } finally {
              setSyncBusy(false);
            }
          }}
          onSyncNow={async () => {
            if (!repository.syncNow) return;
            setSyncBusy(true);
            try {
              const synced = await repository.syncNow();
              setProgress(synced);
              showToast('Progress synced!');
            } finally {
              setSyncBusy(false);
            }
          }}
          onSignOut={async () => {
            if (!repository.signOut) return;
            setSyncBusy(true);
            try {
              await repository.signOut();
              setAuthSession({ mode: 'cookie', authenticated: false, displayName: null });
              showToast('Signed out · local save kept');
            } finally {
              setSyncBusy(false);
            }
          }}
          onUpdateSettings={handleUpdateSettings}
          onResetProgress={handleResetProgress}
          onOpenLevels={() => setLevelSheetOpen(true)}
          onGoMainMenu={() => setScreen('menu')}
          onClose={() => setSettingsOpen(false)}
        />

        <DailyLeaderboardModal
          open={dailyLeaderboardOpen}
          dateLabel={formatDailyShortLabel(todayDateKey)}
          board={todayBoard}
          loading={dailyLeaderboardLoading}
          authenticated={authSession.authenticated}
          canShareCard={todayDailyRecord?.status === 'won'}
          onShareCard={shareTodayDailyCardFromMenu}
          onOpenSignIn={() => {
            setDailyLeaderboardOpen(false);
            setSettingsOpen(true);
          }}
          onRefresh={() => void refreshDailyLeaderboard(todayDateKey)}
          onClose={() => setDailyLeaderboardOpen(false)}
        />

        <WelcomeSyncModal
          open={
            welcomeSyncOpen &&
            screen === 'menu' &&
            !settingsOpen &&
            !levelSheetOpen &&
            !dailyLeaderboardOpen &&
            !authSession.authenticated
          }
          busy={syncBusy}
          onRegister={handleRegister}
          onLogin={handleLogin}
          onDismiss={dismissWelcomeSync}
        />
      </main>
    </div>
  );
};
