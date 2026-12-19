import * as THREE from 'three';
import type {
  BlockReason,
  ColorId,
  GameState,
  GridSize,
  GarageState,
  ParkedVehicle,
  PuzzleEngine,
  SimulationEvent,
  TrackShape,
  VehicleKind,
  VehicleState,
} from '../engine/types';
import { loadWasmEngine } from '../engine/wasmEngine';
import { getLevelById } from '../levels/campaign';
import {
  assetLibrary,
  getBayScaleSpec,
  getLotScaleSpec,
  VEHICLE_NATIVE_SPECS,
} from './AssetLibrary';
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
  type SpatialBayAuditResult,
  type SpatialBayVehicle,
} from './BayTrafficGuard';
import { CrowdTrackSystem } from './CrowdTrackSystem';
import {
  ALL_BAY_X,
  applyRegionTheme,
  BAY_SLANT_YAW,
  BAY_Z,
  buildStaticArenaBase,
  buildTrackShapeGroup,
  disposeTrackGroup,
  PILL_Z,
  setBayHighlightColor,
  setupStudioLighting,
  updateBayPadVisuals,
  updateBoulderVisuals,
  updateFeederGateVisuals,
  type StaticArenaRig,
  type TrackGeometryRig,
} from './EnvironmentBuilder';
import {
  LotInstancedRenderer,
  type LotInstancedVehicleInput,
} from './LotInstancedRenderer';
import {
  angleDegToYaw,
  directionToYaw,
  getClampCountTexture,
  getLiftPadTexture,
  getSeatPillTexture,
  vehicleForwardXZ,
  worldOffsetToLocalXZ,
} from './palette3d';
import { getRegionForLevelOrder, type RegionThemeId } from './RegionRegistry';
import { soundEngine } from './sound';
import { VfxSystem } from './VfxSystem';

interface DrivingAnim {
  vehicleId: string;
  originalVehicleId?: string;
  kind?: VehicleKind;
  color: ColorId;
  visualBayIndex?: number;
  mesh: THREE.Group;
  points: THREE.Vector3[];
  pathLen: number;
  targetYaw: number;
  startScale?: THREE.Vector3;
  endScale?: THREE.Vector3;
  fadeRoofArrow: boolean;
  elapsed: number;
  duration: number;
  delay: number;
  started: boolean;
  smokeTimer: number;
  seq: number;
  isIncomingBay?: boolean;
  isDepartingBay?: boolean;
  committedToBay?: boolean;
  clearedBay?: boolean;
  waitingAtApron?: boolean;
  extraBoardCount?: number;
  extraWillDepart?: boolean;
  onStart?: () => void;
  onComplete?: () => void;
}

interface StagingBayVisual {
  vehicleId: string;
  apronIndex: number;
  group: THREE.Group;
  vehicleMesh: THREE.Group;
  pillSprite: THREE.Sprite;
  color: ColorId;
  displayedRemaining: number;
  pendingWaves: number;
  shouldDepart: boolean;
  baseScale: THREE.Vector3;
}

interface BumpAnim {
  vehicleId: string;
  origin: THREE.Vector3;
  offset: THREE.Vector3;
  blockerVehicleId?: string;
  blockReason?: BlockReason;
  blockerHitTriggered?: boolean;
  elapsed: number;
  duration: number;
}

interface BlockerJoltAnim {
  vehicleId: string;
  origin: THREE.Vector3;
  offset: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface GarageEmergeAnim {
  vehicleId: string;
  garageId: string;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  baseScale: THREE.Vector3;
  elapsed: number;
  started: boolean;
  exitClearRadius: number;
  duration: number;
  smokeTimer: number;
}

interface GarageRetireAnim {
  garageId: string;
  mesh: THREE.Group;
  baseScale: THREE.Vector3;
  pos: THREE.Vector3;
  elapsed: number;
  holdDuration: number;
  shrinkDuration: number;
  poofed: boolean;
  waitForParkedVehicleId?: string;
}

interface SquashPopAnim {
  mesh: THREE.Object3D;
  baseScale: THREE.Vector3;
  elapsed: number;
  duration: number;
  strength: number;
}

interface PinPullAnim {
  mesh: THREE.Group;
  startPos: THREE.Vector3;
  dir: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface PinShakeAnim {
  pinId: string;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface LiftRiseAnim {
  vehicleId: string;
  startY: number;
  elapsed: number;
  duration: number;
}

interface UtilityDriveAnim {
  mesh: THREE.Group;
  startPos: THREE.Vector3;
  dir: THREE.Vector3;
  elapsed: number;
  duration: number;
  smokeTimer: number;
}

interface SpinRotateAnim {
  vehicleId: string;
  startYaw: number;
  targetYaw: number;
  elapsed: number;
  duration: number;
}

export interface SceneDebugSnapshot {
  assetsReady: boolean;
  trackShape: TrackShape;
  drawCalls: number;
  triangles: number;
  activeDrivingCount: number;
  stagingBayCount: number;
  activeBumpCount: number;
  activeBumps: Array<{
    vehicleId: string;
    blockerVehicleId: string | null;
    travelDist: number;
    progress: number;
    currentOffsetDist: number;
  }>;
  freeVisualBayCount: number;
  bayAudit: SpatialBayAuditResult;
  lotVehicleMeshes: Array<{ id: string; asset: string; arrowVisible: boolean }>;
  drivingVehicleMeshes: Array<{ id: string; asset: string; arrowOpacity: number }>;
  staticBayVehicleIds: string[];
  stagingBayVehicleIds: string[];
  activeGarageEmerges: Array<{
    vehicleId: string;
    garageId: string;
    started: boolean;
    progress: number;
    meshVisible: boolean;
    scaleRatio: number;
  }>;
  activeGarageRetires: Array<{
    garageId: string;
    waitingForEmerge: boolean;
    poofed: boolean;
    scale: number;
  }>;
  crowd: ReturnType<CrowdTrackSystem['getTelemetry']> | null;
}

export type GraphicsQuality = 'normal' | 'low';
export type SceneSyncKind = 'level' | 'action' | 'undo';

export interface SceneCallbacks {
  onTapVehicle: (vehicleId: string) => void;
  onPullPin?: (pinId: string) => void;
  onUnlockBay?: () => void;
  onBaysVisuallyBusy?: () => void;
  onGarageCleared?: (garageId: string) => void;
  onAnimationsIdle?: () => void;
}

export class BusSceneController {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly tapPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.28);
  private readonly tapHitPoint = new THREE.Vector3();

  private readonly wallsGroup = new THREE.Group();
  private readonly liftPlatformsGroup = new THREE.Group();
  private readonly chainsGroup = new THREE.Group();
  private readonly wideCanopiesGroup = new THREE.Group();
  private readonly pullPinsGroup = new THREE.Group();
  private readonly clampsGroup = new THREE.Group();
  private readonly lotGroup = new THREE.Group();
  private readonly lotInstancedRenderer = new LotInstancedRenderer();
  private readonly bayVehiclesGroup = new THREE.Group();
  private readonly animGroup = new THREE.Group();
  private readonly vfx = new VfxSystem();
  private readonly hintGroup = new THREE.Group();
  private hintRingMesh: THREE.Mesh | null = null;
  private hintPointerSprite: THREE.Sprite | null = null;
  private hintVehicleId: string | null = null;
  private hintPulseTime = 0;

  private arenaRig: StaticArenaRig | null = null;
  private trackGroup: THREE.Group | null = null;
  private trackRig: TrackGeometryRig | null = null;
  private currentTrackShape: TrackShape = 'oval';
  private crowd: CrowdTrackSystem | null = null;
  private assetsReady = false;
  private pendingSync: {
    state: GameState;
    events: SimulationEvent[];
    prevState: GameState | null;
    syncKind: SceneSyncKind;
  } | null = null;

  private readonly lotVehicleMeshes = new Map<string, THREE.Group>();
  private readonly lotVehicleSignatures = new Map<string, string>();
  private readonly instancedVehicleSigs = new Map<string, string>();
  private readonly seatPillMaterials = new Map<string, THREE.SpriteMaterial>();
  private chainMat: THREE.MeshLambertMaterial | null = null;
  private chainLinkGeo: THREE.TorusGeometry | null = null;
  private readonly lotGarageMeshes = new Map<string, THREE.Group>();
  private readonly lotGarageCounts = new Map<string, number>();
  private readonly pullPinMeshes = new Map<
    string,
    { group: THREE.Group; ringMesh: THREE.Mesh; basePos: THREE.Vector3; sig: string; pullable: boolean }
  >();
  private wideCanopySig = '';
  private liftPlatformsSig = '';
  private clampsSig = '';
  private pinGoldMat: THREE.MeshLambertMaterial | null = null;
  private pinLockedMat: THREE.MeshLambertMaterial | null = null;
  private pinPulseTime = 0;
  private liftPadMat: THREE.MeshLambertMaterial | null = null;
  private liftBorderMat: THREE.MeshLambertMaterial | null = null;
  private canopyBeamMat: THREE.MeshLambertMaterial | null = null;
  private canopyCapMat: THREE.MeshLambertMaterial | null = null;
  private clampHubMat: THREE.MeshLambertMaterial | null = null;
  private clampArmMat: THREE.MeshLambertMaterial | null = null;
  private readonly clampBadgeMaterials = new Map<number, THREE.SpriteMaterial>();
  private wallsLevelId: string | null = null;
  private readonly stagingBays = new Map<string, StagingBayVisual>();
  private readonly visualBayByVehicleId = new Map<string, number>();
  private readonly staticBayOccupancy = new Map<number, string>();
  private readonly staticBayMeshes = new Map<string, { bayIndex: number; mesh: THREE.Group }>();
  private readonly staticBayEntries = new Map<
    string,
    { bayIndex: number; group: THREE.Group; mesh: THREE.Group; pillSprite: THREE.Sprite; sig: string }
  >();
  private readonly deferredStaticVehicles = new Set<string>();
  private readonly activeDriving: DrivingAnim[] = [];
  private readonly activeBumps: BumpAnim[] = [];
  private readonly activeBlockerJolts: BlockerJoltAnim[] = [];
  private readonly activePops: SquashPopAnim[] = [];
  private readonly activeGarageEmerges: GarageEmergeAnim[] = [];
  private readonly activeGarageRetires: GarageRetireAnim[] = [];
  private readonly activePinPulls: PinPullAnim[] = [];
  private readonly activePinShakes: PinShakeAnim[] = [];
  private readonly activeLiftRises: LiftRiseAnim[] = [];
  private readonly activeUtilityDrives: UtilityDriveAnim[] = [];
  private readonly activeSpinRotations: SpinRotateAnim[] = [];
  private nextDriveSeq = 1;

  private engine: PuzzleEngine | null = null;
  private unblockedIds = new Set<string>();
  private pullablePinIds = new Set<string>();
  private currentState: GameState | null = null;
  private speedMultiplier: 1 | 2 = 1;
  private graphicsQuality: GraphicsQuality = 'normal';
  private hadTurnAnims = false;
  private idleSettleTimer = 0;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLookAhead = new THREE.Vector3();
  private readonly tmpMoveDir = new THREE.Vector3();
  private readonly tmpCandPos = new THREE.Vector3();
  private readonly tmpPrevPos = new THREE.Vector3();

  private rafId = 0;
  private lastTime = 0;
  private resizeObserver: ResizeObserver;
  private disposed = false;
  private pointerDownPos: { x: number; y: number } | null = null;
  private activeRegionTheme: RegionThemeId | null = null;
  private regionLoadSeq = 0;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcfd8e6);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.applyGraphicsQualitySettings();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Pure NoToneMapping preserves electric hyper-casual candy colors (zero ACES pastel washout!)
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = false;

    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.setAttribute('aria-label', "There's Traffic Everywhere 3D puzzle board");
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(29.8, 9 / 16, 1, 180);
    this.camera.position.set(0, 20.6, 19.2);
    this.camera.lookAt(0, 0, -0.55);

    setupStudioLighting(this.scene);

    this.scene.add(this.wallsGroup);
    this.scene.add(this.liftPlatformsGroup);
    this.scene.add(this.chainsGroup);
    this.scene.add(this.wideCanopiesGroup);
    this.scene.add(this.pullPinsGroup);
    this.scene.add(this.clampsGroup);
    this.scene.add(this.lotGroup);
    this.scene.add(this.lotInstancedRenderer.group);
    this.scene.add(this.bayVehiclesGroup);
    this.scene.add(this.animGroup);
    this.scene.add(this.vfx.group);
    this.hintGroup.visible = false;
    this.scene.add(this.hintGroup);

    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);

    void assetLibrary.preloadAll().then(() => {
      if (this.disposed) return;
      (
        assetLibrary as unknown as { setRetroLowMode?: (v: boolean) => void }
      ).setRetroLowMode?.(this.graphicsQuality === 'low');
      this.arenaRig = buildStaticArenaBase(this.scene);
      const initialShape: TrackShape = this.pendingSync
        ? (getLevelById(this.pendingSync.state.levelId).trackShape ?? 'oval')
        : 'oval';
      const built = buildTrackShapeGroup(initialShape);
      this.trackGroup = built.group;
      this.trackRig = built.rig;
      this.currentTrackShape = initialShape;
      this.scene.add(this.trackGroup);
      this.crowd = new CrowdTrackSystem(this.scene, this.trackRig);
      this.warmUpShaders();
      this.assetsReady = true;
      if (this.pendingSync) {
        const { state, events, prevState, syncKind } = this.pendingSync;
        this.pendingSync = null;
        this.syncState(state, events, prevState, syncKind);
      }
    });

    void loadWasmEngine()
      .then((eng) => {
        if (this.disposed) return;
        this.engine = eng;
        if (this.currentState) {
          this.refreshUnblockedCache(this.currentState);
        }
      })
      .catch(() => {
        // Non-fatal if WASM is unavailable in isolated unit tests
      });

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  setSettings(options: {
    speedMultiplier: 1 | 2;
    graphicsQuality?: GraphicsQuality;
  }): void {
    const nextQuality = options.graphicsQuality ?? this.graphicsQuality;
    const qualityChanged = this.graphicsQuality !== nextQuality;
    this.speedMultiplier = options.speedMultiplier;
    if (qualityChanged) {
      this.graphicsQuality = nextQuality;
      this.applyGraphicsQualitySettings();
      this.handleResize();
    }
  }

  setHintVehicle(vehicleId: string | null): void {
    if (this.hintVehicleId === vehicleId) return;
    this.hintVehicleId = vehicleId;
    this.hintPulseTime = 0;
    this.refreshHintVisual();
  }

  private ensureHintMeshes(): void {
    if (!this.hintRingMesh) {
      // Rounded golden glowing outline ring resting right around the hinted vehicle footprint
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 128, 256);
        const drawRRect = (x: number, y: number, w: number, h: number, r: number) => {
          ctx.beginPath();
          ctx.moveTo(x + r, y);
          ctx.lineTo(x + w - r, y);
          ctx.quadraticCurveTo(x + w, y, x + w, y + r);
          ctx.lineTo(x + w, y + h - r);
          ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
          ctx.lineTo(x + r, y + h);
          ctx.quadraticCurveTo(x, y + h, x, y + h - r);
          ctx.lineTo(x, y + r);
          ctx.quadraticCurveTo(x, y, x + r, y);
          ctx.closePath();
        };
        drawRRect(10, 10, 108, 236, 28);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.26)';
        ctx.fill();
        ctx.lineWidth = 14;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.96)';
        ctx.stroke();
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#fef08a';
        ctx.stroke();
      }
      const ringTex = new THREE.CanvasTexture(canvas);
      ringTex.colorSpace = THREE.SRGBColorSpace;
      const ringGeo = new THREE.PlaneGeometry(1, 1);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      this.hintRingMesh = new THREE.Mesh(ringGeo, ringMat);
      this.hintRingMesh.renderOrder = 22;
      this.hintGroup.add(this.hintRingMesh);
    }

    if (!this.hintPointerSprite) {
      const pCanvas = document.createElement('canvas');
      pCanvas.width = 128;
      pCanvas.height = 128;
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        pCtx.clearRect(0, 0, 128, 128);
        // Bold golden bouncing badge with crisp downward arrow
        pCtx.beginPath();
        pCtx.arc(64, 54, 42, 0, Math.PI * 2);
        pCtx.fillStyle = '#f59e0b';
        pCtx.fill();
        pCtx.lineWidth = 8;
        pCtx.strokeStyle = '#ffffff';
        pCtx.stroke();

        // Downward pointer triangle
        pCtx.beginPath();
        pCtx.moveTo(46, 88);
        pCtx.lineTo(82, 88);
        pCtx.lineTo(64, 118);
        pCtx.closePath();
        pCtx.fillStyle = '#ffffff';
        pCtx.fill();

        // Crisp white arrow chevron inside circle
        pCtx.beginPath();
        pCtx.moveTo(64, 74);
        pCtx.lineTo(44, 52);
        pCtx.lineTo(54, 52);
        pCtx.lineTo(54, 34);
        pCtx.lineTo(74, 34);
        pCtx.lineTo(74, 52);
        pCtx.lineTo(84, 52);
        pCtx.closePath();
        pCtx.fillStyle = '#ffffff';
        pCtx.fill();
      }
      const pTex = new THREE.CanvasTexture(pCanvas);
      pTex.colorSpace = THREE.SRGBColorSpace;
      const pMat = new THREE.SpriteMaterial({
        map: pTex,
        transparent: true,
        depthTest: false,
      });
      this.hintPointerSprite = new THREE.Sprite(pMat);
      this.hintPointerSprite.scale.set(0.92, 0.92, 1);
      this.hintPointerSprite.renderOrder = 28;
      this.hintGroup.add(this.hintPointerSprite);
    }
  }

  private refreshHintVisual(): void {
    if (!this.hintVehicleId || !this.currentState) {
      this.hintGroup.visible = false;
      return;
    }
    if (this.hintVehicleId.startsWith('pin:')) {
      const pinId = this.hintVehicleId.slice(4);
      const pin = this.currentState.pullPins?.find((p) => p.id === pinId);
      if (!pin) {
        this.hintGroup.visible = false;
        return;
      }
      this.ensureHintMeshes();
      const pos = this.freeformPoseToWorld(pin.pose, this.currentState.grid);
      const yaw = angleDegToYaw(pin.pose.angleDeg);
      const cellSize = this.computeCellSize(this.currentState.grid);
      const lenWorld = (pin.lengthMilli / 1000) * cellSize;
      this.hintGroup.position.set(pos.x, 0, pos.z);
      if (this.hintRingMesh) {
        this.hintRingMesh.rotation.set(0, yaw, 0);
        this.hintRingMesh.position.set(0, 0.055, 0);
        this.hintRingMesh.scale.set(cellSize * 0.95, 1, lenWorld + cellSize * 0.85);
      }
      if (this.hintPointerSprite) {
        this.hintPointerSprite.position.set(0, Math.max(0.95, cellSize * 1.15), 0);
      }
      this.hintGroup.visible = true;
      return;
    }
    const v = this.currentState.vehicles.find((item) => item.id === this.hintVehicleId);
    if (!v) {
      this.hintGroup.visible = false;
      return;
    }
    this.ensureHintMeshes();
    const pos = this.vehicleCenterToWorld(v, this.currentState.grid);
    const yaw = this.vehicleYaw(v);
    const cellSize = this.computeCellSize(this.currentState.grid);
    const lotScale = getLotScaleSpec(v.kind, cellSize);
    const native = VEHICLE_NATIVE_SPECS[v.kind];

    this.hintGroup.position.set(pos.x, 0, pos.z);
    if (this.hintRingMesh) {
      this.hintRingMesh.rotation.set(0, yaw, 0);
      this.hintRingMesh.position.set(0, 0.045, 0);
      this.hintRingMesh.scale.set(
        native.nativeW * lotScale.scaleX * 1.38,
        1,
        native.nativeL * lotScale.scaleZ * 1.18,
      );
    }
    if (this.hintPointerSprite) {
      this.hintPointerSprite.position.set(0, native.nativeH * lotScale.scaleY + 0.68, 0);
    }
    this.hintGroup.visible = true;
  }

  getDebugSnapshot(): SceneDebugSnapshot {
    const lotVehicleMeshes: SceneDebugSnapshot['lotVehicleMeshes'] = [];
    for (const [id, mesh] of this.lotVehicleMeshes.entries()) {
      const arrow = mesh.getObjectByName('roofArrow');
      lotVehicleMeshes.push({
        id,
        asset: String(mesh.userData.assetSource ?? 'unknown'),
        arrowVisible: Boolean(arrow && arrow.visible),
      });
    }
    for (const entry of this.lotInstancedRenderer.getDebugEntries()) {
      lotVehicleMeshes.push(entry);
    }
    const drivingVehicleMeshes: SceneDebugSnapshot['drivingVehicleMeshes'] = this.activeDriving.map((a) => {
      const arrow = a.mesh.getObjectByName('roofArrow') as THREE.Mesh | undefined;
      const opacity = arrow && arrow.material instanceof THREE.MeshBasicMaterial ? arrow.material.opacity : 0;
      return {
        id: a.vehicleId,
        asset: String(a.mesh.userData.assetSource ?? 'unknown'),
        arrowOpacity: Number(opacity.toFixed(3)),
      };
    });

    const spatialVehicles: SpatialBayVehicle[] = [];
    for (const [vid, info] of this.staticBayMeshes.entries()) {
      spatialVehicles.push({
        id: vid,
        x: info.mesh.position.x,
        z: info.mesh.position.z,
        state: 'static',
        bayIndex: info.bayIndex,
      });
    }
    for (const s of this.stagingBays.values()) {
      spatialVehicles.push({
        id: s.vehicleId,
        x: s.vehicleMesh.position.x,
        z: s.vehicleMesh.position.z,
        state: 'staging',
        bayIndex: s.apronIndex,
      });
    }
    for (const a of this.activeDriving) {
      spatialVehicles.push({
        id: a.vehicleId,
        x: a.mesh.position.x,
        z: a.mesh.position.z,
        state: a.isDepartingBay ? 'departing' : 'incoming',
        bayIndex: a.visualBayIndex ?? -1,
      });
    }

    return {
      assetsReady: this.assetsReady,
      trackShape: this.currentTrackShape,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      activeDrivingCount: this.activeDriving.length,
      stagingBayCount: this.stagingBays.size,
      activeBumpCount: this.activeBumps.length,
      activeBumps: this.activeBumps.map((b) => {
        const mesh = this.lotVehicleMeshes.get(b.vehicleId);
        const curDist = mesh ? mesh.position.distanceTo(b.origin) : 0;
        return {
          vehicleId: b.vehicleId,
          blockerVehicleId: b.blockerVehicleId ?? null,
          travelDist: Number(b.offset.length().toFixed(3)),
          progress: Number(Math.min(1, b.elapsed / b.duration).toFixed(3)),
          currentOffsetDist: Number(curDist.toFixed(3)),
        };
      }),
      freeVisualBayCount: this.getFreeVisualBayCount(),
      bayAudit: auditSpatialBayOccupancy(spatialVehicles, ALL_BAY_X, BAY_Z),
      lotVehicleMeshes,
      drivingVehicleMeshes,
      staticBayVehicleIds: Array.from(this.staticBayMeshes.keys()),
      stagingBayVehicleIds: Array.from(this.stagingBays.keys()),
      activeGarageEmerges: this.activeGarageEmerges.map((em) => {
        const mesh = this.lotVehicleMeshes.get(em.vehicleId);
        const scaleRatio =
          mesh && em.baseScale.x > 0 ? Number((mesh.scale.x / em.baseScale.x).toFixed(3)) : 0;
        return {
          vehicleId: em.vehicleId,
          garageId: em.garageId,
          started: em.started,
          progress: em.started ? Number(Math.min(1, em.elapsed / em.duration).toFixed(3)) : 0,
          meshVisible: Boolean(mesh?.visible),
          scaleRatio,
        };
      }),
      activeGarageRetires: this.activeGarageRetires.map((ret) => ({
        garageId: ret.garageId,
        waitingForEmerge: this.activeGarageEmerges.some((em) => em.garageId === ret.garageId),
        poofed: ret.poofed,
        scale:
          ret.baseScale.x > 0
            ? Number((ret.mesh.scale.x / ret.baseScale.x).toFixed(3))
            : Number(ret.mesh.scale.x.toFixed(3)),
      })),
      crowd: this.crowd ? this.crowd.getTelemetry() : null,
    };
  }

  syncState(
    nextState: GameState,
    events: SimulationEvent[],
    prevState: GameState | null,
    syncKind: SceneSyncKind = 'action',
  ): void {
    if (!this.assetsReady || !this.crowd || !this.trackRig) {
      this.pendingSync = { state: nextState, events, prevState, syncKind };
      this.currentState = nextState;
      return;
    }

    const hasShuffleEvent = events.some((e) => e.type === 'LOT_SHUFFLED');
    const lotColorsChangedWithoutShuffleEvent = Boolean(
      prevState &&
        prevState.levelId === nextState.levelId &&
        nextState.moveCount === prevState.moveCount &&
        !hasShuffleEvent &&
        this.lotColorSignature(prevState) !== this.lotColorSignature(nextState),
    );
    const isLevelChange =
      !prevState ||
      prevState.levelId !== nextState.levelId ||
      syncKind === 'level' ||
      (syncKind !== 'undo' &&
        nextState.moveCount === 0 &&
        (prevState.moveCount > 0 ||
          prevState.extraBaysUnlocked > 0 ||
          (events.length === 0 && prevState !== nextState && lotColorsChangedWithoutShuffleEvent)));
    const isUndo = Boolean(
      prevState &&
        !isLevelChange &&
        (syncKind === 'undo' ||
          nextState.moveCount < prevState.moveCount ||
          nextState.extraBaysUnlocked < prevState.extraBaysUnlocked ||
          lotColorsChangedWithoutShuffleEvent),
    );
    const isQueueSort = events.some((e) => e.type === 'QUEUE_SORTED');
    const isPureBlocked = Boolean(
      prevState &&
        !isLevelChange &&
        !isUndo &&
        prevState.moveCount === nextState.moveCount &&
        events.length > 0 &&
        events.every((e) => e.type === 'VEHICLE_BLOCKED' || e.type === 'PIN_BLOCKED'),
    );

    // Pure blocked tap: trigger move->bump->return directly on existing lot mesh without rebuilding meshes or touching crowd!
    if (isPureBlocked && prevState) {
      const cellSize = this.computeCellSize(prevState.grid);
      for (const evt of events) {
        if (evt.type === 'VEHICLE_BLOCKED') {
          const v = prevState.vehicles.find((item) => item.id === evt.vehicleId);
          if (v) {
            this.triggerBump(v, prevState, cellSize, {
              clearDistanceMilli: evt.clearDistanceMilli,
              blockerVehicleId: evt.blockedByVehicleId,
              blockReason: evt.reason,
              maxFreeCells:
                evt.reason === 'insufficient_bays' ||
                evt.reason === 'frozen' ||
                evt.reason === 'clamped'
                  ? 0
                  : 99,
            });
          }
        } else if (evt.type === 'PIN_BLOCKED') {
          this.triggerPinShake(evt.pinId, prevState);
        }
      }
      this.currentState = nextState;
      return;
    }

    if (isLevelChange) {
      this.clearTransientAnims();
    } else if (isUndo) {
      this.reconcileTransientAnimsForUndo(nextState);
    }

    // Dynamically switch 3D track loop geometry whenever a level specifies a different shape!
    const desiredShape: TrackShape = getLevelById(nextState.levelId).trackShape ?? 'oval';
    if (desiredShape !== this.currentTrackShape) {
      if (this.trackGroup) {
        this.scene.remove(this.trackGroup);
        disposeTrackGroup(this.trackGroup);
      }
      const built = buildTrackShapeGroup(desiredShape);
      this.trackGroup = built.group;
      this.trackRig = built.rig;
      this.currentTrackShape = desiredShape;
      this.scene.add(this.trackGroup);
      this.crowd.setTrackRig(this.trackRig);
    }

    const poppedIds = new Set<string>();
    const garageSpawnByVehicle = new Map<string, string>();
    const liftSpawnIds = new Set<string>();
    const rotatedIds = new Set<string>();

    if (prevState && !isLevelChange && !isUndo) {
      const cellSize = this.computeCellSize(prevState.grid);

      const dispatchedSet = new Set<string>();
      const departedMap = new Map<string, number>();
      const boardingByVehicle = new Map<
        string,
        { color: ColorId; bayIndex: number; count: number; capacity: number; startBoarded: number }
      >();

      for (const evt of events) {
        if (evt.type === 'VEHICLE_BLOCKED') {
          const v = prevState.vehicles.find((item) => item.id === evt.vehicleId);
          if (v) {
            this.triggerBump(v, prevState, cellSize, {
              clearDistanceMilli: evt.clearDistanceMilli,
              blockerVehicleId: evt.blockedByVehicleId,
              blockReason: evt.reason,
              maxFreeCells:
                evt.reason === 'insufficient_bays' ||
                evt.reason === 'frozen' ||
                evt.reason === 'clamped'
                  ? 0
                  : 99,
            });
          }
        } else if (evt.type === 'VEHICLE_DISPATCHED') {
          dispatchedSet.add(evt.vehicleId);
        } else if (evt.type === 'PASSENGER_BOARDED') {
          const bayIndex = evt.bayIndex ?? 0;
          const existing = boardingByVehicle.get(evt.vehicleId);
          if (existing) {
            existing.count += 1;
          } else {
            boardingByVehicle.set(evt.vehicleId, {
              color: evt.color,
              bayIndex,
              count: 1,
              capacity: evt.capacity,
              startBoarded: Math.max(0, evt.boarded - 1),
            });
          }
        } else if (evt.type === 'VEHICLE_DEPARTED') {
          departedMap.set(evt.vehicleId, evt.bayIndex ?? 0);
        } else if (evt.type === 'MYSTERY_REVEALED') {
          poppedIds.add(evt.vehicleId);
          soundEngine.playMysteryReveal();
        } else if (evt.type === 'GARAGE_SPAWNED') {
          garageSpawnByVehicle.set(evt.vehicle.id, evt.garageId);
        } else if (evt.type === 'GARAGE_CLEARED') {
          const clearedG = prevState.garages.find((g) => g.id === evt.garageId);
          if (clearedG) {
            const hasFinalSpawn = Array.from(garageSpawnByVehicle.values()).includes(evt.garageId);
            this.retireGarage(
              clearedG,
              prevState.grid,
              cellSize,
              hasFinalSpawn,
              clearedG.pendingClearVehicleId,
            );
          }
        } else if (evt.type === 'LOT_SHUFFLED') {
          for (const v of nextState.vehicles) {
            poppedIds.add(v.id);
          }
          soundEngine.playShuffle();
        } else if (evt.type === 'EXTRA_BAY_UNLOCKED') {
          const unlockedIdx = Math.max(0, Math.min(ALL_BAY_X.length - 1, evt.newBayCount - 1));
          this.vfx.spawnConfettiBurst(new THREE.Vector3(ALL_BAY_X[unlockedIdx], 0.22, BAY_Z), 'green');
          soundEngine.playBayUnlock(unlockedIdx);
        } else if (evt.type === 'BOULDER_CRACKED') {
          soundEngine.playBoulderCrack(evt.bayIndex, evt.remainingDepartures);
        } else if (evt.type === 'BOULDER_SHATTERED') {
          const bx = ALL_BAY_X[evt.bayIndex] ?? 0;
          this.vfx.spawnConfettiBurst(new THREE.Vector3(bx, 0.26, BAY_Z), 'yellow');
          soundEngine.playBoulderShatter(evt.bayIndex);
        } else if (evt.type === 'AMBULANCE_TICKED') {
          if (evt.remainingTurns > 0 && evt.remainingTurns <= 3) {
            soundEngine.playAmbulanceTick(evt.remainingTurns);
          }
        } else if (evt.type === 'VEHICLE_THAWED') {
          soundEngine.playIceThaw(evt.remainingDepartures === 0);
          if (evt.remainingDepartures === 0) {
            poppedIds.add(evt.vehicleId);
            const thawedV = nextState.vehicles.find((item) => item.id === evt.vehicleId);
            if (thawedV) {
              const p = this.vehicleCenterToWorld(thawedV, nextState.grid);
              this.vfx.spawnConfettiBurst(new THREE.Vector3(p.x, 0.35, p.z), 'cyan');
            }
          }
        } else if (evt.type === 'FEEDER_GATE_OPENED') {
          const spline =
            evt.arm === 'left' ? this.trackRig.leftFeederSpline : this.trackRig.rightFeederSpline;
          const gatePt = spline.getPointAt(0.21);
          this.vfx.spawnConfettiBurst(new THREE.Vector3(gatePt.x, 0.55, gatePt.z), 'orange');
          soundEngine.playGateOpen();
        } else if (evt.type === 'PIN_PULLED') {
          this.spawnPinPullAnimation(evt.pinId, prevState);
          soundEngine.playGateOpen();
        } else if (evt.type === 'PIN_BLOCKED') {
          this.triggerPinShake(evt.pinId, prevState);
        } else if (evt.type === 'LIFT_TRIGGERED') {
          const lift = prevState.liftPlatforms?.find((item) => item.id === evt.liftId);
          if (lift) {
            const center = this.freeformPoseToWorld(
              { xMilli: lift.xMilli, yMilli: lift.yMilli, angleDeg: 0 },
              prevState.grid,
            );
            this.vfx.spawnConfettiBurst(new THREE.Vector3(center.x, 0.25, center.z), 'yellow');
            this.vfx.spawnExhaustPuff(new THREE.Vector3(center.x - 0.35, 0.12, center.z));
            this.vfx.spawnExhaustPuff(new THREE.Vector3(center.x + 0.35, 0.12, center.z));
          }
          soundEngine.playGarageSpawn();
          for (const spawned of evt.vehicles) {
            liftSpawnIds.add(spawned.id);
          }
        } else if (evt.type === 'CLAMP_CRACKED') {
          soundEngine.playBoulderCrack(0, evt.remainingDepartures);
        } else if (evt.type === 'CLAMP_RELEASED') {
          const clamp = prevState.clamps?.find((item) => item.id === evt.clampId);
          if (clamp) {
            const centroid = this.computeClampCentroid(clamp.targetVehicleIds, prevState);
            if (centroid) {
              this.vfx.spawnConfettiBurst(new THREE.Vector3(centroid.x, 0.72, centroid.z), 'orange');
            }
          }
          soundEngine.playBoulderShatter(0);
        } else if (evt.type === 'FOG_CLEARED') {
          poppedIds.add(evt.vehicleId);
          const clearedV = nextState.vehicles.find((item) => item.id === evt.vehicleId);
          if (clearedV) {
            const p = this.vehicleCenterToWorld(clearedV, nextState.grid);
            this.vfx.spawnExhaustPuff(new THREE.Vector3(p.x - 0.25, 0.38, p.z));
            this.vfx.spawnExhaustPuff(new THREE.Vector3(p.x + 0.25, 0.38, p.z));
            this.vfx.spawnConfettiBurst(new THREE.Vector3(p.x, 0.42, p.z), 'cyan');
          }
        } else if (evt.type === 'UTILITY_DISPATCHED') {
          const utilV = prevState.vehicles.find((item) => item.id === evt.vehicleId);
          if (utilV) {
            this.spawnUtilityDriveOff(utilV, prevState.grid, cellSize);
            soundEngine.playDispatch(utilV.kind);
          }
        } else if (evt.type === 'VEHICLES_ROTATED') {
          for (const vid of evt.vehicleIds) {
            rotatedIds.add(vid);
          }
        }
      }

      // 1. Dispatch vehicles: REUSE THE EXACT LOT MESH (ZERO MODEL SWAP!)
      for (const evt of events) {
        if (evt.type !== 'VEHICLE_DISPATCHED') continue;
        const v = prevState.vehicles.find((item) => item.id === evt.vehicleId);
        if (!v) continue;

        const rustBayIndex = evt.bayIndex ?? 0;
        const boardInfo = boardingByVehicle.get(v.id);
        const willDepart = departedMap.has(v.id);
        const visualBayIndex = allocateVisualBay(
          rustBayIndex,
          this.getBayOccupancyInputs(nextState.bays.length),
          v.id,
        );
        this.visualBayByVehicleId.set(v.id, visualBayIndex);

        // Detach the EXACT lot vehicle mesh so there is zero model swap on tap!
        // If this vehicle was still mid-emerge from a garage, finish its emergence cleanly so
        // it never drives off tiny/invisible or leaves a retiring garage waiting forever.
        const emIdx = this.activeGarageEmerges.findIndex((em) => em.vehicleId === v.id);
        let completedEmergeBaseScale: THREE.Vector3 | null = null;
        if (emIdx >= 0) {
          completedEmergeBaseScale = this.activeGarageEmerges[emIdx].baseScale.clone();
          this.activeGarageEmerges.splice(emIdx, 1);
        }
        const spinIdx = this.activeSpinRotations.findIndex((s) => s.vehicleId === v.id);
        if (spinIdx >= 0) {
          this.activeSpinRotations.splice(spinIdx, 1);
        }

        let existingLotMesh = this.lotVehicleMeshes.get(v.id) ?? null;
        if (existingLotMesh) {
          this.lotGroup.remove(existingLotMesh);
          this.lotVehicleMeshes.delete(v.id);
          this.lotVehicleSignatures.delete(v.id);
          if (v.fogged) {
            // Fogged vehicles shed their grey smoke cloud & reveal true color on dispatch
            const p = this.vehicleCenterToWorld(v, prevState.grid);
            this.vfx.spawnExhaustPuff(new THREE.Vector3(p.x, 0.35, p.z));
            existingLotMesh = null;
          } else {
            existingLotMesh.visible = true;
            if (completedEmergeBaseScale) {
              existingLotMesh.scale.copy(completedEmergeBaseScale);
            }
            this.setVehicleBodyCastShadow(existingLotMesh, false);
          }
        } else if (this.lotInstancedRenderer.hasVehicle(v.id)) {
          this.hideInstancedVehicle(v.id);
          existingLotMesh = assetLibrary.createVehicleInstance({
            id: v.id,
            kind: v.kind,
            color: v.color,
            mysteryHidden: false,
            showArrow: true,
            directionYaw: this.vehicleYaw(v),
            bidirectional: v.bidirectional,
          });
        }

        soundEngine.playDispatch(v.kind);
        if (this.arenaRig) {
          setBayHighlightColor(this.arenaRig.bayHighlights, visualBayIndex, v.color);
        }

        this.spawnDriveToBayAnimation(
          v,
          prevState.grid,
          visualBayIndex,
          existingLotMesh,
          (arrivedMesh, extraCount, extraDepart, finalBayIndex) => {
            if (this.arenaRig) {
              setBayHighlightColor(this.arenaRig.bayHighlights, finalBayIndex, null);
            }
            soundEngine.playPark(finalBayIndex);
            const totalBoard = (boardInfo?.count ?? 0) + extraCount;
            const finalDepart = willDepart || extraDepart;
            if (totalBoard > 0) {
              const parked: ParkedVehicle = {
                id: v.id,
                kind: v.kind,
                color: v.color,
                capacity: v.capacity,
                boarded: boardInfo ? boardInfo.startBoarded : 0,
              };
              this.stageAndBoardVehicle(parked, finalBayIndex, totalBoard, finalDepart, arrivedMesh);
            } else {
              this.animGroup.remove(arrivedMesh);
              if (this.currentState) {
                this.syncStaticBaysIncremental(this.currentState, {
                  vehicleId: v.id,
                  reusedMesh: arrivedMesh,
                });
              }
            }
          },
        );
      }

      // 2. Vehicles already parked before this move that now receive boarding from the loop
      for (const [vehicleId, boardInfo] of boardingByVehicle.entries()) {
        if (dispatchedSet.has(vehicleId)) continue;
        const willDepart = departedMap.has(vehicleId);
        // If this vehicle is STILL driving into its bay from a rapid previous tap, fold the new wave into its arrival!
        const inFlight = this.activeDriving.find((a) => a.vehicleId === vehicleId);
        if (inFlight) {
          inFlight.extraBoardCount = (inFlight.extraBoardCount ?? 0) + boardInfo.count;
          inFlight.extraWillDepart = Boolean(inFlight.extraWillDepart || willDepart);
          continue;
        }
        const prevParked = this.findParkedInState(prevState, vehicleId);
        if (!prevParked) continue;
        const visualIdx = this.visualBayByVehicleId.get(vehicleId) ?? boardInfo.bayIndex;
        this.visualBayByVehicleId.set(vehicleId, visualIdx);
        this.stageAndBoardVehicle(prevParked, visualIdx, boardInfo.count, willDepart, null);
      }
    }

    this.currentState = nextState;
    this.refreshUnblockedCache(nextState);
    if (!isLevelChange && !isUndo && prevState) {
      this.reconcileGaragesOnSync(nextState, prevState);
      if (
        nextState.extraBaysUnlocked > prevState.extraBaysUnlocked ||
        events.some((e) => e.type === 'EXTRA_BAY_UNLOCKED')
      ) {
        this.rerouteWaitingApronCars(nextState.bays.length);
      }
    }
    const levelDef = getLevelById(nextState.levelId);
    const targetRegion = levelDef.regionTheme ?? getRegionForLevelOrder(levelDef.order);
    if (isLevelChange || this.activeRegionTheme !== targetRegion) {
      this.activeRegionTheme = targetRegion;
      soundEngine.setRegionTheme(targetRegion);
      const seq = ++this.regionLoadSeq;
      void assetLibrary.loadRegionPack(targetRegion).then(() => {
        if (this.disposed || this.regionLoadSeq !== seq || !this.currentState) return;
        const currentDef = getLevelById(this.currentState.levelId);
        const currentRegion = currentDef.regionTheme ?? getRegionForLevelOrder(currentDef.order);
        if (currentRegion !== targetRegion) return;

        this.lotInstancedRenderer.invalidateArchetypePools();
        if (this.arenaRig) {
          applyRegionTheme(
            this.arenaRig,
            targetRegion,
            assetLibrary.getRegionPropTemplate('prop_tree'),
            assetLibrary.getRegionPropTemplate('prop_accent'),
          );
          updateBoulderVisuals(this.arenaRig, this.currentState.bays, true);
        }
        this.syncLotIncremental(this.currentState, true);
        this.syncStaticBaysIncremental(this.currentState);
      });
    }
    if (this.arenaRig) {
      const regionPropsReady = assetLibrary.getActiveRegion() === targetRegion;
      applyRegionTheme(
        this.arenaRig,
        targetRegion,
        regionPropsReady ? assetLibrary.getRegionPropTemplate('prop_tree') : null,
        regionPropsReady ? assetLibrary.getRegionPropTemplate('prop_accent') : null,
      );
      updateBayPadVisuals(this.arenaRig.bayPads, nextState.bays.length);
      updateBoulderVisuals(this.arenaRig, nextState.bays);
      updateFeederGateVisuals(
        this.arenaRig,
        this.trackRig,
        nextState.feederGates ?? [],
        nextState.boardedPassengers,
      );
    }
    const lotEmpty =
      nextState.vehicles.length === 0 &&
      nextState.garages.every((g) => g.queue.length === 0);
    this.crowd.setLotCleared(lotEmpty);

    // NEVER reset loopPhase on blocked taps, shuffles, bay unlocks, or same-level Undos!
    if (isLevelChange) {
      this.crowd.resetFromState(nextState.activeLoop, nextState.feederQueue, nextState.loopCapacity, false);
    } else if (isUndo || isQueueSort) {
      this.crowd.resetFromState(nextState.activeLoop, nextState.feederQueue, nextState.loopCapacity, true);
    } else {
      this.crowd.setAuthoritativeTargets(nextState.activeLoop, nextState.feederQueue);
      if (prevState) {
        const prevGated = prevState.gatedPassengers ?? [];
        const nextGated = nextState.gatedPassengers ?? [];
        const releasedTotal = Math.max(0, prevGated.length - nextGated.length);
        const openedGates = events.filter(
          (e): e is Extract<SimulationEvent, { type: 'FEEDER_GATE_OPENED' }> =>
            e.type === 'FEEDER_GATE_OPENED',
        );
        if (releasedTotal > 0 && openedGates.length > 0) {
          const released = prevGated.slice(0, releasedTotal);
          this.crowd.appendFeederColors(released, openedGates[0].arm);
        }
      }
    }

    // Queue smooth 180° turntable spin animations for rotated (↻) vehicles BEFORE syncLotIncremental
    // so syncLotIncremental preserves each spinning vehicle's current animated yaw instead of snapping!
    if (rotatedIds.size > 0 && prevState && !isLevelChange && !isUndo) {
      for (const vid of rotatedIds) {
        const prevV = prevState.vehicles.find((item) => item.id === vid);
        const nextV = nextState.vehicles.find((item) => item.id === vid);
        if (!prevV || !nextV) continue;

        const existingMesh = this.lotVehicleMeshes.get(vid);
        const existingIdx = this.activeSpinRotations.findIndex((s) => s.vehicleId === vid);
        const startYaw =
          existingIdx >= 0 && existingMesh
            ? existingMesh.rotation.y
            : existingIdx >= 0
              ? this.activeSpinRotations[existingIdx].targetYaw
              : this.vehicleYaw(prevV);
        if (existingIdx >= 0) {
          this.activeSpinRotations.splice(existingIdx, 1);
        }

        const endYawCanonical = this.vehicleYaw(nextV);
        const twoPi = Math.PI * 2;
        let cwDelta = ((startYaw - endYawCanonical) % twoPi + twoPi) % twoPi;
        if (cwDelta < 0.05) {
          cwDelta = Math.PI;
        }
        const targetYaw = startYaw - cwDelta;

        this.activeSpinRotations.push({
          vehicleId: vid,
          startYaw,
          targetYaw,
          elapsed: 0,
          duration: 0.34,
        });

        const pos = this.vehicleCenterToWorld(nextV, nextState.grid);
        this.vfx.spawnExhaustPuff(new THREE.Vector3(pos.x, 0.22, pos.z));
      }
    }

    const transientExcludeIds =
      poppedIds.size > 0 ||
      garageSpawnByVehicle.size > 0 ||
      liftSpawnIds.size > 0 ||
      rotatedIds.size > 0
        ? new Set<string>([
            ...poppedIds,
            ...garageSpawnByVehicle.keys(),
            ...liftSpawnIds,
            ...rotatedIds,
          ])
        : undefined;
    this.syncLotIncremental(nextState, isLevelChange || isUndo, transientExcludeIds);
    this.syncStaticBaysIncremental(nextState);

    // Smooth upward rise animation for underground lift deck vehicles
    for (const vehicleId of liftSpawnIds) {
      const mesh = this.lotVehicleMeshes.get(vehicleId);
      if (mesh) {
        mesh.position.y = -0.6;
        this.activeLiftRises.push({
          vehicleId,
          startY: -0.6,
          elapsed: 0,
          duration: 0.38,
        });
      }
    }

    // Smooth garage roll-out emergence animation (gated until exit cell is clear of driving vehicles!)
    const emergeCellSize = this.computeCellSize(nextState.grid);
    for (const [vehicleId, garageId] of garageSpawnByVehicle.entries()) {
      const mesh = this.lotVehicleMeshes.get(vehicleId);
      const garage =
        prevState?.garages.find((g) => g.id === garageId) ??
        nextState.garages.find((g) => g.id === garageId);
      if (mesh && garage) {
        const targetPos = mesh.position.clone();
        const startPos = garage.pose
          ? this.freeformPoseToWorld(garage.pose, nextState.grid)
          : this.gridCellToWorld(garage.x, garage.y, nextState.grid);
        const baseScale = mesh.scale.clone();
        // Hide ambulance countdown immediately once rescued out of the lot!
        const ambBadge = mesh.getObjectByName('ambulanceBadge');
        if (ambBadge) ambBadge.visible = false;

        mesh.position.copy(startPos);
        mesh.scale.copy(baseScale).multiplyScalar(0.32);
        mesh.visible = false;
        this.activeGarageEmerges.push({
          vehicleId,
          garageId,
          startPos,
          targetPos,
          baseScale,
          elapsed: 0,
          started: false,
          exitClearRadius: 1.2 * emergeCellSize,
          duration: 0.34,
          smokeTimer: 0,
        });
      }
    }

    for (const id of poppedIds) {
      // Never stack a squash-pop on a vehicle currently emerging from a garage: its mesh starts
      // shrunk to 0.32 * baseScale and activePops (step 5) would clobber activeGarageEmerges (step 4b)!
      if (garageSpawnByVehicle.has(id)) continue;
      const mesh = this.lotVehicleMeshes.get(id);
      if (mesh) {
        this.activePops.push({
          mesh,
          baseScale: mesh.scale.clone(),
          elapsed: 0,
          duration: 0.34,
          strength: 0.16,
        });
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.vfx.dispose();
    this.lotInstancedRenderer.dispose();
    this.crowd?.dispose();
    for (const mat of this.seatPillMaterials.values()) {
      mat.dispose();
    }
    this.seatPillMaterials.clear();
    this.chainMat?.dispose();
    this.chainLinkGeo?.dispose();
    this.pinGoldMat?.dispose();
    this.pinLockedMat?.dispose();
    this.liftPadMat?.dispose();
    this.liftBorderMat?.dispose();
    this.canopyBeamMat?.dispose();
    this.canopyCapMat?.dispose();
    this.clampHubMat?.dispose();
    this.clampArmMat?.dispose();
    for (const mat of this.clampBadgeMaterials.values()) {
      mat.dispose();
    }
    this.clampBadgeMaterials.clear();
    if (this.hintRingMesh) {
      this.hintRingMesh.geometry.dispose();
      const mat = this.hintRingMesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    if (this.hintPointerSprite) {
      const mat = this.hintPointerSprite.material;
      mat.map?.dispose();
      mat.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private computeCellSize(grid: GridSize): number {
    // Reclaim unused lower tarmac so dense 10x10-14x14 boards fill ~40% of viewport height cleanly
    const maxW = 8.55;
    const maxH = 7.75;
    return Math.min(maxW / grid.width, maxH / grid.height, 0.76);
  }

  private lotCenterZ(grid: GridSize): number {
    return grid.width >= 9 || grid.height >= 9 ? 3.78 : 3.20;
  }

  private gridCellToWorld(x: number, y: number, grid: GridSize): THREE.Vector3 {
    const cellSize = this.computeCellSize(grid);
    const originX = -(grid.width * cellSize) / 2;
    const originZ = this.lotCenterZ(grid) - (grid.height * cellSize) / 2;
    return new THREE.Vector3(
      originX + (x + 0.5) * cellSize,
      0,
      originZ + (y + 0.5) * cellSize,
    );
  }

  private vehicleYaw(v: VehicleState): number {
    return v.pose ? angleDegToYaw(v.pose.angleDeg) : directionToYaw(v.direction);
  }

  private freeformPoseToWorld(
    pose: { xMilli: number; yMilli: number; angleDeg: number },
    grid: GridSize,
  ): THREE.Vector3 {
    const cellSize = this.computeCellSize(grid);
    const originX = -(grid.width * cellSize) / 2;
    const originZ = this.lotCenterZ(grid) - (grid.height * cellSize) / 2;
    return new THREE.Vector3(
      originX + (pose.xMilli / 1000) * cellSize,
      0,
      originZ + (pose.yMilli / 1000) * cellSize,
    );
  }

  private vehicleCenterToWorld(v: VehicleState, grid: GridSize): THREE.Vector3 {
    if (v.pose) {
      return this.freeformPoseToWorld(v.pose, grid);
    }
    const isVert = v.direction === 'N' || v.direction === 'S';
    const cx = isVert ? v.x : v.x + (v.length - 1) / 2;
    const cy = isVert ? v.y + (v.length - 1) / 2 : v.y;
    return this.gridCellToWorld(cx, cy, grid);
  }

  private vehicleVisualSig(v: VehicleState, grid: GridSize): string {
    const pos = this.vehicleCenterToWorld(v, grid);
    const yaw = this.vehicleYaw(v);
    return `${v.kind}|${v.color}|${v.mystery && !v.revealed ? 1 : 0}|${v.ambulanceCountdown ?? -1}|${v.frozenDepartures ?? 0}|${v.bidirectional ? 1 : 0}|${v.fogged ? 1 : 0}|${pos.x.toFixed(3)},${pos.z.toFixed(3)}|${yaw.toFixed(3)}`;
  }

  private setVehicleBodyCastShadow(root: THREE.Group, castShadow: boolean): void {
    const body = root.getObjectByName('vehicleBody');
    if (!body) return;
    body.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = castShadow;
      }
    });
  }

  private isVehicleAnimatingInLot(vehicleId: string, extraExcludeIds?: Set<string>): boolean {
    if (extraExcludeIds?.has(vehicleId)) return true;
    for (const b of this.activeBumps) {
      if (b.vehicleId === vehicleId) return true;
    }
    for (const j of this.activeBlockerJolts) {
      if (j.vehicleId === vehicleId) return true;
    }
    for (const e of this.activeGarageEmerges) {
      if (e.vehicleId === vehicleId) return true;
    }
    for (const r of this.activeLiftRises) {
      if (r.vehicleId === vehicleId) return true;
    }
    for (const s of this.activeSpinRotations) {
      if (s.vehicleId === vehicleId) return true;
    }
    for (const p of this.activePops) {
      if (
        p.mesh.userData?.vehicleId === vehicleId &&
        this.lotVehicleMeshes.get(vehicleId) === p.mesh
      ) {
        return true;
      }
    }
    return false;
  }

  private shouldInstanceLotVehicle(v: VehicleState, extraExcludeIds?: Set<string>): boolean {
    if (
      (v.frozenDepartures ?? 0) > 0 ||
      v.ambulanceCountdown !== undefined ||
      v.kind === 'limo' ||
      v.kind === 'bulldozer' ||
      v.kind === 'fireTruck' ||
      Boolean(v.bidirectional) ||
      Boolean(v.fogged) ||
      this.isVehicleAnimatingInLot(v.id, extraExcludeIds)
    ) {
      return false;
    }
    return this.lotInstancedRenderer.canInstance(v.kind);
  }

  private applyGraphicsQualitySettings(): void {
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.graphicsQuality === 'low' ? 1.0 : Math.min(dpr, 2.0);
    this.renderer.setPixelRatio(pixelRatio);
    (
      assetLibrary as unknown as { setRetroLowMode?: (v: boolean) => void }
    ).setRetroLowMode?.(this.graphicsQuality === 'low');
  }

  private warmUpShaders(): void {
    const warmVehicle = assetLibrary.createVehicleInstance({
      id: '__warmup_vehicle__',
      kind: 'car',
      color: 'red',
      mysteryHidden: false,
      showArrow: true,
      frozenDepartures: 1,
    });
    warmVehicle.scale.set(0, 0, 0);
    this.animGroup.add(warmVehicle);

    const warmSprite = new THREE.Sprite(this.getSeatPillMaterial('red', 4));
    warmSprite.scale.set(0, 0, 0);
    this.animGroup.add(warmSprite);

    this.lotInstancedRenderer.warmUpForCompile();

    const restoreVfx = (
      this.vfx as unknown as { warmUpForCompile?: () => () => void }
    ).warmUpForCompile?.();

    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);

    this.animGroup.remove(warmVehicle);
    const warmArrow = warmVehicle.getObjectByName('roofArrow') as THREE.Mesh | undefined;
    if (warmArrow?.material instanceof THREE.Material) {
      warmArrow.material.dispose();
    }
    this.animGroup.remove(warmSprite);
    restoreVfx?.();
    this.lotInstancedRenderer.clear();
  }

  private getSeatPillMaterial(color: ColorId, remaining: number): THREE.SpriteMaterial {
    const key = `${color}:${remaining}`;
    const cached = this.seatPillMaterials.get(key);
    if (cached) return cached;
    const mat = new THREE.SpriteMaterial({
      map: getSeatPillTexture(color, remaining),
      transparent: true,
      depthTest: false,
    });
    this.seatPillMaterials.set(key, mat);
    return mat;
  }

  private hideInstancedVehicle(vehicleId: string): boolean {
    const hidden = this.lotInstancedRenderer.hideVehicle(vehicleId);
    if (hidden) {
      this.instancedVehicleSigs.delete(vehicleId);
    }
    return hidden;
  }

  private clearInstancedVehicles(): void {
    this.lotInstancedRenderer.clear();
    this.instancedVehicleSigs.clear();
  }

  private promoteInstancedVehicleToMesh(
    vehicleId: string,
    state?: GameState,
    cellSizeOverride?: number,
  ): THREE.Group | null {
    const existing = this.lotVehicleMeshes.get(vehicleId);
    if (existing) return existing;

    const inst = this.lotInstancedRenderer.getVehicleTransform(vehicleId);
    if (!inst) return null;

    this.hideInstancedVehicle(vehicleId);

    const st = state ?? this.currentState;
    const v = st?.vehicles.find((item) => item.id === vehicleId);
    const kind = v?.kind ?? inst.kind;
    const color = v?.color ?? inst.color;
    const mysteryHidden = Boolean(v ? v.mystery && !v.revealed : inst.mysteryHidden);
    const mesh = assetLibrary.createVehicleInstance({
      id: vehicleId,
      kind,
      color,
      mysteryHidden,
      showArrow: true,
      directionYaw: inst.yaw,
    });
    this.setVehicleBodyCastShadow(mesh, false);
    mesh.position.copy(inst.pos);
    mesh.rotation.y = inst.yaw;
    if (st && cellSizeOverride !== undefined) {
      const s = getLotScaleSpec(kind, cellSizeOverride);
      mesh.scale.set(s.scaleX, s.scaleY, s.scaleZ);
    } else {
      mesh.scale.copy(inst.scale);
    }
    this.lotGroup.add(mesh);
    this.lotVehicleMeshes.set(vehicleId, mesh);
    if (v && st) {
      this.lotVehicleSignatures.set(vehicleId, this.vehicleVisualSig(v, st.grid));
    }
    return mesh;
  }

  private syncLotIncremental(
    state: GameState,
    forceFullRebuild: boolean,
    extraExcludeIds?: Set<string>,
  ): void {
    const cellSize = this.computeCellSize(state.grid);

    // 1. Walls: immutable within a level — rebuild only on level change or forced reset
    const wallKey = `${state.levelId}:${state.walls.length}`;
    if (forceFullRebuild || this.wallsLevelId !== wallKey) {
      this.clearGroup(this.wallsGroup);
      for (const wall of state.walls) {
        const mesh = assetLibrary.createWallInstance(cellSize);
        mesh.position.copy(this.gridCellToWorld(wall.x, wall.y, state.grid));
        this.wallsGroup.add(mesh);
      }
      this.wallsLevelId = wallKey;
    }

    if (forceFullRebuild) {
      this.clearGroup(this.lotGroup);
      this.clearGroupDisposeGeometries(this.wideCanopiesGroup);
      this.clearGroupDisposeGeometries(this.liftPlatformsGroup);
      this.clearGroupDisposeGeometries(this.pullPinsGroup);
      this.clearGroupDisposeGeometries(this.clampsGroup);
      this.clearInstancedVehicles();
      this.lotVehicleMeshes.clear();
      this.lotVehicleSignatures.clear();
      this.lotGarageMeshes.clear();
      this.lotGarageCounts.clear();
      this.pullPinMeshes.clear();
      this.wideCanopySig = '';
      this.liftPlatformsSig = '';
      this.clampsSig = '';
    }

    // 2. Garages: diff by id and update count badge texture in-place
    // Keep garages standing while queue > 0 OR while waiting for their final spawned car to park!
    const activeGarageIds = new Set<string>();
    for (const garage of state.garages) {
      const isLive = garage.queue.length > 0 || Boolean(garage.pendingClearVehicleId);
      if (!isLive) continue;
      activeGarageIds.add(garage.id);
      const existing = this.lotGarageMeshes.get(garage.id);
      if (existing) {
        const prevCount = this.lotGarageCounts.get(garage.id);
        if (prevCount !== garage.queue.length) {
          if (garage.queue.length > 0) {
            assetLibrary.updateGarageCountBadge(existing, garage.queue.length);
            existing.traverse((obj) => {
              if (obj instanceof THREE.Sprite) obj.visible = true;
            });
          } else {
            // Final car has emerged onto the lot; hide count badge while tunnel stands waiting for it to park
            existing.traverse((obj) => {
              if (obj instanceof THREE.Sprite) obj.visible = false;
            });
          }
          this.lotGarageCounts.set(garage.id, garage.queue.length);
        }
      } else {
        const mesh = assetLibrary.createGarageInstance(
          garage.exitDirection,
          Math.max(1, garage.queue.length),
          cellSize,
          garage.pose?.angleDeg,
        );
        if (garage.queue.length === 0) {
          mesh.traverse((obj) => {
            if (obj instanceof THREE.Sprite) obj.visible = false;
          });
        }
        mesh.userData.garageId = garage.id;
        mesh.position.copy(
          garage.pose
            ? this.freeformPoseToWorld(garage.pose, state.grid)
            : this.gridCellToWorld(garage.x, garage.y, state.grid),
        );
        this.lotGroup.add(mesh);
        this.lotGarageMeshes.set(garage.id, mesh);
        this.lotGarageCounts.set(garage.id, garage.queue.length);
      }
    }
    for (const [gid, gMesh] of this.lotGarageMeshes.entries()) {
      if (!activeGarageIds.has(gid)) {
        this.lotGroup.remove(gMesh);
        this.lotGarageMeshes.delete(gid);
        this.lotGarageCounts.delete(gid);
      }
    }

    // 3. Lot Vehicles: plain stationary vehicles batch into GPU InstancedMesh pools;
    //    special-overlay / animating / non-instanced vehicles diff cleanly in lotVehicleMeshes!
    const activeVehicleIds = new Set<string>();
    const chainBuckets = new Map<string, THREE.Vector3[]>();
    const instancedVehicles: LotInstancedVehicleInput[] = [];
    const instancedSigEntries: Array<{ id: string; sig: string }> = [];
    const instancedIds = new Set<string>();
    let instancedNeedsSync = forceFullRebuild;
    for (const v of state.vehicles) {
      activeVehicleIds.add(v.id);
      const pos = this.vehicleCenterToWorld(v, state.grid);
      const yaw = this.vehicleYaw(v);

      if (this.shouldInstanceLotVehicle(v, extraExcludeIds)) {
        const existingMesh = this.lotVehicleMeshes.get(v.id);
        if (existingMesh) {
          this.lotGroup.remove(existingMesh);
          this.lotVehicleMeshes.delete(v.id);
          this.lotVehicleSignatures.delete(v.id);
        }
        const mysteryHidden = Boolean(v.mystery && !v.revealed);
        const nextSig = `${this.vehicleVisualSig(v, state.grid)}|${cellSize.toFixed(4)}`;
        instancedIds.add(v.id);
        instancedSigEntries.push({ id: v.id, sig: nextSig });
        if (
          !instancedNeedsSync &&
          (this.instancedVehicleSigs.get(v.id) !== nextSig ||
            !this.lotInstancedRenderer.hasVehicle(v.id))
        ) {
          instancedNeedsSync = true;
        }
        const s = getLotScaleSpec(v.kind, cellSize);
        instancedVehicles.push({
          id: v.id,
          kind: v.kind,
          color: v.color,
          mysteryHidden,
          pos,
          yaw,
          scale: new THREE.Vector3(s.scaleX, s.scaleY, s.scaleZ),
        });
      } else {
        const nextSig = this.vehicleVisualSig(v, state.grid);
        let mesh = this.lotVehicleMeshes.get(v.id);
        const prevSig = this.lotVehicleSignatures.get(v.id);

        if (mesh && prevSig === nextSig) {
          // Completely unchanged vehicle — 0 allocations, 0 GLB clones!
        } else if (mesh) {
          const updatedInPlace = assetLibrary.updateVehicleOverlays(mesh, {
            kind: v.kind,
            color: v.color,
            mysteryHidden: v.mystery && !v.revealed,
            ambulanceCountdown: v.ambulanceCountdown,
            frozenDepartures: v.frozenDepartures ?? 0,
            bidirectional: v.bidirectional,
            fogged: v.fogged,
          });
          if (updatedInPlace) {
            const s = getLotScaleSpec(v.kind, cellSize);
            mesh.scale.set(s.scaleX, s.scaleY, s.scaleZ);
            const activeSpin = this.activeSpinRotations.find((sp) => sp.vehicleId === v.id);
            if (activeSpin) {
              mesh.position.x = pos.x;
              mesh.position.z = pos.z;
            } else {
              mesh.position.copy(pos);
              mesh.rotation.y = yaw;
            }
            this.lotVehicleSignatures.set(v.id, nextSig);
          } else {
            // Structural change (e.g. Mystery revealed or Shuffle color swap) — recreate just this 1 car
            this.lotGroup.remove(mesh);
            mesh = undefined;
          }
        }

        if (!mesh) {
          mesh = assetLibrary.createVehicleInstance({
            id: v.id,
            kind: v.kind,
            color: v.color,
            mysteryHidden: v.mystery && !v.revealed,
            showArrow: true,
            directionYaw: yaw,
            ambulanceCountdown: v.ambulanceCountdown,
            frozenDepartures: v.frozenDepartures ?? 0,
            bidirectional: v.bidirectional,
            fogged: v.fogged,
          });
          this.setVehicleBodyCastShadow(mesh, false);
          const s = getLotScaleSpec(v.kind, cellSize);
          mesh.scale.set(s.scaleX, s.scaleY, s.scaleZ);
          mesh.position.copy(pos);
          const activeSpin = this.activeSpinRotations.find((sp) => sp.vehicleId === v.id);
          mesh.rotation.y = activeSpin ? activeSpin.startYaw : yaw;
          this.lotGroup.add(mesh);
          this.lotVehicleMeshes.set(v.id, mesh);
          this.lotVehicleSignatures.set(v.id, nextSig);
        }

        const pendingEmerge = this.activeGarageEmerges.find((em) => em.vehicleId === v.id);
        if (pendingEmerge) {
          if (!pendingEmerge.started) {
            mesh.visible = false;
            mesh.position.copy(pendingEmerge.startPos);
            mesh.scale.copy(pendingEmerge.baseScale).multiplyScalar(0.32);
          } else {
            const t = Math.min(1, pendingEmerge.elapsed / pendingEmerge.duration);
            const eased = 1 - Math.pow(1 - t, 2.4);
            mesh.position.lerpVectors(pendingEmerge.startPos, pendingEmerge.targetPos, eased);
            mesh.scale.copy(pendingEmerge.baseScale).multiplyScalar(0.32 + 0.68 * eased);
          }
        }
      }

      if (v.chainGroup) {
        const list = chainBuckets.get(v.chainGroup) ?? [];
        list.push(pos);
        chainBuckets.set(v.chainGroup, list);
      }
    }

    if (!instancedNeedsSync && this.instancedVehicleSigs.size !== instancedIds.size) {
      instancedNeedsSync = true;
    } else if (!instancedNeedsSync) {
      for (const prevId of this.instancedVehicleSigs.keys()) {
        if (!instancedIds.has(prevId)) {
          instancedNeedsSync = true;
          break;
        }
      }
    }

    if (instancedNeedsSync) {
      this.lotInstancedRenderer.sync(instancedVehicles);
      this.instancedVehicleSigs.clear();
      for (const entry of instancedSigEntries) {
        this.instancedVehicleSigs.set(entry.id, entry.sig);
      }
    }

    for (const [vid, vMesh] of this.lotVehicleMeshes.entries()) {
      if (!activeVehicleIds.has(vid)) {
        this.lotGroup.remove(vMesh);
        this.lotVehicleMeshes.delete(vid);
        this.lotVehicleSignatures.delete(vid);
      }
    }
    this.refreshHintVisual();

    // 4. Chain links (only present on levels with chainGroup)
    if (this.chainsGroup.children.length > 0 || chainBuckets.size > 0) {
      this.clearGroup(this.chainsGroup);
      if (chainBuckets.size > 0) {
        if (!this.chainMat) {
          this.chainMat = new THREE.MeshLambertMaterial({ color: 0xd4a442 });
        }
        if (!this.chainLinkGeo) {
          this.chainLinkGeo = new THREE.TorusGeometry(0.13, 0.045, 8, 12);
        }
        for (const positions of chainBuckets.values()) {
          for (let i = 0; i < positions.length - 1; i++) {
            const a = positions[i];
            const b = positions[i + 1];
            const dist = a.distanceTo(b);
            const linkCount = Math.max(4, Math.round(dist / 0.24));
            for (let k = 0; k <= linkCount; k++) {
              const p = new THREE.Vector3().lerpVectors(a, b, k / linkCount);
              const link = new THREE.Mesh(this.chainLinkGeo, this.chainMat);
              link.position.set(p.x, 0.85, p.z);
              link.rotation.x = k % 2 === 0 ? Math.PI / 2 : 0.35;
              link.castShadow = false;
              this.chainsGroup.add(link);
            }
          }
        }
      }
    }
    this.syncWideGarageCanopies(state, cellSize);
    this.syncLiftPlatforms(state, cellSize);
    this.syncPullPins(state, cellSize);
    this.syncClamps(state, cellSize);
  }

  private syncStaticBaysIncremental(
    state: GameState,
    arrivedReuse?: { vehicleId: string; reusedMesh: THREE.Group },
  ): void {
    const drivingIds = new Set(this.activeDriving.map((a) => a.vehicleId));
    this.staticBayOccupancy.clear();
    this.staticBayMeshes.clear();
    this.deferredStaticVehicles.clear();

    const activeOccupiedBays = new Map<number, string>();
    for (const s of this.stagingBays.values()) {
      activeOccupiedBays.set(s.apronIndex, s.vehicleId);
    }
    for (const a of this.activeDriving) {
      if (a.visualBayIndex === undefined) continue;
      if (a.isDepartingBay && !a.clearedBay) {
        activeOccupiedBays.set(a.visualBayIndex, a.vehicleId);
      } else if (a.isIncomingBay && a.committedToBay) {
        activeOccupiedBays.set(a.visualBayIndex, a.vehicleId);
      }
    }

    const desiredIds = new Set<string>();
    state.bays.forEach((slot, idx) => {
      if (
        slot.kind === 'occupied' &&
        !drivingIds.has(slot.vehicle.id) &&
        !this.stagingBays.has(slot.vehicle.id)
      ) {
        const mappedIdx = this.visualBayByVehicleId.get(slot.vehicle.id);
        const visualIdx =
          mappedIdx !== undefined &&
          mappedIdx >= 0 &&
          mappedIdx < state.bays.length &&
          state.bays[mappedIdx]?.kind !== 'boulder'
            ? mappedIdx
            : idx;
        const activeOwner = activeOccupiedBays.get(visualIdx);
        const staticOwner = this.staticBayOccupancy.get(visualIdx);
        if (
          (activeOwner && activeOwner !== slot.vehicle.id) ||
          (staticOwner && staticOwner !== slot.vehicle.id)
        ) {
          // Never render a second car on top of a bay that is still visually occupied!
          this.deferredStaticVehicles.add(slot.vehicle.id);
          return;
        }
        desiredIds.add(slot.vehicle.id);
        this.visualBayByVehicleId.set(slot.vehicle.id, visualIdx);
        this.staticBayOccupancy.set(visualIdx, slot.vehicle.id);

        const remaining = Math.max(0, slot.vehicle.capacity - slot.vehicle.boarded);
        const nextSig = `${visualIdx}|${slot.vehicle.color}|${remaining}`;
        const existing = this.staticBayEntries.get(slot.vehicle.id);
        if (existing && existing.bayIndex === visualIdx) {
          if (existing.sig !== nextSig) {
            const nextMat = this.getSeatPillMaterial(slot.vehicle.color, remaining);
            if (existing.pillSprite.material !== nextMat) {
              existing.pillSprite.material = nextMat;
            }
            existing.sig = nextSig;
          }
          this.staticBayMeshes.set(slot.vehicle.id, { bayIndex: visualIdx, mesh: existing.mesh });
        } else {
          if (existing) {
            this.bayVehiclesGroup.remove(existing.group);
            this.staticBayEntries.delete(slot.vehicle.id);
          }
          const reuseMesh =
            arrivedReuse && arrivedReuse.vehicleId === slot.vehicle.id
              ? arrivedReuse.reusedMesh
              : null;
          const visual = this.createParkedVisual(slot.vehicle, visualIdx, reuseMesh);
          this.bayVehiclesGroup.add(visual.group);
          this.staticBayEntries.set(slot.vehicle.id, {
            bayIndex: visualIdx,
            group: visual.group,
            mesh: visual.vehicleMesh,
            pillSprite: visual.pillSprite,
            sig: nextSig,
          });
          this.staticBayMeshes.set(slot.vehicle.id, { bayIndex: visualIdx, mesh: visual.vehicleMesh });
        }
      }
    });

    for (const [vid, entry] of this.staticBayEntries.entries()) {
      if (!desiredIds.has(vid)) {
        this.bayVehiclesGroup.remove(entry.group);
        this.staticBayEntries.delete(vid);
      }
    }
  }

  private createParkedVisual(
    parked: ParkedVehicle,
    apronIndex: number,
    reusedMesh: THREE.Group | null,
  ): StagingBayVisual {
    const bx = ALL_BAY_X[apronIndex] ?? 0;
    const bayScale = getBayScaleSpec(parked.kind);
    const group = new THREE.Group();

    let vehicleMesh: THREE.Group;
    if (reusedMesh) {
      vehicleMesh = reusedMesh;
      const arrow = vehicleMesh.getObjectByName('roofArrow');
      if (arrow) arrow.visible = false;
      const ambBadge = vehicleMesh.getObjectByName('ambulanceBadge');
      if (ambBadge) ambBadge.visible = false;
    } else {
      vehicleMesh = assetLibrary.createVehicleInstance({
        id: parked.id,
        kind: parked.kind,
        color: parked.color,
        mysteryHidden: false,
        showArrow: false,
      });
    }

    vehicleMesh.position.set(bx, 0.115, BAY_Z);
    vehicleMesh.rotation.set(0, BAY_SLANT_YAW, 0);
    vehicleMesh.scale.set(bayScale.scaleX, bayScale.scaleY, bayScale.scaleZ);
    group.add(vehicleMesh);

    const remaining = Math.max(0, parked.capacity - parked.boarded);
    const pillSprite = new THREE.Sprite(this.getSeatPillMaterial(parked.color, remaining));
    pillSprite.scale.set(0.96, 0.52, 1);
    pillSprite.position.set(bx, 0.36, PILL_Z);
    pillSprite.renderOrder = 25;
    group.add(pillSprite);

    return {
      vehicleId: parked.id,
      apronIndex,
      group,
      vehicleMesh,
      pillSprite,
      color: parked.color,
      displayedRemaining: remaining,
      pendingWaves: 0,
      shouldDepart: false,
      baseScale: new THREE.Vector3(bayScale.scaleX, bayScale.scaleY, bayScale.scaleZ),
    };
  }

  private stageAndBoardVehicle(
    parked: ParkedVehicle,
    apronIndex: number,
    boardCount: number,
    willDepart: boolean,
    reusedMesh: THREE.Group | null,
  ): void {
    if (!this.crowd) return;

    const existingStaging = this.stagingBays.get(parked.id);
    const staging = existingStaging ?? this.createParkedVisual(parked, apronIndex, reusedMesh);
    staging.pendingWaves += 1;
    if (willDepart) {
      staging.shouldDepart = true;
    }
    if (!existingStaging) {
      this.animGroup.add(staging.group);
      this.stagingBays.set(parked.id, staging);
      if (this.currentState) {
        this.syncStaticBaysIncremental(this.currentState);
      }
    }

    this.crowd.scheduleBoarding({
      vehicleId: parked.id,
      color: parked.color,
      apronIndex: staging.apronIndex,
      passengerCount: boardCount,
      onSquadArrive: (squadSize) => {
        staging.displayedRemaining = Math.max(0, staging.displayedRemaining - squadSize);
        const nextMat = this.getSeatPillMaterial(staging.color, staging.displayedRemaining);
        if (staging.pillSprite.material !== nextMat) {
          staging.pillSprite.material = nextMat;
        }

        // Bounce ONLY the vehicle mesh (leaving the floating seat pill completely rock-steady!)
        this.activePops.push({
          mesh: staging.vehicleMesh,
          baseScale: staging.baseScale.clone(),
          elapsed: 0,
          duration: 0.22,
          strength: 0.14,
        });
      },
      onAllArrived: () => {
        staging.pendingWaves = Math.max(0, staging.pendingWaves - 1);
        // Never remove or depart a vehicle while another queued boarding wave for it is still in flight!
        if (staging.pendingWaves > 0) return;

        if (staging.shouldDepart) {
          const bx = ALL_BAY_X[staging.apronIndex] ?? 0;
          staging.pillSprite.visible = false;
          this.vfx.spawnConfettiBurst(new THREE.Vector3(bx, 0.25, BAY_Z), parked.color);

          // Reparent the EXACT SAME vehicle mesh into departure animation (zero swap!)
          staging.group.remove(staging.vehicleMesh);
          if (this.stagingBays.get(parked.id) === staging) {
            this.animGroup.remove(staging.group);
            this.stagingBays.delete(parked.id);
          }
          soundEngine.playDepart(parked.kind, staging.apronIndex);
          this.spawnDepartAnimation(parked, staging.apronIndex, staging.vehicleMesh, 0.16);
        } else {
          if (this.stagingBays.get(parked.id) === staging) {
            this.animGroup.remove(staging.group);
            this.stagingBays.delete(parked.id);
          }
          if (this.currentState) {
            this.syncStaticBaysIncremental(this.currentState);
          }
        }
      },
    });
  }

  private getBayOccupancyInputs(unlockedOverride?: number): BayOccupancyInputs {
    const unlockedBayCount = unlockedOverride ?? this.currentState?.bays.length ?? 3;
    const boulderBays = new Set<number>();
    if (this.currentState) {
      this.currentState.bays.forEach((slot, idx) => {
        if (slot.kind === 'boulder') boulderBays.add(idx);
      });
    }
    const stagingList: Array<{ vehicleId: string; apronIndex: number }> = [];
    for (const s of this.stagingBays.values()) {
      stagingList.push({ vehicleId: s.vehicleId, apronIndex: s.apronIndex });
    }
    const drivingList: BayAnimSnapshot[] = this.activeDriving.map((a) => ({
      vehicleId: a.vehicleId,
      visualBayIndex: a.visualBayIndex,
      isIncomingBay: Boolean(a.isIncomingBay),
      isDepartingBay: Boolean(a.isDepartingBay),
      seq: a.seq,
      committedToBay: Boolean(a.committedToBay),
      waitingAtApron: Boolean(a.waitingAtApron),
      clearedBay: Boolean(a.clearedBay),
    }));
    return {
      unlockedBayCount,
      boulderBays,
      stagingBays: stagingList,
      staticBays: this.staticBayOccupancy,
      activeDriving: drivingList,
    };
  }

  getVehicleScreenPoint(vehicleId: string): { x: number; y: number } | null {
    const mesh = this.lotVehicleMeshes.get(vehicleId);
    if (mesh) {
      mesh.getWorldPosition(this.tmpPos);
    } else {
      const inst = this.lotInstancedRenderer.getVehicleTransform(vehicleId);
      if (!inst) return null;
      this.tmpPos.copy(inst.pos);
    }
    this.tmpPos.y += 0.35;
    const ndc = this.tmpPos.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (ndc.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-ndc.y * 0.5 + 0.5) * rect.height,
    };
  }

  getFreeVisualBayCount(): number {
    return countFreeVisualBays(this.getBayOccupancyInputs());
  }

  private triggerBump(
    v: VehicleState,
    state: GameState,
    cellSize: number,
    options?: {
      clearDistanceMilli?: number;
      blockerVehicleId?: string;
      blockReason?: BlockReason;
      maxFreeCells?: number;
    },
  ): void {
    const mesh = this.promoteInstancedVehicleToMesh(v.id, state, cellSize);
    if (!mesh) return;

    const { dx, dz } = vehicleForwardXZ(v.direction, v.pose);
    const maxFreeCells = options?.maxFreeCells ?? 99;
    let travelDist: number;
    let blockerVehicleId = options?.blockerVehicleId;

    if (maxFreeCells === 0) {
      // Compact in-place wobble when bays are visually busy
      travelDist = cellSize * 0.16;
      blockerVehicleId = undefined;
    } else if (options?.clearDistanceMilli !== undefined) {
      // Authoritative Rust swept-OBB bumper-to-bumper travel distance (works for ALL angles 0°..360°!)
      const clearCells = Math.max(0, options.clearDistanceMilli / 1000);
      travelDist = clearCells * cellSize + cellSize * 0.06;
    } else {
      // Fallback orthogonal grid raycast
      const occVehicle = new Map<string, string>();
      for (const other of state.vehicles) {
        if (other.id === v.id) continue;
        for (let i = 0; i < other.length; i++) {
          const cx = other.direction === 'E' || other.direction === 'W' ? other.x + i : other.x;
          const cy = other.direction === 'N' || other.direction === 'S' ? other.y + i : other.y;
          occVehicle.set(`${cx},${cy}`, other.id);
        }
      }
      const solidSet = new Set<string>();
      for (const w of state.walls) solidSet.add(`${w.x},${w.y}`);
      for (const g of state.garages) solidSet.add(`${g.x},${g.y}`);

      let scanX = v.direction === 'E' ? v.x + v.length : v.direction === 'W' ? v.x - 1 : v.x;
      let scanY = v.direction === 'S' ? v.y + v.length : v.direction === 'N' ? v.y - 1 : v.y;
      let freeCells = 0;
      while (
        freeCells < maxFreeCells &&
        scanX >= 0 &&
        scanX < state.grid.width &&
        scanY >= 0 &&
        scanY < state.grid.height
      ) {
        const key = `${scanX},${scanY}`;
        const hitVid = occVehicle.get(key);
        if (hitVid) {
          blockerVehicleId = hitVid;
          break;
        }
        if (solidSet.has(key)) {
          break;
        }
        freeCells += 1;
        scanX += dx;
        scanY += dz;
      }
      travelDist = freeCells * cellSize + cellSize * 0.16;
    }

    const dirVec = new THREE.Vector3(dx, 0, dz).multiplyScalar(travelDist);
    const travelCells = travelDist / Math.max(0.1, cellSize);
    const duration = THREE.MathUtils.clamp(0.28 + travelCells * 0.12, 0.28, 0.72);

    // Replace any existing bump on this vehicle cleanly at its true origin
    const existingIdx = this.activeBumps.findIndex((b) => b.vehicleId === v.id);
    const origin = existingIdx >= 0 ? this.activeBumps[existingIdx].origin.clone() : mesh.position.clone();
    if (existingIdx >= 0) {
      this.activeBumps.splice(existingIdx, 1);
    }

    this.activeBumps.push({
      vehicleId: v.id,
      origin,
      offset: dirVec,
      blockerVehicleId,
      blockReason: options?.blockReason,
      blockerHitTriggered: false,
      elapsed: 0,
      duration,
    });
  }

  private spawnDriveToBayAnimation(
    v: VehicleState,
    grid: GridSize,
    apronIndex: number,
    reusedLotMesh: THREE.Group | null,
    onArrival: (
      arrivedMesh: THREE.Group,
      extraBoardCount: number,
      extraWillDepart: boolean,
      finalBayIndex: number,
    ) => void,
  ): void {
    const startPos = this.vehicleCenterToWorld(v, grid);
    const bayX = ALL_BAY_X[apronIndex] ?? 0;
    const bayPos = new THREE.Vector3(bayX, 0.115, BAY_Z);
    const cellSize = this.computeCellSize(grid);
    const lotScale = getLotScaleSpec(v.kind, cellSize);
    const bayScale = getBayScaleSpec(v.kind);

    const startScale = new THREE.Vector3(lotScale.scaleX, lotScale.scaleY, lotScale.scaleZ);
    const endScale = new THREE.Vector3(bayScale.scaleX, bayScale.scaleY, bayScale.scaleZ);

    const initYaw = this.vehicleYaw(v);
    const mesh =
      reusedLotMesh ??
      assetLibrary.createVehicleInstance({
        id: v.id,
        kind: v.kind,
        color: v.color,
        mysteryHidden: false,
        showArrow: true,
        directionYaw: initYaw,
        bidirectional: v.bidirectional,
      });

    // Hide ambulance countdown immediately once rescued out of the lot!
    const ambBadge = mesh.getObjectByName('ambulanceBadge');
    if (ambBadge) ambBadge.visible = false;

    mesh.position.copy(startPos);
    mesh.rotation.y = initYaw;
    mesh.scale.copy(startScale);
    this.animGroup.add(mesh);

    const seq = this.nextDriveSeq++;
    const laneParity = seq % 2 === 0 ? -1 : 1;
    const railOffset = laneParity * 0.24;
    const approachOffset = laneParity * 0.14;

    const points: THREE.Vector3[] = [startPos.clone()];
    const halfW = (grid.width * cellSize) / 2 + 0.56;
    const halfH = (grid.height * cellSize) / 2 + 0.56;
    const APPROACH_Z = -0.66;
    const approachZ = APPROACH_Z + approachOffset;
    const leftRailX = -halfW + railOffset;
    const rightRailX = halfW + railOffset;
    const centerZ = this.lotCenterZ(grid);
    const bottomZ = centerZ + halfH + railOffset;

    if (v.pose) {
      // Exact angled exit ray along the vehicle's current facing angle
      const { dx, dz } = vehicleForwardXZ(v.direction, v.pose);
      let tExit = 99;
      if (dx > 1e-4) tExit = Math.min(tExit, (rightRailX - startPos.x) / dx);
      if (dx < -1e-4) tExit = Math.min(tExit, (leftRailX - startPos.x) / dx);
      if (dz < -1e-4) tExit = Math.min(tExit, (approachZ - startPos.z) / dz);
      if (dz > 1e-4) tExit = Math.min(tExit, (bottomZ - startPos.z) / dz);
      tExit = Math.max(0.35, Math.min(tExit, 12));

      const exitEdge = new THREE.Vector3(
        startPos.x + dx * tExit,
        0.09,
        startPos.z + dz * tExit,
      );
      points.push(exitEdge);

      if (exitEdge.z <= approachZ + 0.08) {
        // Exited straight out the top toward apron approach roadway
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else if (exitEdge.x <= leftRailX + 0.08) {
        // Exited left side -> drive up left perimeter to approach roadway
        points.push(new THREE.Vector3(leftRailX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else if (exitEdge.x >= rightRailX - 0.08) {
        // Exited right side -> drive up right perimeter to approach roadway
        points.push(new THREE.Vector3(rightRailX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else {
        // Exited bottom -> route around nearer side perimeter up to approach roadway
        const sideX = exitEdge.x >= 0 ? rightRailX : leftRailX;
        points.push(new THREE.Vector3(sideX, 0.09, exitEdge.z));
        points.push(new THREE.Vector3(sideX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      }
    } else {
      const exitEdge = startPos.clone();
      exitEdge.y = 0.09;
      if (v.direction === 'N') {
        exitEdge.z = approachZ;
        points.push(exitEdge);
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else if (v.direction === 'S') {
        exitEdge.z = bottomZ;
        const sideX = startPos.x >= 0 ? rightRailX : leftRailX;
        points.push(exitEdge);
        points.push(new THREE.Vector3(sideX, 0.09, exitEdge.z));
        points.push(new THREE.Vector3(sideX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else if (v.direction === 'E') {
        exitEdge.x = rightRailX;
        points.push(exitEdge);
        points.push(new THREE.Vector3(rightRailX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      } else {
        exitEdge.x = leftRailX;
        points.push(exitEdge);
        points.push(new THREE.Vector3(leftRailX, 0.09, approachZ));
        points.push(new THREE.Vector3(bayX, 0.09, approachZ));
      }
    }
    points.push(bayPos);

    let pathLen = 0;
    for (let i = 0; i < points.length - 1; i++) {
      pathLen += points[i].distanceTo(points[i + 1]);
    }
    const duration = THREE.MathUtils.clamp(0.68 + pathLen * 0.045, 0.82, 1.25);

    const driveAnim: DrivingAnim = {
      vehicleId: v.id,
      originalVehicleId: v.id,
      kind: v.kind,
      color: v.color,
      visualBayIndex: apronIndex,
      mesh,
      points,
      pathLen,
      targetYaw: BAY_SLANT_YAW,
      startScale,
      endScale,
      fadeRoofArrow: true,
      elapsed: 0,
      duration,
      delay: 0,
      started: true,
      smokeTimer: 0,
      seq,
      isIncomingBay: true,
      isDepartingBay: false,
      committedToBay: false,
      clearedBay: false,
      waitingAtApron: false,
      extraBoardCount: 0,
      extraWillDepart: false,
      onComplete: () => {
        onArrival(
          mesh,
          driveAnim.extraBoardCount ?? 0,
          Boolean(driveAnim.extraWillDepart),
          driveAnim.visualBayIndex ?? apronIndex,
        );
      },
    };
    this.activeDriving.push(driveAnim);
  }

  private spawnDepartAnimation(
    parked: ParkedVehicle,
    apronIndex: number,
    vehicleMesh: THREE.Group,
    delay = 0,
  ): void {
    const bx = ALL_BAY_X[apronIndex] ?? 0;
    vehicleMesh.position.set(bx, 0.115, BAY_Z);
    vehicleMesh.rotation.set(0, BAY_SLANT_YAW, 0);
    this.animGroup.add(vehicleMesh);

    const points = [
      new THREE.Vector3(bx, 0.115, BAY_Z),
      new THREE.Vector3(bx + 0.55, 0.115, -1.62),
      new THREE.Vector3(8.2, 0.115, -1.62),
    ];
    let pathLen = 0;
    for (let i = 0; i < points.length - 1; i++) {
      pathLen += points[i].distanceTo(points[i + 1]);
    }

    this.activeDriving.push({
      vehicleId: `${parked.id}-depart`,
      originalVehicleId: parked.id,
      kind: parked.kind,
      color: parked.color,
      visualBayIndex: apronIndex,
      mesh: vehicleMesh,
      points,
      pathLen,
      targetYaw: -Math.PI / 2,
      fadeRoofArrow: false,
      elapsed: 0,
      duration: 0.78,
      delay,
      started: delay <= 0,
      smokeTimer: 0,
      seq: this.nextDriveSeq++,
      isIncomingBay: false,
      isDepartingBay: true,
      committedToBay: true,
      clearedBay: false,
      onComplete: () => {
        this.animGroup.remove(vehicleMesh);
        this.visualBayByVehicleId.delete(parked.id);
        if (this.deferredStaticVehicles.size > 0 && this.currentState) {
          this.syncStaticBaysIncremental(this.currentState);
        }
      },
    });
  }

  private findParkedInState(state: GameState, vehicleId: string): ParkedVehicle | null {
    if (state.vipBay?.id === vehicleId) return state.vipBay;
    for (const slot of state.bays) {
      if (slot.kind === 'occupied' && slot.vehicle.id === vehicleId) {
        return slot.vehicle;
      }
    }
    return null;
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.max(0, Math.min(0.05, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const dt = rawDt * this.speedMultiplier;

    // 1. Update continuous zero-teleport clockwise crowd & feeder streams
    // Sub-step when dt > 0.055 (e.g. 2x speed on low-FPS frames) so boarding arcs stay silky smooth
    if (dt > 0.055) {
      this.crowd?.update(dt * 0.5);
      this.crowd?.update(dt * 0.5);
    } else {
      this.crowd?.update(dt);
    }

    // 2. Driving vehicle animations (processed in strict FIFO order so only 1 car can ever claim a bay!)
    const completedDriving: DrivingAnim[] = [];
    const lotGrid = this.currentState?.grid;
    const lotCellSize = lotGrid ? this.computeCellSize(lotGrid) : 0.65;
    const lotHalfW = lotGrid ? (lotGrid.width * lotCellSize) / 2 : 3.5;
    const lotHalfH = lotGrid ? (lotGrid.height * lotCellSize) / 2 : 3.5;
    const lotCenterZ = lotGrid ? this.lotCenterZ(lotGrid) : 3.5;

    for (let i = 0; i < this.activeDriving.length; i++) {
      const anim = this.activeDriving[i];
      const prevT = Math.min(1, Math.max(0, (anim.elapsed - anim.delay) / anim.duration));
      anim.elapsed += dt;
      if (anim.elapsed < anim.delay) continue;

      if (!anim.started) {
        anim.started = true;
        anim.onStart?.();
      }

      let t = Math.min(1, (anim.elapsed - anim.delay) / anim.duration);
      // STRICT OFF-APRON BAY WAIT-TO-CLEAR (FIFO):
      // Pause completely OUTSIDE the apron until the target bay has ZERO staging, static,
      // departing, or earlier-FIFO incoming cars — mathematically preventing bay stacking!
      if (anim.isIncomingBay && anim.visualBayIndex !== undefined && !anim.committedToBay) {
        const occInputs = this.getBayOccupancyInputs();
        const queuePos = getBayQueuePosition(anim.visualBayIndex, anim, occInputs.activeDriving);
        const holdEased = computeHoldEasedFraction(anim.pathLen, queuePos);
        const holdT = inverseEaseInOutCubic(holdEased);

        if (t >= holdT) {
          if (canEnterVisualBay(anim.visualBayIndex, anim, occInputs)) {
            anim.committedToBay = true;
            anim.waitingAtApron = false;
          } else {
            t = holdT;
            anim.elapsed = anim.delay + holdT * anim.duration;
            anim.waitingAtApron = true;
          }
        }

        // Enforce spatial headway along perimeter rails & off-apron hold line so 2x dispatches
        // and multiple waiting vehicles never clip bumper-to-bumper!
        if (!anim.committedToBay && t > prevT) {
          const candEased = this.easeInOutCubic(t);
          const candPos = this.samplePolyline(anim.points, candEased, this.tmpCandPos);
          const onOuterRailOrHold =
            candPos.z <= 0.25 ||
            Math.abs(candPos.x) >= lotHalfW + 0.18 ||
            candPos.z >= lotCenterZ + lotHalfH + 0.18;

          if (onOuterRailOrHold) {
            const prevEased = this.easeInOutCubic(prevT);
            const prevPos = this.samplePolyline(anim.points, prevEased, this.tmpPrevPos);
            let blockedByAhead = false;
            let blockedByWaiting = false;

            for (const other of this.activeDriving) {
              if (
                other === anim ||
                !other.isIncomingBay ||
                other.committedToBay ||
                !other.started ||
                other.seq >= anim.seq
              ) {
                continue;
              }
              const minHeadway = other.waitingAtApron ? 1.5 : 1.32;
              const candDist = Math.hypot(
                candPos.x - other.mesh.position.x,
                candPos.z - other.mesh.position.z,
              );
              const prevDist = Math.hypot(
                prevPos.x - other.mesh.position.x,
                prevPos.z - other.mesh.position.z,
              );
              if (candDist < minHeadway && candDist < prevDist) {
                blockedByAhead = true;
                if (other.waitingAtApron && candPos.z <= 0.25) {
                  blockedByWaiting = true;
                }
                break;
              }
            }

            if (blockedByAhead) {
              t = prevT;
              anim.elapsed = anim.delay + prevT * anim.duration;
              if (blockedByWaiting) {
                anim.waitingAtApron = true;
              }
            } else if (t < holdT) {
              anim.waitingAtApron = false;
            }
          }
        }
      }
      const eased = this.easeInOutCubic(t);

      const pos = this.samplePolyline(anim.points, eased, this.tmpPos);
      const lookAhead = this.samplePolyline(
        anim.points,
        Math.min(1, eased + 0.05),
        this.tmpLookAhead,
      );
      anim.mesh.position.copy(pos);

      // Mark departing vehicle as having cleared its bay only once physically outside the bay box
      if (anim.isDepartingBay && anim.visualBayIndex !== undefined && !anim.clearedBay) {
        const bx = ALL_BAY_X[anim.visualBayIndex] ?? 0;
        if (pos.x - bx > 1.35 && pos.z > -1.72) {
          anim.clearedBay = true;
          if (this.deferredStaticVehicles.size > 0 && this.currentState) {
            this.syncStaticBaysIncremental(this.currentState);
          }
        }
      }

      if (anim.startScale && anim.endScale) {
        const sRaw = THREE.MathUtils.clamp((t - 0.16) / 0.72, 0, 1);
        const sSmooth = sRaw * sRaw * (3 - 2 * sRaw);
        anim.mesh.scale.lerpVectors(anim.startScale, anim.endScale, sSmooth);
      }

      // Smoothly fade roof arrow out during initial drive-out (ZERO jarring snap!)
      if (anim.fadeRoofArrow) {
        const arrow = anim.mesh.getObjectByName('roofArrow') as THREE.Mesh | undefined;
        if (arrow && arrow.material instanceof THREE.MeshBasicMaterial) {
          const opacity = THREE.MathUtils.clamp(1 - t / 0.36, 0, 1);
          arrow.material.opacity = opacity;
          arrow.visible = opacity > 0.01;
        }
      }

      const moveDir = this.tmpMoveDir.subVectors(lookAhead, pos);
      if (t < 0.88 && moveDir.lengthSq() > 0.0005) {
        anim.mesh.rotation.y = Math.atan2(-moveDir.x, -moveDir.z);
      } else {
        anim.mesh.rotation.y = anim.targetYaw;
      }

      anim.smokeTimer += dt;
      if (anim.smokeTimer >= 0.065) {
        anim.smokeTimer = 0;
        const back = moveDir.lengthSq() > 0.0001 ? moveDir.normalize().negate() : undefined;
        this.vfx.spawnExhaustPuff(pos, back);
      }

      if (t >= 1) {
        completedDriving.push(anim);
      }
    }
    for (const anim of completedDriving) {
      const idx = this.activeDriving.indexOf(anim);
      if (idx >= 0) {
        this.activeDriving.splice(idx, 1);
      }
      anim.onComplete?.();
    }

    // 3. VFX (exhaust puffs + confetti bursts)
    this.vfx.update(dt);

    // 4. Blocked bumps (drive forward to blocker -> bump impact + blocker jolt -> reverse back!)
    for (let i = this.activeBumps.length - 1; i >= 0; i--) {
      const bump = this.activeBumps[i];
      bump.elapsed += dt;
      const t = Math.min(1, bump.elapsed / bump.duration);
      const mesh = this.lotVehicleMeshes.get(bump.vehicleId);
      // Smooth accelerate out (0..0.46), sharp impact peak, smooth reverse back (0.46..1.0)
      const curve =
        t < 0.46
          ? Math.pow(t / 0.46, 1.35)
          : 1 - Math.pow((t - 0.46) / 0.54, 1.15);
      if (mesh) {
        mesh.position.copy(bump.origin).addScaledVector(bump.offset, Math.max(0, curve));
      }
      if (!bump.blockerHitTriggered && t >= 0.46) {
        bump.blockerHitTriggered = true;
        soundEngine.playBlocked(bump.blockReason ?? 'obstacle');
        const impactPos = this.tmpPos.copy(bump.origin).add(bump.offset);
        this.vfx.spawnExhaustPuff(impactPos);
        if (bump.blockerVehicleId) {
          const blockerMesh = this.promoteInstancedVehicleToMesh(bump.blockerVehicleId);
          if (blockerMesh) {
            this.activePops.push({
              mesh: blockerMesh,
              baseScale: blockerMesh.scale.clone(),
              elapsed: 0,
              duration: 0.20,
              strength: 0.11,
            });
            // Tactile directional jolt on the struck blocker car (nudges in impact direction & settles back!)
            const impactDir = bump.offset.clone();
            if (impactDir.lengthSq() > 0.0001) {
              impactDir.normalize().multiplyScalar(0.11);
              const existingJoltIdx = this.activeBlockerJolts.findIndex(
                (j) => j.vehicleId === bump.blockerVehicleId,
              );
              const joltOrigin =
                existingJoltIdx >= 0
                  ? this.activeBlockerJolts[existingJoltIdx].origin.clone()
                  : blockerMesh.position.clone();
              if (existingJoltIdx >= 0) {
                this.activeBlockerJolts.splice(existingJoltIdx, 1);
              }
              this.activeBlockerJolts.push({
                vehicleId: bump.blockerVehicleId,
                origin: joltOrigin,
                offset: impactDir,
                elapsed: 0,
                duration: 0.22,
              });
            }
          }
        }
      }
      if (t >= 1) {
        if (mesh) mesh.position.copy(bump.origin);
        this.activeBumps.splice(i, 1);
      }
    }

    // 4a. Blocker impact jolts (struck car recoils slightly and springs right back!)
    for (let i = this.activeBlockerJolts.length - 1; i >= 0; i--) {
      const jolt = this.activeBlockerJolts[i];
      jolt.elapsed += dt;
      const t = Math.min(1, jolt.elapsed / jolt.duration);
      const mesh = this.lotVehicleMeshes.get(jolt.vehicleId);
      const wave = Math.sin(t * Math.PI);
      if (mesh) {
        mesh.position.copy(jolt.origin).addScaledVector(jolt.offset, wave);
      }
      if (t >= 1) {
        if (mesh) mesh.position.copy(jolt.origin);
        this.activeBlockerJolts.splice(i, 1);
      }
    }

    // 4b. Smooth garage ("lift") emergence roll-outs (gated until exit cell clears 1.2 * cellSize!)
    for (let i = this.activeGarageEmerges.length - 1; i >= 0; i--) {
      const em = this.activeGarageEmerges[i];
      const mesh = this.lotVehicleMeshes.get(em.vehicleId);
      if (!mesh) {
        this.activeGarageEmerges.splice(i, 1);
        continue;
      }
      if (!em.started) {
        em.elapsed += dt;
        const exitOccupiedByDriving = this.activeDriving.some((a) => {
          if (a.waitingAtApron) return false;
          const dist = Math.hypot(
            a.mesh.position.x - em.targetPos.x,
            a.mesh.position.z - em.targetPos.z,
          );
          return dist < em.exitClearRadius;
        });
        if (exitOccupiedByDriving && em.elapsed < 1.5) {
          mesh.visible = false;
          continue;
        }
        em.started = true;
        em.elapsed = 0;
        mesh.visible = true;
        soundEngine.playGarageSpawn();
      } else {
        em.elapsed += dt;
      }
      mesh.visible = true;
      const t = Math.min(1, em.elapsed / em.duration);
      const eased = 1 - Math.pow(1 - t, 2.4);
      mesh.position.lerpVectors(em.startPos, em.targetPos, eased);
      const s = 0.32 + 0.68 * eased;
      mesh.scale.copy(em.baseScale).multiplyScalar(s);

      em.smokeTimer += dt;
      if (em.smokeTimer >= 0.08 && t < 0.85) {
        em.smokeTimer = 0;
        this.vfx.spawnExhaustPuff(mesh.position);
      }
      if (t >= 1) {
        mesh.position.copy(em.targetPos);
        mesh.scale.copy(em.baseScale);
        this.activeGarageEmerges.splice(i, 1);
      }
    }

    // 4c. Retiring empty garages: stay solidly standing until the final car finishes emerging AND
    //     physically enters/parks in its bay, THEN poof with confetti and shrink away cleanly!
    for (let i = this.activeGarageRetires.length - 1; i >= 0; i--) {
      const ret = this.activeGarageRetires[i];
      const emergingForGarage = this.activeGarageEmerges.find((em) => em.garageId === ret.garageId);
      if (emergingForGarage) {
        if (emergingForGarage.started) {
          ret.mesh.traverse((obj) => {
            if (obj instanceof THREE.Sprite) {
              obj.visible = false;
            }
          });
        }
        continue;
      }
      const finalCarStillDrivingToBay =
        Boolean(ret.waitForParkedVehicleId) &&
        this.activeDriving.some(
          (a) =>
            a.isIncomingBay &&
            (a.vehicleId === ret.waitForParkedVehicleId ||
              a.originalVehicleId === ret.waitForParkedVehicleId),
        );
      if (finalCarStillDrivingToBay) {
        continue;
      }
      if (!ret.poofed) {
        ret.mesh.traverse((obj) => {
          if (obj instanceof THREE.Sprite) {
            obj.visible = false;
          }
        });
      }
      ret.elapsed += dt;
      if (ret.elapsed < ret.holdDuration) continue;
      if (!ret.poofed) {
        ret.poofed = true;
        this.vfx.spawnConfettiBurst(this.tmpPos.set(ret.pos.x, 0.35, ret.pos.z), 'cyan');
        soundEngine.playGarageVanish();
        this.callbacks.onGarageCleared?.(ret.garageId);
      }
      const t = Math.min(1, (ret.elapsed - ret.holdDuration) / ret.shrinkDuration);
      const scale = Math.max(0.001, 1 - t * t);
      ret.mesh.scale.copy(ret.baseScale).multiplyScalar(scale);
      if (t >= 1) {
        this.animGroup.remove(ret.mesh);
        this.activeGarageRetires.splice(i, 1);
      }
    }

    // 5. Squash-and-stretch vehicle pops (preserving base scale!)
    for (let i = this.activePops.length - 1; i >= 0; i--) {
      const pop = this.activePops[i];
      pop.elapsed += dt;
      const t = Math.min(1, pop.elapsed / pop.duration);
      const wave = Math.sin(t * Math.PI);
      const sx = pop.baseScale.x * (1 + wave * pop.strength * 0.65);
      const sy = pop.baseScale.y * (1 + wave * pop.strength);
      const sz = pop.baseScale.z * (1 + wave * pop.strength * 0.65);
      pop.mesh.scale.set(sx, sy, sz);
      if (t >= 1) {
        pop.mesh.scale.copy(pop.baseScale);
        this.activePops.splice(i, 1);
      }
    }

    // 5b. Pull-pin slide-outs & blocked shakes
    for (let i = this.activePinPulls.length - 1; i >= 0; i--) {
      const anim = this.activePinPulls[i];
      anim.elapsed += dt;
      const t = Math.min(1, anim.elapsed / anim.duration);
      const eased = t * t * (3 - 2 * t);
      anim.mesh.position.copy(anim.startPos).addScaledVector(anim.dir, eased * 3.8);
      if (t > 0.65) {
        const s = Math.max(0.001, 1 - (t - 0.65) / 0.35);
        anim.mesh.scale.setScalar(s);
      }
      if (t >= 1) {
        this.animGroup.remove(anim.mesh);
        this.activePinPulls.splice(i, 1);
      }
    }
    for (let i = this.activePinShakes.length - 1; i >= 0; i--) {
      const shake = this.activePinShakes[i];
      const entry = this.pullPinMeshes.get(shake.pinId);
      shake.elapsed += dt;
      const t = Math.min(1, shake.elapsed / shake.duration);
      if (entry) {
        const amp = (1 - t) * 0.14 * Math.sin(t * Math.PI * 5);
        entry.group.position.copy(shake.origin).addScaledVector(shake.dir, amp);
      }
      if (t >= 1) {
        if (entry) entry.group.position.copy(shake.origin);
        this.activePinShakes.splice(i, 1);
      }
    }

    // 5c. Underground lift platform vehicle rise-ups
    for (let i = this.activeLiftRises.length - 1; i >= 0; i--) {
      const rise = this.activeLiftRises[i];
      const mesh = this.lotVehicleMeshes.get(rise.vehicleId);
      rise.elapsed += dt;
      const t = Math.min(1, rise.elapsed / rise.duration);
      const eased = 1 - Math.pow(1 - t, 3);
      if (mesh) {
        mesh.position.y = rise.startY * (1 - eased);
      }
      if (t >= 1) {
        if (mesh) mesh.position.y = 0;
        this.activeLiftRises.splice(i, 1);
      }
    }

    // 5d. Utility vehicles (bulldozer / fire truck) driving straight off-board without a bay
    for (let i = this.activeUtilityDrives.length - 1; i >= 0; i--) {
      const anim = this.activeUtilityDrives[i];
      anim.elapsed += dt;
      const t = Math.min(1, anim.elapsed / anim.duration);
      const eased = t * t * (1.4 - 0.4 * t);
      anim.mesh.position.copy(anim.startPos).addScaledVector(anim.dir, eased * 13.5);
      const arrow = anim.mesh.getObjectByName('roofArrow') as THREE.Mesh | undefined;
      if (arrow?.material instanceof THREE.MeshBasicMaterial) {
        arrow.material.opacity = Math.max(0, 1 - t * 3.5);
      }
      anim.smokeTimer += dt;
      if (anim.smokeTimer >= 0.06 && t < 0.85) {
        anim.smokeTimer = 0;
        this.vfx.spawnExhaustPuff(anim.mesh.position);
      }
      if (t >= 1) {
        this.animGroup.remove(anim.mesh);
        this.activeUtilityDrives.splice(i, 1);
      }
    }

    // 5e. 180° turntable spin rotations for bidirectional (↻) vehicles on every bay park
    for (let i = this.activeSpinRotations.length - 1; i >= 0; i--) {
      const spin = this.activeSpinRotations[i];
      const mesh = this.lotVehicleMeshes.get(spin.vehicleId);
      if (!mesh) {
        this.activeSpinRotations.splice(i, 1);
        continue;
      }
      spin.elapsed += dt;
      const t = Math.min(1, spin.elapsed / spin.duration);
      const eased = this.easeInOutCubic(t);
      mesh.rotation.y = spin.startYaw + (spin.targetYaw - spin.startYaw) * eased;
      mesh.position.y = 0;
      if (t >= 1) {
        const curV = this.currentState?.vehicles.find((item) => item.id === spin.vehicleId);
        mesh.rotation.y = curV ? this.vehicleYaw(curV) : spin.targetYaw;
        mesh.position.y = 0;
        this.activeSpinRotations.splice(i, 1);
      }
    }

    // 6. Notify App once all driving, boarding, departing, and garage animations have cleanly settled.
    // On 'lost', treat off-apron held vehicles (waitingAtApron) as settled so loss modals don't stall 15s.
    const isLost = this.currentState?.status === 'lost';
    const hasActiveDriving = isLost
      ? this.activeDriving.some((a) => !a.waitingAtApron)
      : this.activeDriving.length > 0;
    const isBusy =
      hasActiveDriving ||
      this.stagingBays.size > 0 ||
      this.activeGarageEmerges.length > 0 ||
      this.activeGarageRetires.length > 0 ||
      this.activePinPulls.length > 0 ||
      this.activeLiftRises.length > 0 ||
      this.activeUtilityDrives.length > 0 ||
      this.activeSpinRotations.length > 0 ||
      Boolean(this.crowd?.hasActiveBoarding());

    if (isBusy) {
      this.hadTurnAnims = true;
      this.idleSettleTimer = 0;
    } else if (this.hadTurnAnims) {
      this.idleSettleTimer += rawDt;
      if (this.idleSettleTimer >= 0.28) {
        // NEVER call crowd.resetFromState() / reconcileWhenIdle() during live play:
        // empty loop gaps naturally take 1-4s to reach the funnels and fill smoothly row-by-row;
        // rebuilding the crowd on idle would teleport the entire loop & both funnels!
        this.hadTurnAnims = false;
        this.idleSettleTimer = 0;
        this.callbacks.onAnimationsIdle?.();
      }
    }

    if (this.hintGroup.visible) {
      this.hintPulseTime += rawDt;
      const pulse = 1 + Math.sin(this.hintPulseTime * 6.5) * 0.08;
      if (this.hintRingMesh) {
        const mat = this.hintRingMesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(this.hintPulseTime * 6.5));
      }
      if (this.hintPointerSprite && this.currentState && this.hintVehicleId) {
        if (this.hintVehicleId.startsWith('pin:')) {
          const cellSize = this.computeCellSize(this.currentState.grid);
          const baseH = Math.max(0.95, cellSize * 1.15);
          this.hintPointerSprite.position.y = baseH + Math.sin(this.hintPulseTime * 7.0) * 0.16;
          this.hintPointerSprite.scale.set(0.92 * pulse, 0.92 * pulse, 1);
        } else {
          const v = this.currentState.vehicles.find((item) => item.id === this.hintVehicleId);
          if (v) {
            const cellSize = this.computeCellSize(this.currentState.grid);
            const lotScale = getLotScaleSpec(v.kind, cellSize);
            const baseH = VEHICLE_NATIVE_SPECS[v.kind].nativeH * lotScale.scaleY + 0.68;
            this.hintPointerSprite.position.y = baseH + Math.sin(this.hintPulseTime * 7.0) * 0.16;
            this.hintPointerSprite.scale.set(0.92 * pulse, 0.92 * pulse, 1);
          }
        }
      }
    }

    // Subtle pull-ring pulse on unlocked (ready-to-pull) golden pins so players notice when a pin opens!
    if (this.pullPinMeshes.size > 0) {
      this.pinPulseTime += rawDt;
      const ringPulse = 1 + 0.09 * Math.sin(this.pinPulseTime * 5.2);
      for (const entry of this.pullPinMeshes.values()) {
        if (entry.pullable) {
          entry.ringMesh.scale.setScalar(ringPulse);
        } else {
          entry.ringMesh.scale.setScalar(1);
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  private samplePolyline(
    points: THREE.Vector3[],
    t: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    if (points.length === 1) return out.copy(points[0]);
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      total += points[i].distanceTo(points[i + 1]);
    }
    let dist = t * total;
    for (let i = 0; i < points.length - 1; i++) {
      const segLen = points[i].distanceTo(points[i + 1]);
      if (dist <= segLen || i === points.length - 2) {
        const localT = segLen > 0.0001 ? dist / segLen : 1;
        return out.lerpVectors(points[i], points[i + 1], localT);
      }
      dist -= segLen;
    }
    return out.copy(points[points.length - 1]);
  }

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);

    const aspect = w / h;
    this.camera.aspect = aspect;

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    // Tighter portrait framing on phones; slightly taller vertical headroom on tablets/desktops
    // so dense 14x14 lots stay clear of the centered bottom dock in wider aspect ratios.
    const targetHalfW = 5.38;
    const targetHalfH = aspect > 0.65 ? 9.95 : 8.65;
    const distForW = targetHalfW / (Math.tan(fovRad / 2) * aspect);
    const distForH = targetHalfH / Math.tan(fovRad / 2);
    const camDist = Math.max(distForW, distForH);

    // Authentic ~50.5° studio elevation so chibi characters clearly show heads + shoulders + legs!
    const elev = THREE.MathUtils.degToRad(50.5);
    const lookZ = 0.0;
    this.camera.position.set(0, Math.sin(elev) * camDist, lookZ + Math.cos(elev) * camDist);
    this.camera.lookAt(0, 0, lookZ);
    this.camera.updateProjectionMatrix();
  }

  private onPointerDown = (e: PointerEvent): void => {
    soundEngine.unlockSync();
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.pointerDownPos) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;
    if (Math.hypot(dx, dy) > 18) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    // Check clickable locked '+' bays on the apron first!
    if (this.arenaRig) {
      const bayHits = this.raycaster.intersectObjects(this.arenaRig.bayPads, false);
      if (bayHits.length > 0 && bayHits[0].object.userData?.locked) {
        this.callbacks.onUnlockBay?.();
        return;
      }
    }

    // Check interactive pull pins vs vehicles:
    // - Pullable pin tapped -> pull immediately!
    // - Blocked pin tapped while an unblocked vehicle is under the finger (e.g. car blocking the ring) ->
    //   prefer the unblocked vehicle so players never accidentally mis-tap a locked pin!
    const pinId = this.pickPullPinAnalytical();
    const primaryVid = this.pickLotVehicleAnalytical();
    if (pinId) {
      const pinIsPullable = this.pullablePinIds.has(pinId);
      const hitUnblockedCar = Boolean(primaryVid && this.unblockedIds.has(primaryVid));
      if (pinIsPullable || !hitUnblockedCar) {
        this.callbacks.onPullPin?.(pinId);
        return;
      }
    }

    let selectedVid = primaryVid;
    const primaryIsUnblocked = Boolean(primaryVid && this.unblockedIds.has(primaryVid));
    if (!primaryIsUnblocked && this.unblockedIds.size > 0) {
      const centerPt = primaryVid ? this.getVehicleScreenPoint(primaryVid) : null;
      const isDeadCenterOnBlocked = Boolean(
        centerPt && Math.hypot(e.clientX - centerPt.x, e.clientY - centerPt.y) < 3.5,
      );
      if (!isDeadCenterOnBlocked) {
        const unblockedVid = this.findNearbyUnblockedVehicle(e.clientX, e.clientY, rect);
        if (unblockedVid) {
          selectedVid = unblockedVid;
        }
      }
    }

    if (selectedVid) {
      // Real-time visual bay capacity guard: if all unlocked bays are currently visually
      // occupied (driving in, boarding, parked, or still pulling out), do NOT cram another
      // vehicle into an occupied bay on rapid taps!
      // Frozen vehicles still route to Rust so players see the frozen feedback instead of "Bays busy".
      if (this.currentState && this.getFreeVisualBayCount() <= 0) {
        const v = this.currentState.vehicles.find((item) => item.id === selectedVid);
        const isClamped = Boolean(
          v &&
            this.currentState.clamps?.some(
              (c) => c.remainingDepartures > 0 && c.targetVehicleIds.includes(v.id),
            ),
        );
        if (
          v &&
          ((v.frozenDepartures ?? 0) > 0 ||
            isClamped ||
            v.kind === 'bulldozer')
        ) {
          this.callbacks.onTapVehicle(selectedVid);
          return;
        }
        if (v) {
          this.triggerBump(v, this.currentState, this.computeCellSize(this.currentState.grid), {
            blockReason: 'insufficient_bays',
            maxFreeCells: 0,
          });
        } else {
          soundEngine.playBlocked('insufficient_bays');
        }
        this.callbacks.onBaysVisuallyBusy?.();
        return;
      }
      this.callbacks.onTapVehicle(selectedVid);
    }
  };

  private easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  private lotColorSignature(state: GameState): string {
    return state.vehicles.map((v) => `${v.id}:${v.color}`).join('|');
  }

  private refreshUnblockedCache(state: GameState): void {
    if (!this.engine) return;
    try {
      this.unblockedIds = new Set(this.engine.getUnblockedVehicles(state));
    } catch {
      this.unblockedIds.clear();
    }
    try {
      this.pullablePinIds = new Set(this.engine.getPullablePinIds?.(state) ?? []);
    } catch {
      this.pullablePinIds.clear();
    }
  }

  private findNearbyUnblockedVehicle(
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): string | null {
    if (this.unblockedIds.size === 0) return null;

    const offsets: Array<[number, number]> = [
      [6, 0],
      [-6, 0],
      [0, 6],
      [0, -6],
    ];
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      offsets.push([Math.cos(ang) * 10, Math.sin(ang) * 10]);
    }

    for (const [ox, oy] of offsets) {
      this.pointer.x = ((clientX + ox - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((clientY + oy - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const uid = this.pickLotVehicleAnalytical(this.unblockedIds);
      if (uid) return uid;
    }
    return null;
  }

  private retireGarage(
    garage: GarageState,
    grid: GridSize,
    cellSize: number,
    waitForFinalEmerge = false,
    waitForParkedVehicleId?: string,
  ): void {
    if (this.activeGarageRetires.some((r) => r.garageId === garage.id)) {
      return;
    }
    const existingLotMesh = this.lotGarageMeshes.get(garage.id);
    if (existingLotMesh) {
      this.lotGroup.remove(existingLotMesh);
      this.lotGarageMeshes.delete(garage.id);
    }
    const p = garage.pose
      ? this.freeformPoseToWorld(garage.pose, grid)
      : this.gridCellToWorld(garage.x, garage.y, grid);
    const retiringMesh = assetLibrary.createGarageInstance(
      garage.exitDirection,
      waitForFinalEmerge ? 1 : 0,
      cellSize,
      garage.pose?.angleDeg,
    );
    // Keep the '1' badge visible while waiting for the previous car to clear the exit;
    // otherwise hide immediately so a disappeared/emptied garage never displays '0'.
    if (!waitForFinalEmerge) {
      retiringMesh.traverse((obj) => {
        if (obj instanceof THREE.Sprite) {
          obj.visible = false;
        }
      });
    }
    retiringMesh.position.copy(p);
    this.animGroup.add(retiringMesh);
    this.activeGarageRetires.push({
      garageId: garage.id,
      mesh: retiringMesh,
      baseScale: retiringMesh.scale.clone(),
      pos: p.clone(),
      elapsed: 0,
      holdDuration: waitForParkedVehicleId ? 0.04 : 0.24,
      shrinkDuration: 0.2,
      poofed: false,
      waitForParkedVehicleId,
    });
  }

  private reconcileGaragesOnSync(nextState: GameState, prevState: GameState): void {
    const activeGarageIds = new Set<string>();
    for (const g of nextState.garages) {
      if (g.queue.length > 0 || Boolean(g.pendingClearVehicleId)) {
        activeGarageIds.add(g.id);
      }
    }

    // Remove any retiring garage whose ID came back active (e.g. state rollback)
    for (let i = this.activeGarageRetires.length - 1; i >= 0; i--) {
      const ret = this.activeGarageRetires[i];
      if (activeGarageIds.has(ret.garageId)) {
        this.animGroup.remove(ret.mesh);
        this.activeGarageRetires.splice(i, 1);
      } else if (nextState.status !== 'playing') {
        ret.holdDuration = Math.min(ret.holdDuration, 0.14);
      }
    }

    const cellSize = this.computeCellSize(prevState.grid);
    for (const prevG of prevState.garages) {
      if (!activeGarageIds.has(prevG.id)) {
        this.retireGarage(prevG, prevState.grid, cellSize, false, prevG.pendingClearVehicleId);
      }
    }
    for (const nextG of nextState.garages) {
      if (nextG.queue.length <= 0 && !nextG.pendingClearVehicleId) {
        this.retireGarage(nextG, nextState.grid, cellSize);
      }
    }
  }

  private rerouteWaitingApronCars(unlockedBayCount: number): void {
    const APPROACH_Z = -0.66;
    const waitingCars = this.activeDriving
      .filter((a) => a.isIncomingBay && !a.committedToBay)
      .sort((a, b) => a.seq - b.seq);

    for (const anim of waitingCars) {
      const occInputs = this.getBayOccupancyInputs(unlockedBayCount);
      const currentBay = anim.visualBayIndex;
      const canEnterCurrent =
        currentBay !== undefined && canEnterVisualBay(currentBay, anim, occInputs);
      if (!anim.waitingAtApron && canEnterCurrent) continue;

      const newBay = allocateVisualBay(currentBay ?? 0, occInputs, anim.vehicleId);
      if (newBay === currentBay) continue;

      if (this.arenaRig) {
        if (currentBay !== undefined) {
          const oldStillInUse =
            Array.from(this.stagingBays.values()).some((s) => s.apronIndex === currentBay) ||
            this.activeDriving.some(
              (a) => a !== anim && a.isIncomingBay && a.visualBayIndex === currentBay,
            );
          if (!oldStillInUse) {
            setBayHighlightColor(this.arenaRig.bayHighlights, currentBay, null);
          }
        }
        setBayHighlightColor(this.arenaRig.bayHighlights, newBay, anim.color);
      }

      anim.visualBayIndex = newBay;
      this.visualBayByVehicleId.set(anim.vehicleId, newBay);

      const laneParity = anim.seq % 2 === 0 ? -1 : 1;
      const approachZ = APPROACH_Z + laneParity * 0.14;
      const curPos = anim.mesh.position.clone();
      const newBayX = ALL_BAY_X[newBay] ?? 0;
      const approachPt = new THREE.Vector3(newBayX, 0.09, approachZ);
      const bayPos = new THREE.Vector3(newBayX, 0.115, BAY_Z);
      const newPoints: THREE.Vector3[] = [curPos];
      if (curPos.distanceTo(approachPt) > 0.12) {
        newPoints.push(approachPt);
      }
      newPoints.push(bayPos);

      let newPathLen = 0;
      for (let i = 0; i < newPoints.length - 1; i++) {
        newPathLen += newPoints[i].distanceTo(newPoints[i + 1]);
      }

      anim.points = newPoints;
      anim.pathLen = newPathLen;
      anim.startScale = anim.mesh.scale.clone();
      anim.fadeRoofArrow = false;
      anim.elapsed = 0;
      anim.delay = 0;
      anim.duration = THREE.MathUtils.clamp(0.42 + newPathLen * 0.045, 0.44, 0.85);
      anim.waitingAtApron = false;
      anim.committedToBay = false;
    }
  }

  private pickLotVehicleAnalytical(filterIds?: Set<string>): string | null {
    if (!this.currentState) return null;
    const hit = this.raycaster.ray.intersectPlane(this.tapPlane, this.tapHitPoint);
    if (!hit) return null;

    const wx = hit.x;
    const wz = hit.z;
    let bestId: string | null = null;
    let bestNormDistSq = Number.POSITIVE_INFINITY;

    for (const v of this.currentState.vehicles) {
      if (filterIds && !filterIds.has(v.id)) continue;

      let px: number;
      let pz: number;
      let yaw: number;
      let sx: number;
      let sz: number;

      const mesh = this.lotVehicleMeshes.get(v.id);
      if (mesh) {
        if (!mesh.visible) continue;
        px = mesh.position.x;
        pz = mesh.position.z;
        yaw = mesh.rotation.y;
        sx = mesh.scale.x;
        sz = mesh.scale.z;
      } else {
        const inst = this.lotInstancedRenderer.getVehicleTransform(v.id);
        if (!inst) continue;
        px = inst.pos.x;
        pz = inst.pos.z;
        yaw = inst.yaw;
        sx = inst.scale.x;
        sz = inst.scale.z;
      }

      const dx = wx - px;
      const dz = wz - pz;
      const { localX, localZ } = worldOffsetToLocalXZ(dx, dz, yaw);

      const spec = VEHICLE_NATIVE_SPECS[v.kind];
      const halfW = spec.nativeW * Math.abs(sx) * 0.56;
      const halfL = spec.nativeL * Math.abs(sz) * 0.54;
      if (Math.abs(localX) <= halfW && Math.abs(localZ) <= halfL) {
        const nx = localX / halfW;
        const nz = localZ / halfL;
        const normDistSq = nx * nx + nz * nz;
        if (normDistSq < bestNormDistSq) {
          bestNormDistSq = normDistSq;
          bestId = v.id;
        }
      }
    }
    return bestId;
  }

  /**
   * Reconciles in-flight visuals on Undo WITHOUT despawning cars from earlier turns!
   * - Vehicles restored to `nextState.vehicles` have their drive/boarding/departure cancelled cleanly.
   * - Vehicles still parked in `nextState.bays` keep their bay/incoming drive cleanly (cancelling
   *   any departure caused by the undone move).
   * - Vehicles ALREADY completed & departed on earlier turns (neither in `nextState.vehicles` nor
   *   `nextState.bays`) gracefully finish driving/departing off-screen instead of vanishing mid-air!
   */
  private reconcileTransientAnimsForUndo(nextState: GameState): void {
    const lotIds = new Set<string>(nextState.vehicles.map((v) => v.id));
    const bayVehicleById = new Map<string, { parked: ParkedVehicle; rustBayIndex: number }>();
    nextState.bays.forEach((slot, idx) => {
      if (slot.kind === 'occupied') {
        bayVehicleById.set(slot.vehicle.id, { parked: slot.vehicle, rustBayIndex: idx });
      }
    });
    if (nextState.vipBay) {
      bayVehicleById.set(nextState.vipBay.id, { parked: nextState.vipBay, rustBayIndex: 0 });
    }

    // Clear lot-only transient anims (syncLotIncremental(nextState, true) rebuilds the lot cleanly)
    this.activeBumps.length = 0;
    this.activeBlockerJolts.length = 0;
    this.activePops.length = 0;
    this.activeGarageEmerges.length = 0;
    for (const ret of this.activeGarageRetires) {
      this.animGroup.remove(ret.mesh);
    }
    this.activeGarageRetires.length = 0;
    for (const anim of this.activePinPulls) {
      this.animGroup.remove(anim.mesh);
    }
    this.activePinPulls.length = 0;
    this.activePinShakes.length = 0;
    this.activeLiftRises.length = 0;
    this.activeSpinRotations.length = 0;
    for (const anim of this.activeUtilityDrives) {
      this.animGroup.remove(anim.mesh);
    }
    this.activeUtilityDrives.length = 0;
    this.deferredStaticVehicles.clear();
    this.clearInstancedVehicles();
    this.lotGarageMeshes.clear();
    this.lotGarageCounts.clear();
    this.lotVehicleSignatures.clear();
    this.pullPinMeshes.clear();
    this.wideCanopySig = '';
    this.liftPlatformsSig = '';
    this.clampsSig = '';

    // 1. Reconcile staging/boarding bay visuals (crowd.resetFromState clears boarding requests)
    for (const [vid, staging] of Array.from(this.stagingBays.entries())) {
      this.animGroup.remove(staging.group);
      this.stagingBays.delete(vid);

      if (lotIds.has(vid)) {
        // Vehicle returned to lot on Undo
        this.visualBayByVehicleId.delete(vid);
      } else if (bayVehicleById.has(vid)) {
        // Vehicle remains parked in bay in `nextState` -> keep its visualBayIndex if valid
        const info = bayVehicleById.get(vid)!;
        const validBay =
          staging.apronIndex >= 0 &&
          staging.apronIndex < nextState.bays.length &&
          nextState.bays[staging.apronIndex]?.kind !== 'boulder';
        this.visualBayByVehicleId.set(vid, validBay ? staging.apronIndex : info.rustBayIndex);
      } else {
        // Already completed/departed on an earlier turn -> smoothly depart instead of despawning!
        const bx = ALL_BAY_X[staging.apronIndex] ?? 0;
        const kind = (staging.vehicleMesh.userData.vehicleKind as VehicleKind | undefined) ?? 'car';
        staging.pillSprite.visible = false;
        staging.group.remove(staging.vehicleMesh);
        this.vfx.spawnConfettiBurst(new THREE.Vector3(bx, 0.25, BAY_Z), staging.color);
        soundEngine.playDepart(kind, staging.apronIndex);
        this.spawnDepartAnimation(
          {
            id: vid,
            kind,
            color: staging.color,
            capacity: 8,
            boarded: 8,
          },
          staging.apronIndex,
          staging.vehicleMesh,
          0.04,
        );
      }
    }

    // 2. Reconcile incoming & departing driving animations
    for (let i = this.activeDriving.length - 1; i >= 0; i--) {
      const anim = this.activeDriving[i];
      const vid = anim.originalVehicleId ?? anim.vehicleId;

      if (lotIds.has(vid)) {
        // Vehicle returned to lot on Undo -> cancel drive/departure cleanly
        this.animGroup.remove(anim.mesh);
        this.activeDriving.splice(i, 1);
        this.visualBayByVehicleId.delete(vid);
      } else if (bayVehicleById.has(vid)) {
        // Vehicle is parked in `nextState`
        const info = bayVehicleById.get(vid)!;
        if (anim.isDepartingBay) {
          // Undone move had caused this parked vehicle to depart -> put it back in its bay!
          this.animGroup.remove(anim.mesh);
          this.activeDriving.splice(i, 1);
          const curBay = anim.visualBayIndex;
          const validBay =
            curBay !== undefined &&
            curBay >= 0 &&
            curBay < nextState.bays.length &&
            nextState.bays[curBay]?.kind !== 'boulder';
          this.visualBayByVehicleId.set(vid, validBay ? curBay : info.rustBayIndex);
        } else {
          // Still driving into its bay -> let it finish driving and park cleanly with nextState!
          anim.extraBoardCount = 0;
          anim.extraWillDepart = false;
          const preservedMesh = anim.mesh;
          const preservedKind = anim.kind ?? info.parked.kind;
          const preservedColor = anim.color;
          anim.onComplete = () => {
            const finalBay = anim.visualBayIndex ?? info.rustBayIndex;
            if (this.arenaRig) {
              setBayHighlightColor(this.arenaRig.bayHighlights, finalBay, null);
            }
            const stillParked = this.currentState ? this.findParkedInState(this.currentState, vid) : null;
            if (stillParked && this.currentState) {
              soundEngine.playPark(finalBay);
              this.animGroup.remove(preservedMesh);
              this.syncStaticBaysIncremental(this.currentState, {
                vehicleId: vid,
                reusedMesh: preservedMesh,
              });
            } else {
              const bx = ALL_BAY_X[finalBay] ?? 0;
              this.vfx.spawnConfettiBurst(new THREE.Vector3(bx, 0.25, BAY_Z), preservedColor);
              soundEngine.playDepart(preservedKind, finalBay);
              this.spawnDepartAnimation(
                { id: vid, kind: preservedKind, color: preservedColor, capacity: 8, boarded: 8 },
                finalBay,
                preservedMesh,
                0.06,
              );
            }
          };
        }
      } else {
        // Vehicle ALREADY departed in an earlier turn (neither in lot nor in bays of nextState)
        if (anim.isDepartingBay) {
          // Keep driving smoothly off-screen!
          continue;
        }
        // Still driving to its bay from an earlier turn -> let it arrive and smoothly depart!
        anim.extraBoardCount = 0;
        anim.extraWillDepart = false;
        const preservedMesh = anim.mesh;
        const preservedKind =
          anim.kind ?? (preservedMesh.userData.vehicleKind as VehicleKind | undefined) ?? 'car';
        const preservedColor = anim.color;
        anim.onComplete = () => {
          const finalBay = anim.visualBayIndex ?? 0;
          if (this.arenaRig) {
            setBayHighlightColor(this.arenaRig.bayHighlights, finalBay, null);
          }
          const bx = ALL_BAY_X[finalBay] ?? 0;
          this.vfx.spawnConfettiBurst(new THREE.Vector3(bx, 0.25, BAY_Z), preservedColor);
          soundEngine.playDepart(preservedKind, finalBay);
          this.spawnDepartAnimation(
            { id: vid, kind: preservedKind, color: preservedColor, capacity: 8, boarded: 8 },
            finalBay,
            preservedMesh,
            0.06,
          );
        };
      }
    }

    // 3. Prune stale visualBayByVehicleId entries & refresh bay highlights
    const activeDrivingIds = new Set<string>(
      this.activeDriving.map((a) => a.originalVehicleId ?? a.vehicleId),
    );
    for (const vid of Array.from(this.visualBayByVehicleId.keys())) {
      if (!bayVehicleById.has(vid) && !activeDrivingIds.has(vid)) {
        this.visualBayByVehicleId.delete(vid);
      }
    }
    if (this.arenaRig) {
      for (let i = 0; i < this.arenaRig.bayHighlights.length; i++) {
        const incoming = this.activeDriving.find(
          (a) => a.isIncomingBay && a.visualBayIndex === i,
        );
        setBayHighlightColor(this.arenaRig.bayHighlights, i, incoming ? incoming.color : null);
      }
    }
  }

  private clearTransientAnims(): void {
    this.activeDriving.length = 0;
    this.stagingBays.clear();
    this.visualBayByVehicleId.clear();
    this.staticBayOccupancy.clear();
    this.staticBayMeshes.clear();
    this.staticBayEntries.clear();
    this.clearGroup(this.bayVehiclesGroup);
    this.clearInstancedVehicles();
    this.deferredStaticVehicles.clear();
    this.lotGarageMeshes.clear();
    this.lotGarageCounts.clear();
    this.lotVehicleMeshes.clear();
    this.lotVehicleSignatures.clear();
    this.activeBumps.length = 0;
    this.activeBlockerJolts.length = 0;
    this.activePops.length = 0;
    this.activeGarageEmerges.length = 0;
    this.activeGarageRetires.length = 0;
    this.activePinPulls.length = 0;
    this.activePinShakes.length = 0;
    this.activeLiftRises.length = 0;
    this.activeUtilityDrives.length = 0;
    this.activeSpinRotations.length = 0;
    this.pullPinMeshes.clear();
    this.wideCanopySig = '';
    this.liftPlatformsSig = '';
    this.clampsSig = '';
    this.clearGroupDisposeGeometries(this.wideCanopiesGroup);
    this.clearGroupDisposeGeometries(this.liftPlatformsGroup);
    this.clearGroupDisposeGeometries(this.pullPinsGroup);
    this.clearGroupDisposeGeometries(this.clampsGroup);
    this.hadTurnAnims = false;
    this.idleSettleTimer = 0;
    this.vfx.clear();
    this.clearGroup(this.animGroup);
    if (this.arenaRig) {
      for (let i = 0; i < this.arenaRig.bayHighlights.length; i++) {
        setBayHighlightColor(this.arenaRig.bayHighlights, i, null);
      }
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  /** Clear a group whose child meshes own freshly created (non-shared) geometries, keeping shared materials alive. */
  private clearGroupDisposeGeometries(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });
    this.clearGroup(group);
  }

  private getClampBadgeMaterial(count: number): THREE.SpriteMaterial {
    const cached = this.clampBadgeMaterials.get(count);
    if (cached) return cached;
    const mat = new THREE.SpriteMaterial({
      map: getClampCountTexture(count),
      transparent: true,
      depthTest: false,
    });
    this.clampBadgeMaterials.set(count, mat);
    return mat;
  }

  private syncWideGarageCanopies(state: GameState, cellSize: number): void {
    const buckets = new Map<string, GarageState[]>();
    for (const g of state.garages) {
      if ((g.queue.length <= 0 && !g.pendingClearVehicleId) || !g.wideGroup) continue;
      const list = buckets.get(g.wideGroup) ?? [];
      list.push(g);
      buckets.set(g.wideGroup, list);
    }

    const sigParts: string[] = [];
    for (const [groupKey, list] of buckets.entries()) {
      if (list.length < 2) continue;
      sigParts.push(`${groupKey}:${list.map((g) => g.id).sort().join(',')}`);
    }
    const nextSig = `${sigParts.sort().join('|')}|${cellSize.toFixed(4)}`;
    if (nextSig === this.wideCanopySig) return;
    this.wideCanopySig = nextSig;
    this.clearGroupDisposeGeometries(this.wideCanopiesGroup);
    if (sigParts.length === 0) return;

    if (!this.canopyBeamMat) {
      this.canopyBeamMat = new THREE.MeshLambertMaterial({ color: 0x475569 });
    }
    if (!this.canopyCapMat) {
      this.canopyCapMat = new THREE.MeshLambertMaterial({ color: 0x64748b });
    }

    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const positions = list.map((g) =>
        g.pose
          ? this.freeformPoseToWorld(g.pose, state.grid)
          : this.gridCellToWorld(g.x, g.y, state.grid),
      );
      let a = positions[0];
      let b = positions[1];
      let maxDistSq = a.distanceToSquared(b);
      for (let i = 0; i < positions.length; i++) {
        for (let j = i + 1; j < positions.length; j++) {
          const dSq = positions[i].distanceToSquared(positions[j]);
          if (dSq > maxDistSq) {
            maxDistSq = dSq;
            a = positions[i];
            b = positions[j];
          }
        }
      }
      const span = Math.sqrt(maxDistSq) + cellSize * 0.94;
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const angle = Math.atan2(b.z - a.z, b.x - a.x);
      const roofY = cellSize * 0.88 * 0.88;
      const depth = cellSize * 0.92;
      const beamH = cellSize * 0.16;

      const canopy = new THREE.Group();
      canopy.position.set(mid.x, roofY, mid.z);
      canopy.rotation.y = -angle;

      const beam = new THREE.Mesh(new THREE.BoxGeometry(span, beamH, depth), this.canopyBeamMat);
      canopy.add(beam);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(depth * 0.24, depth * 0.34, span * 0.98, 12),
        this.canopyCapMat,
      );
      cap.rotation.z = Math.PI / 2;
      cap.scale.set(0.38, 1, 1);
      cap.position.y = beamH * 0.62;
      canopy.add(cap);

      this.wideCanopiesGroup.add(canopy);
    }
  }

  private syncLiftPlatforms(state: GameState, cellSize: number): void {
    const activeLifts = (state.liftPlatforms ?? []).filter((l) => l.hiddenVehicles.length > 0);
    const nextSig = `${activeLifts
      .map((l) => `${l.id}:${l.xMilli},${l.yMilli},${l.widthMilli},${l.heightMilli}`)
      .join('|')}|${cellSize.toFixed(4)}`;
    if (nextSig === this.liftPlatformsSig) return;
    this.liftPlatformsSig = nextSig;
    this.clearGroupDisposeGeometries(this.liftPlatformsGroup);
    if (activeLifts.length === 0) return;

    if (!this.liftPadMat) {
      this.liftPadMat = new THREE.MeshLambertMaterial({ map: getLiftPadTexture() });
    }
    if (!this.liftBorderMat) {
      this.liftBorderMat = new THREE.MeshLambertMaterial({ color: 0xd4a442 });
    }

    for (const lift of activeLifts) {
      const center = this.freeformPoseToWorld(
        { xMilli: lift.xMilli, yMilli: lift.yMilli, angleDeg: 0 },
        state.grid,
      );
      const w = (lift.widthMilli / 1000) * cellSize;
      const h = (lift.heightMilli / 1000) * cellSize;
      const borderT = Math.max(0.055, cellSize * 0.09);

      const group = new THREE.Group();
      group.position.set(center.x, 0.015, center.z);

      const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, h), this.liftPadMat);
      pad.receiveShadow = true;
      group.add(pad);

      const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + borderT, 0.036, borderT), this.liftBorderMat);
      topBar.position.set(0, 0.012, -h / 2);
      group.add(topBar);
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(w + borderT, 0.036, borderT), this.liftBorderMat);
      botBar.position.set(0, 0.012, h / 2);
      group.add(botBar);
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, 0.036, h), this.liftBorderMat);
      leftBar.position.set(-w / 2, 0.012, 0);
      group.add(leftBar);
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, 0.036, h), this.liftBorderMat);
      rightBar.position.set(w / 2, 0.012, 0);
      group.add(rightBar);

      this.liftPlatformsGroup.add(group);
    }
  }

  private syncPullPins(state: GameState, cellSize: number): void {
    const pins = state.pullPins ?? [];
    const activeIds = new Set<string>();
    if (pins.length > 0 && !this.pinGoldMat) {
      this.pinGoldMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
    }
    if (pins.length > 0 && !this.pinLockedMat) {
      this.pinLockedMat = new THREE.MeshLambertMaterial({ color: 0x947a4c });
    }

    for (const pin of pins) {
      activeIds.add(pin.id);
      const pullable = this.pullablePinIds.has(pin.id);
      const pinMat = pullable ? this.pinGoldMat! : this.pinLockedMat!;
      const sig = `${pin.pose.xMilli},${pin.pose.yMilli},${pin.pose.angleDeg},${pin.lengthMilli}|${cellSize.toFixed(4)}`;
      const existing = this.pullPinMeshes.get(pin.id);
      if (existing && existing.sig === sig) {
        if (existing.pullable !== pullable) {
          existing.pullable = pullable;
          existing.group.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.material = pinMat;
            }
          });
        }
        continue;
      }
      if (existing) {
        this.pullPinsGroup.remove(existing.group);
        this.pullPinMeshes.delete(pin.id);
      }

      const lenWorld = (pin.lengthMilli / 1000) * cellSize;
      const rodRadius = cellSize * 0.11;
      const group = new THREE.Group();
      group.name = `pullPin_${pin.id}`;
      group.userData.pinId = pin.id;

      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(rodRadius, rodRadius, lenWorld, 12),
        pinMat,
      );
      rod.rotation.x = Math.PI / 2;
      group.add(rod);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(rodRadius * 1.15, 10, 8), pinMat);
      cap.position.set(0, 0, lenWorld / 2);
      group.add(cap);

      const ringRadius = cellSize * 0.25;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(ringRadius, cellSize * 0.065, 10, 20),
        pinMat,
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0, -lenWorld / 2 - ringRadius * 0.72);
      group.add(ring);

      const basePos = this.freeformPoseToWorld(pin.pose, state.grid);
      basePos.y = Math.max(0.24, cellSize * 0.34);
      group.position.copy(basePos);
      group.rotation.y = angleDegToYaw(pin.pose.angleDeg);

      this.pullPinsGroup.add(group);
      this.pullPinMeshes.set(pin.id, { group, ringMesh: ring, basePos: basePos.clone(), sig, pullable });
    }

    for (const [id, entry] of this.pullPinMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.pullPinsGroup.remove(entry.group);
        this.pullPinMeshes.delete(id);
      }
    }
  }

  private pickPullPinAnalytical(): string | null {
    const pins = this.currentState?.pullPins;
    if (!this.currentState || !pins || pins.length === 0) return null;
    const hit = this.raycaster.ray.intersectPlane(this.tapPlane, this.tapHitPoint);
    if (!hit) return null;

    const cellSize = this.computeCellSize(this.currentState.grid);
    let bestId: string | null = null;
    let bestNormDistSq = Number.POSITIVE_INFINITY;

    for (const pin of pins) {
      const center = this.freeformPoseToWorld(pin.pose, this.currentState.grid);
      const yaw = angleDegToYaw(pin.pose.angleDeg);
      const { localX, localZ } = worldOffsetToLocalXZ(hit.x - center.x, hit.z - center.z, yaw);

      const halfW = 0.30 * cellSize;
      const halfL = (pin.lengthMilli / 1000) * 0.5 * cellSize;
      const minZ = -halfL - 0.50 * cellSize;
      const maxZ = halfL + 0.16 * cellSize;
      if (Math.abs(localX) <= halfW && localZ >= minZ && localZ <= maxZ) {
        const midZ = (minZ + maxZ) * 0.5;
        const spanZ = (maxZ - minZ) * 0.5;
        const nx = localX / halfW;
        const nz = (localZ - midZ) / spanZ;
        const normDistSq = nx * nx + nz * nz;
        if (normDistSq < bestNormDistSq) {
          bestNormDistSq = normDistSq;
          bestId = pin.id;
        }
      }
    }
    return bestId;
  }

  private spawnPinPullAnimation(pinId: string, prevState: GameState): void {
    const pin = prevState.pullPins?.find((p) => p.id === pinId);
    const entry = this.pullPinMeshes.get(pinId);
    if (!pin) return;

    const fwd = vehicleForwardXZ('E', pin.pose);
    const dir = new THREE.Vector3(fwd.dx, 0, fwd.dz).normalize();
    const center = this.freeformPoseToWorld(pin.pose, prevState.grid);
    center.y = Math.max(0.24, this.computeCellSize(prevState.grid) * 0.34);

    if (entry) {
      this.pullPinsGroup.remove(entry.group);
      this.pullPinMeshes.delete(pinId);
      entry.group.position.copy(entry.basePos);
      this.animGroup.add(entry.group);
      this.activePinPulls.push({
        mesh: entry.group,
        startPos: entry.basePos.clone(),
        dir,
        elapsed: 0,
        duration: 0.32,
      });
    }
    this.vfx.spawnExhaustPuff(center);
    this.vfx.spawnConfettiBurst(center, 'yellow');
  }

  private triggerPinShake(pinId: string, state: GameState): void {
    soundEngine.playBlocked('obstacle');
    const pin = state.pullPins?.find((p) => p.id === pinId);
    const entry = this.pullPinMeshes.get(pinId);
    if (!pin || !entry) return;

    const fwd = vehicleForwardXZ('E', pin.pose);
    const dir = new THREE.Vector3(fwd.dx, 0, fwd.dz).normalize();
    const existingIdx = this.activePinShakes.findIndex((s) => s.pinId === pinId);
    if (existingIdx >= 0) {
      this.activePinShakes.splice(existingIdx, 1);
    }
    this.activePinShakes.push({
      pinId,
      origin: entry.basePos.clone(),
      dir,
      elapsed: 0,
      duration: 0.26,
    });
  }

  private computeClampCentroid(targetVehicleIds: string[], state: GameState): THREE.Vector3 | null {
    const sum = new THREE.Vector3();
    let count = 0;
    for (const vid of targetVehicleIds) {
      const v = state.vehicles.find((item) => item.id === vid);
      if (!v) continue;
      sum.add(this.vehicleCenterToWorld(v, state.grid));
      count += 1;
    }
    return count > 0 ? sum.divideScalar(count) : null;
  }

  private syncClamps(state: GameState, cellSize: number): void {
    const activeClamps = (state.clamps ?? []).filter((c) => c.remainingDepartures > 0);
    const presentIds = new Set(state.vehicles.map((v) => v.id));
    const sigParts: string[] = [];
    for (const c of activeClamps) {
      const liveTargets = c.targetVehicleIds.filter((vid) => presentIds.has(vid));
      const liveAnchors = (c.anchorVehicleIds ?? []).filter((vid) => presentIds.has(vid));
      sigParts.push(
        `${c.id}:${c.remainingDepartures}:${liveTargets.join(',')}:${liveAnchors.join(',')}`,
      );
    }
    const nextSig = `${sigParts.join('|')}|${cellSize.toFixed(4)}`;
    if (nextSig === this.clampsSig) return;
    this.clampsSig = nextSig;
    this.clearGroupDisposeGeometries(this.clampsGroup);
    if (activeClamps.length === 0) return;

    if (!this.clampHubMat) {
      this.clampHubMat = new THREE.MeshLambertMaterial({ color: 0xea580c });
    }
    if (!this.clampArmMat) {
      this.clampArmMat = new THREE.MeshLambertMaterial({ color: 0xf97316 });
    }

    for (const clamp of activeClamps) {
      const targets: THREE.Vector3[] = [];
      for (const vid of clamp.targetVehicleIds) {
        const v = state.vehicles.find((item) => item.id === vid);
        if (v) targets.push(this.vehicleCenterToWorld(v, state.grid));
      }
      if (targets.length === 0) continue;

      const anchors: THREE.Vector3[] = [];
      for (const aid of clamp.anchorVehicleIds ?? []) {
        const av = state.vehicles.find((item) => item.id === aid);
        if (av) anchors.push(this.vehicleCenterToWorld(av, state.grid));
      }

      const group = new THREE.Group();

      if (anchors.length > 0) {
        // Authentic Bus Traffic Fever Orange Rope Tether:
        // Coiled orange rope harness wraps the locked target vehicle with taut rope arms
        // stretching to each remaining surrounding anchor vehicle.
        const hubPos = targets[0];
        const coilBaseY = Math.max(0.46, cellSize * 0.62);
        const coilRadius = cellSize * 0.34;
        const coilTube = cellSize * 0.062;

        for (let i = 0; i < 3; i++) {
          const coil = new THREE.Mesh(
            new THREE.TorusGeometry(coilRadius * (1 - i * 0.07), coilTube, 8, 18),
            i % 2 === 0 ? this.clampHubMat : this.clampArmMat,
          );
          coil.rotation.x = Math.PI / 2 + (i === 1 ? 0.12 : -0.08);
          coil.rotation.z = i * 0.35;
          coil.position.set(hubPos.x, coilBaseY + i * cellSize * 0.085, hubPos.z);
          group.add(coil);
        }

        const knotTopY = coilBaseY + cellSize * 0.20;
        const anchorY = Math.max(0.48, cellSize * 0.64);
        const start = new THREE.Vector3(hubPos.x, knotTopY, hubPos.z);

        for (const a of anchors) {
          const end = new THREE.Vector3(a.x, anchorY, a.z);
          const dist = start.distanceTo(end);
          if (dist > 0.05) {
            const rope = new THREE.Mesh(
              new THREE.CylinderGeometry(cellSize * 0.052, cellSize * 0.052, dist, 8),
              this.clampArmMat,
            );
            rope.position.copy(start).lerp(end, 0.5);
            rope.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 1, 0),
              new THREE.Vector3().subVectors(end, start).normalize(),
            );
            group.add(rope);
          }
          const anchorKnot = new THREE.Mesh(
            new THREE.TorusGeometry(cellSize * 0.19, cellSize * 0.048, 8, 14),
            this.clampHubMat,
          );
          anchorKnot.rotation.x = Math.PI / 2;
          anchorKnot.position.set(a.x, anchorY, a.z);
          group.add(anchorKnot);
        }

        const badge = new THREE.Sprite(this.getClampBadgeMaterial(clamp.remainingDepartures));
        badge.scale.set(0.54, 0.54, 1);
        badge.position.set(hubPos.x, knotTopY + cellSize * 0.48, hubPos.z);
        badge.renderOrder = 26;
        group.add(badge);
      } else {
        // Legacy departure-counted clamp fallback
        const centroid = new THREE.Vector3();
        for (const t of targets) centroid.add(t);
        centroid.divideScalar(targets.length);
        const hubY = Math.max(0.68, cellSize * 0.96);

        const hub = new THREE.Mesh(
          new THREE.SphereGeometry(cellSize * 0.28, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
          this.clampHubMat,
        );
        hub.position.set(centroid.x, hubY, centroid.z);
        group.add(hub);

        const hubBase = new THREE.Mesh(
          new THREE.CylinderGeometry(cellSize * 0.30, cellSize * 0.32, cellSize * 0.08, 12),
          this.clampArmMat,
        );
        hubBase.position.set(centroid.x, hubY - cellSize * 0.02, centroid.z);
        group.add(hubBase);

        for (const t of targets) {
          const targetY = Math.max(0.50, cellSize * 0.68);
          const start = new THREE.Vector3(centroid.x, hubY, centroid.z);
          const end = new THREE.Vector3(t.x, targetY, t.z);
          const dist = start.distanceTo(end);
          if (dist > 0.05) {
            const arm = new THREE.Mesh(
              new THREE.CylinderGeometry(cellSize * 0.065, cellSize * 0.065, dist, 8),
              this.clampArmMat,
            );
            arm.position.copy(start).lerp(end, 0.5);
            arm.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 1, 0),
              new THREE.Vector3().subVectors(end, start).normalize(),
            );
            group.add(arm);
          }
          const collar = new THREE.Mesh(
            new THREE.TorusGeometry(cellSize * 0.20, cellSize * 0.048, 8, 14),
            this.clampHubMat,
          );
          collar.rotation.x = Math.PI / 2;
          collar.position.set(t.x, targetY, t.z);
          group.add(collar);
        }

        const badge = new THREE.Sprite(this.getClampBadgeMaterial(clamp.remainingDepartures));
        badge.scale.set(0.54, 0.54, 1);
        badge.position.set(centroid.x, hubY + cellSize * 0.58, centroid.z);
        badge.renderOrder = 26;
        group.add(badge);
      }

      this.clampsGroup.add(group);
    }
  }

  private spawnUtilityDriveOff(v: VehicleState, grid: GridSize, cellSize: number): void {
    let mesh = this.lotVehicleMeshes.get(v.id) ?? null;
    if (mesh) {
      this.lotGroup.remove(mesh);
      this.lotVehicleMeshes.delete(v.id);
      this.lotVehicleSignatures.delete(v.id);
      mesh.visible = true;
    } else {
      if (this.lotInstancedRenderer.hasVehicle(v.id)) {
        this.hideInstancedVehicle(v.id);
      }
      const yaw = this.vehicleYaw(v);
      mesh = assetLibrary.createVehicleInstance({
        id: v.id,
        kind: v.kind,
        color: v.color,
        mysteryHidden: false,
        showArrow: true,
        directionYaw: yaw,
        bidirectional: v.bidirectional,
        fogged: false,
      });
      const s = getLotScaleSpec(v.kind, cellSize);
      mesh.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      mesh.position.copy(this.vehicleCenterToWorld(v, grid));
      mesh.rotation.y = yaw;
    }

    const fwd = vehicleForwardXZ(v.direction, v.pose);
    const dir = new THREE.Vector3(fwd.dx, 0, fwd.dz).normalize();
    this.animGroup.add(mesh);
    this.activeUtilityDrives.push({
      mesh,
      startPos: mesh.position.clone(),
      dir,
      elapsed: 0,
      duration: 0.45,
      smokeTimer: 0,
    });
  }
}
