import React, { useEffect, useRef } from 'react';
import type { GameState, SimulationEvent } from '../engine/types';
import {
  BusSceneController,
  type GraphicsQuality,
  type SceneDebugSnapshot,
  type SceneSyncKind,
} from './BusSceneController';

interface BusSceneCanvasProps {
  gameState: GameState;
  lastEvents: SimulationEvent[];
  syncKind?: SceneSyncKind;
  eventTick: number;
  speedMultiplier: 1 | 2;
  graphicsQuality?: GraphicsQuality;
  hintVehicleId?: string | null;
  onTapVehicle: (vehicleId: string) => void;
  onPullPin?: (pinId: string) => void;
  onUnlockBay?: () => void;
  onBaysVisuallyBusy?: () => void;
  onGarageCleared?: (garageId: string) => void;
  onAnimationsIdle?: () => void;
  telemetryRef?: React.MutableRefObject<(() => SceneDebugSnapshot | null) | null>;
  screenPointRef?: React.MutableRefObject<((id: string) => { x: number; y: number } | null) | null>;
}

export const BusSceneCanvas: React.FC<BusSceneCanvasProps> = ({
  gameState,
  lastEvents,
  syncKind = 'action',
  eventTick,
  speedMultiplier,
  graphicsQuality = 'normal',
  hintVehicleId = null,
  onTapVehicle,
  onPullPin,
  onUnlockBay,
  onBaysVisuallyBusy,
  onGarageCleared,
  onAnimationsIdle,
  telemetryRef,
  screenPointRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<BusSceneController | null>(null);
  const prevStateRef = useRef<GameState | null>(null);

  const callbacksRef = useRef({ onTapVehicle, onPullPin, onUnlockBay, onBaysVisuallyBusy, onGarageCleared, onAnimationsIdle });
  callbacksRef.current = { onTapVehicle, onPullPin, onUnlockBay, onBaysVisuallyBusy, onGarageCleared, onAnimationsIdle };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const controller = new BusSceneController(el, {
      onTapVehicle: (vid) => callbacksRef.current.onTapVehicle(vid),
      onPullPin: (pid) => callbacksRef.current.onPullPin?.(pid),
      onUnlockBay: () => callbacksRef.current.onUnlockBay?.(),
      onBaysVisuallyBusy: () => callbacksRef.current.onBaysVisuallyBusy?.(),
      onGarageCleared: (gid) => callbacksRef.current.onGarageCleared?.(gid),
      onAnimationsIdle: () => callbacksRef.current.onAnimationsIdle?.(),
    });
    controllerRef.current = controller;
    if (telemetryRef) {
      telemetryRef.current = () => controller.getDebugSnapshot();
    }
    if (screenPointRef) {
      screenPointRef.current = (id: string) => controller.getVehicleScreenPoint(id);
    }

    return () => {
      if (telemetryRef) {
        telemetryRef.current = null;
      }
      if (screenPointRef) {
        screenPointRef.current = null;
      }
      controller.dispose();
      controllerRef.current = null;
      prevStateRef.current = null;
    };
  }, [telemetryRef, screenPointRef]);

  useEffect(() => {
    controllerRef.current?.setSettings({
      speedMultiplier,
      graphicsQuality,
    });
  }, [speedMultiplier, graphicsQuality]);

  useEffect(() => {
    controllerRef.current?.setHintVehicle(hintVehicleId ?? null);
  }, [hintVehicleId]);

  useEffect(() => {
    controllerRef.current?.syncState(gameState, lastEvents, prevStateRef.current, syncKind);
    prevStateRef.current = gameState;
    // eventTick ensures identical-state blocked-bump events still animate cleanly
  }, [gameState, lastEvents, syncKind, eventTick]);

  return (
    <div
      ref={containerRef}
      className="scene-canvas-host"
      role="img"
      aria-label="There's Traffic Everywhere 3D puzzle board"
    />
  );
};
