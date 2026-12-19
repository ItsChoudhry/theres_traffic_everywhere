export type ColorId =
  | 'red'
  | 'blue'
  | 'cyan'
  | 'yellow'
  | 'green'
  | 'purple'
  | 'orange'
  | 'pink'
  | 'teal'
  | 'brown'
  | 'navy'
  | 'lavender'
  | 'vip'
  | 'medic';

export type Direction = 'N' | 'E' | 'S' | 'W';

export type VehicleKind =
  | 'car'
  | 'van'
  | 'bus'
  | 'coach'
  | 'limo'
  | 'ambulance'
  | 'bulldozer'
  | 'fireTruck';

export type TrackShape =
  | 'oval'
  | 'capsule'
  | 'heart'
  | 'arch'
  | 'kidney'
  | 'clover'
  | 'diamond'
  | 'bowtie'
  | 'crown'
  | 'wave';

export type BiomeTheme = 'city' | 'meadow' | 'sunset';

export type RegionTheme =
  | 'east_asia'
  | 'south_asia'
  | 'middle_east'
  | 'africa'
  | 'latin_america'
  | 'america';

export type FeederArm = 'left' | 'right';

export interface FeederGateDefinition {
  arm: FeederArm;
  unlockAfterBoarded: number;
}

export interface FeederGateState {
  arm: FeederArm;
  unlockAfterBoarded: number;
  unlocked: boolean;
}

export type Difficulty = 'intro' | 'easy' | 'medium' | 'hard' | 'expert';

export interface GridPoint {
  x: number;
  y: number;
}

export interface GridSize {
  width: number;
  height: number;
}

export interface FreeformPose {
  xMilli: number;
  yMilli: number;
  angleDeg: number;
}

export interface VehicleDefinition {
  id: string;
  kind: VehicleKind;
  color: ColorId;
  x: number;
  y: number;
  direction: Direction;
  pose?: FreeformPose;
  mystery?: boolean;
  chainGroup?: string;
  ambulanceCountdown?: number;
  frozenDepartures?: number;
  bidirectional?: boolean;
  fogged?: boolean;
}

export interface GarageVehicleSpec {
  id: string;
  kind: VehicleKind;
  color: ColorId;
  mystery?: boolean;
}

export interface GarageDefinition {
  id: string;
  x: number;
  y: number;
  exitDirection: Direction;
  pose?: FreeformPose;
  queue: GarageVehicleSpec[];
  wideGroup?: string;
}

export interface PullPinState {
  id: string;
  pose: FreeformPose;
  lengthMilli: number;
}

export type PullPinDefinition = PullPinState;

export interface LiftPlatformState {
  id: string;
  xMilli: number;
  yMilli: number;
  widthMilli: number;
  heightMilli: number;
  topVehicleIds: string[];
  hiddenVehicles: VehicleDefinition[];
}

export interface ClampBlockerState {
  id: string;
  targetVehicleIds: string[];
  anchorVehicleIds?: string[];
  remainingDepartures: number;
}

export interface BlockedBayDefinition {
  bayIndex: number;
  clearsAfterDepartures: number;
}

export interface PassengerRun {
  color: ColorId;
  count: number;
}

export interface BoosterBudget {
  extraBay: number;
  sortQueue: number;
  airLift: number;
  shuffle?: number;
}

export interface LevelDefinition {
  schemaVersion: number;
  id: string;
  order: number;
  title: string;
  difficulty: Difficulty;
  grid: GridSize;
  bayCount: number;
  maxExtraBays: number;
  trackShape?: TrackShape;
  biomeTheme?: BiomeTheme;
  regionTheme?: RegionTheme;
  loopCapacity?: number;
  blockedBays?: BlockedBayDefinition[];
  feederGates?: FeederGateDefinition[];
  gatedPassengerRuns?: PassengerRun[];
  walls: GridPoint[];
  vehicles: VehicleDefinition[];
  garages: GarageDefinition[];
  pullPins?: PullPinState[];
  liftPlatforms?: LiftPlatformState[];
  clamps?: ClampBlockerState[];
  passengerRuns: PassengerRun[];
  boosters: BoosterBudget;
  parMoves?: number;
}

export interface VehicleState {
  id: string;
  kind: VehicleKind;
  color: ColorId;
  length: number;
  capacity: number;
  x: number;
  y: number;
  direction: Direction;
  pose?: FreeformPose;
  mystery: boolean;
  revealed: boolean;
  chainGroup?: string;
  ambulanceCountdown?: number;
  frozenDepartures?: number;
  bidirectional?: boolean;
  fogged?: boolean;
}

export interface ParkedVehicle {
  id: string;
  kind: VehicleKind;
  color: ColorId;
  capacity: number;
  boarded: number;
}

export type BaySlot =
  | { kind: 'empty' }
  | { kind: 'occupied'; vehicle: ParkedVehicle }
  | { kind: 'boulder'; remainingDepartures: number };

export interface GarageState {
  id: string;
  x: number;
  y: number;
  exitDirection: Direction;
  pose?: FreeformPose;
  queue: GarageVehicleSpec[];
  wideGroup?: string;
  pendingClearVehicleId?: string;
}

export type GameStatus = 'playing' | 'won' | 'lost';

export type LossReason = 'bays_full' | 'grid_deadlock' | 'ambulance_expired';

export interface GameState {
  levelId: string;
  regionTheme?: RegionTheme;
  grid: GridSize;
  walls: GridPoint[];
  vehicles: VehicleState[];
  garages: GarageState[];
  pullPins?: PullPinState[];
  liftPlatforms?: LiftPlatformState[];
  clamps?: ClampBlockerState[];
  vipBay: ParkedVehicle | null;
  bays: BaySlot[];
  maxExtraBays: number;
  extraBaysUnlocked: number;
  loopCapacity: number;
  activeLoop: ColorId[];
  feederQueue: ColorId[];
  feederGates?: FeederGateState[];
  gatedPassengers?: ColorId[];
  totalPassengers: number;
  boardedPassengers: number;
  boostersRemaining: BoosterBudget;
  boostersUsedCount: number;
  moveCount: number;
  status: GameStatus;
  lossReason: LossReason | null;
}

export type GameAction =
  | { type: 'DISPATCH_VEHICLE'; vehicleId: string }
  | { type: 'USE_EXTRA_BAY' }
  | { type: 'USE_SORT_QUEUE' }
  | { type: 'USE_AIR_LIFT'; vehicleId: string }
  | { type: 'USE_VIP_LIFT'; vehicleId: string }
  | { type: 'USE_SHUFFLE'; seed: number }
  | { type: 'PULL_PIN'; pinId: string };

export type BlockReason = 'obstacle' | 'insufficient_bays' | 'frozen' | 'clamped';

export type SimulationEvent =
  | {
      type: 'VEHICLE_BLOCKED';
      vehicleId: string;
      blockedByCell?: GridPoint;
      blockedByVehicleId?: string;
      clearDistanceMilli?: number;
      reason: BlockReason;
    }
  | {
      type: 'VEHICLE_DISPATCHED';
      vehicleId: string;
      bayIndex?: number;
      toVip: boolean;
      viaAirLift: boolean;
    }
  | { type: 'VEHICLES_ROTATED'; vehicleIds: string[] }
  | { type: 'MYSTERY_REVEALED'; vehicleId: string; color: ColorId }
  | { type: 'GARAGE_SPAWNED'; garageId: string; vehicle: VehicleState }
  | { type: 'GARAGE_CLEARED'; garageId: string }
  | {
      type: 'PASSENGER_BOARDED';
      color: ColorId;
      bayIndex?: number;
      fromVip: boolean;
      vehicleId: string;
      boarded: number;
      capacity: number;
    }
  | { type: 'PASSENGER_ENTERED_LOOP'; color: ColorId }
  | { type: 'VEHICLE_DEPARTED'; bayIndex?: number; fromVip: boolean; vehicleId: string }
  | { type: 'BOULDER_CRACKED'; bayIndex: number; remainingDepartures: number }
  | { type: 'BOULDER_SHATTERED'; bayIndex: number }
  | { type: 'VEHICLE_THAWED'; vehicleId: string; remainingDepartures: number }
  | { type: 'AMBULANCE_TICKED'; vehicleId: string; remainingTurns: number }
  | { type: 'FEEDER_GATE_OPENED'; arm: FeederArm }
  | { type: 'EXTRA_BAY_UNLOCKED'; newBayCount: number }
  | { type: 'QUEUE_SORTED'; movedCount: number }
  | { type: 'LOT_SHUFFLED'; swappedCount: number }
  | { type: 'PIN_PULLED'; pinId: string }
  | { type: 'PIN_BLOCKED'; pinId: string }
  | { type: 'LIFT_TRIGGERED'; liftId: string; vehicles: VehicleState[] }
  | { type: 'CLAMP_CRACKED'; clampId: string; remainingDepartures: number }
  | { type: 'CLAMP_RELEASED'; clampId: string }
  | { type: 'FOG_CLEARED'; vehicleId: string }
  | { type: 'UTILITY_DISPATCHED'; vehicleId: string; kind: VehicleKind; affectedCount: number }
  | { type: 'LEVEL_WON'; moveCount: number; pureClear: boolean }
  | { type: 'LEVEL_LOST'; reason: LossReason };

export interface MoveResult {
  state: GameState;
  events: SimulationEvent[];
  changed: boolean;
}

export interface ValidationReport {
  valid: boolean;
  errors: string[];
}

export interface SolveResult {
  solvable: boolean;
  moves: string[];
  exploredStates: number;
  peakOccupiedBays: number;
}

/**
 * Abstract engine contract consumed by the React UI.
 * Backed by the compiled Rust/WASM `crates/bus-engine` module in production.
 */
export interface PuzzleEngine {
  initLevel(level: LevelDefinition): GameState;
  applyAction(state: GameState, action: GameAction): MoveResult;
  getUnblockedVehicles(state: GameState): string[];
  getPullablePinIds?(state: GameState): string[];
  validateLevel(level: LevelDefinition): ValidationReport;
  solveLevel(level: LevelDefinition, maxStates?: number): SolveResult;
  solveFromState(state: GameState, maxStates?: number): SolveResult;
}
