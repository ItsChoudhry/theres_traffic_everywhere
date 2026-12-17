import { describe, expect, it } from 'vitest';
import {
  allocateVisualBay,
  auditSpatialBayOccupancy,
  canEnterVisualBay,
  computeHoldEasedFraction,
  countFreeVisualBays,
  getBayQueuePosition,
  inverseEaseInOutCubic,
  type BayAnimSnapshot,
  type BayOccupancyInputs,
} from './BayTrafficGuard';

const BAY_X = [-2.94, -1.96, -0.98, 0.0, 0.98, 1.96, 2.94];

function makeInputs(partial: Partial<BayOccupancyInputs> = {}): BayOccupancyInputs {
  return {
    unlockedBayCount: 3,
    stagingBays: [],
    staticBays: new Map(),
    activeDriving: [],
    ...partial,
  };
}

describe('BayTrafficGuard — rapid-tap single-car-per-bay invariants', () => {
  it('allocates distinct unlocked bays across rapid sequential taps even when Rust reuses bay 0', () => {
    const active: BayAnimSnapshot[] = [];

    // Tap 1: Rust assigns bay 0 (instant depart in Rust)
    const b1 = allocateVisualBay(0, makeInputs({ activeDriving: active }));
    expect(b1).toBe(0);
    active.push({
      vehicleId: 'v1',
      visualBayIndex: b1,
      isIncomingBay: true,
      isDepartingBay: false,
      seq: 1,
      committedToBay: false,
      waitingAtApron: false,
      clearedBay: false,
    });

    // Tap 2: Rust again assigns bay 0 -> visual guard must steer to bay 1
    const b2 = allocateVisualBay(0, makeInputs({ activeDriving: active }));
    expect(b2).toBe(1);
    active.push({
      vehicleId: 'v2',
      visualBayIndex: b2,
      isIncomingBay: true,
      isDepartingBay: false,
      seq: 2,
      committedToBay: false,
      waitingAtApron: false,
      clearedBay: false,
    });

    // Tap 3: Rust again assigns bay 0 (even non-departing!) -> visual guard must steer to bay 2
    const b3 = allocateVisualBay(0, makeInputs({ activeDriving: active }));
    expect(b3).toBe(2);
    active.push({
      vehicleId: 'v3',
      visualBayIndex: b3,
      isIncomingBay: true,
      isDepartingBay: false,
      seq: 3,
      committedToBay: false,
      waitingAtApron: false,
      clearedBay: false,
    });

    // All 3 unlocked bays are now visually claimed -> zero free visual bays for a 4th rapid tap!
    expect(countFreeVisualBays(makeInputs({ activeDriving: active }))).toBe(0);

    // Unlocking bay #4 immediately frees 1 visual bay
    expect(countFreeVisualBays(makeInputs({ unlockedBayCount: 4, activeDriving: active }))).toBe(1);
  });

  it('blocks entry into a bay occupied by a statically parked vehicle in bayVehiclesGroup', () => {
    const inputs = makeInputs({
      staticBays: new Map([[0, 'v_static']]),
    });

    expect(canEnterVisualBay(0, { vehicleId: 'v_incoming', seq: 2 }, inputs)).toBe(false);
    expect(canEnterVisualBay(1, { vehicleId: 'v_incoming', seq: 2 }, inputs)).toBe(true);
    expect(countFreeVisualBays(inputs)).toBe(2);
  });

  it('blocks entry while a departing car has not physically cleared the bay, then allows once cleared', () => {
    const departing: BayAnimSnapshot = {
      vehicleId: 'v1-depart',
      visualBayIndex: 0,
      isIncomingBay: false,
      isDepartingBay: true,
      seq: 1,
      committedToBay: true,
      waitingAtApron: false,
      clearedBay: false,
    };

    expect(
      canEnterVisualBay(0, { vehicleId: 'v2', seq: 2 }, makeInputs({ activeDriving: [departing] })),
    ).toBe(false);

    departing.clearedBay = true;
    expect(
      canEnterVisualBay(0, { vehicleId: 'v2', seq: 2 }, makeInputs({ activeDriving: [departing] })),
    ).toBe(true);
  });

  it('enforces strict FIFO release so two queued cars NEVER enter the same bay on the same frame', () => {
    const c1: BayAnimSnapshot = {
      vehicleId: 'v1',
      visualBayIndex: 0,
      isIncomingBay: true,
      isDepartingBay: false,
      seq: 10,
      committedToBay: false,
      waitingAtApron: true,
      clearedBay: false,
    };
    const c2: BayAnimSnapshot = {
      vehicleId: 'v2',
      visualBayIndex: 0,
      isIncomingBay: true,
      isDepartingBay: false,
      seq: 11,
      committedToBay: false,
      waitingAtApron: true,
      clearedBay: false,
    };

    const inputs = makeInputs({ activeDriving: [c1, c2] });

    // Only c1 (earlier seq) can enter; c2 MUST wait even if checked first!
    expect(canEnterVisualBay(0, c2, inputs)).toBe(false);
    expect(canEnterVisualBay(0, c1, inputs)).toBe(true);
    expect(getBayQueuePosition(0, c1, [c1, c2])).toBe(0);
    expect(getBayQueuePosition(0, c2, [c1, c2])).toBe(1);

    // Once c1 commits, c2 still cannot enter
    c1.committedToBay = true;
    c1.waitingAtApron = false;
    expect(canEnterVisualBay(0, c2, inputs)).toBe(false);
  });

  it('inverts cubic ease-in-out accurately so hold position stays strictly OUTSIDE the apron', () => {
    const eased0 = computeHoldEasedFraction(10.0, 0);
    const eased1 = computeHoldEasedFraction(10.0, 1);
    expect(eased0).toBeLessThanOrEqual(0.72);
    expect(eased1).toBeLessThan(eased0);

    for (const target of [0.1, 0.35, 0.5, 0.68, 0.72]) {
      const t = inverseEaseInOutCubic(target);
      const forward = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      expect(forward).toBeCloseTo(target, 5);
    }
  });

  it('flags spatial double-occupancy and apron overlap accurately', () => {
    const clean = auditSpatialBayOccupancy(
      [
        { id: 'v1', x: BAY_X[0], z: -2.62, state: 'staging', bayIndex: 0 },
        { id: 'v2', x: BAY_X[1], z: -2.62, state: 'static', bayIndex: 1 },
        { id: 'v3', x: BAY_X[0], z: -0.5, state: 'incoming', bayIndex: 0 },
      ],
      BAY_X,
    );
    expect(clean.maxVehiclesInAnyBay).toBe(1);
    expect(clean.apronOverlapCount).toBe(0);

    const stacked = auditSpatialBayOccupancy(
      [
        { id: 'v1', x: BAY_X[0], z: -2.62, state: 'staging', bayIndex: 0 },
        { id: 'v2', x: BAY_X[0] + 0.05, z: -2.4, state: 'incoming', bayIndex: 0 },
      ],
      BAY_X,
    );
    expect(stacked.maxVehiclesInAnyBay).toBe(2);
    expect(stacked.apronOverlapCount).toBe(1);
  });

  it('never allocates or allows entry into a boulder-locked bay until shattered', () => {
    const inputs = makeInputs({
      unlockedBayCount: 3,
      boulderBays: new Set([2]),
    });
    expect(countFreeVisualBays(inputs)).toBe(2);
    expect(allocateVisualBay(2, inputs)).toBe(0);
    expect(canEnterVisualBay(2, { vehicleId: 'v1', seq: 1 }, inputs)).toBe(false);
    expect(canEnterVisualBay(0, { vehicleId: 'v1', seq: 1 }, inputs)).toBe(true);
  });
});
