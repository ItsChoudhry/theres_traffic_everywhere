import * as THREE from 'three';
import type { ColorId } from '../engine/types';
import { CANDY_PALETTE } from './palette3d';

const SMOKE_CAPACITY = 128;
const CONFETTI_CAPACITY = 256;
const CONFETTI_BURST_COUNT = 26;

interface SmokeSlot {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
  elapsed: number;
  duration: number;
}

interface ConfettiSlot {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  baseScale: number;
  elapsed: number;
  duration: number;
  colorHex: number;
}

const CONFETTI_COLORS = [
  0xe82424, 0x1862f5, 0x00b8ec, 0xf8b700, 0x19c230, 0x9228f5, 0xf96d08, 0xf0249e, 0xffffff,
];

function copySmokeSlot(dst: SmokeSlot, src: SmokeSlot): void {
  dst.px = src.px;
  dst.py = src.py;
  dst.pz = src.pz;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.baseScale = src.baseScale;
  dst.elapsed = src.elapsed;
  dst.duration = src.duration;
}

function copyConfettiSlot(dst: ConfettiSlot, src: ConfettiSlot): void {
  dst.px = src.px;
  dst.py = src.py;
  dst.pz = src.pz;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.rx = src.rx;
  dst.ry = src.ry;
  dst.rz = src.rz;
  dst.rvx = src.rvx;
  dst.rvy = src.rvy;
  dst.rvz = src.rvz;
  dst.baseScale = src.baseScale;
  dst.elapsed = src.elapsed;
  dst.duration = src.duration;
  dst.colorHex = src.colorHex;
}

/**
 * Pooled GPU-instanced VFX system:
 * - Soft cartoon white exhaust clouds trailing behind driving vehicles
 * - Celebratory 3D tumbling confetti bursts when a parked vehicle fills to 0 seats
 */
export class VfxSystem {
  readonly group = new THREE.Group();

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly confettiMesh: THREE.InstancedMesh;
  private readonly smokeSlots: SmokeSlot[];
  private readonly confettiSlots: ConfettiSlot[];
  private activeSmokeCount = 0;
  private activeConfettiCount = 0;
  private smokeOverwriteCursor = 0;
  private confettiOverwriteCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.group.name = 'vfxGroup';

    this.smokeMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.145, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
      SMOKE_CAPACITY,
    );
    this.smokeMesh.name = 'vfxSmokePool';
    this.smokeMesh.castShadow = false;
    this.smokeMesh.receiveShadow = false;
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.confettiMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.14, 0.24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
      }),
      CONFETTI_CAPACITY,
    );
    this.confettiMesh.name = 'vfxConfettiPool';
    this.confettiMesh.castShadow = false;
    this.confettiMesh.receiveShadow = false;
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.count = 0;
    this.confettiMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confettiMesh.setColorAt(0, this.tmpColor.setHex(0xffffff));
    if (this.confettiMesh.instanceColor) {
      this.confettiMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }

    this.group.add(this.smokeMesh, this.confettiMesh);

    this.smokeSlots = Array.from({ length: SMOKE_CAPACITY }, () => ({
      px: 0,
      py: 0,
      pz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      baseScale: 1,
      elapsed: 0,
      duration: 0.4,
    }));

    this.confettiSlots = Array.from({ length: CONFETTI_CAPACITY }, () => ({
      px: 0,
      py: 0,
      pz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      rvx: 0,
      rvy: 0,
      rvz: 0,
      baseScale: 1,
      elapsed: 0,
      duration: 0.85,
      colorHex: 0xffffff,
    }));
  }

  warmUpForCompile(): () => void {
    const hadSmoke = this.smokeMesh.count > 0;
    const hadConfetti = this.confettiMesh.count > 0;
    this.dummy.position.set(0, -100, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    if (!hadSmoke) {
      this.smokeMesh.setMatrixAt(0, this.dummy.matrix);
      this.smokeMesh.count = 1;
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }
    if (!hadConfetti) {
      this.confettiMesh.setMatrixAt(0, this.dummy.matrix);
      this.confettiMesh.setColorAt(0, this.tmpColor.setHex(0xffffff));
      this.confettiMesh.count = 1;
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (this.confettiMesh.instanceColor) {
        this.confettiMesh.instanceColor.needsUpdate = true;
      }
    }
    return () => {
      if (!hadSmoke) {
        this.smokeMesh.count = this.activeSmokeCount;
      }
      if (!hadConfetti) {
        this.confettiMesh.count = this.activeConfettiCount;
      }
    };
  }

  spawnExhaustPuff(pos: THREE.Vector3, backwardDir?: THREE.Vector3): void {
    let idx: number;
    if (this.activeSmokeCount < SMOKE_CAPACITY) {
      idx = this.activeSmokeCount++;
    } else {
      idx = this.smokeOverwriteCursor;
      this.smokeOverwriteCursor = (this.smokeOverwriteCursor + 1) % SMOKE_CAPACITY;
    }

    const ox = backwardDir ? backwardDir.x * 0.55 : 0;
    const oz = backwardDir ? backwardDir.z * 0.55 : 0;
    const slot = this.smokeSlots[idx];
    slot.px = pos.x + ox + (Math.random() - 0.5) * 0.2;
    slot.py = 0.24 + Math.random() * 0.08;
    slot.pz = pos.z + oz + (Math.random() - 0.5) * 0.2;
    slot.vx = (Math.random() - 0.5) * 0.45 + ox * 0.4;
    slot.vy = 0.65 + Math.random() * 0.25;
    slot.vz = (Math.random() - 0.5) * 0.45 + oz * 0.4;
    slot.baseScale = 0.62 + Math.random() * 0.58;
    slot.elapsed = 0;
    slot.duration = 0.4;

    this.dummy.position.set(slot.px, slot.py, slot.pz);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(slot.baseScale);
    this.dummy.updateMatrix();
    this.smokeMesh.setMatrixAt(idx, this.dummy.matrix);
    this.smokeMesh.count = this.activeSmokeCount;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
  }

  spawnConfettiBurst(center: THREE.Vector3, accentColor?: ColorId): void {
    const accentHex = accentColor ? CANDY_PALETTE[accentColor].num : null;
    for (let i = 0; i < CONFETTI_BURST_COUNT; i++) {
      let idx: number;
      if (this.activeConfettiCount < CONFETTI_CAPACITY) {
        idx = this.activeConfettiCount++;
      } else {
        idx = this.confettiOverwriteCursor;
        this.confettiOverwriteCursor = (this.confettiOverwriteCursor + 1) % CONFETTI_CAPACITY;
      }

      const angle = (i / CONFETTI_BURST_COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = 1.6 + Math.random() * 2.4;
      const colorHex =
        accentHex !== null && i < 6 ? accentHex : CONFETTI_COLORS[i % CONFETTI_COLORS.length];

      const slot = this.confettiSlots[idx];
      slot.px = center.x + (Math.random() - 0.5) * 0.4;
      slot.py = center.y + 0.72 + Math.random() * 0.25;
      slot.pz = center.z + (Math.random() - 0.5) * 0.4;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = 3.4 + Math.random() * 2.2;
      slot.vz = Math.sin(angle) * speed;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.rz = Math.random() * Math.PI;
      slot.rvx = (Math.random() - 0.5) * 14;
      slot.rvy = (Math.random() - 0.5) * 14;
      slot.rvz = (Math.random() - 0.5) * 14;
      slot.baseScale = 0.75 + Math.random() * 0.55;
      slot.elapsed = 0;
      slot.duration = 0.75 + Math.random() * 0.28;
      slot.colorHex = colorHex;

      this.dummy.position.set(slot.px, slot.py, slot.pz);
      this.dummy.rotation.set(slot.rx, slot.ry, slot.rz);
      this.dummy.scale.setScalar(slot.baseScale);
      this.dummy.updateMatrix();
      this.confettiMesh.setMatrixAt(idx, this.dummy.matrix);

      this.tmpColor.setHex(colorHex);
      this.confettiMesh.setColorAt(idx, this.tmpColor);
    }

    this.confettiMesh.count = this.activeConfettiCount;
    this.confettiMesh.instanceMatrix.needsUpdate = true;
    if (this.confettiMesh.instanceColor) {
      this.confettiMesh.instanceColor.needsUpdate = true;
    }
  }

  update(dt: number): void {
    const prevSmokeCount = this.activeSmokeCount;
    let i = 0;
    while (i < this.activeSmokeCount) {
      const s = this.smokeSlots[i];
      s.elapsed += dt;
      const t = Math.min(1, s.elapsed / s.duration);
      if (t >= 1) {
        const last = this.activeSmokeCount - 1;
        if (i !== last) {
          copySmokeSlot(s, this.smokeSlots[last]);
        }
        this.activeSmokeCount = last;
        continue;
      }

      s.px += s.vx * dt;
      s.py += s.vy * dt;
      s.pz += s.vz * dt;

      const expand = 1 + Math.min(t, 0.25) * 1.4;
      const shrink = 1 - Math.max(0, t - 0.25) / 0.75;
      const scale = s.baseScale * expand * shrink;

      this.dummy.position.set(s.px, s.py, s.pz);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      i++;
    }
    this.smokeMesh.count = this.activeSmokeCount;
    if (this.activeSmokeCount > 0 || prevSmokeCount > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }

    const prevConfettiCount = this.activeConfettiCount;
    let confettiColorDirty = false;
    let j = 0;
    while (j < this.activeConfettiCount) {
      const c = this.confettiSlots[j];
      c.elapsed += dt;
      const t = Math.min(1, c.elapsed / c.duration);
      if (t >= 1) {
        const last = this.activeConfettiCount - 1;
        if (j !== last) {
          copyConfettiSlot(c, this.confettiSlots[last]);
          this.tmpColor.setHex(c.colorHex);
          this.confettiMesh.setColorAt(j, this.tmpColor);
          confettiColorDirty = true;
        }
        this.activeConfettiCount = last;
        continue;
      }

      c.vy -= 9.8 * dt;
      const drag = Math.max(0.85, 1 - dt * 1.8);
      c.vx *= drag;
      c.vy *= drag;
      c.vz *= drag;
      c.px += c.vx * dt;
      c.py += c.vy * dt;
      c.pz += c.vz * dt;
      c.rx += c.rvx * dt;
      c.ry += c.rvy * dt;
      c.rz += c.rvz * dt;

      const shrink = t > 0.72 ? Math.max(0.01, 1 - (t - 0.72) / 0.28) : 1;
      const scale = c.baseScale * shrink;

      this.dummy.position.set(c.px, c.py, c.pz);
      this.dummy.rotation.set(c.rx, c.ry, c.rz);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.confettiMesh.setMatrixAt(j, this.dummy.matrix);
      j++;
    }
    this.confettiMesh.count = this.activeConfettiCount;
    if (this.activeConfettiCount > 0 || prevConfettiCount > 0) {
      this.confettiMesh.instanceMatrix.needsUpdate = true;
    }
    if (confettiColorDirty && this.confettiMesh.instanceColor) {
      this.confettiMesh.instanceColor.needsUpdate = true;
    }
  }

  clear(): void {
    if (this.activeSmokeCount > 0) {
      this.activeSmokeCount = 0;
      this.smokeOverwriteCursor = 0;
      this.smokeMesh.count = 0;
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.activeConfettiCount > 0) {
      this.activeConfettiCount = 0;
      this.confettiOverwriteCursor = 0;
      this.confettiMesh.count = 0;
      this.confettiMesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.clear();
    this.group.remove(this.smokeMesh, this.confettiMesh);
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.smokeMesh.dispose();
    this.confettiMesh.geometry.dispose();
    (this.confettiMesh.material as THREE.Material).dispose();
    this.confettiMesh.dispose();
  }
}
