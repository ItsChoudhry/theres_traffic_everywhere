import * as THREE from 'three';
import type { ColorId, VehicleKind } from '../engine/types';
import { assetLibrary, VEHICLE_NATIVE_SPECS } from './AssetLibrary';
import {
  CANDY_PALETTE,
  getContactShadowTexture,
  getMysteryBadgeTexture,
  getRoofArrowTexture,
} from './palette3d';

export interface ArchetypePartsLike {
  bodyGeo: THREE.BufferGeometry | null;
  glassGeo: THREE.BufferGeometry | null;
  trimGeo: THREE.BufferGeometry | null;
  bodyInstancedMat: THREE.Material;
  glassMat: THREE.Material;
  trimMat: THREE.Material | null;
}

export type InstancedVehicleKind = 'car' | 'van' | 'bus' | 'coach';

export interface LotInstancedVehicleInput {
  id: string;
  kind: VehicleKind;
  color: ColorId;
  mysteryHidden?: boolean;
  pos: THREE.Vector3;
  yaw: number;
  scale: THREE.Vector3;
}

export interface LotInstancedTransform {
  id: string;
  kind: InstancedVehicleKind;
  color: ColorId;
  mysteryHidden: boolean;
  pos: THREE.Vector3;
  yaw: number;
  scale: THREE.Vector3;
}

interface InstancedSlot extends LotInstancedTransform {
  kindIdx: number;
  sharedIdx: number;
  mysteryIdx: number;
  hidden: boolean;
}

interface KindPool {
  kind: InstancedVehicleKind;
  capacity: number;
  body: THREE.InstancedMesh;
  glass: THREE.InstancedMesh | null;
  trim: THREE.InstancedMesh | null;
  count: number;
}

const INSTANCED_KINDS: ReadonlySet<VehicleKind> = new Set<VehicleKind>(['car', 'van', 'bus', 'coach']);
const INITIAL_KIND_CAPACITY = 128;
const INITIAL_SHARED_CAPACITY = 256;
const MYSTERY_BODY_HEX = 0x2c3648;
const MYSTERY_BADGE_TILT_RAD = THREE.MathUtils.degToRad(50.5);

function getArchetypeParts(kind: VehicleKind): ArchetypePartsLike | null {
  return (
    (
      assetLibrary as unknown as {
        getVehicleArchetypeParts?: (k: VehicleKind) => ArchetypePartsLike | null;
      }
    ).getVehicleArchetypeParts?.(kind) ?? null
  );
}

/**
 * Batches stationary plain lot vehicles (`car`, `van`, `bus`, `coach`) into per-archetype
 * GPU `InstancedMesh` pools (`body`, `glass`, `trim`) plus shared `contactShadow` and
 * `roofArrow` `InstancedMesh` pools, collapsing ~350+ lot draw calls to ~14 draw calls.
 */
export class LotInstancedRenderer {
  readonly group = new THREE.Group();

  private readonly pools = new Map<InstancedVehicleKind, KindPool>();
  private readonly slots = new Map<string, InstancedSlot>();

  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private shadowMesh: THREE.InstancedMesh;
  private readonly arrowGeo: THREE.PlaneGeometry;
  private readonly arrowMat: THREE.MeshBasicMaterial;
  private arrowMesh: THREE.InstancedMesh;
  private readonly mysteryBadgeGeo: THREE.PlaneGeometry;
  private readonly mysteryBadgeMat: THREE.MeshBasicMaterial;
  private mysteryBadgeMesh: THREE.InstancedMesh;
  private sharedCapacity = INITIAL_SHARED_CAPACITY;

  private readonly tmpParent = new THREE.Object3D();
  private readonly tmpChild = new THREE.Object3D();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpVec3 = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group.name = 'lotInstancedGroup';

    this.shadowGeo = new THREE.PlaneGeometry(1, 1);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });
    this.shadowMesh = this.createSharedMesh(
      'lotInstanced_contactShadow',
      this.shadowGeo,
      this.shadowMat,
      1,
      this.sharedCapacity,
    );

    this.arrowGeo = new THREE.PlaneGeometry(1, 1);
    this.arrowGeo.rotateX(-Math.PI / 2);
    this.arrowMat = new THREE.MeshBasicMaterial({
      map: getRoofArrowTexture(false),
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.arrowMesh = this.createSharedMesh(
      'lotInstanced_roofArrow',
      this.arrowGeo,
      this.arrowMat,
      4,
      this.sharedCapacity,
    );

    this.mysteryBadgeGeo = new THREE.PlaneGeometry(1, 1);
    this.mysteryBadgeMat = new THREE.MeshBasicMaterial({
      map: getMysteryBadgeTexture(),
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mysteryBadgeMesh = this.createSharedMesh(
      'lotInstanced_mysteryBadge',
      this.mysteryBadgeGeo,
      this.mysteryBadgeMat,
      23,
      this.sharedCapacity,
    );
  }

  /**
   * Returns true only when `kind` is an instanced plain-lot archetype AND
   * `assetLibrary.getVehicleArchetypeParts(kind)` is available and ready.
   */
  canInstance(kind: VehicleKind): kind is InstancedVehicleKind {
    if (!INSTANCED_KINDS.has(kind)) return false;
    const parts = getArchetypeParts(kind);
    return Boolean(parts && parts.bodyGeo);
  }

  sync(vehicles: LotInstancedVehicleInput[]): void {
    this.slots.clear();
    for (const pool of this.pools.values()) {
      pool.count = 0;
    }

    const kindCounts = new Map<InstancedVehicleKind, number>();
    let totalEligible = 0;
    for (const v of vehicles) {
      if (!this.canInstance(v.kind)) continue;
      kindCounts.set(v.kind, (kindCounts.get(v.kind) ?? 0) + 1);
      totalEligible += 1;
    }

    this.ensureSharedCapacity(totalEligible);

    let sharedIdx = 0;
    let mysteryIdx = 0;
    for (const v of vehicles) {
      if (!this.canInstance(v.kind)) continue;
      const neededKindCap = kindCounts.get(v.kind) ?? 0;
      const pool = this.ensureKindPool(v.kind, neededKindCap);
      if (!pool) continue;

      const kindIdx = pool.count;
      pool.count += 1;
      const isMystery = Boolean(v.mysteryHidden);

      this.tmpParent.position.copy(v.pos);
      this.tmpParent.rotation.set(0, v.yaw, 0);
      this.tmpParent.scale.copy(v.scale);
      this.tmpParent.updateMatrix();

      pool.body.setMatrixAt(kindIdx, this.tmpParent.matrix);
      this.tmpColor.setHex(isMystery ? MYSTERY_BODY_HEX : CANDY_PALETTE[v.color].num);
      pool.body.setColorAt(kindIdx, this.tmpColor);
      pool.glass?.setMatrixAt(kindIdx, this.tmpParent.matrix);
      pool.trim?.setMatrixAt(kindIdx, this.tmpParent.matrix);

      const spec = VEHICLE_NATIVE_SPECS[v.kind];

      this.tmpChild.position.set(0, 0.012, 0);
      this.tmpChild.rotation.set(0, 0, 0);
      this.tmpChild.scale.set(spec.nativeW * 1.24, 1, spec.nativeL * 1.14);
      this.tmpChild.updateMatrix();
      this.tmpMat4.multiplyMatrices(this.tmpParent.matrix, this.tmpChild.matrix);
      this.shadowMesh.setMatrixAt(sharedIdx, this.tmpMat4);

      const arrowZ = isMystery ? spec.arrowZ - spec.arrowL * 0.14 : spec.arrowZ;
      const arrowL = isMystery ? spec.arrowL * 0.78 : spec.arrowL;
      this.tmpChild.position.set(0, spec.arrowY, arrowZ);
      this.tmpChild.rotation.set(0, 0, 0);
      this.tmpChild.scale.set(spec.arrowW, 1, arrowL);
      this.tmpChild.updateMatrix();
      this.tmpMat4.multiplyMatrices(this.tmpParent.matrix, this.tmpChild.matrix);
      this.arrowMesh.setMatrixAt(sharedIdx, this.tmpMat4);

      let assignedMysteryIdx = -1;
      if (isMystery) {
        assignedMysteryIdx = mysteryIdx;
        const badgeLocalZ = Math.min(spec.nativeL * 0.36, spec.arrowZ + spec.arrowL * 0.42);
        this.tmpVec3.set(0, spec.arrowY + 0.15, badgeLocalZ);
        this.tmpVec3.applyMatrix4(this.tmpParent.matrix);
        const badgeScale = 0.56 * Math.min(v.scale.x, v.scale.y);
        this.tmpChild.position.copy(this.tmpVec3);
        this.tmpChild.rotation.set(-MYSTERY_BADGE_TILT_RAD, 0, 0);
        this.tmpChild.scale.set(badgeScale, badgeScale, 1);
        this.tmpChild.updateMatrix();
        this.mysteryBadgeMesh.setMatrixAt(assignedMysteryIdx, this.tmpChild.matrix);
        mysteryIdx += 1;
      }

      this.slots.set(v.id, {
        id: v.id,
        kind: v.kind,
        color: v.color,
        mysteryHidden: isMystery,
        pos: v.pos.clone(),
        yaw: v.yaw,
        scale: v.scale.clone(),
        kindIdx,
        sharedIdx,
        mysteryIdx: assignedMysteryIdx,
        hidden: false,
      });

      sharedIdx += 1;
    }

    for (const pool of this.pools.values()) {
      pool.body.count = pool.count;
      if (pool.glass) pool.glass.count = pool.count;
      if (pool.trim) pool.trim.count = pool.count;
      if (pool.count > 0) {
        pool.body.instanceMatrix.needsUpdate = true;
        if (pool.body.instanceColor) {
          pool.body.instanceColor.needsUpdate = true;
        }
        if (pool.glass) pool.glass.instanceMatrix.needsUpdate = true;
        if (pool.trim) pool.trim.instanceMatrix.needsUpdate = true;
      }
    }

    this.shadowMesh.count = sharedIdx;
    this.arrowMesh.count = sharedIdx;
    if (sharedIdx > 0) {
      this.shadowMesh.instanceMatrix.needsUpdate = true;
      this.arrowMesh.instanceMatrix.needsUpdate = true;
    }

    this.mysteryBadgeMesh.count = mysteryIdx;
    if (mysteryIdx > 0) {
      this.mysteryBadgeMesh.instanceMatrix.needsUpdate = true;
    }
  }

  hideVehicle(id: string): boolean {
    const slot = this.slots.get(id);
    if (!slot || slot.hidden) return false;
    slot.hidden = true;

    const pool = this.pools.get(slot.kind);
    if (pool && slot.kindIdx < pool.count) {
      pool.body.setMatrixAt(slot.kindIdx, this.zeroMatrix);
      pool.body.instanceMatrix.needsUpdate = true;
      if (pool.glass) {
        pool.glass.setMatrixAt(slot.kindIdx, this.zeroMatrix);
        pool.glass.instanceMatrix.needsUpdate = true;
      }
      if (pool.trim) {
        pool.trim.setMatrixAt(slot.kindIdx, this.zeroMatrix);
        pool.trim.instanceMatrix.needsUpdate = true;
      }
    }

    if (slot.sharedIdx < this.shadowMesh.count) {
      this.shadowMesh.setMatrixAt(slot.sharedIdx, this.zeroMatrix);
      this.shadowMesh.instanceMatrix.needsUpdate = true;
      this.arrowMesh.setMatrixAt(slot.sharedIdx, this.zeroMatrix);
      this.arrowMesh.instanceMatrix.needsUpdate = true;
    }

    if (slot.mysteryIdx >= 0 && slot.mysteryIdx < this.mysteryBadgeMesh.count) {
      this.mysteryBadgeMesh.setMatrixAt(slot.mysteryIdx, this.zeroMatrix);
      this.mysteryBadgeMesh.instanceMatrix.needsUpdate = true;
    }

    return true;
  }

  /**
   * Primes per-archetype and mystery/arrow/shadow GPU instanced pools with zero-scale
   * dummy instances so `renderer.compile()` + initial `render()` pre-warm all shaders.
   */
  warmUpForCompile(): void {
    const warmupInputs: LotInstancedVehicleInput[] = [];
    const zeroPos = new THREE.Vector3(0, 0, 0);
    const zeroScale = new THREE.Vector3(0, 0, 0);
    for (const kind of INSTANCED_KINDS) {
      if (!this.canInstance(kind)) continue;
      warmupInputs.push({
        id: `__warmup_${kind}__`,
        kind,
        color: 'red',
        mysteryHidden: kind === 'car',
        pos: zeroPos,
        yaw: 0,
        scale: zeroScale,
      });
    }
    if (warmupInputs.length > 0) {
      this.sync(warmupInputs);
    }
  }

  hasVehicle(id: string): boolean {
    const slot = this.slots.get(id);
    return Boolean(slot && !slot.hidden);
  }

  getVehicleTransform(id: string): LotInstancedTransform | null {
    const slot = this.slots.get(id);
    if (!slot || slot.hidden) return null;
    return slot;
  }

  getDebugEntries(): Array<{ id: string; asset: string; arrowVisible: boolean }> {
    const entries: Array<{ id: string; asset: string; arrowVisible: boolean }> = [];
    for (const slot of this.slots.values()) {
      if (slot.hidden) continue;
      entries.push({
        id: slot.id,
        asset: `models/${slot.kind}.glb`,
        arrowVisible: true,
      });
    }
    return entries;
  }

  invalidateArchetypePools(): void {
    this.slots.clear();
    for (const pool of this.pools.values()) {
      this.disposeKindPool(pool);
    }
    this.pools.clear();
    this.shadowMesh.count = 0;
    this.arrowMesh.count = 0;
    this.mysteryBadgeMesh.count = 0;
  }

  clear(): void {
    this.slots.clear();
    for (const pool of this.pools.values()) {
      pool.count = 0;
      pool.body.count = 0;
      if (pool.glass) pool.glass.count = 0;
      if (pool.trim) pool.trim.count = 0;
    }
    this.shadowMesh.count = 0;
    this.arrowMesh.count = 0;
    this.mysteryBadgeMesh.count = 0;
  }

  dispose(): void {
    this.clear();
    for (const pool of this.pools.values()) {
      this.disposeKindPool(pool);
    }
    this.pools.clear();
    this.group.remove(this.shadowMesh);
    this.group.remove(this.arrowMesh);
    this.group.remove(this.mysteryBadgeMesh);
    this.shadowMesh.dispose();
    this.arrowMesh.dispose();
    this.mysteryBadgeMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.arrowGeo.dispose();
    this.arrowMat.dispose();
    this.mysteryBadgeGeo.dispose();
    this.mysteryBadgeMat.dispose();
  }

  private createSharedMesh(
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    renderOrder: number,
    capacity: number,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.count = 0;
    this.group.add(mesh);
    return mesh;
  }

  private ensureSharedCapacity(needed: number): void {
    if (needed <= this.sharedCapacity) return;
    this.sharedCapacity = Math.max(needed, this.sharedCapacity * 2);

    this.group.remove(this.shadowMesh);
    this.shadowMesh.dispose();
    this.shadowMesh = this.createSharedMesh(
      'lotInstanced_contactShadow',
      this.shadowGeo,
      this.shadowMat,
      1,
      this.sharedCapacity,
    );

    this.group.remove(this.arrowMesh);
    this.arrowMesh.dispose();
    this.arrowMesh = this.createSharedMesh(
      'lotInstanced_roofArrow',
      this.arrowGeo,
      this.arrowMat,
      4,
      this.sharedCapacity,
    );

    this.group.remove(this.mysteryBadgeMesh);
    this.mysteryBadgeMesh.dispose();
    this.mysteryBadgeMesh = this.createSharedMesh(
      'lotInstanced_mysteryBadge',
      this.mysteryBadgeGeo,
      this.mysteryBadgeMat,
      23,
      this.sharedCapacity,
    );
  }

  private ensureKindPool(kind: InstancedVehicleKind, needed: number): KindPool | null {
    const parts = getArchetypeParts(kind);
    if (!parts || !parts.bodyGeo) return null;

    const existing = this.pools.get(kind);
    const geometryChanged = existing
      ? existing.body.geometry !== parts.bodyGeo ||
        (existing.glass?.geometry ?? null) !== parts.glassGeo ||
        (existing.trim?.geometry ?? null) !== parts.trimGeo
      : false;
    if (existing && !geometryChanged && needed <= existing.capacity) {
      return existing;
    }

    const capacity = existing
      ? Math.max(needed, existing.capacity * 2)
      : Math.max(needed, INITIAL_KIND_CAPACITY);

    if (existing) {
      this.disposeKindPool(existing);
    }

    const body = new THREE.InstancedMesh(parts.bodyGeo, parts.bodyInstancedMat, capacity);
    body.name = `lotInstanced_${kind}_body`;
    body.castShadow = false;
    body.receiveShadow = true;
    body.frustumCulled = false;
    body.count = 0;
    body.setColorAt(0, this.tmpColor.setHex(0xffffff));
    this.group.add(body);

    let glass: THREE.InstancedMesh | null = null;
    if (parts.glassGeo) {
      glass = new THREE.InstancedMesh(parts.glassGeo, parts.glassMat, capacity);
      glass.name = `lotInstanced_${kind}_glass`;
      glass.castShadow = false;
      glass.receiveShadow = true;
      glass.frustumCulled = false;
      glass.count = 0;
      this.group.add(glass);
    }

    let trim: THREE.InstancedMesh | null = null;
    if (parts.trimGeo && parts.trimMat) {
      trim = new THREE.InstancedMesh(parts.trimGeo, parts.trimMat, capacity);
      trim.name = `lotInstanced_${kind}_trim`;
      trim.castShadow = false;
      trim.receiveShadow = true;
      trim.frustumCulled = false;
      trim.count = 0;
      this.group.add(trim);
    }

    const pool: KindPool = { kind, capacity, body, glass, trim, count: 0 };
    this.pools.set(kind, pool);
    return pool;
  }

  private disposeKindPool(pool: KindPool): void {
    this.group.remove(pool.body);
    pool.body.dispose();
    if (pool.glass) {
      this.group.remove(pool.glass);
      pool.glass.dispose();
    }
    if (pool.trim) {
      this.group.remove(pool.trim);
      pool.trim.dispose();
    }
  }
}
