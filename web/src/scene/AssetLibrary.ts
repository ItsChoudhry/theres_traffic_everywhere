import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ColorId, Direction, VehicleKind } from '../engine/types';
import { REGION_DEFINITIONS, type RegionThemeId } from './RegionRegistry';
import {
  angleDegToYaw,
  CANDY_PALETTE,
  directionToYaw,
  getAmbulanceCountdownTexture,
  getAmbulanceRoofArrowTexture,
  getBidirectionalArrowTexture,
  getContactShadowTexture,
  getGarageCountTexture,
  getIceCountTexture,
  getMysteryBadgeTexture,
  getRoofArrowTexture,
  getTunnelArrowTexture,
} from './palette3d';

export type AssetName =
  | 'car'
  | 'bus'
  | 'van'
  | 'coach'
  | 'limo'
  | 'ambulance'
  | 'passenger'
  | 'passenger_suit'
  | 'passenger_medic'
  | 'boulder'
  | 'garage'
  | 'wall'
  | 'planter'
  | 'streetlamp';

export interface VehicleDimensions {
  /** Native exported GLB width (X), height (Y), length (Z) */
  nativeW: number;
  nativeH: number;
  nativeL: number;
  /** Roof arrow mount Y in native model coordinates */
  arrowY: number;
  /** Roof arrow center Z in native model coordinates */
  arrowZ: number;
  /** Roof arrow plane width / length in native model coordinates */
  arrowW: number;
  arrowL: number;
}

/**
 * Canonical native dimensions matching `assets/blender/build_assets.py`.
 * Lot, driving, and bay states ALL share the exact same `.glb` geometry so there
 * is ZERO model swap when tapping a vehicle!
 */
export const VEHICLE_NATIVE_SPECS: Record<VehicleKind, VehicleDimensions> = {
  car: {
    nativeW: 0.88,
    nativeH: 0.72,
    nativeL: 1.84,
    arrowY: 0.730,
    arrowZ: 0.17,
    arrowW: 0.45,
    arrowL: 0.60,
  },
  van: {
    nativeW: 0.86,
    nativeH: 0.74,
    nativeL: 2.36,
    arrowY: 0.754,
    arrowZ: 0.10,
    arrowW: 0.50,
    arrowL: 1.04,
  },
  bus: {
    nativeW: 0.92,
    nativeH: 0.82,
    nativeL: 2.82,
    arrowY: 0.832,
    arrowZ: 0.04,
    arrowW: 0.52,
    arrowL: 1.28,
  },
  coach: {
    nativeW: 0.90,
    nativeH: 1.05,
    nativeL: 3.76,
    arrowY: 1.062,
    arrowZ: 0.04,
    arrowW: 0.54,
    arrowL: 1.56,
  },
  limo: {
    nativeW: 0.88,
    nativeH: 0.69,
    nativeL: 3.82,
    arrowY: 0.706,
    arrowZ: 0.14,
    arrowW: 0.48,
    arrowL: 1.48,
  },
  ambulance: {
    nativeW: 0.88,
    nativeH: 0.82,
    nativeL: 1.88,
    arrowY: 0.788,
    arrowZ: 0.28,
    arrowW: 0.44,
    arrowL: 0.56,
  },
  bulldozer: {
    nativeW: 0.88,
    nativeH: 0.78,
    nativeL: 1.84,
    arrowY: 0.805,
    arrowZ: 0.22,
    arrowW: 0.44,
    arrowL: 0.56,
  },
  fireTruck: {
    nativeW: 0.92,
    nativeH: 0.86,
    nativeL: 2.82,
    arrowY: 0.935,
    arrowZ: 0.14,
    arrowW: 0.50,
    arrowL: 1.18,
  },
};

export interface BayScaleSpec {
  /** Uniform-friendly target scale for parked vehicles inside boarding bays */
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export interface VehicleArchetypeParts {
  bodyGeo: THREE.BufferGeometry | null;
  glassGeo: THREE.BufferGeometry | null;
  trimGeo: THREE.BufferGeometry | null;
  bodyInstancedMat: THREE.Material;
  glassMat: THREE.Material;
  trimMat: THREE.Material | null;
}

export function getBayScaleSpec(kind: VehicleKind): BayScaleSpec {
  if (kind === 'coach') return { scaleX: 0.72, scaleY: 0.68, scaleZ: 0.42 };
  if (kind === 'limo') return { scaleX: 0.66, scaleY: 0.62, scaleZ: 0.40 };
  if (kind === 'bus' || kind === 'fireTruck') return { scaleX: 0.68, scaleY: 0.66, scaleZ: 0.50 };
  if (kind === 'van') return { scaleX: 0.62, scaleY: 0.59, scaleZ: 0.44 };
  if (kind === 'ambulance') return { scaleX: 0.58, scaleY: 0.55, scaleZ: 0.42 };
  return { scaleX: 0.56, scaleY: 0.52, scaleZ: 0.40 };
}

export function getLotScaleSpec(kind: VehicleKind, cellSize: number): BayScaleSpec {
  const native = VEHICLE_NATIVE_SPECS[kind];
  // Visual footprints stay strictly inside Rust Obb2D collision extents (plus swept EPS_R buffer)
  // so vehicles that even slightly look blocked never clip or squeeze past neighbors.
  if (kind === 'coach') {
    const targetW = cellSize * 0.82;
    const targetL = cellSize * 3.56;
    const sx = targetW / native.nativeW;
    const sz = targetL / native.nativeL;
    return { scaleX: sx, scaleY: (sx + sz) * 0.58, scaleZ: sz };
  }
  if (kind === 'limo') {
    const targetW = cellSize * 0.80;
    const targetL = cellSize * 3.64;
    const sx = targetW / native.nativeW;
    const sz = targetL / native.nativeL;
    return { scaleX: sx, scaleY: (sx + sz) * 0.52, scaleZ: sz };
  }
  if (kind === 'bus' || kind === 'fireTruck') {
    const targetW = cellSize * 0.80;
    const targetL = cellSize * 2.66;
    const sx = targetW / native.nativeW;
    const sz = targetL / native.nativeL;
    return { scaleX: sx, scaleY: (sx + sz) * 0.56, scaleZ: sz };
  }
  if (kind === 'ambulance') {
    const targetW = cellSize * 0.76;
    const targetL = cellSize * 1.60;
    const sx = targetW / native.nativeW;
    const sz = targetL / native.nativeL;
    return { scaleX: sx, scaleY: (sx + sz) * 0.54, scaleZ: sz };
  }
  if (kind === 'van') {
    const targetW = cellSize * 0.78;
    const targetL = cellSize * 2.16;
    const sx = targetW / native.nativeW;
    const sz = targetL / native.nativeL;
    return { scaleX: sx, scaleY: (sx + sz) * 0.53, scaleZ: sz };
  }
  const targetW = cellSize * 0.76;
  const targetL = cellSize * 1.58;
  const sx = targetW / native.nativeW;
  const sz = targetL / native.nativeL;
  const sy = (sx + sz) * 0.53;
  return { scaleX: sx, scaleY: sy, scaleZ: sz };
}

interface StylizedMaterialOptions {
  color: number;
  vertexColors?: boolean;
  useVertexAO?: boolean;
  specPower: number;
  specStrength: number;
  rimStrength: number;
  crownLift: number;
  shadowPower: number;
  shadowDepth?: number;
  isGlass?: boolean;
  cacheKey: string;
}

const sharedRetroLowUniform = { value: 0 };

const TOY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vColorTint;
varying float vAO;

#ifdef USE_VERTEX_COLORS
  attribute vec3 color;
#endif

void main() {
  vec3 tint = vec3(1.0);
  float ao = 1.0;

  #ifdef USE_VERTEX_COLORS
    #ifdef USE_VERTEX_AO
      ao = color.r;
    #else
      tint *= color;
    #endif
  #endif

  #ifdef USE_INSTANCING_COLOR
    tint *= instanceColor;
  #endif

  vColorTint = tint;
  vAO = ao;

  #ifdef USE_INSTANCING
    vec4 worldPos = modelMatrix * (instanceMatrix * vec4(position, 1.0));
    vWorldNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  #else
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
  #endif

  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const TOY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
uniform float uRetroLow;
uniform vec3 uShadowTint;
uniform float uShadowBoost;
uniform vec3 uCrownParams;
uniform float uSpecThreshold;
uniform float uSpecStrength;
uniform float uRimStrength;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vColorTint;
varying float vAO;

void main() {
  vec3 baseLin = clamp(uColor * vColorTint, 0.0, 1.0);
  vec3 wN = normalize(vWorldNormal);

  float ndl = dot(wN, vec3(-0.3781, 0.8358, 0.3980));
  float wrapDiff = smoothstep(-0.36, 0.82, ndl);
  float skyFill = clamp(wN.y * 0.5 + 0.5, 0.0, 1.0);
  float aoFactor = mix(0.18, 1.0, clamp(vAO, 0.0, 1.0));
  float shade = smoothstep(0.06, 0.92, clamp((wrapDiff * 0.72 + skyFill * 0.32) * aoFactor, 0.0, 1.0));

  vec3 shadowCol = baseLin * mix(vec3(1.0), baseLin, uShadowBoost) * uShadowTint;
  vec3 litCol = min(
    vec3(1.0),
    baseLin * uCrownParams.x + (uCrownParams.y + uCrownParams.z * baseLin * (2.0 - baseLin)) * vec3(1.0, 0.989, 0.914)
  );
  vec3 finalCol = mix(shadowCol, litCol, shade);

  if (uRetroLow < 0.5) {
    vec3 wV = normalize(cameraPosition - vWorldPos);

    #ifdef IS_GLASS
      vec3 reflDir = reflect(-wV, wN);
      float skyGrad = smoothstep(-0.15, 0.72, reflDir.y);
      vec3 glassSky = mix(vec3(0.018, 0.051, 0.133), vec3(0.392, 0.730, 1.0), skyGrad);
      float glintBand = smoothstep(0.56, 0.86, dot(wN, vec3(-0.3498, 0.7795, 0.5197)));
      finalCol = mix(finalCol, glassSky, 0.44);
      finalCol = mix(finalCol, vec3(0.790, 0.933, 1.0), glintBand * 0.36);
    #endif

    vec3 wH = normalize(vec3(-0.3781, 0.8358, 0.3980) + wV);
    float specBand = smoothstep(uSpecThreshold, 1.0, max(dot(wN, wH), 0.0));
    float spec = specBand * specBand * uSpecStrength * aoFactor;
    finalCol = mix(finalCol, vec3(1.0, 0.989, 0.935), clamp(spec, 0.0, 0.78));

    float fresnel = 1.0 - max(dot(wN, wV), 0.0);
    float rim = fresnel * fresnel * fresnel * uRimStrength * (0.25 + 0.75 * skyFill);
    finalCol = mix(finalCol, mix(baseLin, vec3(1.0), 0.35), clamp(rim, 0.0, 0.36));
  }

  gl_FragColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * Pure standalone ~15-ALU custom toy ShaderMaterial:
 * - Zero Three.js light loops, shadow maps, or PBR overhead
 * - Rich chromatic hue-shifted shadows with crisp top-vs-side 3D contrast
 * - Fast multiply/smoothstep specular sheen & rim (skipped entirely when uRetroLow > 0.5)
 * - Glossy sky-reflection band on automotive glass + GPU InstancedMesh & vertex AO support
 */
function createStylizedToyMaterial(opts: StylizedMaterialOptions): THREE.ShaderMaterial {
  const shadowDepth = opts.shadowDepth ?? 0.74;
  return new THREE.ShaderMaterial({
    vertexShader: TOY_VERTEX_SHADER,
    fragmentShader: TOY_FRAGMENT_SHADER,
    defines: {
      ...(opts.vertexColors ? { USE_VERTEX_COLORS: '' } : {}),
      ...(opts.useVertexAO ? { USE_VERTEX_AO: '' } : {}),
      ...(opts.isGlass ? { IS_GLASS: '' } : {}),
    },
    uniforms: {
      uColor: { value: new THREE.Color(opts.color) },
      uRetroLow: sharedRetroLowUniform,
      uShadowTint: {
        value: new THREE.Vector3(
          Math.pow(shadowDepth * 1.0, 2.2),
          Math.pow(shadowDepth * 0.94, 2.2),
          Math.pow(shadowDepth * 1.04, 2.2),
        ),
      },
      uShadowBoost: { value: Math.max(0, opts.shadowPower - 1.0) },
      uCrownParams: {
        value: new THREE.Vector3(
          1.0 - opts.crownLift * 0.2,
          opts.crownLift * opts.crownLift * 1.6,
          opts.crownLift * 0.55,
        ),
      },
      uSpecThreshold: { value: Math.pow(0.03, 1.0 / Math.max(1.0, opts.specPower)) },
      uSpecStrength: { value: opts.specStrength },
      uRimStrength: { value: opts.rimStrength },
    },
  });
}

export type RegionPropKind = 'prop_tree' | 'prop_accent';

type RegionAssetKey =
  | 'car'
  | 'van'
  | 'bus'
  | 'coach'
  | 'ambulance'
  | 'garage'
  | 'boulder';

interface RegionPackCacheEntry {
  templates: Record<RegionAssetKey, THREE.Group>;
  archetypeParts: Partial<Record<VehicleKind, VehicleArchetypeParts>>;
  propTree: THREE.Group | null;
  propAccent: THREE.Group | null;
}

type RegionVehicleKey = 'car' | 'van' | 'bus' | 'coach' | 'ambulance';

const REGION_ASSET_KEYS: readonly RegionAssetKey[] = [
  'car',
  'van',
  'bus',
  'coach',
  'ambulance',
  'garage',
  'boulder',
] as const;

const REGION_VEHICLE_KEYS: readonly RegionVehicleKey[] = [
  'car',
  'van',
  'bus',
  'coach',
  'ambulance',
] as const;

class AssetLibraryImpl {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<AssetName, THREE.Group>();
  private readonly baseTemplates = new Map<AssetName, THREE.Group>();
  private readonly baseArchetypeParts = new Map<VehicleKind, VehicleArchetypeParts>();
  private readonly regionPackCache = new Map<RegionThemeId, RegionPackCacheEntry>();
  private readonly regionLoadPromises = new Map<RegionThemeId, Promise<void>>();
  private activeRegion: RegionThemeId | null = null;
  private latestRequestedRegion: RegionThemeId | null = null;
  private activeRegionProps: Record<RegionPropKind, THREE.Group | null> = {
    prop_tree: null,
    prop_accent: null,
  };
  private readonly bodyPaintMaterials = new Map<string, THREE.ShaderMaterial>();
  private readonly upgradedToyMaterials = new Map<string, THREE.ShaderMaterial>();
  private readonly badgeSpriteMaterials = new Map<THREE.Texture, THREE.SpriteMaterial>();
  private readonly vehicleArchetypeParts = new Map<VehicleKind, VehicleArchetypeParts>();
  private readonly iceFrameGeos = new Map<VehicleKind, THREE.BufferGeometry>();
  private readonly contactShadowGeos = new Map<VehicleKind, THREE.PlaneGeometry>();
  private readonly roofArrowGeos = new Map<string, THREE.PlaneGeometry>();
  private vipTrimGeo: THREE.BufferGeometry | null = null;
  private garagePortalBevelGeo: THREE.BufferGeometry | null = null;
  private garagePortalVoidGeo: THREE.BufferGeometry | null = null;
  private garageArrowGeo: THREE.PlaneGeometry | null = null;
  private garageArrowMat: THREE.MeshBasicMaterial | null = null;
  private garageShadowGeo: THREE.PlaneGeometry | null = null;
  private wallShadowGeo: THREE.PlaneGeometry | null = null;
  private planterShadowGeo: THREE.PlaneGeometry | null = null;
  private bodyInstancedMat!: THREE.ShaderMaterial;
  private glassMat!: THREE.ShaderMaterial;
  private mysteryGlassMat!: THREE.ShaderMaterial;
  private iceRimMat!: THREE.MeshLambertMaterial;
  private vipGoldTrimMat!: THREE.MeshLambertMaterial;
  private garageTunnelVoidMat!: THREE.MeshBasicMaterial;
  private garageTunnelBevelMat!: THREE.MeshLambertMaterial;
  private contactShadowMat!: THREE.MeshBasicMaterial;
  private fogCloudMat!: THREE.MeshLambertMaterial;
  private fogSphereGeo: THREE.SphereGeometry | null = null;
  private steelDarkMat!: THREE.MeshLambertMaterial;
  private steelSilverMat!: THREE.MeshLambertMaterial;
  private whiteStripeMat!: THREE.MeshLambertMaterial;
  private lightbarRedMat!: THREE.MeshBasicMaterial;
  private lightbarBlueMat!: THREE.MeshBasicMaterial;
  private pawnGeometry: THREE.BufferGeometry | null = null;
  private suitPawnGeometry: THREE.BufferGeometry | null = null;
  private medicPawnGeometry: THREE.BufferGeometry | null = null;
  private loadPromise: Promise<void> | null = null;
  private loaded = false;

  setRetroLowMode(enabled: boolean): void {
    sharedRetroLowUniform.value = enabled ? 1 : 0;
  }

  async preloadAll(): Promise<void> {
    if (this.loaded) return;
    if (this.loadPromise) return this.loadPromise;

    this.initSharedMaterials();

    const names: AssetName[] = [
      'car',
      'bus',
      'van',
      'coach',
      'limo',
      'ambulance',
      'passenger',
      'passenger_suit',
      'passenger_medic',
      'boulder',
      'garage',
      'wall',
      'planter',
      'streetlamp',
    ];

    this.loadPromise = Promise.all(
      names.map(async (name) => {
        const gltf = await this.loader.loadAsync(`/models/${name}.glb`);
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            this.upgradeStandardMaterials(obj);
          }
        });
        this.templates.set(name, root);
        this.baseTemplates.set(name, root);

        if (name === 'passenger' || name === 'passenger_suit' || name === 'passenger_medic') {
          root.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              if (name === 'passenger' && !this.pawnGeometry) {
                this.pawnGeometry = obj.geometry.clone();
              } else if (name === 'passenger_suit' && !this.suitPawnGeometry) {
                this.suitPawnGeometry = obj.geometry.clone();
              } else if (name === 'passenger_medic' && !this.medicPawnGeometry) {
                this.medicPawnGeometry = obj.geometry.clone();
              }
            }
          });
        }
      }),
    ).then(() => {
      for (const kind of ['car', 'van', 'bus', 'coach', 'limo', 'ambulance'] as const) {
        const parts = this.getVehicleArchetypeParts(kind);
        if (parts) {
          this.baseArchetypeParts.set(kind, parts);
        }
      }
      this.loaded = true;
    });

    return this.loadPromise;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  getActiveRegion(): RegionThemeId | null {
    return this.activeRegion;
  }

  getRegionPropTemplate(kind: RegionPropKind): THREE.Group | null {
    return this.activeRegionProps[kind];
  }

  async loadRegionPack(region: RegionThemeId): Promise<void> {
    this.latestRequestedRegion = region;

    if (this.loaded) {
      const cached = this.regionPackCache.get(region);
      if (cached) {
        this.applyRegionPack(region, cached);
        return;
      }
    }

    await this.preloadAll();

    const cachedAfterPreload = this.regionPackCache.get(region);
    if (cachedAfterPreload) {
      if (this.latestRequestedRegion === region) {
        this.applyRegionPack(region, cachedAfterPreload);
      }
      return;
    }

    const existingPromise = this.regionLoadPromises.get(region);
    if (existingPromise) {
      await existingPromise;
      const resolved = this.regionPackCache.get(region);
      if (resolved && this.latestRequestedRegion === region) {
        this.applyRegionPack(region, resolved);
      }
      return;
    }

    const loadTask = (async () => {
      const paths = REGION_DEFINITIONS[region].modelPaths;
      const loadOptional = async (relPath: string): Promise<THREE.Group | null> => {
        const url = relPath.startsWith('/') ? relPath : `/${relPath}`;
        try {
          const gltf = await this.loader.loadAsync(url);
          const root = gltf.scene;
          root.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = false;
              obj.receiveShadow = false;
              this.upgradeStandardMaterials(obj);
            }
          });
          return root;
        } catch {
          return null;
        }
      };

      const [
        car,
        van,
        bus,
        coach,
        ambulance,
        garage,
        boulder,
        propTree,
        propAccent,
      ] = await Promise.all([
        loadOptional(paths.car),
        loadOptional(paths.van),
        loadOptional(paths.bus),
        loadOptional(paths.coach),
        loadOptional(paths.ambulance),
        loadOptional(paths.garage),
        loadOptional(paths.boulder),
        loadOptional(paths.propTree),
        loadOptional(paths.propAccent),
      ]);

      const loadedMap: Record<RegionAssetKey, THREE.Group | null> = {
        car,
        van,
        bus,
        coach,
        ambulance,
        garage,
        boulder,
      };

      const templates = {} as Record<RegionAssetKey, THREE.Group>;
      for (const key of REGION_ASSET_KEYS) {
        const base = this.baseTemplates.get(key);
        const picked = loadedMap[key] ?? base;
        if (picked) {
          templates[key] = picked;
        }
      }

      const archetypeParts: Partial<Record<VehicleKind, VehicleArchetypeParts>> = {};
      for (const kind of REGION_VEHICLE_KEYS) {
        const regionalTemplate = loadedMap[kind];
        if (regionalTemplate) {
          archetypeParts[kind] = this.extractVehicleArchetypeParts(regionalTemplate);
        } else {
          const baseParts = this.baseArchetypeParts.get(kind);
          if (baseParts) {
            archetypeParts[kind] = baseParts;
          }
        }
      }

      const pack: RegionPackCacheEntry = {
        templates,
        archetypeParts,
        propTree,
        propAccent,
      };
      this.regionPackCache.set(region, pack);
      if (this.latestRequestedRegion === region) {
        this.applyRegionPack(region, pack);
      }
    })().finally(() => {
      this.regionLoadPromises.delete(region);
    });

    this.regionLoadPromises.set(region, loadTask);
    await loadTask;
  }

  private applyRegionPack(region: RegionThemeId, pack: RegionPackCacheEntry): void {
    for (const key of REGION_ASSET_KEYS) {
      const tpl = pack.templates[key] ?? this.baseTemplates.get(key);
      if (tpl) {
        this.templates.set(key, tpl);
      }
    }
    for (const kind of REGION_VEHICLE_KEYS) {
      const parts = pack.archetypeParts[kind] ?? this.baseArchetypeParts.get(kind);
      if (parts) {
        this.vehicleArchetypeParts.set(kind, parts);
      }
    }
    const limoBase = this.baseArchetypeParts.get('limo');
    if (limoBase) {
      this.vehicleArchetypeParts.set('limo', limoBase);
    }
    this.activeRegionProps = {
      prop_tree: pack.propTree,
      prop_accent: pack.propAccent,
    };
    this.activeRegion = region;
  }

  private initSharedMaterials(): void {
    this.bodyInstancedMat = createStylizedToyMaterial({
      color: 0xffffff,
      vertexColors: false,
      specPower: 24.0,
      specStrength: 0.60,
      rimStrength: 0.22,
      crownLift: 0.08,
      shadowPower: 1.56,
      shadowDepth: 0.66,
      cacheKey: 'stylized-car-candy-v3',
    });
    // Deep glossy slate-sapphire automotive glass with crisp sky-reflection band (pops on EVERY paint color!)
    this.glassMat = createStylizedToyMaterial({
      color: 0x1e3854,
      specPower: 34.0,
      specStrength: 0.78,
      rimStrength: 0.34,
      crownLift: 0.16,
      shadowPower: 1.32,
      shadowDepth: 0.65,
      isGlass: true,
      cacheKey: 'stylized-glass-v2',
    });
    this.glassMat.name = 'Glass';
    this.mysteryGlassMat = createStylizedToyMaterial({
      color: 0x26384e,
      specPower: 38.0,
      specStrength: 0.82,
      rimStrength: 0.38,
      crownLift: 0.18,
      shadowPower: 1.35,
      shadowDepth: 0.62,
      isGlass: true,
      cacheKey: 'stylized-mystery-glass-v2',
    });
    this.mysteryGlassMat.name = 'Glass_Mystery';
    this.iceRimMat = new THREE.MeshLambertMaterial({
      color: 0xbaf2ff,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.24,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.vipGoldTrimMat = new THREE.MeshLambertMaterial({
      color: 0xf3d078,
      emissive: 0x6b4e16,
      emissiveIntensity: 0.18,
    });
    this.garageTunnelVoidMat = new THREE.MeshBasicMaterial({
      color: 0x090e1a,
    });
    this.garageTunnelBevelMat = new THREE.MeshLambertMaterial({
      color: 0x475569,
    });
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });
    this.fogCloudMat = new THREE.MeshLambertMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.88,
    });
    this.steelDarkMat = new THREE.MeshLambertMaterial({
      color: 0x2b3442,
    });
    this.steelSilverMat = new THREE.MeshLambertMaterial({
      color: 0xcbd5e1,
    });
    this.whiteStripeMat = new THREE.MeshLambertMaterial({
      color: 0xf8fafc,
    });
    this.lightbarRedMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
    });
    this.lightbarBlueMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
    });
  }

  private getOrCreateUpgradedToyMaterial(
    name: string,
    opts: StylizedMaterialOptions,
  ): THREE.ShaderMaterial {
    const key = `${opts.cacheKey}:${name}`;
    const cached = this.upgradedToyMaterials.get(key);
    if (cached) return cached;
    const mat = createStylizedToyMaterial(opts);
    mat.name = name;
    this.upgradedToyMaterials.set(key, mat);
    return mat;
  }

  private getBadgeSpriteMaterial(map: THREE.Texture): THREE.SpriteMaterial {
    const cached = this.badgeSpriteMaterials.get(map);
    if (cached) return cached;
    const mat = new THREE.SpriteMaterial({
      map,
      transparent: true,
      depthTest: false,
    });
    this.badgeSpriteMaterials.set(map, mat);
    return mat;
  }

  private upgradeStandardMaterials(mesh: THREE.Mesh): void {
    const applyOne = (m: THREE.Material): THREE.Material => {
      if (m.name.startsWith('Glass')) {
        return this.glassMat;
      }
      if (m instanceof THREE.MeshStandardMaterial) {
        if (m.name.startsWith('VehicleTrim')) {
          return this.getOrCreateUpgradedToyMaterial(m.name, {
            color: 0xffffff,
            vertexColors: true,
            specPower: 26.0,
            specStrength: 0.34,
            rimStrength: 0.14,
            crownLift: 0.06,
            shadowPower: 1.35,
            shadowDepth: 0.68,
            cacheKey: 'stylized-trim-v2',
          });
        }
        if (m.name.startsWith('Planter')) {
          return this.getOrCreateUpgradedToyMaterial(m.name, {
            color: 0xffffff,
            vertexColors: true,
            specPower: 18.0,
            specStrength: 0.26,
            rimStrength: 0.20,
            crownLift: 0.08,
            shadowPower: 1.48,
            cacheKey: 'stylized-planter-v1',
          });
        }
        if (m.name.startsWith('TunnelDark')) {
          this.garageTunnelVoidMat.name = m.name;
          return this.garageTunnelVoidMat;
        }
        if (m.name.startsWith('GarageShell')) {
          return this.getOrCreateUpgradedToyMaterial(m.name, {
            color: 0x6c7c96,
            specPower: 24.0,
            specStrength: 0.34,
            rimStrength: 0.22,
            crownLift: 0.08,
            shadowPower: 1.42,
            cacheKey: 'stylized-garage-v2',
          });
        }
        if (m.name.startsWith('Concrete') || m.name.startsWith('PoleMetal')) {
          return this.getOrCreateUpgradedToyMaterial(m.name, {
            color: m.color.getHex(),
            vertexColors: true,
            specPower: 18.0,
            specStrength: 0.22,
            rimStrength: 0.14,
            crownLift: 0.06,
            shadowPower: 1.40,
            cacheKey: 'stylized-prop-v1',
          });
        }
        if (!m.name.startsWith('BodyPaint')) {
          const hasVertexColors = Boolean(mesh.geometry?.attributes?.color);
          if (m.map) {
            const lambert = new THREE.MeshLambertMaterial({
              color: m.color.getHex(),
              map: m.map,
              vertexColors: hasVertexColors,
            });
            lambert.name = m.name;
            return lambert;
          }
          return this.getOrCreateUpgradedToyMaterial(m.name || 'RegionProp', {
            color: m.color.getHex(),
            vertexColors: hasVertexColors,
            specPower: 18.0,
            specStrength: 0.24,
            rimStrength: 0.14,
            crownLift: 0.06,
            shadowPower: 1.40,
            cacheKey: `stylized-region-prop-v1:${m.color.getHexString()}:${hasVertexColors ? 'vc' : 'novc'}`,
          });
        }
      }
      return m;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(applyOne);
    } else if (mesh.material) {
      mesh.material = applyOne(mesh.material);
    }
  }

  getBodyPaintMaterial(
    color: ColorId,
    mysteryHidden: boolean,
    fogged = false,
  ): THREE.ShaderMaterial {
    if (fogged) {
      return this.getCustomHexPaintMaterial(0x64748b, 'fogged');
    }
    const key = mysteryHidden ? 'mystery' : color;
    const hit = this.bodyPaintMaterials.get(key);
    if (hit) return hit;

    const hex = mysteryHidden ? 0x2e3748 : CANDY_PALETTE[color].num;
    const mat = createStylizedToyMaterial({
      color: hex,
      specPower: mysteryHidden ? 14.0 : 24.0,
      specStrength: mysteryHidden ? 0.34 : 0.60,
      rimStrength: mysteryHidden ? 0.26 : 0.22,
      crownLift: mysteryHidden ? 0.06 : 0.08,
      shadowPower: mysteryHidden ? 1.44 : 1.56,
      shadowDepth: mysteryHidden ? 0.54 : 0.66,
      cacheKey: mysteryHidden ? 'stylized-car-mystery-v4' : 'stylized-car-candy-v3',
    });
    this.bodyPaintMaterials.set(key, mat);
    return mat;
  }

  private getCustomHexPaintMaterial(hex: number, keySuffix: string): THREE.ShaderMaterial {
    const key = `custom:${keySuffix}`;
    const hit = this.bodyPaintMaterials.get(key);
    if (hit) return hit;
    const mat = createStylizedToyMaterial({
      color: hex,
      specPower: 20.0,
      specStrength: 0.44,
      rimStrength: 0.20,
      crownLift: 0.08,
      shadowPower: 1.48,
      shadowDepth: 0.64,
      cacheKey: `stylized-custom-${keySuffix}-v1`,
    });
    this.bodyPaintMaterials.set(key, mat);
    return mat;
  }

  /**
   * Lazily extracts and caches canonical `.glb` geometry buckets (`bodyGeo`, `glassGeo`, `trimGeo`)
   * with each mesh's local matrix relative to the template root baked in for GPU instancing.
   */
  getVehicleArchetypeParts(kind: VehicleKind): VehicleArchetypeParts | null {
    if (kind === 'bulldozer' || kind === 'fireTruck') return null;
    const cached = this.vehicleArchetypeParts.get(kind);
    if (cached) return cached;

    const template = this.templates.get(kind);
    if (!template) return null;

    const parts = this.extractVehicleArchetypeParts(template);
    this.vehicleArchetypeParts.set(kind, parts);
    return parts;
  }

  private extractMaterialLinearColor(mat: THREE.Material): THREE.Color {
    if (
      mat instanceof THREE.ShaderMaterial &&
      mat.uniforms?.uColor?.value instanceof THREE.Color
    ) {
      return mat.uniforms.uColor.value;
    }
    const maybeColor = (mat as { color?: unknown }).color;
    if (maybeColor instanceof THREE.Color) {
      return maybeColor;
    }
    return new THREE.Color(0x2a3140);
  }

  private ensureRgbVertexColors(geo: THREE.BufferGeometry, mat: THREE.Material): void {
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const existing = geo.getAttribute('color');
    if (existing && existing.itemSize === 3 && existing.count === pos.count) {
      return;
    }
    const out = new Float32Array(pos.count * 3);
    if (existing && existing.count === pos.count && existing.itemSize >= 3) {
      for (let i = 0; i < pos.count; i++) {
        out[i * 3] = existing.getX(i);
        out[i * 3 + 1] = existing.getY(i);
        out[i * 3 + 2] = existing.getZ(i);
      }
    } else {
      const col = this.extractMaterialLinearColor(mat);
      for (let i = 0; i < pos.count; i++) {
        out[i * 3] = col.r;
        out[i * 3 + 1] = col.g;
        out[i * 3 + 2] = col.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(out, 3, false));
  }

  private extractVehicleArchetypeParts(template: THREE.Group): VehicleArchetypeParts {
    if (!this.glassMat || !this.bodyInstancedMat) {
      this.initSharedMaterials();
    }

    template.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(template.matrixWorld).invert();
    const localMatrix = new THREE.Matrix4();

    const bodyGeos: THREE.BufferGeometry[] = [];
    const glassGeos: THREE.BufferGeometry[] = [];
    const trimGeos: THREE.BufferGeometry[] = [];
    let trimMat: THREE.Material | null = null;

    const pushTrim = (geo: THREE.BufferGeometry, subMat: THREE.Material): void => {
      if (subMat.name.startsWith('VehicleTrim') && geo.getAttribute('color')) {
        this.ensureRgbVertexColors(geo, subMat);
        if (!trimMat) trimMat = subMat;
        trimGeos.push(geo);
        return;
      }
      // Bake regional multi-material wheel/tire/chrome/light/rack colors into vertex colors
      // so ALL regional trim details render in 1 instanced draw call while stationary in the lot!
      this.ensureRgbVertexColors(geo, subMat);
      if (!trimMat) {
        trimMat = this.getOrCreateUpgradedToyMaterial('VehicleTrim', {
          color: 0xffffff,
          vertexColors: true,
          specPower: 26.0,
          specStrength: 0.34,
          rimStrength: 0.14,
          crownLift: 0.06,
          shadowPower: 1.35,
          shadowDepth: 0.68,
          cacheKey: 'stylized-trim-v2',
        });
      }
      trimGeos.push(geo);
    };

    template.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      localMatrix.multiplyMatrices(rootInv, obj.matrixWorld);

      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const group of obj.geometry.groups) {
          const subMat = mat[group.materialIndex ?? 0];
          if (!subMat) continue;
          const sliced = this.extractGroupGeometry(obj.geometry, group.start, group.count);
          sliced.applyMatrix4(localMatrix);
          if (subMat.name.startsWith('BodyPaint')) {
            bodyGeos.push(sliced);
          } else if (subMat.name.startsWith('Glass')) {
            glassGeos.push(sliced);
          } else {
            pushTrim(sliced, subMat);
          }
        }
        return;
      }

      if (!mat) return;
      const cloned = obj.geometry.clone();
      cloned.applyMatrix4(localMatrix);
      if (mat.name.startsWith('BodyPaint')) {
        bodyGeos.push(cloned);
      } else if (mat.name.startsWith('Glass')) {
        glassGeos.push(cloned);
      } else {
        pushTrim(cloned, mat);
      }
    });

    return {
      bodyGeo: this.safeMergeGeometries(bodyGeos),
      glassGeo: this.safeMergeGeometries(glassGeos),
      trimGeo: this.safeMergeGeometries(trimGeos),
      bodyInstancedMat: this.bodyInstancedMat,
      glassMat: this.glassMat,
      trimMat,
    };
  }

  /**
   * Returns single merged BufferGeometry for `passenger.glb` (1-draw-call GPU instancing!).
   */
  getPassengerGeometry(): THREE.BufferGeometry {
    if (!this.pawnGeometry) {
      return new THREE.CapsuleGeometry(0.16, 0.3, 8, 12);
    }
    return this.pawnGeometry;
  }

  getSuitPassengerGeometry(): THREE.BufferGeometry {
    return this.suitPawnGeometry ?? this.getPassengerGeometry();
  }

  getMedicPassengerGeometry(): THREE.BufferGeometry {
    return this.medicPawnGeometry ?? this.getPassengerGeometry();
  }

  createPassengerMaterial(): THREE.ShaderMaterial {
    // Velvety soft-vinyl chibi character shader:
    // broad soft creamy crown sheen, rich deep chromatic neck/body shadows, zero chalky rim washout!
    return createStylizedToyMaterial({
      color: 0xffffff,
      vertexColors: true,
      useVertexAO: true,
      specPower: 9.0,
      specStrength: 0.28,
      rimStrength: 0.07,
      crownLift: 0.12,
      shadowPower: 1.72,
      shadowDepth: 0.62,
      cacheKey: 'stylized-pawn-v2',
    });
  }

  createSpecialPassengerMaterial(): THREE.ShaderMaterial {
    // Vertex-colored multi-material chibi shader for Suit Guys & Medic-Hat Units (1 draw call each!)
    return createStylizedToyMaterial({
      color: 0xffffff,
      vertexColors: true,
      useVertexAO: false,
      specPower: 11.0,
      specStrength: 0.26,
      rimStrength: 0.08,
      crownLift: 0.06,
      shadowPower: 1.48,
      shadowDepth: 0.72,
      cacheKey: 'stylized-special-pawn-v1',
    });
  }

  createBoulderInstance(remainingDepartures: number): THREE.Group {
    const group = new THREE.Group();
    const template = this.templates.get('boulder');
    if (template) {
      const model = template.clone(true);
      const shrink = 0.85 + Math.min(3, remainingDepartures) * 0.08;
      model.scale.setScalar(shrink);
      group.add(model);
    }
    const badge = new THREE.Sprite(
      this.getBadgeSpriteMaterial(getGarageCountTexture(remainingDepartures)),
    );
    badge.scale.set(0.46, 0.46, 1);
    badge.position.set(0, 0.68, 0.04);
    badge.renderOrder = 26;
    group.add(badge);
    return group;
  }

  createSinglePassengerMesh(color: ColorId): THREE.Mesh {
    const mat = this.getBodyPaintMaterial(color, false);
    const mesh = new THREE.Mesh(this.getPassengerGeometry(), mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }

  /**
   * Instantiates the canonical Blender `.glb` vehicle mesh (`car` / `van` / `bus`).
   * Identical geometry is used in lot, driving, and bay states; `roofArrow` is a named
   * child mesh whose material opacity smoothly fades to 0 on drive-out (ZERO model swap!).
   */
  createVehicleInstance(params: {
    id: string;
    kind: VehicleKind;
    color: ColorId;
    mysteryHidden: boolean;
    showArrow: boolean;
    directionYaw?: number;
    includeShadow?: boolean;
    ambulanceCountdown?: number;
    frozenDepartures?: number;
    bidirectional?: boolean;
    fogged?: boolean;
  }): THREE.Group {
    const {
      id,
      kind,
      color,
      mysteryHidden,
      showArrow,
      includeShadow = true,
      ambulanceCountdown,
      frozenDepartures = 0,
      bidirectional = false,
      fogged = false,
    } = params;

    const root = new THREE.Group();
    root.name = `vehicle_${kind}_${id}`;
    root.userData = {
      vehicleId: id,
      vehicleKind: kind,
      vehicleColor: color,
      mysteryHidden,
      bidirectional,
      fogged,
      assetSource: `models/${kind}.glb`,
    };

    const bodyMat = this.getBodyPaintMaterial(color, mysteryHidden, fogged);
    const glass = mysteryHidden || fogged ? this.mysteryGlassMat : this.glassMat;

    if (kind === 'bulldozer') {
      root.add(this.buildProceduralBulldozer(fogged, glass));
    } else if (kind === 'fireTruck') {
      root.add(this.buildProceduralFireTruck(fogged, glass));
    } else {
      const template = this.templates.get(kind);
      if (template) {
        const model = template.clone(true);
        model.name = 'vehicleBody';
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            if (Array.isArray(obj.material)) {
              obj.material = obj.material.map((m) => {
                if (m.name.startsWith('BodyPaint')) return bodyMat;
                if (m.name.startsWith('Glass')) return glass;
                return m;
              });
            } else if (obj.material) {
              if (obj.material.name.startsWith('BodyPaint')) obj.material = bodyMat;
              else if (obj.material.name.startsWith('Glass')) obj.material = glass;
            }
          }
        });
        root.add(model);
      }
    }

    const spec = VEHICLE_NATIVE_SPECS[kind];

    // Signature champagne-gold center roof trim stripe for VIP Limos (stands apart from Mystery cars)
    if (kind === 'limo' && !mysteryHidden && !fogged) {
      const vipTrim = new THREE.Mesh(this.getVipTrimGeometry(), this.vipGoldTrimMat);
      vipTrim.name = 'vipRoofTrim';
      root.add(vipTrim);
    }

    // Soft grounded tabletop contact shadow quad sitting 0.012 above floor
    if (includeShadow) {
      const shadowQuad = new THREE.Mesh(this.getContactShadowGeometry(kind), this.contactShadowMat);
      shadowQuad.name = 'contactShadow';
      shadowQuad.rotation.x = -Math.PI / 2;
      shadowQuad.position.set(0, 0.012, 0);
      shadowQuad.renderOrder = 1;
      root.add(shadowQuad);
    }

    const hasRearRoofBadge = mysteryHidden;

    // Flush directional roof arrow — hidden while fogged; swaps to ↻ on bidirectional vehicles!
    if (showArrow && !fogged) {
      const isAmbulanceArrow = kind === 'ambulance' && !mysteryHidden && !bidirectional;
      const arrowTex = bidirectional
        ? getBidirectionalArrowTexture()
        : isAmbulanceArrow
          ? getAmbulanceRoofArrowTexture()
          : getRoofArrowTexture(false);
      const arrowZ = hasRearRoofBadge ? spec.arrowZ - spec.arrowL * 0.14 : spec.arrowZ;
      const arrowY = spec.arrowY + (kind === 'limo' ? 0.004 : 0);
      const arrowMat = new THREE.MeshBasicMaterial({
        map: arrowTex,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const arrowGeo = bidirectional
        ? this.getBidirectionalArrowGeometry(kind)
        : this.getRoofArrowGeometry(kind, hasRearRoofBadge);
      const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
      arrowMesh.name = 'roofArrow';
      arrowMesh.rotation.x = -Math.PI / 2;
      arrowMesh.position.set(0, arrowY, arrowZ);
      arrowMesh.renderOrder = 4;
      root.add(arrowMesh);
    }

    // Fluffy stylized grey translucent smoke cloud hiding color & arrow while fogged
    if (fogged) {
      const cloudGroup = this.createFogCloudGroup(spec);
      cloudGroup.name = 'fogCloud';
      root.add(cloudGroup);
    }

    // Compact upright '?' badge paired alongside the directional arrow on Mystery vehicles
    if (mysteryHidden) {
      const mysteryBadge = new THREE.Sprite(
        this.getBadgeSpriteMaterial(getMysteryBadgeTexture()),
      );
      mysteryBadge.name = 'mysteryBadge';
      mysteryBadge.scale.set(0.56, 0.56, 1);
      mysteryBadge.position.set(
        0,
        spec.arrowY + 0.15,
        Math.min(spec.nativeL * 0.36, spec.arrowZ + spec.arrowL * 0.42),
      );
      mysteryBadge.renderOrder = 23;
      root.add(mysteryBadge);
    }

    // Clear-top frosted rim / beveled ice frame (keeps roof paint saturated) + corner '❄N' pill
    if (frozenDepartures > 0) {
      const iceMesh = this.createFrostedIceFrame(kind);
      iceMesh.name = 'iceBlock';
      root.add(iceMesh);

      const iceBadge = new THREE.Sprite(
        this.getBadgeSpriteMaterial(getIceCountTexture(frozenDepartures)),
      );
      iceBadge.name = 'iceBadge';
      iceBadge.scale.set(0.64, 0.64, 1);
      iceBadge.position.set(spec.nativeW * 0.48, spec.nativeH * 0.92, spec.nativeL * 0.40);
      iceBadge.renderOrder = 24;
      root.add(iceBadge);
    }

    // Emergency Ambulance turn countdown badge offset toward rear bumper/roof edge (visible at 0 too!)
    if (ambulanceCountdown !== undefined && ambulanceCountdown >= 0) {
      const ambBadge = new THREE.Sprite(
        this.getBadgeSpriteMaterial(getAmbulanceCountdownTexture(ambulanceCountdown)),
      );
      ambBadge.name = 'ambulanceBadge';
      const badgeScale = ambulanceCountdown === 0 ? 0.74 : 0.68;
      ambBadge.scale.set(badgeScale, badgeScale, 1);
      ambBadge.position.set(0, spec.nativeH * 0.94, spec.nativeL * 0.48);
      ambBadge.renderOrder = 25;
      root.add(ambBadge);
    }

    root.traverse((obj) => {
      obj.userData.vehicleId = id;
    });

    return root;
  }

  /**
   * Lightweight in-place update for lot vehicle overlays (ambulance countdown, frozen thaw count)
   * — avoids cloning full GLB hierarchies on every click.
   * Returns `false` if a structural change (color/mystery flip) requires recreating this single vehicle.
   */
  updateVehicleOverlays(
    root: THREE.Group,
    params: {
      kind: VehicleKind;
      color: ColorId;
      mysteryHidden: boolean;
      ambulanceCountdown?: number;
      frozenDepartures?: number;
      bidirectional?: boolean;
      fogged?: boolean;
    },
  ): boolean {
    const {
      kind,
      color,
      mysteryHidden,
      ambulanceCountdown,
      frozenDepartures = 0,
      bidirectional = false,
      fogged = false,
    } = params;
    if (
      root.userData.vehicleKind !== kind ||
      root.userData.vehicleColor !== color ||
      Boolean(root.userData.mysteryHidden) !== mysteryHidden ||
      Boolean(root.userData.bidirectional) !== bidirectional ||
      Boolean(root.userData.fogged) !== fogged
    ) {
      return false;
    }

    const spec = VEHICLE_NATIVE_SPECS[kind];

    // 1. Frozen ice overlay & badge
    const iceBlock = root.getObjectByName('iceBlock');
    const iceBadge = root.getObjectByName('iceBadge') as THREE.Sprite | undefined;
    if (frozenDepartures <= 0) {
      if (iceBlock) root.remove(iceBlock);
      if (iceBadge) root.remove(iceBadge);
    } else if (iceBadge) {
      const nextTex = getIceCountTexture(frozenDepartures);
      const nextMat = this.getBadgeSpriteMaterial(nextTex);
      if (iceBadge.material !== nextMat) {
        iceBadge.material = nextMat;
      }
    } else {
      return false;
    }

    // 3. Emergency ambulance countdown badge
    const ambBadge = root.getObjectByName('ambulanceBadge') as THREE.Sprite | undefined;
    if (ambulanceCountdown !== undefined && ambulanceCountdown >= 0) {
      if (ambBadge) {
        const nextTex = getAmbulanceCountdownTexture(ambulanceCountdown);
        const nextMat = this.getBadgeSpriteMaterial(nextTex);
        if (ambBadge.material !== nextMat) {
          ambBadge.material = nextMat;
        }
        const badgeScale = ambulanceCountdown === 0 ? 0.74 : 0.68;
        ambBadge.scale.set(badgeScale, badgeScale, 1);
      } else {
        const created = new THREE.Sprite(
          this.getBadgeSpriteMaterial(getAmbulanceCountdownTexture(ambulanceCountdown)),
        );
        created.name = 'ambulanceBadge';
        const badgeScale = ambulanceCountdown === 0 ? 0.74 : 0.68;
        created.scale.set(badgeScale, badgeScale, 1);
        created.position.set(0, spec.nativeH * 0.94, spec.nativeL * 0.48);
        created.renderOrder = 25;
        root.add(created);
      }
    } else if (ambBadge) {
      root.remove(ambBadge);
    }

    return true;
  }

  /** Updates a garage's queue count badge texture in-place without re-cloning the garage mesh. */
  updateGarageCountBadge(group: THREE.Group, remainingCount: number): void {
    const badge = group.getObjectByName('garageCountBadge') as THREE.Sprite | undefined;
    if (!badge) return;
    const nextTex = getGarageCountTexture(remainingCount);
    const nextMat = this.getBadgeSpriteMaterial(nextTex);
    if (badge.material !== nextMat) {
      badge.material = nextMat;
    }
  }

  private getContactShadowGeometry(kind: VehicleKind): THREE.PlaneGeometry {
    const cached = this.contactShadowGeos.get(kind);
    if (cached) return cached;
    const spec = VEHICLE_NATIVE_SPECS[kind];
    const geo = new THREE.PlaneGeometry(spec.nativeW * 1.24, spec.nativeL * 1.14);
    this.contactShadowGeos.set(kind, geo);
    return geo;
  }

  private getRoofArrowGeometry(kind: VehicleKind, compact: boolean): THREE.PlaneGeometry {
    const key = `${kind}:${compact ? 'compact' : 'full'}`;
    const cached = this.roofArrowGeos.get(key);
    if (cached) return cached;
    const spec = VEHICLE_NATIVE_SPECS[kind];
    const geo = new THREE.PlaneGeometry(spec.arrowW, compact ? spec.arrowL * 0.78 : spec.arrowL);
    this.roofArrowGeos.set(key, geo);
    return geo;
  }

  private getBidirectionalArrowGeometry(kind: VehicleKind): THREE.PlaneGeometry {
    const key = `${kind}:bidir`;
    const cached = this.roofArrowGeos.get(key);
    if (cached) return cached;
    const spec = VEHICLE_NATIVE_SPECS[kind];
    const size = Math.max(spec.arrowW * 1.18, 0.54);
    const geo = new THREE.PlaneGeometry(size, size);
    this.roofArrowGeos.set(key, geo);
    return geo;
  }

  private createFogCloudGroup(spec: VehicleDimensions): THREE.Group {
    const group = new THREE.Group();
    if (!this.fogSphereGeo) {
      this.fogSphereGeo = new THREE.SphereGeometry(0.32, 10, 8);
    }
    const puffOffsets: Array<[number, number, number, number]> = [
      [0, spec.nativeH * 0.62, 0, 1.25],
      [-spec.nativeW * 0.28, spec.nativeH * 0.50, -spec.nativeL * 0.24, 1.05],
      [spec.nativeW * 0.28, spec.nativeH * 0.50, -spec.nativeL * 0.20, 1.0],
      [-spec.nativeW * 0.26, spec.nativeH * 0.52, spec.nativeL * 0.24, 1.05],
      [spec.nativeW * 0.26, spec.nativeH * 0.48, spec.nativeL * 0.22, 1.0],
      [0, spec.nativeH * 0.78, -spec.nativeL * 0.14, 0.96],
      [0, spec.nativeH * 0.74, spec.nativeL * 0.16, 0.98],
    ];
    for (const [px, py, pz, s] of puffOffsets) {
      const puff = new THREE.Mesh(this.fogSphereGeo, this.fogCloudMat);
      puff.position.set(px, py, pz);
      puff.scale.set(s * (spec.nativeW / 0.88), s * 0.88, s * Math.min(1.55, spec.nativeL / 1.84));
      puff.renderOrder = 10;
      group.add(puff);
    }
    return group;
  }

  private buildProceduralBulldozer(fogged: boolean, glass: THREE.Material): THREE.Group {
    const group = new THREE.Group();
    group.name = 'vehicleBody';
    const yellowMat = fogged
      ? this.getCustomHexPaintMaterial(0x64748b, 'fogged')
      : this.getCustomHexPaintMaterial(0xd9a436, 'bulldozer');

    // Left & right dark-steel tracks
    const trackGeo = new THREE.BoxGeometry(0.18, 0.28, 1.18);
    for (const sx of [-0.33, 0.33]) {
      const track = new THREE.Mesh(trackGeo, this.steelDarkMat);
      track.position.set(sx, 0.14, 0.14);
      group.add(track);
    }

    // Lower hull & front engine hood
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.34, 1.16), yellowMat);
    chassis.position.set(0, 0.28, 0.10);
    group.add(chassis);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.20, 0.56), yellowMat);
    hood.position.set(0, 0.50, -0.20);
    group.add(hood);

    // Exhaust stack
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 8), this.steelDarkMat);
    stack.position.set(-0.20, 0.68, -0.32);
    group.add(stack);

    // Enclosed cab & roof (rear half)
    const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.30, 0.58), glass);
    cabGlass.position.set(0, 0.60, 0.28);
    group.add(cabGlass);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.07, 0.66), yellowMat);
    cabRoof.position.set(0, 0.76, 0.28);
    group.add(cabRoof);

    // Push arms connecting chassis to front blade
    const armGeo = new THREE.BoxGeometry(0.09, 0.10, 0.44);
    for (const sx of [-0.28, 0.28]) {
      const arm = new THREE.Mesh(armGeo, this.steelDarkMat);
      arm.position.set(sx, 0.22, -0.58);
      group.add(arm);
    }

    // Curved-look dark-steel front dozer blade at -Z
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.38, 0.12), this.steelDarkMat);
    blade.position.set(0, 0.22, -0.80);
    blade.rotation.x = 0.20;
    group.add(blade);

    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.07, 0.14), this.steelSilverMat);
    bladeEdge.position.set(0, 0.06, -0.83);
    group.add(bladeEdge);

    return group;
  }

  private buildProceduralFireTruck(fogged: boolean, glass: THREE.Material): THREE.Group {
    const group = new THREE.Group();
    group.name = 'vehicleBody';
    const redMat = fogged
      ? this.getCustomHexPaintMaterial(0x64748b, 'fogged')
      : this.getCustomHexPaintMaterial(0xc24242, 'firetruck');

    // Main crimson truck body
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.64, 2.74), redMat);
    body.position.set(0, 0.44, 0);
    group.add(body);

    // White stripe wrapping along the body
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.905, 0.11, 2.76), this.whiteStripeMat);
    stripe.position.set(0, 0.38, 0);
    group.add(stripe);

    // Front bumper & rear bumper
    const bumperGeo = new THREE.BoxGeometry(0.92, 0.12, 0.10);
    const frontBumper = new THREE.Mesh(bumperGeo, this.steelSilverMat);
    frontBumper.position.set(0, 0.16, -1.36);
    group.add(frontBumper);
    const rearBumper = new THREE.Mesh(bumperGeo, this.steelSilverMat);
    rearBumper.position.set(0, 0.16, 1.36);
    group.add(rearBumper);

    // Cab windshield & side windows at front (-Z)
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.24, 0.06), glass);
    windshield.position.set(0, 0.58, -1.36);
    group.add(windshield);
    const sideWindows = new THREE.Mesh(new THREE.BoxGeometry(0.90, 0.22, 0.56), glass);
    sideWindows.position.set(0, 0.58, -0.96);
    group.add(sideWindows);

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.14, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const sx of [-0.42, 0.42]) {
      for (const sz of [-0.90, 0.86]) {
        const wheel = new THREE.Mesh(wheelGeo, this.steelDarkMat);
        wheel.position.set(sx, 0.18, sz);
        group.add(wheel);
      }
    }

    // Tiny red/blue lightbar on front cab roof
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 0.12), this.steelDarkMat);
    barBase.position.set(0, 0.785, -1.06);
    group.add(barBase);
    const barRed = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.11), this.lightbarRedMat);
    barRed.position.set(-0.14, 0.825, -1.06);
    group.add(barRed);
    const barBlue = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.11), this.lightbarBlueMat);
    barBlue.position.set(0.14, 0.825, -1.06);
    group.add(barBlue);

    // Silver/grey roof ladder (two rails + rungs)
    const railGeo = new THREE.BoxGeometry(0.055, 0.06, 1.88);
    for (const sx of [-0.22, 0.22]) {
      const rail = new THREE.Mesh(railGeo, this.steelSilverMat);
      rail.position.set(sx, 0.81, 0.24);
      group.add(rail);
    }
    const rungGeo = new THREE.BoxGeometry(0.42, 0.035, 0.05);
    for (let i = 0; i < 8; i++) {
      const rung = new THREE.Mesh(rungGeo, this.steelSilverMat);
      rung.position.set(0, 0.81, -0.58 + i * 0.235);
      group.add(rung);
    }

    return group;
  }

  private getVipTrimGeometry(): THREE.BufferGeometry {
    if (this.vipTrimGeo) return this.vipTrimGeo;
    const roofStripe = new THREE.BoxGeometry(0.22, 0.016, 2.06);
    roofStripe.translate(0, 0.692, 0.14);

    const hoodStripe = new THREE.BoxGeometry(0.16, 0.020, 0.54);
    hoodStripe.rotateX(0.16);
    hoodStripe.translate(0, 0.355, -1.55);

    const trunkStripe = new THREE.BoxGeometry(0.16, 0.020, 0.44);
    trunkStripe.translate(0, 0.390, 1.58);

    this.vipTrimGeo =
      this.safeMergeGeometries([roofStripe, hoodStripe, trunkStripe]) ?? new THREE.BufferGeometry();
    return this.vipTrimGeo;
  }

  getIceFrameGeometry(kind: VehicleKind): THREE.BufferGeometry {
    const cached = this.iceFrameGeos.get(kind);
    if (cached) return cached;

    const spec = VEHICLE_NATIVE_SPECS[kind];
    const halfX = spec.nativeW * 0.56;
    const halfZ = spec.nativeL * 0.52;
    const topY = spec.nativeH * 0.90;
    const botY = 0.08;
    const railThick = 0.068;
    const colH = topY - botY + railThick;
    const midY = (topY + botY) * 0.5;
    const parts: THREE.BufferGeometry[] = [];

    const addBar = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      geo.translate(x, y, z);
      parts.push(geo);
    };

    // Top-perimeter picture frame rails (keeps center roof 100% open & saturated)
    const spanX = halfX * 2 + railThick;
    const spanZ = halfZ * 2 + railThick;
    addBar(spanX, railThick, railThick, 0, topY, -halfZ);
    addBar(spanX, railThick, railThick, 0, topY, halfZ);
    addBar(railThick, railThick, spanZ, -halfX, topY, 0);
    addBar(railThick, railThick, spanZ, halfX, topY, 0);

    // Bottom-perimeter frost rails
    addBar(spanX, railThick, railThick, 0, botY, -halfZ);
    addBar(spanX, railThick, railThick, 0, botY, halfZ);
    addBar(railThick, railThick, spanZ, -halfX, botY, 0);
    addBar(railThick, railThick, spanZ, halfX, botY, 0);

    // 4 vertical corner ice pillars + beveled corner crystal accents
    const corners: Array<[number, number]> = [
      [-halfX, -halfZ],
      [halfX, -halfZ],
      [-halfX, halfZ],
      [halfX, halfZ],
    ];
    for (const [cx, cz] of corners) {
      addBar(railThick * 1.15, colH, railThick * 1.15, cx, midY, cz);
      const shard = new THREE.BoxGeometry(railThick * 1.65, railThick * 1.4, railThick * 1.65);
      shard.rotateY(Math.PI / 4);
      shard.translate(cx, botY + 0.04, cz);
      parts.push(shard);
    }

    const merged = this.safeMergeGeometries(parts) ?? new THREE.BufferGeometry();
    this.iceFrameGeos.set(kind, merged);
    return merged;
  }

  private getGaragePortalGeometries(): {
    bevelGeo: THREE.BufferGeometry;
    voidGeo: THREE.BufferGeometry;
  } {
    if (!this.garagePortalBevelGeo || !this.garagePortalVoidGeo) {
      const portalW = 0.76;
      const portalBevelW = 0.86;
      const portalArchY = 0.36;
      const portalZ = -0.515;

      const bevelBox = new THREE.BoxGeometry(portalBevelW, portalArchY, 0.08);
      bevelBox.translate(0, portalArchY * 0.5, -0.485);
      const bevelArch = new THREE.CylinderGeometry(portalBevelW * 0.5, portalBevelW * 0.5, 0.08, 18);
      bevelArch.rotateX(Math.PI / 2);
      bevelArch.translate(0, portalArchY, -0.485);
      this.garagePortalBevelGeo =
        this.safeMergeGeometries([bevelBox, bevelArch]) ?? new THREE.BufferGeometry();

      const voidBox = new THREE.BoxGeometry(portalW, portalArchY, 0.08);
      voidBox.translate(0, portalArchY * 0.5, portalZ);
      const voidArch = new THREE.CylinderGeometry(portalW * 0.5, portalW * 0.5, 0.08, 18);
      voidArch.rotateX(Math.PI / 2);
      voidArch.translate(0, portalArchY, portalZ);
      this.garagePortalVoidGeo =
        this.safeMergeGeometries([voidBox, voidArch]) ?? new THREE.BufferGeometry();
    }
    return {
      bevelGeo: this.garagePortalBevelGeo,
      voidGeo: this.garagePortalVoidGeo,
    };
  }

  private extractGroupGeometry(
    src: THREE.BufferGeometry,
    start: number,
    count: number,
  ): THREE.BufferGeometry {
    const nonIndexed = src.index ? src.toNonIndexed() : src;
    const out = new THREE.BufferGeometry();
    const posAttr = nonIndexed.getAttribute('position');
    const end = Math.min(start + count, posAttr ? posAttr.count : 0);
    const sliceCount = Math.max(0, end - start);

    for (const key of Object.keys(nonIndexed.attributes)) {
      const attr = nonIndexed.getAttribute(key);
      const itemSize = attr.itemSize;
      const arr = new Float32Array(sliceCount * itemSize);
      for (let i = 0; i < sliceCount; i++) {
        const idx = start + i;
        const base = i * itemSize;
        if (itemSize >= 1) arr[base] = attr.getX(idx);
        if (itemSize >= 2) arr[base + 1] = attr.getY(idx);
        if (itemSize >= 3) arr[base + 2] = attr.getZ(idx);
        if (itemSize >= 4) arr[base + 3] = attr.getW(idx);
      }
      out.setAttribute(key, new THREE.BufferAttribute(arr, itemSize, false));
    }

    if (nonIndexed !== src) {
      nonIndexed.dispose();
    }
    return out;
  }

  private safeMergeGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
    if (geometries.length === 0) return null;
    if (geometries.length === 1) return geometries[0];

    const hasAnyIndex = geometries.some((g) => g.index !== null);
    const allIndexed = geometries.every((g) => g.index !== null);
    const ownedWorking: THREE.BufferGeometry[] = [];
    const working =
      hasAnyIndex && !allIndexed
        ? geometries.map((g) => {
            if (!g.index) return g;
            const ni = g.toNonIndexed();
            ownedWorking.push(ni);
            return ni;
          })
        : geometries;

    const firstMorphKeys = Object.keys(working[0].morphAttributes).sort().join(',');
    const morphsMatch = working.every(
      (g) =>
        g.morphTargetsRelative === working[0].morphTargetsRelative &&
        Object.keys(g.morphAttributes).sort().join(',') === firstMorphKeys,
    );
    if (!morphsMatch) {
      for (const g of working) {
        g.morphAttributes = {};
        g.morphTargetsRelative = false;
      }
    }

    const commonAttrs = new Set(Object.keys(working[0].attributes));
    for (let i = 1; i < working.length; i++) {
      for (const key of Array.from(commonAttrs)) {
        if (!working[i].hasAttribute(key)) {
          commonAttrs.delete(key);
        }
      }
    }

    for (const g of working) {
      for (const key of Object.keys(g.attributes)) {
        if (!commonAttrs.has(key)) {
          g.deleteAttribute(key);
        }
      }
    }

    for (const key of Array.from(commonAttrs)) {
      const firstAttr = working[0].getAttribute(key);
      const sameItemSize = working.every((g) => g.getAttribute(key).itemSize === firstAttr.itemSize);
      if (!sameItemSize) {
        for (const g of working) g.deleteAttribute(key);
        continue;
      }

      const hasInterleaved = working.some(
        (g) => g.getAttribute(key) instanceof THREE.InterleavedBufferAttribute,
      );
      const sameType =
        !hasInterleaved &&
        working.every((g) => {
          const a = g.getAttribute(key);
          return (
            !(a instanceof THREE.InterleavedBufferAttribute) &&
            !(firstAttr instanceof THREE.InterleavedBufferAttribute) &&
            a.array.constructor === firstAttr.array.constructor &&
            a.normalized === firstAttr.normalized
          );
        });

      if (!sameType) {
        for (const g of working) {
          const attr = g.getAttribute(key);
          const out = new Float32Array(attr.count * attr.itemSize);
          for (let i = 0; i < attr.count; i++) {
            const base = i * attr.itemSize;
            if (attr.itemSize >= 1) out[base] = attr.getX(i);
            if (attr.itemSize >= 2) out[base + 1] = attr.getY(i);
            if (attr.itemSize >= 3) out[base + 2] = attr.getZ(i);
            if (attr.itemSize >= 4) out[base + 3] = attr.getW(i);
          }
          g.setAttribute(key, new THREE.BufferAttribute(out, attr.itemSize, false));
        }
      }
    }

    const merged = mergeGeometries(working, false) as THREE.BufferGeometry | null;
    if (merged) {
      for (const g of geometries) g.dispose();
      for (const g of ownedWorking) g.dispose();
      return merged;
    }

    // Non-indexed position+normal fallback so mergeGeometries never returns null
    const fallback = geometries.map((g) => {
      const ni = g.index ? g.toNonIndexed() : g.clone();
      for (const key of Object.keys(ni.attributes)) {
        if (key !== 'position' && key !== 'normal') {
          ni.deleteAttribute(key);
        }
      }
      ni.morphAttributes = {};
      ni.morphTargetsRelative = false;
      return ni;
    });
    const fallbackMerged = mergeGeometries(fallback, false) as THREE.BufferGeometry | null;
    for (const g of geometries) g.dispose();
    for (const g of ownedWorking) g.dispose();
    for (const g of fallback) g.dispose();
    return fallbackMerged;
  }

  private createFrostedIceFrame(kind: VehicleKind): THREE.Mesh {
    const mesh = new THREE.Mesh(this.getIceFrameGeometry(kind), this.iceRimMat);
    mesh.renderOrder = 6;
    return mesh;
  }

  createGarageInstance(
    exitDirection: Direction,
    remainingCount: number,
    cellSize: number,
    angleDeg?: number,
  ): THREE.Group {
    const group = new THREE.Group();
    const housing = new THREE.Group();
    housing.rotation.y = angleDeg !== undefined ? angleDegToYaw(angleDeg) : directionToYaw(exitDirection);

    // Keep garage visual housing slightly inside Rust's grid/freeform collision box (0.88/0.92)
    // so passing vehicles never visually clip a garage corner.
    const garageScale = cellSize * 0.88;
    const template = this.templates.get('garage');
    if (template) {
      const model = template.clone(true);
      model.scale.setScalar(garageScale);
      housing.add(model);
    }

    // Enlarged, deeply shadowed arched tunnel portal on the -Z exit face
    const { bevelGeo, voidGeo } = this.getGaragePortalGeometries();
    const bevelMesh = new THREE.Mesh(bevelGeo, this.garageTunnelBevelMat);
    bevelMesh.scale.setScalar(garageScale);
    housing.add(bevelMesh);

    const voidMesh = new THREE.Mesh(voidGeo, this.garageTunnelVoidMat);
    voidMesh.scale.setScalar(garageScale);
    housing.add(voidMesh);

    const s = garageScale * 1.02;
    const h = garageScale * 0.80;
    if (!this.garageArrowGeo) {
      this.garageArrowGeo = new THREE.PlaneGeometry(1.02 * 0.54, 1.02 * 0.54);
    }
    if (!this.garageArrowMat) {
      this.garageArrowMat = new THREE.MeshBasicMaterial({
        map: getTunnelArrowTexture(),
        transparent: true,
        depthWrite: false,
      });
    }
    const arrow = new THREE.Mesh(this.garageArrowGeo, this.garageArrowMat);
    arrow.rotation.x = -Math.PI / 2;
    arrow.scale.set(cellSize, cellSize, 1);
    arrow.position.set(0, h + 0.018, -cellSize * 0.04);
    housing.add(arrow);

    const badge = new THREE.Sprite(
      this.getBadgeSpriteMaterial(getGarageCountTexture(remainingCount)),
    );
    badge.name = 'garageCountBadge';
    badge.scale.set(cellSize * 0.44, cellSize * 0.44, 1);
    // Offset cleanly to the rear-outer roof corner (+X, +Z) so exit arrow and neighbor vehicles stay clear
    badge.position.set(s * 0.40, h + 0.06, s * 0.40);
    badge.renderOrder = 22;
    housing.add(badge);
    group.add(housing);

    if (!this.garageShadowGeo) {
      this.garageShadowGeo = new THREE.PlaneGeometry(1.02 * 1.24, 1.02 * 1.24);
    }
    const shadow = new THREE.Mesh(this.garageShadowGeo, this.contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(cellSize, cellSize, 1);
    shadow.position.y = 0.012;
    group.add(shadow);

    return group;
  }

  createWallInstance(cellSize: number): THREE.Group {
    const group = new THREE.Group();
    const template = this.templates.get('wall');
    if (template) {
      const model = template.clone(true);
      model.scale.setScalar(cellSize);
      group.add(model);
    }
    if (!this.wallShadowGeo) {
      this.wallShadowGeo = new THREE.PlaneGeometry(1.05, 1.05);
    }
    const shadow = new THREE.Mesh(this.wallShadowGeo, this.contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(cellSize, cellSize, 1);
    shadow.position.y = 0.012;
    group.add(shadow);
    return group;
  }

  createPlanterInstance(): THREE.Group {
    const group = new THREE.Group();
    const template = this.templates.get('planter');
    if (template) {
      group.add(template.clone(true));
    }
    if (!this.planterShadowGeo) {
      this.planterShadowGeo = new THREE.PlaneGeometry(0.88, 0.88);
    }
    const shadow = new THREE.Mesh(this.planterShadowGeo, this.contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    group.add(shadow);
    return group;
  }

  createStreetlampInstance(facingRight: boolean): THREE.Group {
    const group = new THREE.Group();
    const template = this.templates.get('streetlamp');
    if (template) {
      const model = template.clone(true);
      if (!facingRight) {
        model.rotation.y = Math.PI;
      }
      group.add(model);
    }
    return group;
  }
}

export const assetLibrary = new AssetLibraryImpl();
