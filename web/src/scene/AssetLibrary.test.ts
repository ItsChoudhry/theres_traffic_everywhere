import { describe, expect, it } from 'vitest';
import type { VehicleKind } from '../engine/types';
import { getLotScaleSpec, VEHICLE_NATIVE_SPECS } from './AssetLibrary';
import { angleDegToYaw, vehicleForwardXZ, worldOffsetToLocalXZ } from './palette3d';

// Must stay strictly in sync with `Obb2D::from_pose` in `crates/bus-engine/src/obb.rs`
const RUST_OBB_HALF_EXTENTS: Record<VehicleKind, { hw: number; hl: number }> = {
  car: { hw: 0.40, hl: 0.82 },
  van: { hw: 0.41, hl: 1.12 },
  bus: { hw: 0.42, hl: 1.38 },
  coach: { hw: 0.43, hl: 1.84 },
  limo: { hw: 0.42, hl: 1.88 },
  ambulance: { hw: 0.40, hl: 0.84 },
  bulldozer: { hw: 0.40, hl: 0.82 },
  fireTruck: { hw: 0.42, hl: 1.38 },
};

describe('getLotScaleSpec vs Rust OBB collision bounds', () => {
  it('keeps every rendered vehicle strictly inside its Rust collision OBB', () => {
    for (const kind of Object.keys(RUST_OBB_HALF_EXTENTS) as VehicleKind[]) {
      const native = VEHICLE_NATIVE_SPECS[kind];
      const scale = getLotScaleSpec(kind, 1.0);
      const visW = native.nativeW * scale.scaleX;
      const visL = native.nativeL * scale.scaleZ;
      const colW = RUST_OBB_HALF_EXTENTS[kind].hw * 2;
      const colL = RUST_OBB_HALF_EXTENTS[kind].hl * 2;

      expect(visW, `${kind} visual width ${visW} must be strictly < collision width ${colW}`).toBeLessThan(colW - 0.02);
      expect(visL, `${kind} visual length ${visL} must be strictly < collision length ${colL}`).toBeLessThan(colL - 0.04);
    }
  });
});

describe('worldOffsetToLocalXZ diagonal picking math', () => {
  it('maps a point along any vehicle or pin forward nose strictly to local (0, -dist)', () => {
    for (const angleDeg of [0, 30, 45, 90, 135, 180, 225, 270, 315]) {
      const yaw = angleDegToYaw(angleDeg);
      const fwd = vehicleForwardXZ('E', { angleDeg });
      const { localX, localZ } = worldOffsetToLocalXZ(fwd.dx * 1.5, fwd.dz * 1.5, yaw);
      expect(localX).toBeCloseTo(0, 6);
      expect(localZ).toBeCloseTo(-1.5, 6);
    }
  });
});
