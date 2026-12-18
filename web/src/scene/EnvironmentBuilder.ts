import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BaySlot, BiomeTheme, ColorId, FeederGateState, TrackShape } from '../engine/types';
import { assetLibrary } from './AssetLibrary';
import { REGION_DEFINITIONS, type RegionThemeId } from './RegionRegistry';
import {
  CANDY_PALETTE,
  getApronTarmacTexture,
  getBoomStripeTexture,
  getContactShadowTexture,
  getLockedBayTexture,
  getLotTarmacTexture,
  getMeadowGrassTexture,
  getPlazaTileTexture,
  getStandardBayTexture,
  getSunsetPlazaTexture,
} from './palette3d';

export const BAY_SLANT_YAW = 0.20;
export const BAY_Z = -2.62;
export const PILL_Z = -1.66;
export const GATE_POS = new THREE.Vector3(0, 0, -3.96);

// 7 centered unlocked boarding bays symmetrically spaced across the sleeker slate apron
export const ALL_BAY_X = [-2.94, -1.96, -0.98, 0.0, 0.98, 1.96, 2.94];

// Sleeker miniature 4-lane track offsets (radial step = 0.36, half-width = 0.74 -> leaves room for dramatic shapes!)
export const OVAL_LANE_DR = [-0.50, -0.166, 0.166, 0.50] as const;
export const TRACK_HALF_WIDTH = 0.74;

export interface StaticArenaRig {
  bayPads: THREE.Mesh[];
  bayHighlights: THREE.Mesh[];
  plazaFloor: THREE.Mesh;
  lotFloor: THREE.Mesh;
  lotBackdrop: THREE.Mesh;
  staticCurbs: THREE.Mesh | null;
  planters: THREE.Group[];
  boulderGroup: THREE.Group;
  feederGateGroup: THREE.Group;
  regionSceneryGroup: THREE.Group;
  currentBiome: BiomeTheme;
  currentRegion: RegionThemeId | null;
}

export interface TrackGeometryRig {
  shape: TrackShape;
  channelHalfWidth: number;
  /** Closed CLOCKWISE centerline loop spline where u = 0 is the exact bottom gate opening */
  loopCurve: THREE.CatmullRomCurve3;
  loopCurveLen: number;
  /** 4 concentric CLOCKWISE lane splines (0=innermost .. 3=outermost) for zero-gap zero-clip packing */
  loopLaneCurves: THREE.CatmullRomCurve3[];
  loopLaneLens: number[];
  /** C1-continuous feeder splines plugging directly into the left & right flanks of the loop */
  rightFeederSpline: THREE.CatmullRomCurve3;
  leftFeederSpline: THREE.CatmullRomCurve3;
  feederSplineLen: number;
  /** Exact arc-length positions on loopCurve where right & left feeders merge */
  rightMergeS: number;
  leftMergeS: number;
  /** Active closed boom-gate arms (updated by updateFeederGateVisuals) */
  closedGateArms?: { left: boolean; right: boolean };
}

export function setupStudioLighting(scene: THREE.Scene): void {
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb8cae2, 0.64);
  hemi.name = 'studioHemiLight';
  hemi.position.set(0, 26, 0);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfffef8, 1.28);
  sun.name = 'studioSunLight';
  sun.position.set(-5.8, 22, 7.5);
  sun.castShadow = false;
  scene.add(sun);

  const rim = new THREE.DirectionalLight(0xeef5ff, 0.28);
  rim.name = 'studioRimLight';
  rim.position.set(8.0, 12, -8.0);
  scene.add(rim);
}

function normalizeAndMerge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geometries.length === 0) return null;
  if (geometries.length === 1) return geometries[0];

  const allIndexed = geometries.every((g) => g.index !== null);
  const prepared = geometries.map((g) => (allIndexed || !g.index ? g.clone() : g.toNonIndexed()));

  const commonAttrs = new Set(Object.keys(prepared[0].attributes));
  for (let i = 1; i < prepared.length; i++) {
    for (const attr of commonAttrs) {
      if (!prepared[i].attributes[attr]) {
        commonAttrs.delete(attr);
      }
    }
  }
  for (const g of prepared) {
    for (const attr of Object.keys(g.attributes)) {
      if (!commonAttrs.has(attr)) {
        g.deleteAttribute(attr);
      }
    }
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  for (const g of geometries) g.dispose();
  return merged;
}

function addBatchedStaticGroups(parent: THREE.Object3D, groups: THREE.Object3D[]): void {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  for (const group of groups) {
    group.updateMatrixWorld(true);
    const fallbackNodes: THREE.Mesh[] = [];

    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = false;
      obj.receiveShadow = false;

      if (Array.isArray(obj.material)) {
        fallbackNodes.push(obj);
        return;
      }
      const baked = obj.geometry.clone();
      baked.applyMatrix4(obj.matrixWorld);
      const list = buckets.get(obj.material);
      if (list) {
        list.push(baked);
      } else {
        buckets.set(obj.material, [baked]);
      }
    });

    for (const mesh of fallbackNodes) {
      mesh.updateMatrixWorld(true);
      const clone = new THREE.Mesh(mesh.geometry.clone(), mesh.material);
      clone.applyMatrix4(mesh.matrixWorld);
      clone.castShadow = false;
      clone.receiveShadow = false;
      parent.add(clone);
    }
  }

  for (const [mat, geos] of buckets) {
    const merged = normalizeAndMerge(geos);
    if (merged) {
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      parent.add(mesh);
    }
  }
}

/**
 * Builds the persistent arena base (lot floor, tiled plaza, slate boarding apron, 7 bay pads,
 * streetlamps, and multi-lobe topiary planters). The track loop itself is built per-level via
 * `buildTrackShapeGroup(shape)` so different levels showcase oval, capsule, heart, arch, & kidney loops!
 */
export function buildStaticArenaBase(scene: THREE.Scene): StaticArenaRig {
  // 1. Unlit baked-gradient concrete lot floor + seamless full-width backdrop for tablets/desktops
  const lotBackdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(144, 60),
    new THREE.MeshBasicMaterial({ color: 0xa6b2c2 }),
  );
  lotBackdrop.rotation.x = -Math.PI / 2;
  lotBackdrop.position.set(0, -0.008, 16.2);
  lotBackdrop.castShadow = false;
  lotBackdrop.receiveShadow = false;
  scene.add(lotBackdrop);

  const lotFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(28, 26),
    new THREE.MeshBasicMaterial({
      map: getLotTarmacTexture(),
      color: 0xe4e4e4,
    }),
  );
  lotFloor.rotation.x = -Math.PI / 2;
  lotFloor.position.set(0, 0, 6.2);
  lotFloor.castShadow = false;
  lotFloor.receiveShadow = false;
  scene.add(lotFloor);

  // 2. Upper crisp beveled ceramic-tiled plaza floor (4x wide, 2x deep for edge-to-edge ultrawide fill)
  const plazaFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(144, 40),
    new THREE.MeshBasicMaterial({
      map: getPlazaTileTexture(),
      color: 0xe4e4e4,
    }),
  );
  plazaFloor.rotation.x = -Math.PI / 2;
  plazaFloor.position.set(0, 0.004, -21.25);
  plazaFloor.castShadow = false;
  plazaFloor.receiveShadow = false;
  scene.add(plazaFloor);

  // 3. Sleek Rounded Trapezoidal Textured Slate Boarding Apron + Static White Curbs (batched)
  const apronOuter = createTrapezoidApronShape(7.90, 10.6, 2.58, 0.78);
  const whiteCurbGeo = new THREE.ExtrudeGeometry(apronOuter, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.024,
    bevelSegments: 2,
  });
  whiteCurbGeo.rotateX(Math.PI / 2);
  whiteCurbGeo.translate(0, 0.085, -2.54);

  const dividerCurbGeo = new THREE.BoxGeometry(144, 0.125, 0.15);
  dividerCurbGeo.translate(0, 0.068, -1.25);

  const staticCurbMat = new THREE.MeshLambertMaterial({
    color: 0xfafcff,
    emissive: 0xffffff,
    emissiveIntensity: 0.10,
  });
  const mergedCurbGeo = normalizeAndMerge([whiteCurbGeo, dividerCurbGeo]);
  let staticCurbs: THREE.Mesh | null = null;
  if (mergedCurbGeo) {
    staticCurbs = new THREE.Mesh(mergedCurbGeo, staticCurbMat);
    staticCurbs.castShadow = false;
    staticCurbs.receiveShadow = false;
    scene.add(staticCurbs);
  }

  const apronInner = createTrapezoidApronShape(7.50, 10.2, 2.28, 0.66);
  const slateApron = new THREE.Mesh(
    new THREE.ExtrudeGeometry(apronInner, { depth: 0.11, bevelEnabled: false }),
    new THREE.MeshBasicMaterial({
      map: getApronTarmacTexture(),
      color: 0xe2e2e2,
    }),
  );
  slateApron.rotation.x = Math.PI / 2;
  slateApron.position.set(0, 0.12, -2.55);
  slateApron.castShadow = false;
  slateApron.receiveShadow = false;
  scene.add(slateApron);

  // Crisp full-width horizontal white divider strip flush with apron bottom + strengthened grounded AO onto lot
  const dividerShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(144, 0.36),
    new THREE.MeshBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  dividerShadow.rotation.x = -Math.PI / 2;
  dividerShadow.position.set(0, 0.014, -1.08);
  dividerShadow.castShadow = false;
  dividerShadow.receiveShadow = false;
  scene.add(dividerShadow);

  // 4. All 7 Centered Slanted Boarding Stalls (3 start unlocked + 4 clickable locked '+' bays!)
  const stallGeo = new THREE.PlaneGeometry(0.86, 1.40);
  const bayPads: THREE.Mesh[] = [];
  const bayHighlights: THREE.Mesh[] = [];
  const highlightGeo = new THREE.PlaneGeometry(0.92, 1.48);
  const highlightTex = createBayHighlightTexture();

  ALL_BAY_X.forEach((bx, idx) => {
    const padMat = new THREE.MeshBasicMaterial({
      map: idx < 3 ? getStandardBayTexture() : getLockedBayTexture(),
      transparent: true,
      depthWrite: false,
    });
    const pad = new THREE.Mesh(stallGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.rotation.z = BAY_SLANT_YAW;
    pad.position.set(bx, 0.146, BAY_Z);
    pad.castShadow = false;
    pad.receiveShadow = false;
    pad.userData = { bayIndex: idx, locked: idx >= 3 };
    scene.add(pad);
    bayPads.push(pad);

    const glowMat = new THREE.MeshBasicMaterial({
      map: highlightTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const glow = new THREE.Mesh(highlightGeo, glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.rotation.z = BAY_SLANT_YAW;
    glow.position.set(bx, 0.160, BAY_Z);
    glow.castShadow = false;
    glow.receiveShadow = false;
    glow.visible = false;
    scene.add(glow);
    bayHighlights.push(glow);
  });

  // 5. Minimalist Streetlamps (static-batched) & Plump Multi-Lobe Topiary Bushes flanking apron shoulders
  const propShadowMat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const propShadowGeos: THREE.BufferGeometry[] = [];
  const pushPropShadowGeo = (x: number, z: number, sx: number, sz: number): void => {
    const g = new THREE.PlaneGeometry(sx, sz);
    g.rotateX(-Math.PI / 2);
    g.translate(x, 0.015, z);
    propShadowGeos.push(g);
  };

  const leftLamp = assetLibrary.createStreetlampInstance(true);
  leftLamp.scale.setScalar(0.86);
  leftLamp.position.set(-4.72, 0, -4.55);
  pushPropShadowGeo(-4.72, -4.53, 0.82, 0.82);

  const rightLamp = assetLibrary.createStreetlampInstance(false);
  rightLamp.scale.setScalar(0.86);
  rightLamp.position.set(4.72, 0, -4.55);
  pushPropShadowGeo(4.72, -4.53, 0.82, 0.82);

  addBatchedStaticGroups(scene, [leftLamp, rightLamp]);

  const planters: THREE.Group[] = [];
  for (const [x, z] of [
    [-4.32, -3.76],
    [-4.68, -2.96],
    [4.32, -3.76],
    [4.68, -2.96],
  ]) {
    const planter = assetLibrary.createPlanterInstance();
    planter.scale.setScalar(0.88);
    planter.position.set(x, 0, z);
    planter.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
    scene.add(planter);
    planters.push(planter);
    pushPropShadowGeo(x, z + 0.04, 0.92, 0.92);
  }

  const mergedPropShadows = normalizeAndMerge(propShadowGeos);
  if (mergedPropShadows) {
    const propShadowsMesh = new THREE.Mesh(mergedPropShadows, propShadowMat);
    propShadowsMesh.castShadow = false;
    propShadowsMesh.receiveShadow = false;
    scene.add(propShadowsMesh);
  }

  const boulderGroup = new THREE.Group();
  boulderGroup.name = 'boulderGroup';
  scene.add(boulderGroup);

  const feederGateGroup = new THREE.Group();
  feederGateGroup.name = 'feederGateGroup';
  scene.add(feederGateGroup);

  const regionSceneryGroup = new THREE.Group();
  regionSceneryGroup.name = 'regionSceneryGroup';
  scene.add(regionSceneryGroup);

  // Soft overhang drop shadow on the apron top edge beneath the loop gate
  const ovalDropShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.8, 1.05),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  ovalDropShadow.rotation.x = -Math.PI / 2;
  ovalDropShadow.position.set(0, 0.134, -3.80);
  ovalDropShadow.castShadow = false;
  ovalDropShadow.receiveShadow = false;
  scene.add(ovalDropShadow);

  return {
    bayPads,
    bayHighlights,
    plazaFloor,
    lotFloor,
    lotBackdrop,
    staticCurbs,
    planters,
    boulderGroup,
    feederGateGroup,
    regionSceneryGroup,
    currentBiome: 'city',
    currentRegion: null,
  };
}

const biomeLotTextures = new Map<BiomeTheme, THREE.CanvasTexture>();
const regionPlazaTextures = new Map<RegionThemeId, THREE.CanvasTexture>();
const regionLotTextures = new Map<RegionThemeId, THREE.CanvasTexture>();
const lockedBoomSignCache = new Map<number, THREE.CanvasTexture>();

function drawOrganicSpeckle(
  ctx: CanvasRenderingContext2D,
  size: number,
  seed: number,
  count: number,
  lightColor: string,
  darkColor: string,
  maxRadius = 2.2,
): void {
  let s = seed >>> 0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  for (let i = 0; i < count; i++) {
    const x = nextRand() * size;
    const y = nextRand() * size;
    const r = 0.7 + nextRand() * maxRadius;
    ctx.fillStyle = i % 2 === 0 ? lightColor : darkColor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function getRegionPlazaTexture(region: RegionThemeId): THREE.CanvasTexture {
  const cached = regionPlazaTextures.get(region);
  if (cached) return cached;

  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  let repeatX = 5;
  let repeatY = 3;

  if (ctx) {
    if (region === 'east_asia') {
      repeatX = 5;
      repeatY = 3;
      // Pale zen raked stone gravel courtyard
      ctx.fillStyle = '#e7e4dc';
      ctx.fillRect(0, 0, S, S);
      drawOrganicSpeckle(ctx, S, 101, 420, 'rgba(255,255,255,0.28)', 'rgba(148,163,184,0.18)', 1.8);

      // Sinusoidal raked gravel grooves (seamless horizontally & vertically)
      for (let row = 0; row < S; row += 16) {
        ctx.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const y = row + Math.sin((x / S) * Math.PI * 4) * 5;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(168, 162, 152, 0.42)';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const y = row + 2 + Math.sin((x / S) * Math.PI * 4) * 5;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Warm cedar/hinoki wood-deck strip with subtle red lacquer border accents
      const deckY = 176;
      const deckH = 144;
      ctx.fillStyle = '#d49a60';
      ctx.fillRect(0, deckY, S, deckH);
      for (let p = 0; p < 6; p++) {
        const py = deckY + p * 24;
        ctx.fillStyle = p % 2 === 0 ? '#d8a067' : '#cc9156';
        ctx.fillRect(0, py, S, 23);
        ctx.strokeStyle = 'rgba(120, 68, 28, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, py + 23);
        ctx.lineTo(S, py + 23);
        ctx.stroke();
      }
      // Subtle red lacquer trim bands flanking the hinoki deck
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(0, deckY - 8, S, 8);
      ctx.fillRect(0, deckY + deckH, S, 8);
      ctx.fillStyle = '#991b1b';
      ctx.fillRect(0, deckY - 10, S, 2);
      ctx.fillRect(0, deckY + deckH + 8, S, 2);

      // Curved stepping-stone walkway across the upper & lower gravel
      const stones = [
        [44, 72, 34, 22],
        [136, 98, 38, 24],
        [236, 76, 36, 22],
        [338, 102, 38, 24],
        [436, 74, 34, 22],
        [72, 412, 36, 23],
        [182, 444, 40, 24],
        [292, 414, 36, 22],
        [406, 442, 38, 24],
      ];
      for (const [sx, sy, rx, ry] of stones) {
        ctx.fillStyle = 'rgba(71, 85, 105, 0.28)';
        ctx.beginPath();
        ctx.ellipse(sx + 3, sy + 4, rx, ry, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.ellipse(sx, sy, rx, ry, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    } else if (region === 'south_asia') {
      repeatX = 5;
      repeatY = 3;
      // Warm Jaipur sandstone & terracotta courtyard
      ctx.fillStyle = '#f3d2a2';
      ctx.fillRect(0, 0, S, S);

      // Staggered running-bond ochre & terracotta sandstone paving blocks
      const rowH = 64;
      const colW = 128;
      const blockColors = ['#f5d7ab', '#ecc28b', '#e5ab75', '#f7dfb8'];
      for (let r = 0; r < S / rowH; r++) {
        const offset = (r % 2) * (colW / 2);
        for (let c = -1; c <= S / colW; c++) {
          const x = c * colW + offset;
          const y = r * rowH;
          ctx.fillStyle = blockColors[(r * 3 + c + 8) % blockColors.length];
          ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
          ctx.strokeStyle = 'rgba(180, 83, 9, 0.22)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 2, y + 2, colW - 4, rowH - 4);
        }
      }
      drawOrganicSpeckle(ctx, S, 202, 320, 'rgba(255,251,235,0.22)', 'rgba(180,83,9,0.14)', 1.7);

      // Ornate geometric diamond/mandala border band
      const bandY = 200;
      ctx.fillStyle = '#c2410c';
      ctx.fillRect(0, bandY, S, 112);
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(0, bandY + 10, S, 92);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, bandY + 18, S, 76);

      for (let x = 0; x < S; x += 64) {
        const cx = x + 32;
        const cy = bandY + 56;
        // Outer diamond
        ctx.fillStyle = '#9a3412';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 32);
        ctx.lineTo(cx + 28, cy);
        ctx.lineTo(cx, cy + 32);
        ctx.lineTo(cx - 28, cy);
        ctx.closePath();
        ctx.fill();
        // Inner marigold mandala petal diamond
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 20);
        ctx.lineTo(cx + 18, cy);
        ctx.lineTo(cx, cy + 20);
        ctx.lineTo(cx - 18, cy);
        ctx.closePath();
        ctx.fill();
        // Crimson center jewel
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (region === 'middle_east') {
      repeatX = 4;
      repeatY = 2.5;
      // Flowing rippled golden desert sand dunes
      const grad = ctx.createLinearGradient(0, 0, 0, S);
      grad.addColorStop(0, '#f5deb3');
      grad.addColorStop(0.5, '#ebd09a');
      grad.addColorStop(1, '#f5deb3');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, S, S);

      // Soft curved dune ridges & wind ripples (seamless across X)
      for (let yBase = 16; yBase < S; yBase += 28) {
        ctx.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const wave =
            Math.sin((x / S) * Math.PI * 2 + yBase * 0.03) * 10 +
            Math.sin((x / S) * Math.PI * 4) * 4;
          const y = yBase + wave;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(180, 130, 62, 0.28)';
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const wave =
            Math.sin((x / S) * Math.PI * 2 + yBase * 0.03) * 10 +
            Math.sin((x / S) * Math.PI * 4) * 4;
          const y = yBase + wave - 3;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(255, 248, 225, 0.45)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      drawOrganicSpeckle(ctx, S, 303, 280, 'rgba(255,250,235,0.25)', 'rgba(161,98,7,0.12)', 1.5);

      // Crisp turquoise-and-gold Arabian geometric mosaic border
      const my = 208;
      ctx.fillStyle = '#0369a1';
      ctx.fillRect(0, my, S, 96);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, my + 8, S, 80);
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(0, my + 14, S, 68);

      for (let x = 0; x < S; x += 64) {
        const cx = x + 32;
        const cy = my + 48;
        // 8-point star (two overlapping rotated squares)
        ctx.fillStyle = '#fef3c7';
        ctx.fillRect(cx - 18, cy - 18, 36, 36);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(-17, -17, 34, 34);
        ctx.restore();
        ctx.fillStyle = '#0ea5e9';
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (region === 'africa') {
      repeatX = 4;
      repeatY = 2.5;
      // Warm sunbaked terracotta savanna earth
      ctx.fillStyle = '#d99a64';
      ctx.fillRect(0, 0, S, S);
      drawOrganicSpeckle(ctx, S, 404, 480, 'rgba(254,243,199,0.20)', 'rgba(124,45,18,0.18)', 2.2);

      // Organic golden-olive dry grass patches
      const patches = [
        [72, 82, 54, 34, 0.3],
        [240, 56, 62, 32, -0.2],
        [420, 96, 56, 36, 0.15],
        [118, 418, 60, 34, -0.25],
        [330, 444, 66, 36, 0.2],
        [462, 396, 46, 30, -0.15],
      ];
      for (const [px, py, rx, ry, rot] of patches) {
        ctx.fillStyle = 'rgba(148, 163, 56, 0.52)';
        ctx.beginPath();
        ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(190, 178, 72, 0.45)';
        ctx.beginPath();
        ctx.ellipse(px + 8, py - 5, rx * 0.65, ry * 0.62, rot, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle safari dirt road ruts
      for (const offset of [-18, 18]) {
        ctx.beginPath();
        for (let x = 0; x <= S; x += 8) {
          const y = 176 + offset + Math.sin((x / S) * Math.PI * 2) * 14;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(138, 76, 38, 0.34)';
        ctx.lineWidth = 10;
        ctx.stroke();
      }

      // Bold painted geometric tribal border
      const ty = 264;
      ctx.fillStyle = '#292524';
      ctx.fillRect(0, ty, S, 76);
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(0, ty + 8, S, 60);
      for (let x = 0; x < S; x += 48) {
        ctx.fillStyle = (x / 48) % 2 === 0 ? '#b91c1c' : '#d97706';
        ctx.beginPath();
        ctx.moveTo(x, ty + 68);
        ctx.lineTo(x + 24, ty + 10);
        ctx.lineTo(x + 48, ty + 68);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1c1917';
        ctx.beginPath();
        ctx.arc(x + 24, ty + 46, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (region === 'latin_america') {
      repeatX = 5;
      repeatY = 3;
      // Colorful fanned cobblestone arcs + vibrant Talavera-tile accents
      ctx.fillStyle = '#e7d7c1';
      ctx.fillRect(0, 0, S, S);

      const cobbleColors = ['#e07a5f', '#2ec4b6', '#f4a261', '#fef3c7', '#e9c46a', '#cbd5e1'];
      const arcStepX = 128;
      const arcStepY = 96;
      for (let gy = -1; gy <= S / arcStepY + 1; gy++) {
        const xOff = (gy % 2) * (arcStepX / 2);
        for (let gx = -1; gx <= S / arcStepX + 1; gx++) {
          const cx = gx * arcStepX + xOff;
          const cy = gy * arcStepY + arcStepY * 0.75;
          for (let ring = 3; ring >= 1; ring--) {
            const rad = ring * 24;
            const segs = ring * 3 + 2;
            for (let s = 0; s < segs; s++) {
              const a0 = Math.PI + (s / segs) * Math.PI;
              const a1 = Math.PI + ((s + 1) / segs) * Math.PI;
              ctx.beginPath();
              ctx.arc(cx, cy, rad, a0 + 0.04, a1 - 0.04);
              ctx.arc(cx, cy, rad - 18, a1 - 0.04, a0 + 0.04, true);
              ctx.closePath();
              ctx.fillStyle = cobbleColors[(gx * 5 + gy * 3 + ring + s + 16) % cobbleColors.length];
              ctx.fill();
              ctx.strokeStyle = 'rgba(120, 95, 75, 0.35)';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
          }
        }
      }

      // Vibrant Talavera-tile colonial piazza medallion band
      for (let x = 64; x < S; x += 128) {
        const cy = 256;
        ctx.fillStyle = '#1d4ed8';
        ctx.beginPath();
        ctx.arc(x, cy, 34, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fffbeb';
        ctx.beginPath();
        ctx.arc(x, cy, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#06b6d4';
        for (let p = 0; p < 4; p++) {
          const ang = (p * Math.PI) / 2;
          ctx.beginPath();
          ctx.ellipse(x + Math.cos(ang) * 14, cy + Math.sin(ang) * 14, 9, 5, ang, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(x, cy, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 'america': Classic Route 66 dark-slate asphalt boulevard
      repeatX = 4;
      repeatY = 2.5;
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, 0, S, S);
      drawOrganicSpeckle(ctx, S, 606, 520, 'rgba(226,232,240,0.12)', 'rgba(15,23,42,0.22)', 1.5);

      // Concrete sidewalk borders along top & bottom edges
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, 0, S, 64);
      ctx.fillRect(0, S - 64, S, 64);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 2;
      for (let x = 0; x <= S; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 64);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, S - 64);
        ctx.lineTo(x, S);
        ctx.stroke();
      }

      // Crisp yellow dashed highway center lines
      ctx.fillStyle = '#facc15';
      for (let x = 16; x < S; x += 64) {
        ctx.fillRect(x, 244, 38, 8);
        ctx.fillRect(x, 260, 38, 8);
      }

      // Bold white crosswalk stripes
      ctx.fillStyle = '#f8fafc';
      for (let y = 84; y <= 404; y += 36) {
        ctx.fillRect(216, y, 76, 18);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX * 4, repeatY * 2);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  regionPlazaTextures.set(region, tex);
  return tex;
}

function getRegionLotTexture(region: RegionThemeId): THREE.CanvasTexture {
  const cached = regionLotTextures.get(region);
  if (cached) return cached;

  const S = 512;
  const paletteByRegion: Record<
    RegionThemeId,
    { inner: string; mid: string; outer: string; line: string }
  > = {
    east_asia: { inner: '#d4dce6', mid: '#c3cddb', outer: '#aebac9', line: 'rgba(100,116,139,0.24)' },
    south_asia: { inner: '#edd4b2', mid: '#e0bf93', outer: '#cca474', line: 'rgba(180,83,9,0.22)' },
    middle_east: { inner: '#f3dfb9', mid: '#e6cb99', outer: '#d3b279', line: 'rgba(161,98,7,0.20)' },
    africa: { inner: '#e2bc8e', mid: '#d1a470', outer: '#ba8952', line: 'rgba(124,45,18,0.22)' },
    latin_america: { inner: '#dfd3c3', mid: '#cec0ae', outer: '#b8a692', line: 'rgba(120,95,75,0.24)' },
    america: { inner: '#64748b', mid: '#526075', outer: '#414d60', line: 'rgba(248,250,252,0.34)' },
  };
  const pal = paletteByRegion[region];

  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(S / 2, S * 0.5, 28, S / 2, S * 0.5, S * 0.49);
    grad.addColorStop(0, pal.inner);
    grad.addColorStop(0.62, pal.mid);
    grad.addColorStop(1, pal.outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);

    drawOrganicSpeckle(ctx, S, 707 + region.length * 17, 460, 'rgba(255,255,255,0.14)', 'rgba(15,23,42,0.10)', 1.7);

    if (region === 'america') {
      // Crisp asphalt lot with subtle painted parking-stall lines & yellow lane edge
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      for (let x = 112; x <= 400; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 128);
        ctx.lineTo(x, 152);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, 360);
        ctx.lineTo(x, 384);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.42)';
      ctx.lineWidth = 3;
      ctx.strokeRect(96, 118, 320, 276);
    } else if (region === 'east_asia') {
      // Clean cool stone lot tarmac with subtle brushed slab joints
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1.5;
      for (let i = 64; i < S; i += 64) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, S);
        ctx.stroke();
      }
    } else if (region === 'south_asia' || region === 'latin_america') {
      // Warm sandstone / colonial stone slab joints
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1.8;
      for (let r = 0; r < S; r += 64) {
        ctx.beginPath();
        ctx.moveTo(0, r);
        ctx.lineTo(S, r);
        ctx.stroke();
      }
    } else if (region === 'middle_east' || region === 'africa') {
      // Subtle wind-blown sand / packed savanna drift arcs
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 3;
      for (let y = 72; y < S; y += 84) {
        ctx.beginPath();
        ctx.moveTo(48, y);
        ctx.quadraticCurveTo(S / 2, y + 18, S - 48, y);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  regionLotTextures.set(region, tex);
  return tex;
}

let cachedFallbackTreeTrunkGeo: THREE.CylinderGeometry | null = null;
let cachedFallbackTreeCrownGeo: THREE.ConeGeometry | null = null;
let cachedFallbackAccentPostGeo: THREE.CylinderGeometry | null = null;
let cachedFallbackAccentCapGeo: THREE.BoxGeometry | null = null;
let cachedFallbackPropShadowGeo: THREE.PlaneGeometry | null = null;

function createFallbackRegionTree(region: RegionThemeId): THREE.Group {
  if (!cachedFallbackTreeTrunkGeo) {
    cachedFallbackTreeTrunkGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.48, 8);
    cachedFallbackTreeTrunkGeo.translate(0, 0.24, 0);
  }
  if (!cachedFallbackTreeCrownGeo) {
    cachedFallbackTreeCrownGeo = new THREE.ConeGeometry(0.42, 0.92, 9);
    cachedFallbackTreeCrownGeo.translate(0, 0.86, 0);
  }
  const def = REGION_DEFINITIONS[region];
  const crownHex =
    region === 'middle_east'
      ? 0x62803c
      : region === 'africa'
        ? 0x7c9c43
        : region === 'east_asia'
          ? 0xd689b0
          : region === 'south_asia'
            ? 0x55a868
            : region === 'latin_america'
              ? 0x469c7e
              : 0x4c9460;

  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x7c583c });
  const crownMat = new THREE.MeshLambertMaterial({
    color: new THREE.Color(crownHex).lerp(new THREE.Color(def.accentHex), 0.12),
  });
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(cachedFallbackTreeTrunkGeo, trunkMat);
  const crown = new THREE.Mesh(cachedFallbackTreeCrownGeo, crownMat);
  trunk.userData.sceneryDisposableMat = true;
  crown.userData.sceneryDisposableMat = true;
  trunk.castShadow = false;
  trunk.receiveShadow = false;
  crown.castShadow = false;
  crown.receiveShadow = false;
  group.add(trunk, crown);
  return group;
}

function createFallbackRegionAccent(region: RegionThemeId): THREE.Group {
  if (!cachedFallbackAccentPostGeo) {
    cachedFallbackAccentPostGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.82, 8);
    cachedFallbackAccentPostGeo.translate(0, 0.41, 0);
  }
  if (!cachedFallbackAccentCapGeo) {
    cachedFallbackAccentCapGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    cachedFallbackAccentCapGeo.translate(0, 0.92, 0);
  }
  const def = REGION_DEFINITIONS[region];
  const postMat = new THREE.MeshLambertMaterial({ color: def.garageWallHex });
  const capMat = new THREE.MeshBasicMaterial({ color: def.accentHex });
  const group = new THREE.Group();
  const post = new THREE.Mesh(cachedFallbackAccentPostGeo, postMat);
  const cap = new THREE.Mesh(cachedFallbackAccentCapGeo, capMat);
  post.userData.sceneryDisposableMat = true;
  cap.userData.sceneryDisposableMat = true;
  post.castShadow = false;
  post.receiveShadow = false;
  cap.castShadow = false;
  cap.receiveShadow = false;
  group.add(post, cap);
  return group;
}

function clearRegionSceneryGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.userData.sceneryDisposableMat) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m?.dispose();
        }
      }
    });
  }
}

function getBiomeLotTexture(theme: BiomeTheme): THREE.CanvasTexture {
  if (theme === 'city') return getLotTarmacTexture();
  const cached = biomeLotTextures.get(theme);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 512 * 0.44, 30, 256, 256, 512 * 0.62);
    if (theme === 'meadow') {
      grad.addColorStop(0, '#dfe9e4');
      grad.addColorStop(0.65, '#d6e2dc');
      grad.addColorStop(1, '#c6d5ce');
    } else {
      grad.addColorStop(0, '#eee8e0');
      grad.addColorStop(0.65, '#e6dfd6');
      grad.addColorStop(1, '#d8cfc4');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  biomeLotTextures.set(theme, tex);
  return tex;
}

function getLockedBoomGateSignTexture(remainingToOpen: number): THREE.CanvasTexture {
  const cached = lockedBoomSignCache.get(remainingToOpen);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const w = 192;
    const h = 96;
    ctx.clearRect(0, 0, w, h);

    // Rounded warm amber-brown signpost with golden border
    ctx.beginPath();
    ctx.roundRect(8, 10, w - 16, h - 20, 20);
    ctx.fillStyle = '#b45309';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#fde68a';
    ctx.stroke();

    // Crisp vector padlock icon on left
    const lx = 54;
    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, 38, 12, Math.PI, 0, false);
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(lx - 16, 39, 32, 26, 6);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#78350f';
    ctx.stroke();

    // Keyhole detail
    ctx.fillStyle = '#78350f';
    ctx.beginPath();
    ctx.arc(lx, 49, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(lx - 1.8, 51, 3.6, 7);
    ctx.restore();

    // Crisp unlock threshold count on right
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(69, 26, 3, 0.6)';
    ctx.strokeText(String(remainingToOpen), 128, h / 2 + 2);
    ctx.fillText(String(remainingToOpen), 128, h / 2 + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  lockedBoomSignCache.set(remainingToOpen, tex);
  return tex;
}

export function applyBiomeTheme(rig: StaticArenaRig, theme: BiomeTheme): void {
  if (rig.currentBiome === theme) return;
  rig.currentBiome = theme;

  const plazaMat = rig.plazaFloor.material as THREE.MeshBasicMaterial;
  const lotMat = rig.lotFloor.material as THREE.MeshBasicMaterial;

  if (theme === 'meadow') {
    plazaMat.map = getMeadowGrassTexture();
    lotMat.map = getBiomeLotTexture('meadow');
    lotMat.color.setHex(0xe4e4e4);
  } else if (theme === 'sunset') {
    plazaMat.map = getSunsetPlazaTexture();
    lotMat.map = getBiomeLotTexture('sunset');
    lotMat.color.setHex(0xe4e4e4);
  } else {
    plazaMat.map = getPlazaTileTexture();
    lotMat.map = getBiomeLotTexture('city');
    lotMat.color.setHex(0xe4e4e4);
  }
  plazaMat.needsUpdate = true;
  lotMat.needsUpdate = true;

  // Per-biome studio lighting temperature updates
  const scene = rig.lotFloor.parent;
  if (scene) {
    const hemi = scene.getObjectByName('studioHemiLight');
    const sun = scene.getObjectByName('studioSunLight');
    const rim = scene.getObjectByName('studioRimLight');
    if (hemi instanceof THREE.HemisphereLight) {
      if (theme === 'meadow') {
        hemi.color.setHex(0xfffdf5);
        hemi.groundColor.setHex(0xc4d8be);
        hemi.intensity = 0.84;
      } else if (theme === 'sunset') {
        hemi.color.setHex(0xfff1df);
        hemi.groundColor.setHex(0xd8bea6);
        hemi.intensity = 0.82;
      } else {
        hemi.color.setHex(0xffffff);
        hemi.groundColor.setHex(0xb8cae2);
        hemi.intensity = 0.80;
      }
    }
    if (sun instanceof THREE.DirectionalLight) {
      if (theme === 'meadow') {
        sun.color.setHex(0xfff6e0);
        sun.intensity = 1.18;
      } else if (theme === 'sunset') {
        sun.color.setHex(0xffdeb6);
        sun.intensity = 1.18;
      } else {
        sun.color.setHex(0xfffef8);
        sun.intensity = 1.12;
      }
    }
    if (rim instanceof THREE.DirectionalLight) {
      if (theme === 'meadow') {
        rim.color.setHex(0xf2fbe8);
        rim.intensity = 0.24;
      } else if (theme === 'sunset') {
        rim.color.setHex(0xffd8bc);
        rim.intensity = 0.26;
      } else {
        rim.color.setHex(0xeef5ff);
        rim.intensity = 0.22;
      }
    }
  }

  // Tint planter foliage gently to echo meadow blossom or sunset golden hour
  const planterTint =
    theme === 'meadow' ? 0xffc6dc : theme === 'sunset' ? 0xffd7a3 : 0xffffff;
  for (const planter of rig.planters) {
    planter.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshLambertMaterial) {
            m.color.setHex(planterTint);
          }
        }
      }
    });
  }
}

export function applyRegionTheme(
  rig: StaticArenaRig,
  region: RegionThemeId,
  propTreeTemplate: THREE.Group | null,
  propAccentTemplate: THREE.Group | null,
): void {
  const def = REGION_DEFINITIONS[region];

  const plazaMat = rig.plazaFloor.material as THREE.MeshBasicMaterial;
  const lotMat = rig.lotFloor.material as THREE.MeshBasicMaterial;
  plazaMat.map = getRegionPlazaTexture(region);
  plazaMat.color.setHex(0xf2f2f2);
  plazaMat.needsUpdate = true;

  lotMat.map = getRegionLotTexture(region);
  lotMat.color.setHex(0xe8e8e8);
  lotMat.needsUpdate = true;

  const regionLotOuterHex: Record<RegionThemeId, string> = {
    east_asia: '#aebac9',
    south_asia: '#cca474',
    middle_east: '#d3b279',
    africa: '#ba8952',
    latin_america: '#b8a692',
    america: '#414d60',
  };
  const backdropMat = rig.lotBackdrop.material as THREE.MeshBasicMaterial;
  backdropMat.color.set(regionLotOuterHex[region]).multiply(new THREE.Color(0xe8e8e8));
  backdropMat.needsUpdate = true;

  const scene = rig.lotFloor.parent;
  if (scene instanceof THREE.Scene) {
    if (scene.background instanceof THREE.Color) {
      scene.background.set(def.skyBgHex);
    } else {
      scene.background = new THREE.Color(def.skyBgHex);
    }
  }

  if (rig.staticCurbs) {
    const curbMat = rig.staticCurbs.material as THREE.MeshLambertMaterial;
    curbMat.color.set(def.curbTintHex).lerp(new THREE.Color(0xffffff), 0.72);
    curbMat.needsUpdate = true;
  }

  // Tint planter foliage subtly toward region accent
  const planterTint = new THREE.Color(0xffffff).lerp(new THREE.Color(def.accentHex), 0.16);
  for (const planter of rig.planters) {
    planter.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshLambertMaterial) {
            m.color.copy(planterTint);
          }
        }
      }
    });
  }

  const scenerySig = `${region}|${propTreeTemplate?.uuid ?? 'fallback'}|${propAccentTemplate?.uuid ?? 'fallback'}`;
  if (rig.regionSceneryGroup.userData.scenerySig !== scenerySig) {
    rig.regionSceneryGroup.userData.scenerySig = scenerySig;
    clearRegionSceneryGroup(rig.regionSceneryGroup);

    if (!cachedFallbackPropShadowGeo) {
      cachedFallbackPropShadowGeo = new THREE.PlaneGeometry(0.95, 0.95);
      cachedFallbackPropShadowGeo.rotateX(-Math.PI / 2);
    }
    const shadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });

    const addShadow = (x: number, z: number, scale: number): void => {
      const shadow = new THREE.Mesh(cachedFallbackPropShadowGeo!, shadowMat);
      shadow.position.set(x, 0.014, z + 0.03);
      shadow.scale.setScalar(scale);
      shadow.castShadow = false;
      shadow.receiveShadow = false;
      shadow.userData.sceneryDisposableMat = true;
      rig.regionSceneryGroup.add(shadow);
    };

    const treeCoords: Array<[number, number, number]> = [
      [-5.45, -7.8, 0.85],
      [5.45, -7.8, 0.85],
      [-5.65, -10.8, 0.90],
      [5.65, -10.8, 0.90],
      [-5.25, -13.6, 0.82],
      [5.25, -13.6, 0.82],
    ];
    for (const [x, z, scale] of treeCoords) {
      const tree = propTreeTemplate
        ? propTreeTemplate.clone(true)
        : createFallbackRegionTree(region);
      tree.position.set(x, 0, z);
      tree.scale.setScalar(scale);
      tree.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = false;
          obj.receiveShadow = false;
        }
      });
      rig.regionSceneryGroup.add(tree);
      addShadow(x, z, 0.92 * scale);
    }

    const accentCoords: Array<[number, number, number]> = [
      [-4.95, -6.1, 0.82],
      [4.95, -6.1, 0.82],
      [-5.05, -9.2, 0.82],
      [5.05, -9.2, 0.82],
    ];
    for (const [x, z, scale] of accentCoords) {
      const accent = propAccentTemplate
        ? propAccentTemplate.clone(true)
        : createFallbackRegionAccent(region);
      accent.position.set(x, 0, z);
      accent.scale.setScalar(scale);
      if (x > 0) {
        accent.rotation.y = Math.PI;
      }
      accent.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = false;
          obj.receiveShadow = false;
        }
      });
      rig.regionSceneryGroup.add(accent);
      addShadow(x, z, 0.65 * scale);
    }
  }

  rig.currentRegion = region;
}

let cachedBoomPostMat: THREE.MeshLambertMaterial | null = null;
let cachedBoomCapMat: THREE.MeshLambertMaterial | null = null;
let cachedBoomBarMat: THREE.MeshLambertMaterial | null = null;
let cachedCrispWallAoTex: THREE.CanvasTexture | null = null;

function getCrispWallAOTexture(): THREE.CanvasTexture {
  if (cachedCrispWallAoTex) return cachedCrispWallAoTex;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    const grad = ctx.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0, 'rgba(22, 32, 52, 0.0)');
    grad.addColorStop(0.5, 'rgba(22, 32, 52, 0.44)');
    grad.addColorStop(1, 'rgba(22, 32, 52, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  cachedCrispWallAoTex = tex;
  return tex;
}

export function updateBoulderVisuals(
  rig: StaticArenaRig,
  bays: BaySlot[],
  forceRebuild = false,
): void {
  const regionKey = rig.currentRegion ?? 'base';
  const sig = `${regionKey}::${bays
    .map((slot, idx) => (slot.kind === 'boulder' ? `${idx}:${slot.remainingDepartures}` : ''))
    .filter(Boolean)
    .join('|')}`;
  if (!forceRebuild && rig.boulderGroup.userData.boulderSig === sig) return;
  rig.boulderGroup.userData.boulderSig = sig;

  while (rig.boulderGroup.children.length > 0) {
    rig.boulderGroup.remove(rig.boulderGroup.children[0]);
  }
  const boulderTintHex = rig.currentRegion
    ? REGION_DEFINITIONS[rig.currentRegion].boulderHex
    : null;
  bays.forEach((slot, idx) => {
    if (slot.kind !== 'boulder') return;
    const bx = ALL_BAY_X[idx];
    if (bx === undefined) return;
    const boulder = assetLibrary.createBoulderInstance(slot.remainingDepartures);
    boulder.position.set(bx, 0.145, BAY_Z);
    boulder.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        if (boulderTintHex) {
          if (obj.material instanceof THREE.MeshLambertMaterial || obj.material instanceof THREE.MeshStandardMaterial) {
            const clonedMat = obj.material.clone();
            clonedMat.color.lerp(new THREE.Color(boulderTintHex), 0.45);
            obj.material = clonedMat;
          }
        }
      }
    });
    rig.boulderGroup.add(boulder);
  });
}

export function updateFeederGateVisuals(
  rig: StaticArenaRig,
  trackRig: TrackGeometryRig,
  gates: FeederGateState[],
  boardedPassengers: number,
): void {
  trackRig.closedGateArms = {
    left: Boolean(gates?.some((g) => g.arm === 'left' && !g.unlocked)),
    right: Boolean(gates?.some((g) => g.arm === 'right' && !g.unlocked)),
  };

  const sig =
    !gates || gates.length === 0
      ? 'none'
      : gates
          .map((g) => {
            const rem = g.unlocked ? 0 : Math.max(0, g.unlockAfterBoarded - boardedPassengers);
            return `${g.arm}:${g.unlocked ? 1 : 0}:${rem}:${trackRig.shape}`;
          })
          .join('|');
  if (rig.feederGateGroup.userData.gateSig === sig) return;
  rig.feederGateGroup.userData.gateSig = sig;

  while (rig.feederGateGroup.children.length > 0) {
    rig.feederGateGroup.remove(rig.feederGateGroup.children[0]);
  }
  if (!gates || gates.length === 0) return;

  if (!cachedBoomPostMat) {
    cachedBoomPostMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
  }
  if (!cachedBoomCapMat) {
    cachedBoomCapMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
  }
  if (!cachedBoomBarMat) {
    cachedBoomBarMat = new THREE.MeshLambertMaterial({
      map: getBoomStripeTexture(),
      emissive: 0x18181b,
      emissiveIntensity: 0.08,
    });
  }
  const postMat = cachedBoomPostMat;
  const capMat = cachedBoomCapMat;
  const barMat = cachedBoomBarMat;

  for (const gate of gates) {
    const spline = gate.arm === 'left' ? trackRig.leftFeederSpline : trackRig.rightFeederSpline;
    const t = 0.21;
    const center = spline.getPointAt(t);
    const tan = spline.getTangentAt(t).normalize();

    const gateRoot = new THREE.Group();
    gateRoot.name = `feederGate_${gate.arm}`;
    gateRoot.position.set(center.x, 0.05, center.z);
    // Align local +X across the feeder channel (perp) and local +Z along the feeder tangent
    gateRoot.rotation.y = Math.atan2(tan.x, tan.z);

    const span = trackRig.channelHalfWidth * 2 + 0.18;
    const halfSpan = span / 2;

    // Two crisp dark-steel crossing stanchion posts on the curbs (elevated cleanly above passenger head height)
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 0.94, 10), postMat);
      post.position.set(side * halfSpan, 0.47, 0);
      post.castShadow = false;
      post.receiveShadow = false;
      gateRoot.add(post);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), capMat);
      cap.position.set(side * halfSpan, 0.95, 0);
      cap.castShadow = false;
      cap.receiveShadow = false;
      gateRoot.add(cap);
    }

    // Pivot on outer stanchion (+~0.38u higher than old 0.44) so barrier clears passenger heads & reads from top-down!
    const pivotSide = gate.arm === 'left' ? -1 : 1;
    const pivot = new THREE.Group();
    pivot.position.set(pivotSide * halfSpan, 0.82, 0);
    if (gate.unlocked) {
      pivot.rotation.z = pivotSide === -1 ? 1.25 : -1.25;
    }

    const barLen = span - 0.04;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(barLen, 0.15, 0.20), barMat);
    bar.position.set(-pivotSide * (barLen / 2), 0, 0);
    bar.castShadow = false;
    bar.receiveShadow = false;
    pivot.add(bar);
    gateRoot.add(pivot);

    if (!gate.unlocked) {
      const remaining = Math.max(0, gate.unlockAfterBoarded - boardedPassengers);
      const sign = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getLockedBoomGateSignTexture(remaining),
          transparent: true,
          depthTest: false,
        }),
      );
      sign.scale.set(1.02, 0.54, 1);
      sign.position.set(0, 1.32, 0);
      sign.renderOrder = 26;
      gateRoot.add(sign);
    }

    rig.feederGateGroup.add(gateRoot);
  }
}

export function updateBayPadVisuals(bayPads: THREE.Mesh[], unlockedCount: number): void {
  const stdTex = getStandardBayTexture();
  const lockedTex = getLockedBayTexture();
  bayPads.forEach((pad, idx) => {
    const isLocked = idx >= unlockedCount;
    if (pad.userData.locked !== isLocked) {
      pad.userData.locked = isLocked;
      const mat = pad.material as THREE.MeshBasicMaterial;
      mat.map = isLocked ? lockedTex : stdTex;
      mat.needsUpdate = true;
    }
  });
}

interface ShapeBlueprint {
  centerPts: THREE.Vector3[];
  leftMergeU: number;
  rightMergeU: number;
  leftJuncU: number;
  rightJuncU: number;
  leftInnerStopU: number;
  rightInnerStopU: number;
  gateHalfU: number;
  leftFeederX: number;
  rightFeederX: number;
}

function getShapeBlueprint(shape: TrackShape): ShapeBlueprint {
  if (shape === 'capsule') {
    // Wide stadium / rounded-rectangle racetrack loop
    const cz = -6.28;
    const halfS = 1.38;
    const r = 1.56;
    const pts: THREE.Vector3[] = [];
    // Bottom straight right-to-left (starting at u=0 bottom gate)
    for (let i = 0; i < 6; i++) pts.push(new THREE.Vector3(-(i / 6) * halfS, 0, cz + r));
    // Left semicircle (bottom -> top)
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI * 0.5 + (i / 16) * Math.PI;
      pts.push(new THREE.Vector3(-halfS + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
    }
    // Top straight left-to-right
    for (let i = 1; i < 12; i++) pts.push(new THREE.Vector3(-halfS + (i / 12) * halfS * 2, 0, cz - r));
    // Right semicircle (top -> bottom)
    for (let i = 0; i <= 16; i++) {
      const a = -Math.PI * 0.5 + (i / 16) * Math.PI;
      pts.push(new THREE.Vector3(halfS + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
    }
    // Bottom straight back to gate
    for (let i = 1; i < 6; i++) pts.push(new THREE.Vector3(halfS * (1 - i / 6), 0, cz + r));

    return {
      centerPts: pts,
      leftMergeU: 0.22,
      rightMergeU: 0.78,
      leftJuncU: 0.17,
      rightJuncU: 0.83,
      leftInnerStopU: 0.30,
      rightInnerStopU: 0.70,
      gateHalfU: 0.044,
      leftFeederX: -4.46,
      rightFeederX: 4.46,
    };
  }

  if (shape === 'heart') {
    // Iconic Heart Loop with crisp sculpted top cleft & bottom gate point (ZERO cleft pinch!)
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.38, 0, -5.06),
      new THREE.Vector3(-2.58, 0, -5.94),
      new THREE.Vector3(-3.18, 0, -7.12),
      new THREE.Vector3(-2.98, 0, -8.38),
      new THREE.Vector3(-2.12, 0, -9.08),
      new THREE.Vector3(-1.08, 0, -8.78),
      new THREE.Vector3(0.0, 0, -8.12),
      new THREE.Vector3(1.08, 0, -8.78),
      new THREE.Vector3(2.12, 0, -9.08),
      new THREE.Vector3(2.98, 0, -8.38),
      new THREE.Vector3(3.18, 0, -7.12),
      new THREE.Vector3(2.58, 0, -5.94),
      new THREE.Vector3(1.38, 0, -5.06),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.20,
      rightMergeU: 0.80,
      leftJuncU: 0.15,
      rightJuncU: 0.85,
      leftInnerStopU: 0.28,
      rightInnerStopU: 0.72,
      gateHalfU: 0.040,
      leftFeederX: -4.54,
      rightFeederX: 4.54,
    };
  }

  if (shape === 'arch') {
    // Tall Gothic Dome / Rounded Triangle Peak loop
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.42, 0, -4.86),
      new THREE.Vector3(-2.62, 0, -5.56),
      new THREE.Vector3(-2.78, 0, -6.72),
      new THREE.Vector3(-2.14, 0, -7.96),
      new THREE.Vector3(-1.14, 0, -8.92),
      new THREE.Vector3(0.0, 0, -9.32),
      new THREE.Vector3(1.14, 0, -8.92),
      new THREE.Vector3(2.14, 0, -7.96),
      new THREE.Vector3(2.78, 0, -6.72),
      new THREE.Vector3(2.62, 0, -5.56),
      new THREE.Vector3(1.42, 0, -4.86),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.19,
      rightMergeU: 0.81,
      leftJuncU: 0.14,
      rightJuncU: 0.86,
      leftInnerStopU: 0.27,
      rightInnerStopU: 0.73,
      gateHalfU: 0.042,
      leftFeederX: -4.46,
      rightFeederX: 4.46,
    };
  }

  if (shape === 'kidney') {
    // Asymmetric High-Left Wave / Kidney Loop
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.58, 0, -4.92),
      new THREE.Vector3(-2.72, 0, -5.88),
      new THREE.Vector3(-2.88, 0, -7.36),
      new THREE.Vector3(-2.48, 0, -8.84),
      new THREE.Vector3(-1.26, 0, -9.42),
      new THREE.Vector3(0.04, 0, -8.94),
      new THREE.Vector3(0.68, 0, -7.68),
      new THREE.Vector3(1.68, 0, -7.12),
      new THREE.Vector3(2.76, 0, -6.58),
      new THREE.Vector3(2.62, 0, -5.36),
      new THREE.Vector3(1.42, 0, -4.84),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.17,
      rightMergeU: 0.83,
      leftJuncU: 0.13,
      rightJuncU: 0.87,
      leftInnerStopU: 0.25,
      rightInnerStopU: 0.74,
      gateHalfU: 0.040,
      leftFeederX: -4.48,
      rightFeederX: 4.48,
    };
  }

  if (shape === 'clover') {
    // 4-Lobe Rounded Clover / Shamrock Loop with smooth waist pinches & wide lobes
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.48, 0, -4.84),
      new THREE.Vector3(-2.78, 0, -5.36),
      new THREE.Vector3(-3.04, 0, -6.30),
      new THREE.Vector3(-2.36, 0, -7.02),
      new THREE.Vector3(-3.00, 0, -7.82),
      new THREE.Vector3(-2.72, 0, -8.88),
      new THREE.Vector3(-1.40, 0, -9.28),
      new THREE.Vector3(0.0, 0, -8.58),
      new THREE.Vector3(1.40, 0, -9.28),
      new THREE.Vector3(2.72, 0, -8.88),
      new THREE.Vector3(3.00, 0, -7.82),
      new THREE.Vector3(2.36, 0, -7.02),
      new THREE.Vector3(3.04, 0, -6.30),
      new THREE.Vector3(2.78, 0, -5.36),
      new THREE.Vector3(1.48, 0, -4.84),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.19,
      rightMergeU: 0.81,
      leftJuncU: 0.14,
      rightJuncU: 0.86,
      leftInnerStopU: 0.27,
      rightInnerStopU: 0.73,
      gateHalfU: 0.040,
      leftFeederX: -4.52,
      rightFeederX: 4.52,
    };
  }

  if (shape === 'diamond') {
    // Crisp Rounded-Tip Diamond / Kite Loop
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.38, 0, -5.28),
      new THREE.Vector3(-2.68, 0, -6.22),
      new THREE.Vector3(-3.16, 0, -7.02),
      new THREE.Vector3(-2.68, 0, -7.82),
      new THREE.Vector3(-1.38, 0, -8.76),
      new THREE.Vector3(0.0, 0, -9.34),
      new THREE.Vector3(1.38, 0, -8.76),
      new THREE.Vector3(2.68, 0, -7.82),
      new THREE.Vector3(3.16, 0, -7.02),
      new THREE.Vector3(2.68, 0, -6.22),
      new THREE.Vector3(1.38, 0, -5.28),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.24,
      rightMergeU: 0.76,
      leftJuncU: 0.18,
      rightJuncU: 0.82,
      leftInnerStopU: 0.31,
      rightInnerStopU: 0.69,
      gateHalfU: 0.042,
      leftFeederX: -4.56,
      rightFeederX: 4.56,
    };
  }

  if (shape === 'bowtie') {
    // Iconic Bowtie / Hourglass Loop with wide flared wings & pinched center
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.98),
      new THREE.Vector3(-1.38, 0, -4.74),
      new THREE.Vector3(-2.76, 0, -5.02),
      new THREE.Vector3(-3.10, 0, -6.18),
      new THREE.Vector3(-3.10, 0, -7.72),
      new THREE.Vector3(-2.76, 0, -8.88),
      new THREE.Vector3(-1.38, 0, -9.16),
      new THREE.Vector3(0.0, 0, -8.46),
      new THREE.Vector3(1.38, 0, -9.16),
      new THREE.Vector3(2.76, 0, -8.88),
      new THREE.Vector3(3.10, 0, -7.72),
      new THREE.Vector3(3.10, 0, -6.18),
      new THREE.Vector3(2.76, 0, -5.02),
      new THREE.Vector3(1.38, 0, -4.74),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.22,
      rightMergeU: 0.78,
      leftJuncU: 0.17,
      rightJuncU: 0.83,
      leftInnerStopU: 0.29,
      rightInnerStopU: 0.71,
      gateHalfU: 0.040,
      leftFeederX: -4.54,
      rightFeederX: 4.54,
    };
  }

  if (shape === 'crown') {
    // 3-Peaked Royal Crown Loop with sturdy base & three sculpted top spires
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.52, 0, -4.80),
      new THREE.Vector3(-2.68, 0, -5.18),
      new THREE.Vector3(-3.04, 0, -6.54),
      new THREE.Vector3(-3.16, 0, -8.14),
      new THREE.Vector3(-2.54, 0, -8.92),
      new THREE.Vector3(-1.40, 0, -8.24),
      new THREE.Vector3(0.0, 0, -9.32),
      new THREE.Vector3(1.40, 0, -8.24),
      new THREE.Vector3(2.54, 0, -8.92),
      new THREE.Vector3(3.16, 0, -8.14),
      new THREE.Vector3(3.04, 0, -6.54),
      new THREE.Vector3(2.68, 0, -5.18),
      new THREE.Vector3(1.52, 0, -4.80),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.20,
      rightMergeU: 0.80,
      leftJuncU: 0.15,
      rightJuncU: 0.85,
      leftInnerStopU: 0.28,
      rightInnerStopU: 0.72,
      gateHalfU: 0.040,
      leftFeederX: -4.54,
      rightFeederX: 4.54,
    };
  }

  if (shape === 'wave') {
    // Undulating Double-Crest S-Wave Loop
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(0.0, 0, -4.72),
      new THREE.Vector3(-1.44, 0, -4.80),
      new THREE.Vector3(-2.76, 0, -5.36),
      new THREE.Vector3(-3.10, 0, -6.58),
      new THREE.Vector3(-2.54, 0, -7.86),
      new THREE.Vector3(-1.42, 0, -8.94),
      new THREE.Vector3(-0.14, 0, -8.52),
      new THREE.Vector3(0.96, 0, -7.86),
      new THREE.Vector3(2.16, 0, -8.46),
      new THREE.Vector3(3.06, 0, -7.54),
      new THREE.Vector3(2.96, 0, -6.04),
      new THREE.Vector3(1.72, 0, -4.92),
    ];
    return {
      centerPts: pts,
      leftMergeU: 0.19,
      rightMergeU: 0.81,
      leftJuncU: 0.14,
      rightJuncU: 0.86,
      leftInnerStopU: 0.27,
      rightInnerStopU: 0.73,
      gateHalfU: 0.040,
      leftFeederX: -4.54,
      rightFeederX: 4.54,
    };
  }

  // Default: Classic Compact Oval (snugged so 4-per-squad rows stay lush)
  const cz = -5.98;
  const rx = 1.88;
  const rz = 1.28;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 64; i++) {
    const theta = (i / 64) * Math.PI * 2;
    pts.push(new THREE.Vector3(-rx * Math.sin(theta), 0, cz + rz * Math.cos(theta)));
  }
  return {
    centerPts: pts,
    leftMergeU: 0.23,
    rightMergeU: 0.77,
    leftJuncU: 0.18,
    rightJuncU: 0.82,
    leftInnerStopU: 0.30,
    rightInnerStopU: 0.70,
    gateHalfU: 0.045,
    leftFeederX: -4.28,
    rightFeederX: 4.28,
  };
}

/**
 * Builds a complete, cleanly disposable 3D track group + math rig for any of the 10 loop shapes:
 * `oval`, `capsule`, `heart`, `arch`, `kidney`, `clover`, `diamond`, `bowtie`, `crown`, or `wave`.
 */
export function buildTrackShapeGroup(shape: TrackShape): {
  group: THREE.Group;
  rig: TrackGeometryRig;
} {
  const group = new THREE.Group();
  group.name = `trackShape_${shape}`;

  const hw = TRACK_HALF_WIDTH;
  const bp = getShapeBlueprint(shape);

  const trackFloorMat = new THREE.MeshBasicMaterial({ color: 0x525b70 });
  const whiteWallMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 0.10,
  });
  const wallAoMat = new THREE.MeshBasicMaterial({
    map: getCrispWallAOTexture(),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const trackFloorGeos: THREE.BufferGeometry[] = [];
  const curbGeos: THREE.BufferGeometry[] = [];
  const wallAoGeos: THREE.BufferGeometry[] = [];

  const loopCurve = new THREE.CatmullRomCurve3(bp.centerPts, true, 'centripetal');
  const loopCurveLen = loopCurve.getLength();

  // Compute smooth outward normals along 96 uniform arc-length samples
  const SAMPLES = 96;
  const centers: THREE.Vector3[] = [];
  const outNormals: THREE.Vector3[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const u = i / SAMPLES;
    const pt = loopCurve.getPointAt(u);
    const fwd = loopCurve.getTangentAt(u).normalize();
    // For CLOCKWISE curve in XZ, outward normal pointing away from island center is (fwd.z, 0, -fwd.x)
    const outN = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
    centers.push(pt);
    outNormals.push(outN);
  }

  // Smooth the outward normals gently (2-pass neighbor average) so tight bends like heart cleft / arch peak stay buttery!
  for (let pass = 0; pass < 2; pass++) {
    const nextN: THREE.Vector3[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const prev = outNormals[(i - 1 + SAMPLES) % SAMPLES];
      const cur = outNormals[i];
      const nxt = outNormals[(i + 1) % SAMPLES];
      nextN.push(new THREE.Vector3().add(prev).addScaledVector(cur, 2).add(nxt).normalize());
    }
    for (let i = 0; i < SAMPLES; i++) outNormals[i] = nextN[i];
  }

  const sampleOffsetCurve = (dr: number): THREE.CatmullRomCurve3 => {
    const pts = centers.map((c, i) => c.clone().addScaledVector(outNormals[i], dr));
    return new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  };

  // 4 concentric CLOCKWISE lane curves (innermost dr=-0.54 .. outermost dr=+0.54)
  const loopLaneCurves = OVAL_LANE_DR.map((dr) => sampleOffsetCurve(dr));
  const loopLaneLens = loopLaneCurves.map((c) => c.getLength());

  // Closed loop floor ribbon (sits cleanly at y=0.048 above feeder ribbons at y=0.032 -> ZERO Z-fighting!)
  trackFloorGeos.push(buildClosedTrackRibbonGeo(centers, outNormals, hw, 0.048));

  // Inner Island White Curb (at -hw)
  const innerWallCurve = sampleOffsetCurve(-hw);
  pushArchitecturalCurbGeos(curbGeos, wallAoGeos, innerWallCurve, 80);

  // Outer Bottom White Curbs (left & right of the clean bottom gate opening)
  const outerWallCurve = sampleOffsetCurve(hw);
  const leftBottomPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const u = bp.gateHalfU + (i / 20) * (bp.leftJuncU - bp.gateHalfU);
    leftBottomPts.push(outerWallCurve.getPointAt(u));
  }
  pushArchitecturalCurbGeos(curbGeos, wallAoGeos, new THREE.CatmullRomCurve3(leftBottomPts, false, 'centripetal'), 28);

  const rightBottomPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const u = (1 - bp.gateHalfU) - (i / 20) * ((1 - bp.gateHalfU) - bp.rightJuncU);
    rightBottomPts.push(outerWallCurve.getPointAt(u));
  }
  pushArchitecturalCurbGeos(curbGeos, wallAoGeos, new THREE.CatmullRomCurve3(rightBottomPts, false, 'centripetal'), 28);

  // Direct side-plugging feeder splines sweeping gracefully off top corners!
  const leftMergePt = loopCurve.getPointAt(bp.leftMergeU);
  const rightMergePt = loopCurve.getPointAt(bp.rightMergeU);
  const leftOutPt = outerWallCurve.getPointAt(bp.leftMergeU);
  const rightOutPt = outerWallCurve.getPointAt(bp.rightMergeU);

  const leftFeederSpline = new THREE.CatmullRomCurve3(
    [
      leftMergePt.clone(),
      new THREE.Vector3(leftOutPt.x - 0.52, 0, leftOutPt.z - 0.12),
      new THREE.Vector3(bp.leftFeederX, 0, leftOutPt.z - 1.25),
      new THREE.Vector3(bp.leftFeederX - 0.14, 0, -9.8),
      new THREE.Vector3(bp.leftFeederX + 0.15, 0, -13.5),
      new THREE.Vector3(bp.leftFeederX + 0.58, 0, -18.2),
      new THREE.Vector3(bp.leftFeederX + 1.05, 0, -23.0),
    ],
    false,
    'centripetal',
  );

  const rightFeederSpline = new THREE.CatmullRomCurve3(
    [
      rightMergePt.clone(),
      new THREE.Vector3(rightOutPt.x + 0.52, 0, rightOutPt.z - 0.12),
      new THREE.Vector3(bp.rightFeederX, 0, rightOutPt.z - 1.25),
      new THREE.Vector3(bp.rightFeederX + 0.14, 0, -9.8),
      new THREE.Vector3(bp.rightFeederX - 0.15, 0, -13.5),
      new THREE.Vector3(bp.rightFeederX - 0.58, 0, -18.2),
      new THREE.Vector3(bp.rightFeederX - 1.05, 0, -23.0),
    ],
    false,
    'centripetal',
  );

  const feederSplineLen = Math.min(leftFeederSpline.getLength(), rightFeederSpline.getLength());

  trackFloorGeos.push(buildRibbonFloorGeo(leftFeederSpline, hw, 56, 0.032));
  trackFloorGeos.push(buildRibbonFloorGeo(rightFeederSpline, hw, 56, 0.032));

  // Clean bottom gate apron transition pad
  const gatePadGeo = new THREE.PlaneGeometry(1.42, 0.78);
  gatePadGeo.rotateX(-Math.PI / 2);
  gatePadGeo.translate(0, 0.056, -4.18);
  trackFloorGeos.push(gatePadGeo);

  // Feeder OUTER white rails with crisp horizontal collar meeting the bottom oval curb!
  const leftJuncPt = leftBottomPts[leftBottomPts.length - 1];
  const rightJuncPt = rightBottomPts[rightBottomPts.length - 1];
  const buildFeederOuterRail = (
    spline: THREE.CatmullRomCurve3,
    juncPt: THREE.Vector3,
    sideSign: -1 | 1,
  ): void => {
    const pts: THREE.Vector3[] = [];
    for (let i = 34; i >= 4; i--) {
      const t = i / 34;
      const p = spline.getPointAt(t);
      const tan = spline.getTangentAt(t).normalize();
      // Offset toward outer screen edge
      const perp = new THREE.Vector3(-tan.z, 0, tan.x);
      if (perp.x * sideSign < 0) perp.negate();
      pts.push(p.clone().addScaledVector(perp, hw));
    }
    const lastSplineOut = pts[pts.length - 1];
    pts.push(new THREE.Vector3(lastSplineOut.x * 0.78 + juncPt.x * 0.22, 0, juncPt.z));
    pts.push(juncPt.clone());
    pushArchitecturalCurbGeos(curbGeos, wallAoGeos, new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 52);
  };
  buildFeederOuterRail(leftFeederSpline, leftJuncPt, -1);
  buildFeederOuterRail(rightFeederSpline, rightJuncPt, 1);

  // Feeder INNER white rails stopping cleanly at the upper flank shoulders
  const leftInnerStop = outerWallCurve.getPointAt(bp.leftInnerStopU);
  const rightInnerStop = outerWallCurve.getPointAt(bp.rightInnerStopU);
  const buildFeederInnerRail = (
    spline: THREE.CatmullRomCurve3,
    stopPt: THREE.Vector3,
    sideSign: -1 | 1,
  ): void => {
    const pts: THREE.Vector3[] = [];
    for (let i = 28; i >= 5; i--) {
      const t = i / 28;
      const p = spline.getPointAt(t);
      const tan = spline.getTangentAt(t).normalize();
      const perp = new THREE.Vector3(-tan.z, 0, tan.x);
      if (perp.x * sideSign > 0) perp.negate();
      pts.push(p.clone().addScaledVector(perp, hw));
    }
    pts.push(stopPt.clone());
    pushArchitecturalCurbGeos(curbGeos, wallAoGeos, new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 40);
  };
  buildFeederInnerRail(leftFeederSpline, leftInnerStop, -1);
  buildFeederInnerRail(rightFeederSpline, rightInnerStop, 1);

  const mergedTrackFloorGeo = normalizeAndMerge(trackFloorGeos);
  if (mergedTrackFloorGeo) {
    const floorMesh = new THREE.Mesh(mergedTrackFloorGeo, trackFloorMat);
    floorMesh.castShadow = false;
    floorMesh.receiveShadow = false;
    group.add(floorMesh);
  }

  const mergedCurbGeo = normalizeAndMerge(curbGeos);
  if (mergedCurbGeo) {
    const curbMesh = new THREE.Mesh(mergedCurbGeo, whiteWallMat);
    curbMesh.castShadow = false;
    curbMesh.receiveShadow = false;
    group.add(curbMesh);
  }

  const mergedWallAoGeo = normalizeAndMerge(wallAoGeos);
  if (mergedWallAoGeo) {
    const aoMesh = new THREE.Mesh(mergedWallAoGeo, wallAoMat);
    aoMesh.castShadow = false;
    aoMesh.receiveShadow = false;
    group.add(aoMesh);
  }

  return {
    group,
    rig: {
      shape,
      channelHalfWidth: hw,
      loopCurve,
      loopCurveLen,
      loopLaneCurves,
      loopLaneLens,
      rightFeederSpline,
      leftFeederSpline,
      feederSplineLen,
      rightMergeS: bp.rightMergeU * loopCurveLen,
      leftMergeS: bp.leftMergeU * loopCurveLen,
    },
  };
}

export function disposeTrackGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

export function setBayHighlightColor(
  bayHighlights: THREE.Mesh[],
  bayIndex: number,
  color: ColorId | null,
): void {
  const mesh = bayHighlights[bayIndex];
  if (!mesh) return;
  const mat = mesh.material as THREE.MeshBasicMaterial;
  if (!color) {
    mesh.visible = false;
    mat.opacity = 0;
  } else {
    mat.color.setHex(CANDY_PALETTE[color].num);
    mat.opacity = 0.92;
    mesh.visible = true;
  }
}

function createTrapezoidApronShape(
  topW: number,
  botW: number,
  height: number,
  topCornerR: number,
): THREE.Shape {
  const htw = topW / 2;
  const hbw = botW / 2;
  const hh = height / 2;
  const r = topCornerR;
  const shape = new THREE.Shape();
  shape.moveTo(-htw + r, -hh);
  shape.lineTo(htw - r, -hh);
  shape.quadraticCurveTo(htw, -hh, htw + r * 0.55, -hh + r);
  shape.lineTo(hbw, hh);
  shape.lineTo(-hbw, hh);
  shape.lineTo(-htw - r * 0.55, -hh + r);
  shape.quadraticCurveTo(-htw, -hh, -htw + r, -hh);
  shape.closePath();
  return shape;
}

function buildClosedTrackRibbonGeo(
  centers: THREE.Vector3[],
  outNormals: THREE.Vector3[],
  halfWidth: number,
  y: number,
): THREE.BufferGeometry {
  const n = centers.length;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const c = centers[idx];
    const nOut = outNormals[idx];
    const inner = c.clone().addScaledVector(nOut, -halfWidth);
    const outer = c.clone().addScaledVector(nOut, halfWidth);
    positions.push(inner.x, y, inner.z, outer.x, y, outer.z);
    if (i < n) {
      const b = i * 2;
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildRibbonFloorGeo(
  spline: THREE.CatmullRomCurve3,
  halfWidth: number,
  samples: number,
  y: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = spline.getPointAt(t);
    const tan = spline.getTangentAt(t).normalize();
    const perp = new THREE.Vector3(-tan.z, 0, tan.x);
    const l = pt.clone().addScaledVector(perp, -halfWidth);
    const r = pt.clone().addScaledVector(perp, halfWidth);
    positions.push(l.x, y, l.z, r.x, y, r.z);
    if (i < samples) {
      const b = i * 2;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function pushArchitecturalCurbGeos(
  curbGeos: THREE.BufferGeometry[],
  wallAoGeos: THREE.BufferGeometry[],
  curve: THREE.CatmullRomCurve3,
  samples: number,
): void {
  const hw = 0.068;
  const h = 0.26;
  const b = 0.025;
  const profile: Array<[number, number]> = [
    [-hw, 0.0],
    [-hw, h - b],
    [-hw + b, h],
    [hw - b, h],
    [hw, h - b],
    [hw, 0.0],
  ];
  const pLen = profile.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= samples; i++) {
    const t = i === samples && curve.closed ? 0 : i / samples;
    const pt = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    const perp = new THREE.Vector3(-tan.z, 0, tan.x);

    for (let j = 0; j < pLen; j++) {
      const [px, py] = profile[j];
      positions.push(pt.x + perp.x * px, py, pt.z + perp.z * px);
    }

    if (i < samples) {
      const rowA = i * pLen;
      const rowB = (i + 1) * pLen;
      for (let j = 0; j < pLen - 1; j++) {
        indices.push(rowA + j, rowA + j + 1, rowB + j);
        indices.push(rowA + j + 1, rowB + j + 1, rowB + j);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  curbGeos.push(geo);

  // Crisper baked wall-to-floor ambient occlusion ribbon grounding the curb cleanly onto the tiled plaza
  const aoHalfW = 0.22;
  const aoPos: number[] = [];
  const aoUv: number[] = [];
  const aoIdx: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i === samples && curve.closed ? 0 : i / samples;
    const pt = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    const perp = new THREE.Vector3(-tan.z, 0, tan.x);
    const l = pt.clone().addScaledVector(perp, -aoHalfW);
    const r = pt.clone().addScaledVector(perp, aoHalfW);
    aoPos.push(l.x, 0.016, l.z, r.x, 0.016, r.z);
    aoUv.push(0, i / samples, 1, i / samples);
    if (i < samples) {
      const base = i * 2;
      aoIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  const aoGeo = new THREE.BufferGeometry();
  aoGeo.setAttribute('position', new THREE.Float32BufferAttribute(aoPos, 3));
  aoGeo.setAttribute('uv', new THREE.Float32BufferAttribute(aoUv, 2));
  aoGeo.setIndex(aoIdx);
  wallAoGeos.push(aoGeo);
}

function createBayHighlightTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 160, 256);
    ctx.beginPath();
    const x = 10;
    const y = 10;
    const w = 140;
    const h = 236;
    const r = 28;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
