export interface BayAnimSnapshot {
  vehicleId: string;
  visualBayIndex: number | undefined;
  isIncomingBay: boolean;
  isDepartingBay: boolean;
  seq: number;
  committedToBay: boolean;
  waitingAtApron: boolean;
  /** True once a departing vehicle has physically driven completely clear of its bay pad */
  clearedBay: boolean;
}

export interface BayOccupancyInputs {
  unlockedBayCount: number;
  boulderBays?: ReadonlySet<number>;
  stagingBays: ReadonlyArray<{ vehicleId: string; apronIndex: number }>;
  staticBays: ReadonlyMap<number, string>;
  activeDriving: ReadonlyArray<BayAnimSnapshot>;
}

/**
 * Returns the set of visual bay indices currently claimed or physically occupied by
 * ANY vehicle (incoming, staging/boarding, statically parked, or still pulling out),
 * plus any boulder-locked bay indices.
 */
export function collectOccupiedVisualBays(
  inputs: BayOccupancyInputs,
  excludeVehicleId?: string,
): Set<number> {
  const occupied = new Set<number>();

  if (inputs.boulderBays) {
    for (const idx of inputs.boulderBays) {
      occupied.add(idx);
    }
  }

  for (const s of inputs.stagingBays) {
    if (s.vehicleId !== excludeVehicleId) {
      occupied.add(s.apronIndex);
    }
  }

  for (const [bayIdx, vid] of inputs.staticBays.entries()) {
    if (vid !== excludeVehicleId) {
      occupied.add(bayIdx);
    }
  }

  for (const a of inputs.activeDriving) {
    if (a.visualBayIndex === undefined || a.vehicleId === excludeVehicleId) continue;
    if (a.isDepartingBay && a.clearedBay) continue;
    if (a.isIncomingBay || a.isDepartingBay) {
      occupied.add(a.visualBayIndex);
    }
  }

  return occupied;
}

/**
 * Number of currently unlocked visual bays that have ZERO incoming, staging, static, or departing cars.
 */
export function countFreeVisualBays(inputs: BayOccupancyInputs): number {
  const occupied = collectOccupiedVisualBays(inputs);
  let free = 0;
  for (let i = 0; i < inputs.unlockedBayCount; i++) {
    if (!occupied.has(i)) free += 1;
  }
  return free;
}

/**
 * Allocates a visual bay slot among [0 .. unlockedBayCount - 1].
 * Always prefers `preferred` if visually free, otherwise picks the first visually free
 * unlocked bay (even for non-departing cars — tracked persistently via `visualBayByVehicleId`),
 * and only falls back to `preferred` if every unlocked bay is already occupied (in which case
 * the incoming car will hold safely OFF the apron in strict FIFO order until the bay clears).
 */
export function allocateVisualBay(
  preferred: number,
  inputs: BayOccupancyInputs,
  excludeVehicleId?: string,
): number {
  const occupied = collectOccupiedVisualBays(inputs, excludeVehicleId);
  if (preferred >= 0 && preferred < inputs.unlockedBayCount && !occupied.has(preferred)) {
    return preferred;
  }
  for (let i = 0; i < inputs.unlockedBayCount; i++) {
    if (!occupied.has(i)) return i;
  }
  return Math.max(0, Math.min(inputs.unlockedBayCount - 1, preferred));
}

/**
 * Strict FIFO bay-entry gate: returns true ONLY when `requester` is allowed to cross
 * the off-apron hold line and pull into `bayIndex`.
 * Guarantees at most ONE vehicle can ever enter or occupy `bayIndex` on any frame.
 */
export function canEnterVisualBay(
  bayIndex: number,
  requester: { vehicleId: string; seq: number },
  inputs: BayOccupancyInputs,
): boolean {
  if (inputs.boulderBays?.has(bayIndex)) {
    return false;
  }

  for (const s of inputs.stagingBays) {
    if (s.apronIndex === bayIndex && s.vehicleId !== requester.vehicleId) {
      return false;
    }
  }

  const staticOwner = inputs.staticBays.get(bayIndex);
  if (staticOwner && staticOwner !== requester.vehicleId) {
    return false;
  }

  for (const a of inputs.activeDriving) {
    if (a.visualBayIndex !== bayIndex || a.vehicleId === requester.vehicleId) continue;
    if (a.isDepartingBay && !a.clearedBay) {
      return false;
    }
    if (a.isIncomingBay) {
      if (a.committedToBay) return false;
      if (a.seq < requester.seq) return false;
    }
  }

  return true;
}

/**
 * Counts how many earlier-FIFO incoming cars are ahead of `requester` waiting for `bayIndex`
 * so queued cars never overlap each other at the hold point.
 */
export function getBayQueuePosition(
  bayIndex: number,
  requester: { vehicleId: string; seq: number },
  activeDriving: ReadonlyArray<BayAnimSnapshot>,
): number {
  let ahead = 0;
  for (const a of activeDriving) {
    if (
      a.isIncomingBay &&
      a.visualBayIndex === bayIndex &&
      a.vehicleId !== requester.vehicleId &&
      !a.committedToBay &&
      a.seq < requester.seq
    ) {
      ahead += 1;
    }
  }
  return ahead;
}

/**
 * Inverse of cubic ease-in-out (`t < 0.5 ? 4t^3 : 1 - (-2t+2)^3 / 2`) so a linear
 * polyline distance fraction `targetEased` maps accurately back to raw animation `t`.
 */
export function inverseEaseInOutCubic(eased: number): number {
  const y = Math.max(0, Math.min(1, eased));
  if (y <= 0.5) {
    return Math.cbrt(y / 4);
  }
  return 1 - Math.cbrt((1 - y) / 4);
}

/**
 * Computes the safe off-apron hold distance fraction along an incoming path of length `totalLen`.
 * Because the final apron entry segment is ~0.94u (z=-1.68 -> BAY_Z=-2.62) and the white divider
 * sits at z=-1.15, holding at `totalLen - (2.15 + queuePos * 1.15)` keeps waiting vehicles
 * completely OUTSIDE the apron and spaced cleanly apart.
 */
export function computeHoldEasedFraction(totalPathLen: number, queuePos: number): number {
  if (totalPathLen <= 0.001) return 0;
  const backoff = 2.15 + Math.max(0, queuePos) * 1.15;
  const dist = Math.max(0.05, totalPathLen - backoff);
  return Math.max(0.02, Math.min(0.72, dist / totalPathLen));
}

export interface SpatialBayVehicle {
  id: string;
  x: number;
  z: number;
  state: 'static' | 'staging' | 'incoming' | 'departing';
  bayIndex: number;
}

export interface SpatialBayAuditResult {
  vehiclesPerBay: number[];
  maxVehiclesInAnyBay: number;
  apronOverlapCount: number;
  minApronVehicleDist: number;
  apronVehicles: SpatialBayVehicle[];
}

/**
 * Audits actual 3D world coordinates of all active apron/bay vehicles to detect
 * any physical bay double-occupancy or apron overlap.
 */
export function auditSpatialBayOccupancy(
  vehicles: ReadonlyArray<SpatialBayVehicle>,
  bayXPositions: ReadonlyArray<number>,
  bayZ = -2.62,
): SpatialBayAuditResult {
  const vehiclesPerBay = bayXPositions.map(() => 0);
  const apronVehicles: SpatialBayVehicle[] = [];

  for (const v of vehicles) {
    if (v.z < -1.35) {
      apronVehicles.push(v);
    }
    // Check if vehicle center sits inside any bay rectangle (|x - bx| < 0.48 && |z - bayZ| < 0.68)
    for (let i = 0; i < bayXPositions.length; i++) {
      if (Math.abs(v.x - bayXPositions[i]) < 0.48 && Math.abs(v.z - bayZ) < 0.68) {
        vehiclesPerBay[i] += 1;
      }
    }
  }

  let minApronVehicleDist = 99;
  let apronOverlapCount = 0;
  for (let i = 0; i < apronVehicles.length; i++) {
    for (let j = i + 1; j < apronVehicles.length; j++) {
      const d = Math.hypot(
        apronVehicles[i].x - apronVehicles[j].x,
        apronVehicles[i].z - apronVehicles[j].z,
      );
      if (d < minApronVehicleDist) minApronVehicleDist = d;
      // Adjacent bays are 0.98u apart; anything closer than 0.62u on the apron is physically overlapping!
      if (d < 0.62) {
        apronOverlapCount += 1;
      }
    }
  }

  return {
    vehiclesPerBay,
    maxVehiclesInAnyBay: Math.max(0, ...vehiclesPerBay),
    apronOverlapCount,
    minApronVehicleDist: apronVehicles.length >= 2 ? Number(minApronVehicleDist.toFixed(3)) : 99,
    apronVehicles,
  };
}
