import * as THREE from 'three';
import type { ColorId } from '../engine/types';
import { assetLibrary } from './AssetLibrary';
import { ALL_BAY_X, BAY_Z, GATE_POS, OVAL_LANE_DR, type TrackGeometryRig } from './EnvironmentBuilder';
import { CANDY_PALETTE } from './palette3d';
import { soundEngine } from './sound';

export interface BoardingRequestParams {
  vehicleId: string;
  color: ColorId;
  apronIndex: number;
  passengerCount: number;
  onSquadArrive: (squadSize: number) => void;
  onAllArrived: () => void;
}

interface BoardingRequest extends BoardingRequestParams {
  id: number;
  remainingToDetach: number;
  remainingToArrive: number;
  detachCooldown: number;
  waveIndex: number;
  unitPopIndex: number;
}

interface VisualSquad {
  id: number;
  color: ColorId;
  count: number;
  mode: 'loop' | 'feeder_left' | 'feeder_right' | 'boarding';
  /** Exact discrete loop sector [0 .. sectorCount-1] when mode === 'loop', else -1 */
  sectorIdx: number;
  /** Reserved destination loop sector [0 .. sectorCount-1] while sliding down feeder ramp, else -1 */
  targetSectorIdx: number;
  /** Authoritative FIFO sequence index matching Rust's feeder_queue order */
  feederSeq: number;
  feederDist: number;
  assignedReqId: number | null;
  boardElapsed: number;
  boardDuration: number;
  boardStarts: THREE.Vector3[];
  boardCtrls: THREE.Vector3[];
  boardEnds: THREE.Vector3[];
  boardDelays: number[];
  boardPoppedUnits: number;
  lastWorldPos: THREE.Vector3;
  hasLastPos: boolean;
}

// Compact miniature sculpted chibi figurines with EXACT 1:1 passenger-to-figurine count:
// Every 4-passenger squad renders EXACTLY 4 figurines (1 per lane 0..3) so counts on the circle
// match vehicle seat pills (8 = 2 rows, 16 = 4 rows) 1-to-1!
const FEEDER_LANE_OFFSETS = [-0.45, -0.15, 0.15, 0.45];
const BOARD_PAIR_OFFSETS = [-0.19, 0.19];
const FEEDER_ROW_SPACING = 0.32;
const FEEDER_WAIT_DIST = 1.72;
const LOOP_LANE_STAGGER_S = [-0.025, 0.02, -0.02, 0.025];
const GATE_STOP_HALF = 0.30;
const FIGURINE_SCALE = 1.09;
const CLIP_THRESHOLD = 0.21;
const MAX_INSTANCES = 1800;
const MAX_SUIT_INSTANCES = 240;
const MAX_MEDIC_INSTANCES = 120;
const LUT_SAMPLES = 512;
const LUT_STRIDE = 4; // [x, z, tx, tz]
const FEEDER_CULL_Z = -16.5;

const PAWN_KIND_STD = 0;
const PAWN_KIND_VIP = 1;
const PAWN_KIND_MEDIC = 2;

const PAWN_MODE_LOOP = 0;
const PAWN_MODE_FEEDER = 1;
const PAWN_MODE_BOARDING = 2;
const PAWN_MODE_MERGING = 3;

export const LOOP_SPEED_NORMAL = 1.65;
export const LOOP_SPEED_CLEARED = 4.2;

/**
 * Continuous ZERO-TELEPORT, ZERO-FLICKER, ZERO-CLIPPING, 1:1 EXACT-COUNT 4-lane crowd simulation:
 * - Discrete loop sector table (`sectorSquadId[0..sectorCount-1]`) with lead-time reservation
 *   (`sectorReservedBy`) guarantees every merging feeder squad ALWAYS lands cleanly in a full empty sector!
 * - Exact FIFO merge order (`feederSeq`) guarantees the visual loop colors & counts stay 100% synchronized
 *   with Rust's authoritative `activeLoop` & `feederQueue`!
 * - Exact 1-to-1 figurine count (4 figurines per 4-passenger squad) guarantees the number of matching
 *   people visible on the circle ALWAYS matches the number needed by parked vehicles!
 */
export class CrowdTrackSystem {
  readonly instancedMesh: THREE.InstancedMesh;
  readonly suitInstancedMesh: THREE.InstancedMesh;
  readonly medicInstancedMesh: THREE.InstancedMesh;
  private track: TrackGeometryRig;
  private sectorCount = 20;
  private sectorSquadId: Array<number | null> = [];
  private sectorReservedBy: Array<number | null> = [];
  private prevSectorColors: number[] = [];
  private readonly squads: VisualSquad[] = [];
  private readonly squadById = new Map<number, VisualSquad>();
  private readonly requests: BoardingRequest[] = [];
  private nextSquadId = 1;
  private nextReqId = 1;
  private walkClock = 0;
  private loopPhase = 0;
  private globalGateCooldown = 0;
  private leftMergeCooldown = 0;
  private rightMergeCooldown = 0;
  private targetLoopSquads = 14;
  /** True ONLY when zero vehicles remain in the lot or inside garages (endgame fast-forward). */
  private lotCleared = false;
  private currentLoopSpeed = LOOP_SPEED_NORMAL;

  private authoritativeLoop: ColorId[] = [];
  private authoritativeFeeder: ColorId[] = [];
  private totalFeederRowsAdded = 0;
  private detachedSinceReset = 0;

  // Telemetry for automated zero-teleport, zero-flicker, zero-clipping & exact-count verification
  private maxStepJump = 0;
  private totalDetachedSquads = 0;
  private totalMergedFeederSquads = 0;
  private colorFlickerCount = 0;
  private crowdResetCount = 0;
  private lastVisualLoopPawns = 0;

  // Pre-baked 1D curve lookup tables (512 samples * [x, z, tx, tz]) for O(1) zero-allocation sampling
  private loopCenterLut: Float32Array = new Float32Array(0);
  private loopLaneLuts: Float32Array[] = [];
  private leftFeederLut: Float32Array = new Float32Array(0);
  private rightFeederLut: Float32Array = new Float32Array(0);

  // Zero-allocation Structure-of-Arrays (SoA) pawn buffers
  private readonly pawnX = new Float32Array(MAX_INSTANCES);
  private readonly pawnY = new Float32Array(MAX_INSTANCES);
  private readonly pawnZ = new Float32Array(MAX_INSTANCES);
  private readonly pawnYaw = new Float32Array(MAX_INSTANCES);
  private readonly pawnScale = new Float32Array(MAX_INSTANCES);
  private readonly pawnColorHex = new Uint32Array(MAX_INSTANCES);
  private readonly pawnKind = new Uint8Array(MAX_INSTANCES);
  private readonly pawnMode = new Uint8Array(MAX_INSTANCES);
  private lastPawnCount = 0;

  private readonly tmpColor = new THREE.Color();
  private readonly colorRgbCache = new Map<number, [number, number, number]>();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTanVec = new THREE.Vector3();
  private readonly tmpSample = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly tmpDestSample = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly tmpFeederPose = { cx: 0, cz: 0, fx: 0, fz: 0, rx: 0, rz: 0 };
  private readonly tmpArmSquads: VisualSquad[] = [];

  constructor(scene: THREE.Scene, track: TrackGeometryRig) {
    this.track = track;
    this.bakeTrackLuts(track);
    const geo = assetLibrary.getPassengerGeometry();
    const mat = assetLibrary.createPassengerMaterial();
    this.instancedMesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
    this.instancedMesh.name = 'crowdInstancedFigurines';
    this.instancedMesh.castShadow = false;
    this.instancedMesh.receiveShadow = false;
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Pre-allocate instanceColor Float32Array once for zero-overhead direct RGB writes
    this.tmpColor.setHex(0xffffff);
    this.instancedMesh.setColorAt(0, this.tmpColor);
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.instancedMesh.count = 0;
    scene.add(this.instancedMesh);

    const specialMat = assetLibrary.createSpecialPassengerMaterial();
    this.suitInstancedMesh = new THREE.InstancedMesh(
      assetLibrary.getSuitPassengerGeometry(),
      specialMat,
      MAX_SUIT_INSTANCES,
    );
    this.suitInstancedMesh.name = 'crowdInstancedSuitFigurines';
    this.suitInstancedMesh.castShadow = false;
    this.suitInstancedMesh.receiveShadow = false;
    this.suitInstancedMesh.count = 0;
    scene.add(this.suitInstancedMesh);

    this.medicInstancedMesh = new THREE.InstancedMesh(
      assetLibrary.getMedicPassengerGeometry(),
      specialMat,
      MAX_MEDIC_INSTANCES,
    );
    this.medicInstancedMesh.name = 'crowdInstancedMedicFigurines';
    this.medicInstancedMesh.castShadow = false;
    this.medicInstancedMesh.receiveShadow = false;
    this.medicInstancedMesh.count = 0;
    scene.add(this.medicInstancedMesh);
  }

  setTrackRig(track: TrackGeometryRig): void {
    this.track = track;
    this.bakeTrackLuts(track);
  }

  resetFromState(
    activeLoop: ColorId[],
    feederQueue: ColorId[],
    loopCapacity: number,
    preservePhase = false,
  ): void {
    this.authoritativeLoop = [...activeLoop];
    this.authoritativeFeeder = [...feederQueue];
    this.detachedSinceReset = 0;
    this.crowdResetCount += 1;
    this.squads.length = 0;
    this.squadById.clear();
    this.requests.length = 0;
    this.maxStepJump = 0;
    this.colorFlickerCount = 0;
    if (!preservePhase) {
      this.loopPhase = 0;
    }
    this.globalGateCooldown = 0;
    this.leftMergeCooldown = 0;
    this.rightMergeCooldown = 0;

    const loopRows = this.packPureColorRows(activeLoop);
    this.targetLoopSquads = Math.max(1, loopRows.length, Math.ceil(loopCapacity / 4));
    // Exact 1:1 discrete sector count matching loop capacity (zero invented empty hole on Level 1!)
    this.sectorCount = this.targetLoopSquads;
    this.sectorSquadId = Array<number | null>(this.sectorCount).fill(null);
    this.sectorReservedBy = Array<number | null>(this.sectorCount).fill(null);
    this.prevSectorColors = Array<number>(this.sectorCount).fill(-1);

    loopRows.forEach((row, i) => {
      const sectorIdx = i % this.sectorCount;
      const sq: VisualSquad = {
        id: this.nextSquadId++,
        color: row.color,
        count: row.count,
        mode: 'loop',
        sectorIdx,
        targetSectorIdx: -1,
        feederSeq: -1,
        feederDist: 0,
        assignedReqId: null,
        boardElapsed: 0,
        boardDuration: 0.40,
        boardStarts: [],
        boardCtrls: [],
        boardEnds: [],
        boardDelays: [],
        boardPoppedUnits: 0,
        lastWorldPos: new THREE.Vector3(),
        hasLastPos: false,
      };
      this.squads.push(sq);
      this.squadById.set(sq.id, sq);
      this.sectorSquadId[sectorIdx] = sq.id;
    });

    // Split feederQueue into first half on LEFT funnel (0 .. splitIdx-1) and second half on RIGHT funnel
    // (splitIdx .. end), keeping waiting squads ordered smoothly around the loop:
    // - Both funnels start visually full with vibrant chunky color blocks.
    // - Clockwise gaps leaving the bottom gate ALWAYS reach the Left funnel first, so Left fills EVERY
    //   single passing gap immediately (~1.5s) and NEVER lets an empty gap loop past an occupied Left funnel!
    // - Once Left finishes draining its half, Right seamlessly takes over for the second half with exact
    //   FIFO parity against Rust's feederQueue and zero cross-arm stalls!
    const feederRows = this.packPureColorRows(feederQueue);
    this.totalFeederRowsAdded = feederRows.length;
    const rawMid = Math.ceil(feederRows.length / 2);
    let splitIdx = rawMid;
    while (splitIdx < feederRows.length && splitIdx > 0 && feederRows[splitIdx].color === feederRows[splitIdx - 1].color) {
      splitIdx += 1;
    }
    if (splitIdx >= feederRows.length) {
      splitIdx = rawMid;
      while (splitIdx > 0 && feederRows[splitIdx].color === feederRows[splitIdx - 1].color) {
        splitIdx -= 1;
      }
    }
    if (splitIdx === 0 && feederRows.length > 1) splitIdx = rawMid;

    let leftDist = FEEDER_WAIT_DIST;
    let rightDist = FEEDER_WAIT_DIST;
    const leftGateDist = this.getClosedGateDist('feeder_left');
    const rightGateDist = this.getClosedGateDist('feeder_right');
    feederRows.forEach((row, seqIdx) => {
      const isLeft = seqIdx < splitIdx;

      const gateDist = isLeft ? leftGateDist : rightGateDist;
      let dist = isLeft ? leftDist : rightDist;
      if (gateDist !== null && dist >= gateDist - GATE_STOP_HALF && dist < gateDist + GATE_STOP_HALF) {
        dist = gateDist + GATE_STOP_HALF;
      }
      if (isLeft) leftDist = dist + FEEDER_ROW_SPACING;
      else rightDist = dist + FEEDER_ROW_SPACING;

      const sq: VisualSquad = {
        id: this.nextSquadId++,
        color: row.color,
        count: row.count,
        mode: isLeft ? 'feeder_left' : 'feeder_right',
        sectorIdx: -1,
        targetSectorIdx: -1,
        feederSeq: seqIdx,
        feederDist: dist,
        assignedReqId: null,
        boardElapsed: 0,
        boardDuration: 0.40,
        boardStarts: [],
        boardCtrls: [],
        boardEnds: [],
        boardDelays: [],
        boardPoppedUnits: 0,
        lastWorldPos: new THREE.Vector3(),
        hasLastPos: false,
      };
      this.squads.push(sq);
      this.squadById.set(sq.id, sq);
    });

    this.renderInstances(false);
  }

  setAuthoritativeTargets(activeLoop: ColorId[], feederQueue: ColorId[]): void {
    this.authoritativeLoop = [...activeLoop];
    this.authoritativeFeeder = [...feederQueue];
  }

  /**
   * Appends newly unlocked gated passengers onto the specified feeder arm so they march
   * seamlessly through the freshly lifted boom gate without touching `loopPhase`!
   */
  appendFeederColors(colors: ColorId[], arm: 'left' | 'right'): void {
    if (colors.length === 0) return;
    const mode = arm === 'left' ? 'feeder_left' : 'feeder_right';
    let maxSeq = -1;
    let maxDist = FEEDER_WAIT_DIST - FEEDER_ROW_SPACING;
    for (const s of this.squads) {
      if (s.feederSeq > maxSeq) maxSeq = s.feederSeq;
      if (s.mode === mode && s.targetSectorIdx < 0 && s.feederDist > maxDist) {
        maxDist = s.feederDist;
      }
    }
    const rows = this.packPureColorRows(colors);
    this.totalFeederRowsAdded += rows.length;
    let seq = maxSeq + 1;
    let dist = Math.max(FEEDER_WAIT_DIST + 1.8, maxDist + FEEDER_ROW_SPACING);
    for (const row of rows) {
      const sq: VisualSquad = {
        id: this.nextSquadId++,
        color: row.color,
        count: row.count,
        mode,
        sectorIdx: -1,
        targetSectorIdx: -1,
        feederSeq: seq++,
        feederDist: dist,
        assignedReqId: null,
        boardElapsed: 0,
        boardDuration: 0.40,
        boardStarts: [],
        boardCtrls: [],
        boardEnds: [],
        boardDelays: [],
        boardPoppedUnits: 0,
        lastWorldPos: new THREE.Vector3(),
        hasLastPos: false,
      };
      this.squads.push(sq);
      this.squadById.set(sq.id, sq);
      dist += FEEDER_ROW_SPACING;
    }
  }

  setLotCleared(cleared: boolean): void {
    this.lotCleared = cleared;
    this.currentLoopSpeed = cleared ? LOOP_SPEED_CLEARED : LOOP_SPEED_NORMAL;
  }

  scheduleBoarding(params: BoardingRequestParams): void {
    const req: BoardingRequest = {
      ...params,
      id: this.nextReqId++,
      remainingToDetach: params.passengerCount,
      remainingToArrive: params.passengerCount,
      detachCooldown: 0.0,
      waveIndex: 0,
      unitPopIndex: 0,
    };
    this.requests.push(req);
  }

  hasActiveBoarding(): boolean {
    return this.requests.length > 0 || this.squads.some((s) => s.mode === 'boarding');
  }

  getTelemetry(): {
    loopSquads: number;
    feederSquads: number;
    boardingSquads: number;
    pendingRequests: number;
    unplacedLoopSquads: number;
    visualLoopPawns: number;
    authoritativeLoopPawns: number;
    loopColorMismatch: number;
    maxStepJump: number;
    totalDetachedSquads: number;
    totalMergedFeederSquads: number;
    colorFlickerCount: number;
    crowdResetCount: number;
    minPawnDist: number;
    clippingPairs: number;
    loopPhase: number;
    loopSpeed: number;
    lotCleared: boolean;
    funnelDebug?: {
      unlockedSeqCount: number;
      leftFrontSeq: number;
      leftFrontDist: number;
      rightFrontSeq: number;
      rightFrontDist: number;
      emptySectors: number;
      reservedSectors: number;
      minPair?: { mA: number; mB: number; d: number; ax: number; az: number; bx: number; bz: number };
      pendingColors: Array<{ color: ColorId; remDetach: number; remArrive: number }>;
    };
  } {
    let loopSquads = 0;
    let feederSquads = 0;
    let boardingSquads = 0;
    let unplacedLoopSquads = 0;
    let leftFront: VisualSquad | null = null;
    let rightFront: VisualSquad | null = null;
    const visualLoopColors = new Map<ColorId, number>();

    for (const s of this.squads) {
      if (s.mode === 'loop') {
        loopSquads += 1;
        if (s.sectorIdx < 0 || this.sectorSquadId[s.sectorIdx] !== s.id) {
          unplacedLoopSquads += 1;
        }
        visualLoopColors.set(s.color, (visualLoopColors.get(s.color) ?? 0) + s.count);
      } else if (s.mode === 'boarding') {
        boardingSquads += 1;
      } else {
        feederSquads += 1;
        if (s.mode === 'feeder_left' && s.targetSectorIdx < 0 && (!leftFront || s.feederDist < leftFront.feederDist)) {
          leftFront = s;
        } else if (s.mode === 'feeder_right' && s.targetSectorIdx < 0 && (!rightFront || s.feederDist < rightFront.feederDist)) {
          rightFront = s;
        }
      }
    }

    const authLoopColors = new Map<ColorId, number>();
    for (const c of this.authoritativeLoop) {
      authLoopColors.set(c, (authLoopColors.get(c) ?? 0) + 1);
    }
    let loopColorMismatch = 0;
    const allColors = new Set<ColorId>([...visualLoopColors.keys(), ...authLoopColors.keys()]);
    for (const c of allColors) {
      loopColorMismatch += Math.abs((visualLoopColors.get(c) ?? 0) - (authLoopColors.get(c) ?? 0));
    }

    const { minPawnDist, clippingPairs, minPair } = this.computeSeparationTelemetry();
    const emptySectors = this.sectorSquadId.filter((id) => id === null).length;
    const reservedSectors = this.sectorReservedBy.filter((id) => id !== null).length;
    const unlockedSeqCount = Math.max(0, this.totalFeederRowsAdded - Math.floor(this.authoritativeFeeder.length / 4));

    return {
      loopSquads,
      feederSquads,
      boardingSquads,
      pendingRequests: this.requests.length,
      unplacedLoopSquads,
      visualLoopPawns: this.lastVisualLoopPawns,
      authoritativeLoopPawns: this.authoritativeLoop.length,
      loopColorMismatch,
      maxStepJump: Number(this.maxStepJump.toFixed(4)),
      totalDetachedSquads: this.totalDetachedSquads,
      totalMergedFeederSquads: this.totalMergedFeederSquads,
      colorFlickerCount: this.colorFlickerCount,
      crowdResetCount: this.crowdResetCount,
      minPawnDist: Number(minPawnDist.toFixed(4)),
      clippingPairs,
      loopPhase: Number(this.loopPhase.toFixed(4)),
      loopSpeed: this.currentLoopSpeed,
      lotCleared: this.lotCleared,
      funnelDebug: {
        unlockedSeqCount,
        leftFrontSeq: leftFront ? leftFront.feederSeq : -1,
        leftFrontDist: leftFront ? Number(leftFront.feederDist.toFixed(2)) : -1,
        rightFrontSeq: rightFront ? rightFront.feederSeq : -1,
        rightFrontDist: rightFront ? Number(rightFront.feederDist.toFixed(2)) : -1,
        emptySectors,
        reservedSectors,
        minPair,
        pendingColors: this.requests.map((r) => ({
          color: r.color,
          remDetach: r.remainingToDetach,
          remArrive: r.remainingToArrive,
        })),
      },
    };
  }

  private computeSeparationTelemetry(): {
    minPawnDist: number;
    clippingPairs: number;
    minPair?: { mA: number; mB: number; d: number; ax: number; az: number; bx: number; bz: number };
  } {
    const n = this.lastPawnCount;
    if (n <= 1) {
      return { minPawnDist: 1, clippingPairs: 0 };
    }
    let minDistSq = 99 * 99;
    let clipPairs = 0;
    let minI = -1;
    let minJ = -1;
    const clipSq = CLIP_THRESHOLD * CLIP_THRESHOLD;
    for (let i = 0; i < n; i++) {
      if (this.pawnMode[i] === PAWN_MODE_BOARDING || this.pawnMode[i] === PAWN_MODE_MERGING) continue;
      const ax = this.pawnX[i];
      const az = this.pawnZ[i];
      for (let j = i + 1; j < n; j++) {
        if (this.pawnMode[j] === PAWN_MODE_BOARDING || this.pawnMode[j] === PAWN_MODE_MERGING) continue;
        const dx = this.pawnX[j] - ax;
        const dz = this.pawnZ[j] - az;
        const dSq = dx * dx + dz * dz;
        if (dSq < clipSq) clipPairs += 1;
        if (dSq < minDistSq) {
          minDistSq = dSq;
          minI = i;
          minJ = j;
        }
      }
    }
    return {
      minPawnDist: minDistSq < 99 * 99 ? Math.sqrt(minDistSq) : 1,
      clippingPairs: clipPairs,
      minPair:
        minI >= 0 && minJ >= 0
          ? {
              mA: this.pawnMode[minI],
              mB: this.pawnMode[minJ],
              d: Number(Math.sqrt(minDistSq).toFixed(4)),
              ax: Number(this.pawnX[minI].toFixed(2)),
              az: Number(this.pawnZ[minI].toFixed(2)),
              bx: Number(this.pawnX[minJ].toFixed(2)),
              bz: Number(this.pawnZ[minJ].toFixed(2)),
            }
          : undefined,
    };
  }

  update(dt: number): void {
    this.walkClock += dt;
    const loopLen = this.track.loopCurveLen;

    // Steady natural clockwise circulation speed (1.65 u/s) while ANY car remains outside the bays;
    // ONLY speed up (4.2 u/s) once the parking lot & garages are completely cleared!
    const loopSpeed = this.lotCleared ? LOOP_SPEED_CLEARED : LOOP_SPEED_NORMAL;
    this.currentLoopSpeed = loopSpeed;
    const ds = loopSpeed * dt;
    this.loopPhase = (this.loopPhase + ds / loopLen) % 1;

    // Bottom-gate detachment: ANY matching-color loop squad reaching the generous bottom gate arc
    // detaches directly into a parked matching vehicle (NO stale pre-assignment locking onto far
    // squads!). Leading squad detaches first, and urgent-exit bypass guarantees ZERO squads ever
    // skip past the exit and loop back around!
    this.globalGateCooldown = Math.max(0, this.globalGateCooldown - dt);
    const beforeGateU = Math.min(0.22, Math.max(1.45 / loopLen, (ds / loopLen) * 3.0));
    const afterGateU = Math.min(0.26, Math.max(1.75 / loopLen, (ds / loopLen) * 3.5));
    const urgentBypassU = afterGateU * 0.35;
    const sectorPassTime = (loopLen / Math.max(1, this.sectorCount)) / Math.max(0.5, loopSpeed);

    for (const req of this.requests) {
      req.detachCooldown = Math.max(0, req.detachCooldown - dt);
      while (req.remainingToDetach > 0) {
        // Pick the LEADING matching-color squad inside the bottom gate arc (furthest clockwise first!)
        let bestCand: VisualSquad | null = null;
        let bestProgress = -1;
        for (const s of this.squads) {
          if (s.mode !== 'loop' || s.color !== req.color || s.sectorIdx < 0) continue;
          const u = this.sectorCenterU(s.sectorIdx);
          if (u <= afterGateU || u >= 1 - beforeGateU) {
            const prog = u >= 1 - beforeGateU ? u - (1 - beforeGateU) : beforeGateU + u;
            if (prog > bestProgress) {
              bestProgress = prog;
              bestCand = s;
            }
          }
        }
        if (!bestCand) break;

        // Never let a cooldown cause a squad to escape past the bottom gate and loop back around!
        const candU = this.sectorCenterU(bestCand.sectorIdx);
        const isUrgentExit = candU <= afterGateU && candU >= urgentBypassU;
        if (!isUrgentExit && (req.detachCooldown > 0 || this.globalGateCooldown > 0)) {
          break;
        }

        this.detachSquadAtGate(bestCand, req, sectorPassTime);
        // If this was a normal (non-urgent) detachment, wait for cooldown before next squad
        if (!isUrgentExit) break;
      }
    }

    // Natural gap-driven dual-funnel filling:
    // Every feeder row has an exact FIFO sequence index `feederSeq` matching Rust's `feeder_queue`.
    // `unlockedSeqCount` is the exact number of feeder rows Rust has already admitted into `active_loop`.
    // Any funnel whose front row has `feederSeq < unlockedSeqCount` is IMMEDIATELY eligible to fill any
    // approaching empty gap in parallel with the opposite funnel — ZERO `preferLeft` blocking, ZERO
    // possibility of an un-admitted future color stealing a loop slot and starving a parked bus!
    this.leftMergeCooldown = Math.max(0, this.leftMergeCooldown - dt);
    this.rightMergeCooldown = Math.max(0, this.rightMergeCooldown - dt);

    let activeLoopCount = 0;
    let mergingCount = 0;
    let leftFront: VisualSquad | null = null;
    let rightFront: VisualSquad | null = null;

    for (let i = 0; i < this.squads.length; i++) {
      const s = this.squads[i];
      if (s.mode === 'loop') {
        activeLoopCount += 1;
      } else if (s.mode === 'feeder_left') {
        if (s.targetSectorIdx >= 0) {
          mergingCount += 1;
        } else if (!leftFront || s.feederDist < leftFront.feederDist) {
          leftFront = s;
        }
      } else if (s.mode === 'feeder_right') {
        if (s.targetSectorIdx >= 0) {
          mergingCount += 1;
        } else if (!rightFront || s.feederDist < rightFront.feederDist) {
          rightFront = s;
        }
      }
    }

    const remainingAuthFeederRows = Math.floor(this.authoritativeFeeder.length / 4);
    const authUnlockedSeqCount = Math.max(0, this.totalFeederRowsAdded - remainingAuthFeederRows);
    // Bound unlocked feeder rows by `detachedSinceReset` so the faster/closer Left funnel can NEVER
    // steal empty slots belonging to earlier-sequence rows on the Right funnel while later waves are
    // still waiting to detach — mathematically guaranteeing exact prefix parity and zero starvation!
    const unlockedSeqCount = Math.min(this.detachedSinceReset, authUnlockedSeqCount);
    let remainingMergeSlots = Math.max(0, this.targetLoopSquads - (activeLoopCount + mergingCount));

    const leftEligible = Boolean(leftFront && leftFront.feederSeq < unlockedSeqCount);
    const rightEligible = Boolean(rightFront && rightFront.feederSeq < unlockedSeqCount);

    const leftAllowed = remainingMergeSlots > 0 && this.leftMergeCooldown <= 0 && leftEligible;
    if (this.updateFeederArm('feeder_left', this.track.leftMergeS / loopLen, leftAllowed, loopSpeed, sectorPassTime, dt)) {
      remainingMergeSlots = Math.max(0, remainingMergeSlots - 1);
    }
    const rightAllowed = remainingMergeSlots > 0 && this.rightMergeCooldown <= 0 && rightEligible;
    this.updateFeederArm('feeder_right', this.track.rightMergeS / loopLen, rightAllowed, loopSpeed, sectorPassTime, dt);

    // Advance active boarding squads + trigger crisp per-unit boarding pops as each rider enters the bus!
    for (let i = this.squads.length - 1; i >= 0; i--) {
      const s = this.squads[i];
      if (s.mode !== 'boarding') continue;
      if (s.boardElapsed < 0) {
        s.boardElapsed = 0;
        continue;
      }
      s.boardElapsed += dt;
      const req = this.requests.find((r) => r.id === s.assignedReqId);

      // Fire individual ascending bubble-marimba pops right as each rider crosses the vehicle door!
      while (s.boardPoppedUnits < s.count) {
        const k = s.boardPoppedUnits;
        const unitArriveT = s.boardDuration + (s.boardDelays[k] ?? 0) + (k % 2) * 0.022;
        if (s.boardElapsed >= unitArriveT - 0.025) {
          s.boardPoppedUnits += 1;
          if (req) {
            soundEngine.playUnitBoardPop(req.unitPopIndex, req.apronIndex);
            req.unitPopIndex += 1;
          }
        } else {
          break;
        }
      }

      const totalDur =
        s.boardDuration + (s.boardDelays.length > 2 ? s.boardDelays[s.boardDelays.length - 1] : 0);
      if (s.boardElapsed >= totalDur) {
        // Flush any remaining unit pop for short frames
        while (s.boardPoppedUnits < s.count) {
          s.boardPoppedUnits += 1;
          if (req) {
            soundEngine.playUnitBoardPop(req.unitPopIndex, req.apronIndex);
            req.unitPopIndex += 1;
          }
        }
        const arrivedCount = s.count;
        this.squads.splice(i, 1);
        this.squadById.delete(s.id);

        if (req) {
          req.remainingToArrive = Math.max(0, req.remainingToArrive - arrivedCount);
          req.onSquadArrive(arrivedCount);
          if (req.remainingToArrive <= 0) {
            const reqIdx = this.requests.indexOf(req);
            if (reqIdx >= 0) this.requests.splice(reqIdx, 1);
            req.onAllArrived();
          }
        }
      }
    }

    this.renderInstances(true);
  }

  reconcileWhenIdle(): void {
    // Intentionally a no-op: NEVER call resetFromState() during live gameplay, as empty loop gaps
    // naturally walk from the boarding gate to the Left/Right funnels over 1-4s and fill continuously.
  }

  private sectorCenterU(sectorIdx: number): number {
    return ((sectorIdx + 0.5) / this.sectorCount + this.loopPhase) % 1;
  }

  /**
   * Finds an empty, unreserved sector approaching or passing `mergeU` so that by the time the
   * feeder row slides down the ramp, the empty sector lands smoothly at `mergeU`. Picks the
   * leading (furthest clockwise) empty sector inside the generous directional window so back-to-back
   * gaps fill in order without any row slipping past unfilled.
   */
  private findApproachingEmptySector(
    mergeU: number,
    loopSpeed: number,
    mergeSpeed: number,
    frontFeederDist: number,
  ): number {
    const mergeTravelTime = Math.max(0.05, frontFeederDist / mergeSpeed);
    // Lead by 65% of mergeTravelTime so the empty sector is ALREADY directly aligned with the funnel
    // mouth as the row crosses the outer track rim (preventing lane 0 from brushing sector k+1!).
    const leadU = (loopSpeed * mergeTravelTime * 0.65) / this.track.loopCurveLen;
    const idealStartU = (mergeU - leadU + 1) % 1;
    // Generous directional capture window around `idealStartU` so empty gaps passing either funnel
    // are ALWAYS caught smoothly on the first pass (at 1x, 2x, and cleared-lot fast-forward speeds!).
    const backWindowU = Math.max(0.03, 0.55 / this.sectorCount);
    const fwdWindowU = Math.max(0.04, 0.85 / this.sectorCount);

    let bestSector = -1;
    let bestSignedDu = -Number.POSITIVE_INFINITY;
    for (let k = 0; k < this.sectorCount; k++) {
      if (this.sectorSquadId[k] !== null || this.sectorReservedBy[k] !== null) continue;
      const u = this.sectorCenterU(k);
      // Wrapped signed offset in (-0.5, 0.5]: negative = approaching, positive = at/just past ideal start
      const sdu = ((u - idealStartU + 1.5) % 1) - 0.5;
      if (sdu >= -backWindowU && sdu <= fwdWindowU && sdu > bestSignedDu) {
        bestSignedDu = sdu;
        bestSector = k;
      }
    }
    return bestSector;
  }

  private updateFeederArm(
    arm: 'feeder_right' | 'feeder_left',
    mergeU: number,
    allowStartMerge: boolean,
    loopSpeed: number,
    sectorPassTime: number,
    dt: number,
  ): boolean {
    const armSquads = this.tmpArmSquads;
    armSquads.length = 0;
    for (let i = 0; i < this.squads.length; i++) {
      const s = this.squads[i];
      if (s.mode === arm) armSquads.push(s);
    }
    if (armSquads.length === 0) return false;
    armSquads.sort((a, b) => a.feederDist - b.feederDist);

    const mergeSpeed = Math.max(5.6, loopSpeed * 3.3);
    const closedGateDist = this.getClosedGateDist(arm);
    const gapMin = closedGateDist !== null ? closedGateDist - GATE_STOP_HALF : -1;
    const gapMax = closedGateDist !== null ? closedGateDist + GATE_STOP_HALF : -1;

    // 1. Advance ALL currently merging squads smoothly down the ramp into their reserved sectors
    //    (pipelined multi-row merging so consecutive empty sectors fill without dead-time gaps!).
    let firstWaitingIdx = -1;
    for (let i = 0; i < armSquads.length; i++) {
      const s = armSquads[i];
      if (s.targetSectorIdx >= 0) {
        s.feederDist = Math.max(0, s.feederDist - mergeSpeed * dt);
        if (s.feederDist <= 0.001) {
          const destSector = s.targetSectorIdx;
          s.mode = 'loop';
          s.sectorIdx = destSector;
          s.targetSectorIdx = -1;
          s.feederDist = 0;
          this.sectorReservedBy[destSector] = null;
          this.sectorSquadId[destSector] = s.id;
          this.totalMergedFeederSquads += 1;
        }
      } else if (firstWaitingIdx < 0) {
        firstWaitingIdx = i;
      }
    }

    if (firstWaitingIdx < 0) return false;

    // 2. Advance the leading waiting squad smoothly to FEEDER_WAIT_DIST (even while an earlier row
    //    ahead of it is still sliding down the ramp!) and reserve an approaching empty sector.
    const firstWaiting = armSquads[firstWaitingIdx];
    const prevAhead = firstWaitingIdx > 0 ? armSquads[firstWaitingIdx - 1] : null;
    const minFollowingDist =
      prevAhead && prevAhead.mode === arm
        ? Math.max(FEEDER_WAIT_DIST, prevAhead.feederDist + FEEDER_ROW_SPACING)
        : FEEDER_WAIT_DIST;
    const rampAheadClear =
      !prevAhead || prevAhead.mode !== arm || prevAhead.feederDist <= FEEDER_WAIT_DIST - 0.38;

    let startedNewMerge = false;
    if (allowStartMerge && rampAheadClear && firstWaiting.feederDist <= FEEDER_WAIT_DIST + 0.14) {
      const sector = this.findApproachingEmptySector(mergeU, loopSpeed, mergeSpeed, firstWaiting.feederDist);
      if (sector >= 0) {
        firstWaiting.targetSectorIdx = sector;
        this.sectorReservedBy[sector] = firstWaiting.id;
        // Scale cooldown strictly below half a sector pass time so consecutive empty rows fill 1-for-1
        // at 1x, 2x, and cleared-lot fast-forward speed while preserving full row spacing!
        const nextCooldown = Math.min(0.14, sectorPassTime * 0.44);
        if (arm === 'feeder_left') this.leftMergeCooldown = nextCooldown;
        else this.rightMergeCooldown = nextCooldown;
        firstWaiting.feederDist = Math.max(0, firstWaiting.feederDist - mergeSpeed * dt);
        startedNewMerge = true;
      } else if (firstWaiting.feederDist > minFollowingDist) {
        firstWaiting.feederDist = Math.max(minFollowingDist, firstWaiting.feederDist - mergeSpeed * dt);
      }
    } else if (firstWaiting.feederDist > minFollowingDist) {
      firstWaiting.feederDist = Math.max(minFollowingDist, firstWaiting.feederDist - mergeSpeed * dt);
    }

    // Also allow the leading waiting squad to briskly cross a closed gate barrier when needed to feed the loop
    if (
      closedGateDist !== null &&
      firstWaiting.mode === arm &&
      firstWaiting.targetSectorIdx < 0 &&
      firstWaiting.feederDist > gapMin &&
      firstWaiting.feederDist < gapMax + 0.04
    ) {
      firstWaiting.feederDist = Math.max(FEEDER_WAIT_DIST, firstWaiting.feederDist - mergeSpeed * 0.9 * dt);
    }

    // 3. Advance all queued waiting squads behind `firstWaiting` cleanly along the funnel ramp
    for (let i = firstWaitingIdx + 1; i < armSquads.length; i++) {
      const prev = armSquads[i - 1];
      const cur = armSquads[i];
      let target = Math.max(FEEDER_WAIT_DIST, prev.feederDist + FEEDER_ROW_SPACING);
      if (closedGateDist !== null && target >= gapMin && target < gapMax) {
        // Leave a clean ~0.55u visual stop-gap across a closed boom gate while holding queued riders behind it.
        // Only the immediate next squad crosses briskly once the slot ahead clears well past the barrier.
        const slotAheadClear = prev.feederDist <= gapMin - FEEDER_ROW_SPACING * 0.55;
        if (slotAheadClear && cur.feederDist <= gapMax + 0.06) {
          const crossSpeed = mergeSpeed * 1.85;
          cur.feederDist = Math.max(target, cur.feederDist - crossSpeed * dt);
          continue;
        }
        target = gapMax;
      }
      if (cur.feederDist > target) {
        cur.feederDist = Math.max(target, cur.feederDist - mergeSpeed * dt);
      }
    }
    return startedNewMerge;
  }

  private getClosedGateDist(arm: 'feeder_right' | 'feeder_left'): number | null {
    const closed =
      arm === 'feeder_left'
        ? Boolean(this.track.closedGateArms?.left)
        : Boolean(this.track.closedGateArms?.right);
    return closed ? 0.21 * this.track.feederSplineLen : null;
  }

  private bakeTrackLuts(track: TrackGeometryRig): void {
    this.loopCenterLut = this.bakeCurveLut(track.loopCurve, true);
    this.loopLaneLuts = track.loopLaneCurves.map((c) => this.bakeCurveLut(c, true));
    this.leftFeederLut = this.bakeCurveLut(track.leftFeederSpline, false);
    this.rightFeederLut = this.bakeCurveLut(track.rightFeederSpline, false);
  }

  private bakeCurveLut(curve: THREE.CatmullRomCurve3, closed: boolean): Float32Array {
    const lut = new Float32Array(LUT_SAMPLES * LUT_STRIDE);
    const pt = this.tmpVec;
    const tan = this.tmpTanVec;
    const denom = closed ? LUT_SAMPLES : LUT_SAMPLES - 1;
    for (let i = 0; i < LUT_SAMPLES; i++) {
      const u = i / denom;
      curve.getPointAt(u, pt);
      curve.getTangentAt(u, tan);
      const len = Math.hypot(tan.x, tan.z);
      const inv = len > 1e-6 ? 1 / len : 1;
      const base = i * LUT_STRIDE;
      lut[base] = pt.x;
      lut[base + 1] = pt.z;
      lut[base + 2] = tan.x * inv;
      lut[base + 3] = tan.z * inv;
    }
    return lut;
  }

  private sampleLut(
    lut: Float32Array,
    u: number,
    closed: boolean,
    out: { x: number; z: number; tx: number; tz: number },
  ): void {
    let f: number;
    let i0: number;
    let i1: number;
    let alpha: number;
    if (closed) {
      const wrapped = ((u % 1) + 1) % 1;
      f = wrapped * LUT_SAMPLES;
      const fl = Math.floor(f);
      i0 = fl % LUT_SAMPLES;
      i1 = (i0 + 1) % LUT_SAMPLES;
      alpha = f - fl;
    } else {
      const clamped = u <= 0 ? 0 : u >= 1 ? 1 : u;
      f = clamped * (LUT_SAMPLES - 1);
      const fl = Math.floor(f);
      i0 = fl >= LUT_SAMPLES - 1 ? LUT_SAMPLES - 2 : fl;
      i1 = i0 + 1;
      alpha = f - i0;
    }
    const b0 = i0 * LUT_STRIDE;
    const b1 = i1 * LUT_STRIDE;
    const x = lut[b0] + (lut[b1] - lut[b0]) * alpha;
    const z = lut[b0 + 1] + (lut[b1 + 1] - lut[b0 + 1]) * alpha;
    let tx = lut[b0 + 2] + (lut[b1 + 2] - lut[b0 + 2]) * alpha;
    let tz = lut[b0 + 3] + (lut[b1 + 3] - lut[b0 + 3]) * alpha;
    const tLen = Math.hypot(tx, tz);
    if (tLen > 1e-6) {
      const inv = 1 / tLen;
      tx *= inv;
      tz *= inv;
    }
    out.x = x;
    out.z = z;
    out.tx = tx;
    out.tz = tz;
  }

  private detachSquadAtGate(
    squad: VisualSquad,
    req: BoardingRequest,
    sectorPassTime = 0.30,
  ): void {
    const u = squad.sectorIdx >= 0 ? this.sectorCenterU(squad.sectorIdx) : 0;
    this.sampleLut(this.loopCenterLut, u, true, this.tmpSample);
    const centerX = this.tmpSample.x;
    const centerZ = this.tmpSample.z;

    // Release this exact discrete sector so a feeder squad can reserve and fill it cleanly!
    if (squad.sectorIdx >= 0 && this.sectorSquadId[squad.sectorIdx] === squad.id) {
      this.sectorSquadId[squad.sectorIdx] = null;
    }
    squad.sectorIdx = -1;
    squad.assignedReqId = req.id;

    const bx = ALL_BAY_X[req.apronIndex] ?? 0;
    const bayTarget = new THREE.Vector3(bx, 0.1, BAY_Z - 0.34);
    const walkDir = bayTarget.clone().sub(GATE_POS);
    walkDir.y = 0;
    const walkFwd = walkDir.lengthSq() > 0.0001 ? walkDir.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const walkRight = new THREE.Vector3(-walkFwd.z, 0, walkFwd.x);

    const starts: THREE.Vector3[] = [];
    const ctrls: THREE.Vector3[] = [];
    const ends: THREE.Vector3[] = [];
    const delays: number[] = [];

    for (let k = 0; k < squad.count; k++) {
      const pairSide = BOARD_PAIR_OFFSETS[k % 2];
      const pairRank = Math.floor(k / 2);
      // Peel directly from the squad's live position on the lower loop straight into the target bay
      // (cutting straight across the lower curb if needed so matching riders NEVER miss their car!)
      const start = new THREE.Vector3(
        centerX + pairSide * 0.85,
        0.06,
        centerZ,
      );
      const end = bayTarget.clone().addScaledVector(walkRight, pairSide);
      const ctrl = new THREE.Vector3(
        start.x * 0.50 + end.x * 0.50,
        0.08,
        Math.max(start.z + 0.35, (start.z + end.z) * 0.5),
      );
      starts.push(start);
      ctrls.push(ctrl);
      ends.push(end);
      delays.push(pairRank * 0.075);
    }

    const boardDist = Math.hypot(bayTarget.x - centerX, bayTarget.z - centerZ);
    squad.mode = 'boarding';
    squad.boardElapsed = -1;
    squad.boardDuration = Math.max(0.32, Math.min(0.52, boardDist * 0.14));
    squad.boardStarts = starts;
    squad.boardCtrls = ctrls;
    squad.boardEnds = ends;
    squad.boardDelays = delays;
    squad.boardPoppedUnits = 0;
    squad.lastWorldPos.set(centerX, 0, centerZ);
    squad.hasLastPos = true;

    req.remainingToDetach = Math.max(0, req.remainingToDetach - squad.count);
    // Keep cooldown strictly shorter than half the time between consecutive sectors so back-to-back
    // matching squads flush smoothly in a dense continuous ribbon.
    req.detachCooldown = Math.min(0.11, sectorPassTime * 0.42);
    this.globalGateCooldown = Math.min(0.08, sectorPassTime * 0.30);
    soundEngine.playSquadDetach(req.waveIndex, req.apronIndex);
    req.waveIndex += 1;
    this.totalDetachedSquads += 1;
    this.detachedSinceReset += 1;
  }

  private sampleFeederPose(
    arm: 'feeder_right' | 'feeder_left',
    feederDist: number,
  ): boolean {
    if (feederDist >= this.track.feederSplineLen - 0.15) return false;
    const lut = arm === 'feeder_right' ? this.rightFeederLut : this.leftFeederLut;
    const t = Math.max(0, Math.min(0.995, feederDist / this.track.feederSplineLen));
    this.sampleLut(lut, t, false, this.tmpSample);
    const fx = -this.tmpSample.tx;
    const fz = -this.tmpSample.tz;
    this.tmpFeederPose.cx = this.tmpSample.x;
    this.tmpFeederPose.cz = this.tmpSample.z;
    this.tmpFeederPose.fx = fx;
    this.tmpFeederPose.fz = fz;
    this.tmpFeederPose.rx = -fz;
    this.tmpFeederPose.rz = fx;
    return true;
  }

  private renderInstances(trackTelemetry: boolean): void {
    let pawnCount = 0;
    let visualLoopPawnCount = 0;

    // 1. Render EXACTLY `squad.count` (4) figurines per occupied loop sector (1 per concentric lane 0..3!)
    //    Guarantees exact 1:1 count parity between circle figurines and vehicle seat counts,
    //    ZERO color flicker, and ZERO missed placements!
    for (let k = 0; k < this.sectorCount; k++) {
      const ownerId = this.sectorSquadId[k];
      if (ownerId === null) {
        this.prevSectorColors[k] = -1;
        continue;
      }
      const sq = this.squadById.get(ownerId);
      if (!sq || sq.mode !== 'loop') {
        this.sectorSquadId[k] = null;
        this.prevSectorColors[k] = -1;
        continue;
      }

      const colorHex = CANDY_PALETTE[sq.color].num;
      if (trackTelemetry && this.prevSectorColors[k] !== -1 && this.prevSectorColors[k] !== colorHex) {
        this.colorFlickerCount += 1;
      }
      this.prevSectorColors[k] = colorHex;

      const u = this.sectorCenterU(k);
      this.sampleLut(this.loopCenterLut, u, true, this.tmpSample);
      this.recordSquadPos(sq, this.tmpSample.x, this.tmpSample.z, trackTelemetry);

      const kind = sq.color === 'vip' ? PAWN_KIND_VIP : sq.color === 'medic' ? PAWN_KIND_MEDIC : PAWN_KIND_STD;
      const laneStart = Math.floor((OVAL_LANE_DR.length - sq.count) / 2);
      for (let li = 0; li < sq.count && pawnCount < MAX_INSTANCES; li++) {
        const laneIdx = Math.max(0, Math.min(OVAL_LANE_DR.length - 1, laneStart + li));
        const laneLen = this.track.loopLaneLens[laneIdx] || this.track.loopCurveLen;
        const staggerU = LOOP_LANE_STAGGER_S[laneIdx] / laneLen;
        const uLane = (u + staggerU + 1) % 1;
        this.sampleLut(this.loopLaneLuts[laneIdx], uLane, true, this.tmpSample);
        const yaw = Math.atan2(this.tmpSample.tx, this.tmpSample.tz);
        const hop = Math.abs(Math.sin(this.walkClock * 5.8 + k * 0.72 + laneIdx * 0.48)) * 0.044;

        this.pawnX[pawnCount] = this.tmpSample.x;
        this.pawnY[pawnCount] = 0.052 + hop;
        this.pawnZ[pawnCount] = this.tmpSample.z;
        this.pawnYaw[pawnCount] = yaw;
        this.pawnScale[pawnCount] = FIGURINE_SCALE;
        this.pawnColorHex[pawnCount] = colorHex;
        this.pawnKind[pawnCount] = kind;
        this.pawnMode[pawnCount] = PAWN_MODE_LOOP;
        pawnCount += 1;
        visualLoopPawnCount += 1;
      }
    }
    this.lastVisualLoopPawns = visualLoopPawnCount;

    // 2. Render visible feeder queues & staggered 2x2 boarding streams (zero physics separation)
    for (let si = 0; si < this.squads.length; si++) {
      if (pawnCount >= MAX_INSTANCES) break;
      const s = this.squads[si];
      if (s.mode === 'loop') continue;
      const colorHex = CANDY_PALETTE[s.color].num;
      const kind = s.color === 'vip' ? PAWN_KIND_VIP : s.color === 'medic' ? PAWN_KIND_MEDIC : PAWN_KIND_STD;

      if (s.mode === 'boarding') {
        let cx = 0;
        let cz = 0;
        let activeCount = 0;

        for (let k = 0; k < s.count && pawnCount < MAX_INSTANCES; k++) {
          const delay = s.boardDelays[k] ?? 0;
          const localElapsed = s.boardElapsed - delay;
          const tClamped = Math.max(0, Math.min(1, localElapsed / s.boardDuration));
          const eased = tClamped * tClamped * (3 - 2 * tClamped);
          const inv = 1 - eased;
          const st = s.boardStarts[k];
          const ct = s.boardCtrls[k];
          const en = s.boardEnds[k];
          const x = inv * inv * st.x + 2 * inv * eased * ct.x + eased * eased * en.x;
          const y = inv * inv * st.y + 2 * inv * eased * ct.y + eased * eased * en.y;
          const z = inv * inv * st.z + 2 * inv * eased * ct.z + eased * eased * en.z;
          cx += x;
          cz += z;
          activeCount += 1;

          if (localElapsed < 0 || tClamped >= 1) continue;
          const dx = 2 * inv * (ct.x - st.x) + 2 * eased * (en.x - ct.x);
          const dz = 2 * inv * (ct.z - st.z) + 2 * eased * (en.z - ct.z);
          const hop = Math.abs(Math.sin(tClamped * Math.PI * 3.5 + k * 0.35)) * 0.16;
          const yaw = dx * dx + dz * dz > 0.0001 ? Math.atan2(dx, dz) : 0;

          this.pawnX[pawnCount] = x;
          this.pawnY[pawnCount] = y + hop;
          this.pawnZ[pawnCount] = z;
          this.pawnYaw[pawnCount] = yaw;
          this.pawnScale[pawnCount] = FIGURINE_SCALE;
          this.pawnColorHex[pawnCount] = colorHex;
          this.pawnKind[pawnCount] = kind;
          this.pawnMode[pawnCount] = PAWN_MODE_BOARDING;
          pawnCount += 1;
        }
        if (activeCount > 0) {
          this.recordSquadPos(s, cx / activeCount, cz / activeCount, trackTelemetry);
        }
        continue;
      }

      // Feeder squad (silky-smooth Bezier blend onto live moving sector during merge -> ZERO snap!)
      if (!this.sampleFeederPose(s.mode, s.feederDist)) continue;
      if (this.tmpFeederPose.cz < FEEDER_CULL_Z) {
        this.recordSquadPos(s, this.tmpFeederPose.cx, this.tmpFeederPose.cz, trackTelemetry);
        continue;
      }

      const feederYaw = Math.atan2(this.tmpFeederPose.fx, this.tmpFeederPose.fz);
      const laneStart = Math.floor((4 - s.count) / 2);
      const isMerging = s.targetSectorIdx >= 0;
      const armSign = s.mode === 'feeder_right' ? -1 : 1;

      const mergeProgress = isMerging
        ? Math.max(0, Math.min(1, 1 - s.feederDist / FEEDER_WAIT_DIST))
        : 0;
      const blendRaw = Math.max(0, Math.min(1, (mergeProgress - 0.25) / 0.75));
      const blend = blendRaw * blendRaw * (3 - 2 * blendRaw);
      const targetU = isMerging ? this.sectorCenterU(s.targetSectorIdx) : 0;

      let sqCx = 0;
      let sqCz = 0;
      let emitted = 0;
      for (let k = 0; k < s.count && pawnCount < MAX_INSTANCES; k++) {
        const laneIdx = Math.max(0, Math.min(OVAL_LANE_DR.length - 1, laneStart + k));
        // On feeder_right, `rx = -fz` points inward (toward x=0), so multiply by `armSign` (-1)
        // so laneIdx 0..3 always maps inner->outer identically to `loopLaneLuts[0..3]`.
        const laneOff = FEEDER_LANE_OFFSETS[laneIdx] * armSign;
        let px = this.tmpFeederPose.cx + this.tmpFeederPose.rx * laneOff;
        let pz = this.tmpFeederPose.cz + this.tmpFeederPose.rz * laneOff;
        let py = 0.038 + Math.sin(this.walkClock * 2.4 + s.id * 0.7 + k * 0.4) * 0.012;
        let yaw = feederYaw;

        if (isMerging && blend > 0.001) {
          const laneLen = this.track.loopLaneLens[laneIdx] || this.track.loopCurveLen;
          const staggerU = LOOP_LANE_STAGGER_S[laneIdx] / laneLen;
          const destU = (targetU + staggerU + 1) % 1;
          this.sampleLut(this.loopLaneLuts[laneIdx], destU, true, this.tmpDestSample);
          const destYaw = Math.atan2(this.tmpDestSample.tx, this.tmpDestSample.tz);
          px = px + (this.tmpDestSample.x - px) * blend;
          pz = pz + (this.tmpDestSample.z - pz) * blend;
          py = 0.044 + Math.abs(Math.sin(this.walkClock * 8.0 + s.id * 0.72 + k * 0.48)) * 0.052;
          // Shortest-angle yaw lerp from funnel direction into clockwise loop tangent
          let dYaw = destYaw - feederYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          yaw = feederYaw + dYaw * blend;
        }

        sqCx += px;
        sqCz += pz;
        emitted += 1;

        this.pawnX[pawnCount] = px;
        this.pawnY[pawnCount] = py;
        this.pawnZ[pawnCount] = pz;
        this.pawnYaw[pawnCount] = yaw;
        this.pawnScale[pawnCount] = FIGURINE_SCALE;
        this.pawnColorHex[pawnCount] = colorHex;
        this.pawnKind[pawnCount] = kind;
        this.pawnMode[pawnCount] = isMerging ? PAWN_MODE_MERGING : PAWN_MODE_FEEDER;
        pawnCount += 1;
      }
      if (emitted > 0) {
        this.recordSquadPos(s, sqCx / emitted, sqCz / emitted, trackTelemetry);
      }
    }

    this.lastPawnCount = pawnCount;

    // Direct Float32Array matrix + cached linear-RGB writes (4x faster than Object3D.updateMatrix() +
    // Color.setHex() per pawn — keeps 350+ densely packed pawns buttery smooth with zero GC stutter!).
    const stdMatArr = this.instancedMesh.instanceMatrix.array as Float32Array;
    const stdColArr = this.instancedMesh.instanceColor?.array as Float32Array | undefined;
    const suitMatArr = this.suitInstancedMesh.instanceMatrix.array as Float32Array;
    const medicMatArr = this.medicInstancedMesh.instanceMatrix.array as Float32Array;

    let stdCount = 0;
    let suitCount = 0;
    let medicCount = 0;
    for (let i = 0; i < pawnCount; i++) {
      const px = this.pawnX[i];
      const py = this.pawnY[i];
      const pz = this.pawnZ[i];
      const yaw = this.pawnYaw[i];
      const sc = this.pawnScale[i];
      const cs = Math.cos(yaw) * sc;
      const ss = Math.sin(yaw) * sc;
      const kind = this.pawnKind[i];

      if (kind === PAWN_KIND_VIP && suitCount < MAX_SUIT_INSTANCES) {
        const o = suitCount * 16;
        suitMatArr[o] = cs;  suitMatArr[o + 1] = 0;  suitMatArr[o + 2] = -ss; suitMatArr[o + 3] = 0;
        suitMatArr[o + 4] = 0;  suitMatArr[o + 5] = sc; suitMatArr[o + 6] = 0;   suitMatArr[o + 7] = 0;
        suitMatArr[o + 8] = ss; suitMatArr[o + 9] = 0;  suitMatArr[o + 10] = cs; suitMatArr[o + 11] = 0;
        suitMatArr[o + 12] = px; suitMatArr[o + 13] = py; suitMatArr[o + 14] = pz; suitMatArr[o + 15] = 1;
        suitCount += 1;
      } else if (kind === PAWN_KIND_MEDIC && medicCount < MAX_MEDIC_INSTANCES) {
        const o = medicCount * 16;
        medicMatArr[o] = cs;  medicMatArr[o + 1] = 0;  medicMatArr[o + 2] = -ss; medicMatArr[o + 3] = 0;
        medicMatArr[o + 4] = 0;  medicMatArr[o + 5] = sc; medicMatArr[o + 6] = 0;   medicMatArr[o + 7] = 0;
        medicMatArr[o + 8] = ss; medicMatArr[o + 9] = 0;  medicMatArr[o + 10] = cs; medicMatArr[o + 11] = 0;
        medicMatArr[o + 12] = px; medicMatArr[o + 13] = py; medicMatArr[o + 14] = pz; medicMatArr[o + 15] = 1;
        medicCount += 1;
      } else if (stdCount < MAX_INSTANCES) {
        const o = stdCount * 16;
        stdMatArr[o] = cs;  stdMatArr[o + 1] = 0;  stdMatArr[o + 2] = -ss; stdMatArr[o + 3] = 0;
        stdMatArr[o + 4] = 0;  stdMatArr[o + 5] = sc; stdMatArr[o + 6] = 0;   stdMatArr[o + 7] = 0;
        stdMatArr[o + 8] = ss; stdMatArr[o + 9] = 0;  stdMatArr[o + 10] = cs; stdMatArr[o + 11] = 0;
        stdMatArr[o + 12] = px; stdMatArr[o + 13] = py; stdMatArr[o + 14] = pz; stdMatArr[o + 15] = 1;
        if (stdColArr) {
          const hex = this.pawnColorHex[i];
          let rgb = this.colorRgbCache.get(hex);
          if (!rgb) {
            this.tmpColor.setHex(hex);
            rgb = [this.tmpColor.r, this.tmpColor.g, this.tmpColor.b];
            this.colorRgbCache.set(hex, rgb);
          }
          const co = stdCount * 3;
          stdColArr[co] = rgb[0];
          stdColArr[co + 1] = rgb[1];
          stdColArr[co + 2] = rgb[2];
        }
        stdCount += 1;
      }
    }

    this.instancedMesh.count = stdCount;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
    this.suitInstancedMesh.count = suitCount;
    this.suitInstancedMesh.instanceMatrix.needsUpdate = true;
    this.medicInstancedMesh.count = medicCount;
    this.medicInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private recordSquadPos(s: VisualSquad, x: number, z: number, trackTelemetry: boolean): void {
    if (trackTelemetry && s.hasLastPos) {
      const jump = Math.hypot(x - s.lastWorldPos.x, z - s.lastWorldPos.z);
      if (jump > this.maxStepJump) {
        this.maxStepJump = jump;
      }
    }
    s.lastWorldPos.set(x, 0, z);
    s.hasLastPos = true;
  }

  private packPureColorRows(colors: ColorId[]): Array<{ color: ColorId; count: number }> {
    const rows: Array<{ color: ColorId; count: number }> = [];
    let i = 0;
    while (i < colors.length) {
      const color = colors[i];
      let count = 0;
      while (i < colors.length && colors[i] === color && count < 4) {
        count += 1;
        i += 1;
      }
      rows.push({ color, count });
    }
    return rows;
  }

  dispose(): void {
    this.instancedMesh.dispose();
    this.suitInstancedMesh.dispose();
    this.medicInstancedMesh.dispose();
  }
}
