import * as THREE from 'three';
import { CARD_DEFS } from '../../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  getTowerTemplates,
  isValidDeployPosition
} from '../../shared/constants.js';
import type {
  CardId,
  GameStateSnapshot,
  ProjectileSnapshot,
  Side,
  TowerRole,
  TowerSnapshot,
  VfxEvent
} from '../../shared/types.js';
import {
  buildCampusMap,
  getTerrainHeight,
  type CampusMapHandle
} from './campusMap.js';
import {
  DEFAULT_GRAPHICS_SETTINGS,
  type GraphicsSettings
} from './graphicsSettings.js';
import {
  disposeLoadedJointRig,
  disposeModelLoaderCaches,
  getCachedModelSync,
  instantiateCustomModel,
  preloadAllCustomModels,
  tryLoadCustomModel,
  type LoadedJointRig
} from './modelLoader.js';
import {
  disposePaletteCaches,
  makeBox,
  PALETTE,
  worldToThreeInto
} from './palette.js';
import {
  disposeProceduralTextureCaches,
  getContactShadowTexture,
  getLobbyStudioBackdropTexture
} from './proceduralTextures.js';
import { disposeVoxelBatchCache } from './voxelBatch.js';
import { TOWER_VISUAL_SCALE, VoxelTowerRig } from './voxelTowers.js';
import { VoxelTrapRig, VoxelUnitRig } from './voxelUnits.js';

const HUD_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Rounded", "SF Pro Display", "PingFang SC", sans-serif';

export interface DeployPreview {
  cardId: CardId;
  worldX: number;
  worldY: number;
}

const MAX_PARTICLES = 180;
const REDUCED_PARTICLES = 60;
const MAX_VFX_EFFECTS = 40;
const MAX_UNIT_INSTANCES = 140;
const MAX_SPELL_TARGETS = 48;
const MAX_DYING_UNITS = 40;
const UNIT_DEATH_DURATION = 0.25;
const MATCH_SWOOP_DURATION = 0.9;
const TOWER_IMPACT_JOLT_DURATION = 0.08;
const MAX_BLAST_FLASHES = 6;
const MAX_FLYING_CROWNS = 4;
const FLYING_CROWN_DURATION = 1.48;
const MAX_DEPLOY_FLOATS = 12;
const DEPLOY_FLOAT_DURATION = 0.95;
const MAX_PUFFS = 72;
const MAX_LIGHTNING_ARCS = 16;

function parseHexColor(color: string | undefined, fallback: number): number {
  if (!color || color[0] !== '#') return fallback;
  const parsed = Number.parseInt(color.slice(1), 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function createGridLinesGeometry(
  xMin: number,
  xMax: number,
  zMin: number,
  zMax: number,
  y: number
): THREE.BufferGeometry {
  const verts: number[] = [];
  for (let x = xMin; x <= xMax; x += 1) {
    verts.push(x, y, zMin, x, y, zMax);
  }
  for (let z = zMin; z <= zMax; z += 1) {
    verts.push(xMin, y, z, xMax, y, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

/**
 * Merges non-overlapping axis-aligned rectangles [x0, z0, x1, z1] into a single seamless planar mesh.
 */
function createRectListGeometry(
  rects: ReadonlyArray<readonly [number, number, number, number]>,
  y: number
): THREE.BufferGeometry {
  const verts: number[] = [];
  for (let i = 0; i < rects.length; i++) {
    const [x0, z0, x1, z1] = rects[i];
    verts.push(
      x0, y, z0,
      x1, y, z0,
      x1, y, z1,
      x0, y, z0,
      x1, y, z1,
      x0, y, z1
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

/**
 * Builds an exact zero-overlap mitered inner-frame ribbon along a clockwise axis-aligned polygon
 * in (x, z), subdividing edges so the bright crimson border drapes cleanly over arched timber bridges.
 */
function createDrapedPerimeterRibbonGeometry(
  pts: ReadonlyArray<readonly [number, number]>,
  width: number,
  baseY: number
): THREE.BufferGeometry {
  const n = pts.length;
  const normals: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = Math.sign(b[0] - a[0]);
    const dz = Math.sign(b[1] - a[1]);
    // Clockwise in (x right, z down) -> inward normal is (-dz, dx)
    normals.push([-dz, dx]);
  }
  const inner: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const prevN = normals[(i - 1 + n) % n];
    const currN = normals[i];
    inner.push([
      pts[i][0] + width * (prevN[0] + currN[0]),
      pts[i][1] + width * (prevN[1] + currN[1])
    ]);
  }

  const verts: number[] = [];
  const sampleY = (x: number, z: number): number =>
    Math.max(baseY, getTerrainHeight(x + 9, z + 16) + 0.052);

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const oA = pts[i];
    const oB = pts[next];
    const iA = inner[i];
    const iB = inner[next];
    const edgeLen = Math.hypot(oB[0] - oA[0], oB[1] - oA[1]);
    const steps = Math.max(1, Math.ceil(edgeLen / 0.55));

    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;

      const ox0 = oA[0] + (oB[0] - oA[0]) * t0;
      const oz0 = oA[1] + (oB[1] - oA[1]) * t0;
      const ox1 = oA[0] + (oB[0] - oA[0]) * t1;
      const oz1 = oA[1] + (oB[1] - oA[1]) * t1;

      const ix0 = iA[0] + (iB[0] - iA[0]) * t0;
      const iz0 = iA[1] + (iB[1] - iA[1]) * t0;
      const ix1 = iA[0] + (iB[0] - iA[0]) * t1;
      const iz1 = iA[1] + (iB[1] - iA[1]) * t1;

      const oy0 = sampleY(ox0, oz0);
      const oy1 = sampleY(ox1, oz1);
      const iy0 = sampleY(ix0, iz0);
      const iy1 = sampleY(ix1, iz1);

      verts.push(
        ox0, oy0, oz0,
        ox1, oy1, oz1,
        ix1, iy1, iz1,
        ox0, oy0, oz0,
        ix1, iy1, iz1,
        ix0, iy0, iz0
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

interface Particle3D {
  active: boolean;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  baseSize: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  vRot: number;
  colorHex: number;
}

interface DyingUnitEntry {
  rig: VoxelUnitRig;
  age: number;
  maxAge: number;
}

interface SpellLockTarget {
  wx: number;
  wy: number;
  elev: number;
  isTower: boolean;
}

interface VfxEffect3D {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  kind: 'ring' | 'slash';
  startScale: number;
  endScale: number;
  baseOpacity: number;
  life: number;
  maxLife: number;
  spinSpeed: number;
}

interface ProjectileEntry {
  group: THREE.Group;
  empRig?: LoadedJointRig;
  boltLine?: THREE.Line;
  boltGeo?: THREE.BufferGeometry;
  boltMat?: THREE.LineBasicMaterial;
  extraGeos?: THREE.BufferGeometry[];
  extraMats?: THREE.Material[];
  trailTimer?: number;
  disposed?: boolean;
  visX: number;
  visY: number;
  prevX: number;
  prevY: number;
  visProgress: number;
}

interface ElixirPuff3D {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseRadius: number;
  colorHex: number;
}

interface LightningArc3D {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
}

interface LocalCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  ttl: number;
  maxTtl: number;
}

interface DeployFloatCallout {
  x: number;
  y: number;
  elevation: number;
  name: string;
  cost: number;
  age: number;
  maxAge: number;
}

interface RecentTowerCollapse {
  x: number;
  y: number;
  ttl: number;
}

interface BlastFlash3D {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  life: number;
  maxLife: number;
}

interface FlyingCrown3D {
  group: THREE.Group;
  gemMat: THREE.MeshStandardMaterial;
  active: boolean;
  startX: number;
  startY: number;
  startZ: number;
  driftX: number;
  driftZ: number;
  apexHeight: number;
  baseScale: number;
  age: number;
  maxAge: number;
  sparkTimer: number;
}

interface PendingTowerCascade {
  towerId: string;
  x: number;
  y: number;
  isEnemyTower: boolean;
  delay: number;
}

interface CrimsonMaskVariant {
  fill: THREE.Mesh;
  border: THREE.Mesh;
}

export class ArenaRenderer3D {
  private glCanvas: HTMLCanvasElement;
  private hudCanvas: HTMLCanvasElement;
  private hudCtx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private graphicsSettings: GraphicsSettings;
  private readonly initialAntialias: boolean;
  private maxActiveParticles = MAX_PARTICLES;

  private width = 360;
  private height = 640;
  private mySide: Side = 0;
  private contextLost = false;
  private isDisposed = false;
  private resizeObserver: ResizeObserver | null = null;

  private campusMap: CampusMapHandle;
  private towerRigs = new Map<string, VoxelTowerRig>();
  private towerCoords = new Map<string, { x: number; y: number; role: TowerRole }>();
  private unitRigs = new Map<string, VoxelUnitRig>();
  private dyingUnits: DyingUnitEntry[] = [];
  private trapRigs = new Map<string, VoxelTrapRig>();
  private projMeshes = new Map<string, ProjectileEntry>();

  // 1-Draw-Call InstancedMesh particle system (replaces 180 individual Mesh draw calls)
  private particlePool: Particle3D[] = [];
  private particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private particleMat: THREE.MeshStandardMaterial;
  private particleInstanced: THREE.InstancedMesh;

  // Global InstancedMesh overlays for all unit ground shadows, team rings, charge auras & stun halos
  private unitAoGeo: THREE.PlaneGeometry;
  private unitAoMat: THREE.MeshBasicMaterial;
  private unitAoInstanced: THREE.InstancedMesh;
  private unitTeamRingGeo: THREE.RingGeometry;
  private unitTeamRingMat: THREE.MeshBasicMaterial;
  private unitTeamRingInstanced: THREE.InstancedMesh;
  private unitChargeAuraGeo: THREE.RingGeometry;
  private unitChargeAuraMat: THREE.MeshBasicMaterial;
  private unitChargeAuraInstanced: THREE.InstancedMesh;
  private unitStunRingGeo: THREE.RingGeometry;
  private unitStunRingMat: THREE.MeshBasicMaterial;
  private unitStunRingInstanced: THREE.InstancedMesh;

  // Spell target lock-on highlight ring pool (InstancedMesh)
  private spellTargetRingGeo: THREE.RingGeometry;
  private spellTargetRingMat: THREE.MeshBasicMaterial;
  private spellTargetRingInstanced: THREE.InstancedMesh;
  private spellLockTargets: SpellLockTarget[] = [];

  private vfxPool: VfxEffect3D[] = [];
  private vfxRingGeo: THREE.RingGeometry;
  private vfxSlashGeo: THREE.PlaneGeometry;
  private blastFlashGeo: THREE.SphereGeometry;
  private blastFlashPool: BlastFlash3D[] = [];
  private crownGoldMat: THREE.MeshStandardMaterial;
  private crownBrightMat: THREE.MeshStandardMaterial;
  private flyingCrownPool: FlyingCrown3D[] = [];
  private seenVfxIds = new Set<string>();

  // Reusable per-frame scratch containers to prevent GC churn
  private activeTowerIds = new Set<string>();
  private activeUnitIds = new Set<string>();
  private activeTrapIds = new Set<string>();
  private activeProjIds = new Set<string>();
  private activeVfxIds = new Set<string>();
  private tmpProjVec = new THREE.Vector3();
  private tmpNdc = new THREE.Vector2();
  private tmpHit = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpCamDir = new THREE.Vector3();
  private tmpCamRight = new THREE.Vector3();
  private tmpCamUp = new THREE.Vector3();
  private tmpCamTarget = new THREE.Vector3();
  private readonly worldUpVec = new THREE.Vector3(0, 1, 0);
  private tmpDummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private tmpHudPt = { sx: 0, sy: 0 };

  // Cached 2D HUD HP bar & elixir droplet gradients (rendered in translated local coordinates)
  private hpGradTowerMine: CanvasGradient;
  private hpGradTowerEnemy: CanvasGradient;
  private hpGradUnitMine: CanvasGradient;
  private hpGradUnitEnemy: CanvasGradient;
  private elixirDropGrad: CanvasGradient;

  // 3D Deploy Overlay Groups & Owned Resources
  private maskGroup = new THREE.Group();
  private crimsonFillMat: THREE.MeshBasicMaterial;
  private crimsonBorderMat: THREE.MeshBasicMaterial;
  private crimsonMaskVariants: CrimsonMaskVariant[] = [];
  private deployGridGroup = new THREE.Group();
  private gridOwnHalf: THREE.LineSegments;
  private gridLeftPocket: THREE.LineSegments;
  private gridRightPocket: THREE.LineSegments;
  private gridFullArena: THREE.LineSegments;
  private previewGroup = new THREE.Group();
  private previewTile: THREE.Mesh;
  private previewRing: THREE.Mesh;
  private previewSolidDot: THREE.Mesh;
  private previewPinMesh: THREE.Mesh;
  private previewPinGeo: THREE.BoxGeometry;
  private previewPinMat: THREE.MeshStandardMaterial;
  private previewHoloHolder = new THREE.Group();
  private previewHoloRig: LoadedJointRig | null = null;
  private previewHoloCardId: CardId | null = null;
  private previewHoloValidMat: THREE.MeshStandardMaterial;
  private previewHoloInvalidMat: THREE.MeshStandardMaterial;
  private previewSpellDomeMesh: THREE.Mesh;
  private previewSpellDomeMat: THREE.MeshBasicMaterial;
  private previewSpellInnerRing: THREE.Mesh;
  private ownedOverlayGeos: THREE.BufferGeometry[] = [];
  private ownedOverlayMats: THREE.Material[] = [];

  // Lobby 3D Floating Diorama & VFX Pools
  private lobbyShowcase = false;
  private lobbyShowcaseTime = 0;
  private lobbyBackdropTex: THREE.CanvasTexture;
  private battleBgColor = new THREE.Color(0x8ec5e8);
  private battleFog = new THREE.Fog(0xcde4f5, 76, 152);
  private puffGeo: THREE.SphereGeometry;
  private puffMat: THREE.MeshBasicMaterial;
  private puffInstanced: THREE.InstancedMesh;
  private puffPool: ElixirPuff3D[] = [];
  private lightningPool: LightningArc3D[] = [];

  // Orbit Camera state for 3D Map Preview
  private previewOrbit = false;
  private orbitYaw = 0.42;
  private orbitPitch = 0.58;
  private orbitDist = 30;
  private orbitTarget = new THREE.Vector3(-2.5, 1.0, 5.5);

  private shakeTimer = 0;
  private shakeDuration = 0.25;
  private shakeIntensity = 0;
  private impactJoltTimer = 0;
  private impactJoltMag = 0;
  private matchSwoopTimer = 0;
  private localCallouts: LocalCallout[] = [];
  private deployFloats: DeployFloatCallout[] = [];
  private deployGroupScratch = new Map<
    CardId,
    { sumX: number; sumY: number; sumElev: number; count: number }
  >();
  private recentlyCollapsedTowers: RecentTowerCollapse[] = [];
  private pendingCascades: PendingTowerCascade[] = [];
  private latestSnapVfx: readonly VfxEvent[] = [];
  private lastFrameMs = 0;

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.disposeSunShadowMap();
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
  };

  private disposeSunShadowMap(): void {
    if (!this.sunLight?.shadow) return;
    const sh = this.sunLight.shadow;
    if (sh.map) {
      if (sh.map.depthTexture) {
        sh.map.depthTexture.dispose();
        sh.map.depthTexture = null;
      }
      sh.map.dispose();
      sh.map = null;
    }
    if (sh.mapPass) {
      sh.mapPass.dispose();
      sh.mapPass = null as unknown as typeof sh.mapPass;
    }
    sh.dispose();
  }

  private readonly handleTowerSmoke = (smokePos: THREE.Vector3): void => {
    this.spawnParticleBurst(smokePos, 1, PALETTE.slate, 0.35, 1.2, 0.8, -0.5);
  };

  private readonly handleUnitDropImpact = (rig: VoxelUnitRig): void => {
    const gy = rig.groundY;
    const isHeavy = rig.isHeavy;
    // Soft Clash Royale landing dust ring from existing InstancedMesh particle pool
    this.spawnDustRing(
      rig.visX,
      rig.visY,
      gy,
      isHeavy ? 14 : 8,
      Math.max(0.28, rig.radius * 0.55),
      isHeavy ? 2.9 : 2.0,
      isHeavy ? 0.22 : 0.16,
      isHeavy ? 0.46 : 0.36,
      PALETTE.stoneTrim,
      PALETTE.paverC
    );
    this.spawnVfxEffect(
      'ring',
      rig.visX,
      rig.visY,
      gy + 0.06,
      PALETTE.stoneTrim,
      Math.max(0.25, rig.radius * 0.48),
      Math.max(0.9, rig.radius * (isHeavy ? 2.25 : 1.7)),
      isHeavy ? 0.36 : 0.28,
      isHeavy ? 0.72 : 0.54
    );
    if (isHeavy) {
      // Heavy unit/building drop micro-shake (peak camera offset 0.16)
      this.triggerShake(2.0, 0.16);
      this.spawnVfxEffect(
        'ring',
        rig.visX,
        rig.visY,
        gy + 0.08,
        PALETTE.paverC,
        Math.max(0.2, rig.radius * 0.35),
        Math.max(1.2, rig.radius * 1.6),
        0.24,
        0.65
      );
    }
  };

  private readonly handleKingTowerWake = (tower: TowerSnapshot): void => {
    const gy = getTerrainHeight(tower.x, tower.y);
    // Golden spark ring burst + dual expanding golden shockwaves around King Tower base
    this.spawnSparkRing(
      tower.x,
      tower.y,
      gy,
      24,
      1.45,
      4.4,
      0.24,
      0.68,
      PALETTE.gold,
      PALETTE.warmLamp
    );
    this.spawnVfxEffect('ring', tower.x, tower.y, gy + 0.12, PALETTE.gold, 0.85, 3.6, 0.56, 0.92);
    this.spawnVfxEffect('ring', tower.x, tower.y, gy + 0.16, 0xfef08a, 0.55, 2.65, 0.38, 0.86);
    this.triggerShake(2.4, 0.2);

    // Guarantee '国王塔苏醒!' floating callout (deduplicate against server snapshot callout)
    let hasServerCallout = false;
    for (let i = 0; i < this.latestSnapVfx.length; i++) {
      const v = this.latestSnapVfx[i];
      if (
        v.kind === 'callout' &&
        v.text &&
        v.text.includes('苏醒') &&
        Math.hypot(v.x - tower.x, v.y - tower.y) < 3.5
      ) {
        hasServerCallout = true;
        break;
      }
    }
    if (!hasServerCallout) {
      this.localCallouts.push({
        x: tower.x,
        y: tower.y - 1.1,
        text: '国王塔苏醒!',
        color: '#fde047',
        ttl: 1.5,
        maxTtl: 1.5
      });
    }
  };

  constructor(
    glCanvas: HTMLCanvasElement,
    hudCanvas: HTMLCanvasElement,
    initialSettings?: GraphicsSettings
  ) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    const ctx = hudCanvas.getContext('2d');
    if (!ctx) throw new Error('HUD 2D canvas unavailable');
    this.hudCtx = ctx;

    this.graphicsSettings = { ...(initialSettings ?? DEFAULT_GRAPHICS_SETTINGS) };
    this.initialAntialias = this.graphicsSettings.antialias;
    this.maxActiveParticles =
      this.graphicsSettings.particleDensity === 'reduced' ? REDUCED_PARTICLES : MAX_PARTICLES;

    this.hpGradTowerMine = this.createHpGradient(ctx, 7, true);
    this.hpGradTowerEnemy = this.createHpGradient(ctx, 7, false);
    this.hpGradUnitMine = this.createHpGradient(ctx, 4, true);
    this.hpGradUnitEnemy = this.createHpGradient(ctx, 4, false);
    this.elixirDropGrad = ctx.createLinearGradient(0, -10.5, 0, 8.5);
    this.elixirDropGrad.addColorStop(0, '#ff98fb');
    this.elixirDropGrad.addColorStop(0.45, '#e836ea');
    this.elixirDropGrad.addColorStop(1, '#8e119e');

    this.renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: this.initialAntialias,
      powerPreference: 'high-performance'
    });
    this.renderer.shadowMap.enabled = this.graphicsSettings.shadowQuality !== 'off';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    glCanvas.addEventListener('webglcontextlost', this.onContextLost, false);
    glCanvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.lobbyBackdropTex = getLobbyStudioBackdropTexture();
    this.scene = new THREE.Scene();
    this.scene.background = this.battleBgColor;
    this.scene.fog = this.battleFog;

    this.camera = new THREE.PerspectiveCamera(33, 9 / 16, 0.5, 360);

    // Pooled translucent magenta Elixir death puffs & 3D lightning arcs
    this.puffGeo = new THREE.SphereGeometry(0.45, 12, 10);
    this.puffMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });
    this.puffInstanced = new THREE.InstancedMesh(this.puffGeo, this.puffMat, MAX_PUFFS);
    this.puffInstanced.castShadow = false;
    this.puffInstanced.receiveShadow = false;
    this.puffInstanced.frustumCulled = false;
    this.puffInstanced.count = 0;
    this.tmpColor.setHex(0xe879f9);
    for (let i = 0; i < MAX_PUFFS; i++) {
      this.puffInstanced.setColorAt(i, this.tmpColor);
      this.puffPool.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.55,
        baseRadius: 0.5,
        colorHex: 0xe879f9
      });
    }
    this.scene.add(this.puffInstanced);

    for (let i = 0; i < MAX_LIGHTNING_ARCS; i++) {
      const pts = new Float32Array(7 * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.95,
        depthWrite: false
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      this.scene.add(line);
      this.lightningPool.push({ line, geo, mat, active: false, age: 0, maxAge: 0.24 });
    }

    this.vfxRingGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    this.vfxRingGeo.rotateX(-Math.PI / 2);
    this.vfxSlashGeo = new THREE.PlaneGeometry(1.15, 0.24);
    this.vfxSlashGeo.rotateX(-Math.PI / 2);
    this.blastFlashGeo = new THREE.SphereGeometry(1, 16, 12);

    // Pre-allocate additive white-orange blast flash spheres for tower collapse impact
    for (let i = 0; i < MAX_BLAST_FLASHES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfffbeb,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const mesh = new THREE.Mesh(this.blastFlashGeo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      this.blastFlashPool.push({
        mesh,
        mat,
        active: false,
        startScale: 0.5,
        endScale: 3.5,
        baseOpacity: 0.9,
        life: 0,
        maxLife: 0.25
      });
    }

    // Shared radiant gold materials for giant 3D spinning tower-destruction crowns
    this.crownGoldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xd97706,
      emissiveIntensity: 0.45,
      roughness: 0.24,
      metalness: 0.58
    });
    this.crownBrightMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.58,
      roughness: 0.16,
      metalness: 0.68
    });
    for (let i = 0; i < MAX_FLYING_CROWNS; i++) {
      this.flyingCrownPool.push(this.createFlyingCrownSlot());
    }

    // Initialize 1-Draw-Call InstancedMesh particle system
    this.particleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.05
    });
    this.particleInstanced = new THREE.InstancedMesh(
      this.particleGeo,
      this.particleMat,
      MAX_PARTICLES
    );
    this.particleInstanced.castShadow = false;
    this.particleInstanced.receiveShadow = false;
    this.particleInstanced.frustumCulled = false;
    this.particleInstanced.count = 0;
    this.tmpColor.setHex(0xffffff);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particleInstanced.setColorAt(i, this.tmpColor);
      this.particlePool.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        rx: 0,
        ry: 0,
        baseSize: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 9.5,
        life: 0,
        maxLife: 1,
        vRot: 0,
        colorHex: 0xffffff
      });
    }
    this.scene.add(this.particleInstanced);

    // Initialize global InstancedMesh overlays for all units (AO, team ring, charge aura, stun halo)
    this.unitAoGeo = new THREE.PlaneGeometry(2, 2);
    this.unitAoGeo.rotateX(-Math.PI / 2);
    this.unitAoMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.46,
      depthWrite: false
    });
    this.unitAoInstanced = new THREE.InstancedMesh(
      this.unitAoGeo,
      this.unitAoMat,
      MAX_UNIT_INSTANCES
    );
    this.unitAoInstanced.castShadow = false;
    this.unitAoInstanced.receiveShadow = false;
    this.unitAoInstanced.frustumCulled = false;
    this.unitAoInstanced.count = 0;
    this.scene.add(this.unitAoInstanced);

    this.unitTeamRingGeo = new THREE.RingGeometry(0.82, 1.02, 24);
    this.unitTeamRingGeo.rotateX(-Math.PI / 2);
    this.unitTeamRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.66,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.unitTeamRingInstanced = new THREE.InstancedMesh(
      this.unitTeamRingGeo,
      this.unitTeamRingMat,
      MAX_UNIT_INSTANCES
    );
    this.unitTeamRingInstanced.castShadow = false;
    this.unitTeamRingInstanced.receiveShadow = false;
    this.unitTeamRingInstanced.frustumCulled = false;
    this.unitTeamRingInstanced.count = 0;
    for (let i = 0; i < MAX_UNIT_INSTANCES; i++) {
      this.unitTeamRingInstanced.setColorAt(i, this.tmpColor);
    }
    this.scene.add(this.unitTeamRingInstanced);

    this.unitChargeAuraGeo = new THREE.RingGeometry(0.76, 1.0, 24);
    this.unitChargeAuraGeo.rotateX(-Math.PI / 2);
    this.unitChargeAuraMat = new THREE.MeshBasicMaterial({
      color: PALETTE.gold,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.unitChargeAuraInstanced = new THREE.InstancedMesh(
      this.unitChargeAuraGeo,
      this.unitChargeAuraMat,
      MAX_UNIT_INSTANCES
    );
    this.unitChargeAuraInstanced.castShadow = false;
    this.unitChargeAuraInstanced.receiveShadow = false;
    this.unitChargeAuraInstanced.frustumCulled = false;
    this.unitChargeAuraInstanced.count = 0;
    this.scene.add(this.unitChargeAuraInstanced);

    this.unitStunRingGeo = new THREE.RingGeometry(0.65, 0.84, 20);
    this.unitStunRingGeo.rotateX(-Math.PI / 2);
    this.unitStunRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.purpleEmp,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.unitStunRingInstanced = new THREE.InstancedMesh(
      this.unitStunRingGeo,
      this.unitStunRingMat,
      MAX_UNIT_INSTANCES
    );
    this.unitStunRingInstanced.castShadow = false;
    this.unitStunRingInstanced.receiveShadow = false;
    this.unitStunRingInstanced.frustumCulled = false;
    this.unitStunRingInstanced.count = 0;
    this.scene.add(this.unitStunRingInstanced);

    // Spell target lock-on crimson pulsing ring pool
    this.spellTargetRingGeo = new THREE.RingGeometry(0.92, 1.24, 28);
    this.spellTargetRingGeo.rotateX(-Math.PI / 2);
    this.spellTargetRingMat = new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.spellTargetRingInstanced = new THREE.InstancedMesh(
      this.spellTargetRingGeo,
      this.spellTargetRingMat,
      MAX_SPELL_TARGETS
    );
    this.spellTargetRingInstanced.castShadow = false;
    this.spellTargetRingInstanced.receiveShadow = false;
    this.spellTargetRingInstanced.frustumCulled = false;
    this.spellTargetRingInstanced.count = 0;
    this.scene.add(this.spellTargetRingInstanced);

    this.setupLights();
    this.campusMap = buildCampusMap();
    this.scene.add(this.campusMap.group);
    preloadAllCustomModels();

    // Build 4 seamless Clash Royale Crimson Spawn-Restriction Overlays (exact pocket cutouts + draped #FF3B4E border)
    const X0 = -8.92;
    const X1 = 8.92;
    const XM = 0;
    const Z_TOP = -15.85;
    const Z_POCKET = -7.0;
    const Z_RIVER = 1.2;

    this.crimsonFillMat = new THREE.MeshBasicMaterial({
      color: 0xe12436,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.crimsonBorderMat = new THREE.MeshBasicMaterial({
      color: 0xff3b4e,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.ownedOverlayMats.push(this.crimsonFillMat, this.crimsonBorderMat);

    const variantSpecs: Array<{
      rects: ReadonlyArray<readonly [number, number, number, number]>;
      outline: ReadonlyArray<readonly [number, number]>;
    }> = [
      // State 0: neither enemy princess tower down (full enemy half + river)
      {
        rects: [[X0, Z_TOP, X1, Z_RIVER]],
        outline: [
          [X0, Z_TOP],
          [X1, Z_TOP],
          [X1, Z_RIVER],
          [X0, Z_RIVER]
        ]
      },
      // State 1: left enemy princess down (left pocket carved out -> L-shape)
      {
        rects: [
          [X0, Z_TOP, X1, Z_POCKET],
          [XM, Z_POCKET, X1, Z_RIVER]
        ],
        outline: [
          [X0, Z_TOP],
          [X1, Z_TOP],
          [X1, Z_RIVER],
          [XM, Z_RIVER],
          [XM, Z_POCKET],
          [X0, Z_POCKET]
        ]
      },
      // State 2: right enemy princess down (right pocket carved out -> mirrored L-shape)
      {
        rects: [
          [X0, Z_TOP, X1, Z_POCKET],
          [X0, Z_POCKET, XM, Z_RIVER]
        ],
        outline: [
          [X0, Z_TOP],
          [X1, Z_TOP],
          [X1, Z_POCKET],
          [XM, Z_POCKET],
          [XM, Z_RIVER],
          [X0, Z_RIVER]
        ]
      },
      // State 3: both enemy princess towers down (only back strip forbidden)
      {
        rects: [[X0, Z_TOP, X1, Z_POCKET]],
        outline: [
          [X0, Z_TOP],
          [X1, Z_TOP],
          [X1, Z_POCKET],
          [X0, Z_POCKET]
        ]
      }
    ];

    for (const spec of variantSpecs) {
      const fillGeo = createRectListGeometry(spec.rects, 0.082);
      const borderGeo = createDrapedPerimeterRibbonGeometry(spec.outline, 0.24, 0.102);
      this.ownedOverlayGeos.push(fillGeo, borderGeo);

      const fill = new THREE.Mesh(fillGeo, this.crimsonFillMat);
      fill.castShadow = false;
      fill.receiveShadow = false;
      fill.visible = false;

      const border = new THREE.Mesh(borderGeo, this.crimsonBorderMat);
      border.castShadow = false;
      border.receiveShadow = false;
      border.visible = false;

      this.maskGroup.add(fill, border);
      this.crimsonMaskVariants.push({ fill, border });
    }
    this.maskGroup.visible = false;
    this.scene.add(this.maskGroup);

    // CR-style 1x1 chessboard snap grid lines over legal deployable areas
    const gridMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    });
    const gridOwnGeo = createGridLinesGeometry(-9, 9, 1, 16, 0.068);
    const gridLeftPocketGeo = createGridLinesGeometry(-9, 0, -7, -1, 0.088);
    const gridRightPocketGeo = createGridLinesGeometry(0, 9, -7, -1, 0.088);
    const gridFullGeo = createGridLinesGeometry(-9, 9, -16, 16, 0.068);

    this.gridOwnHalf = new THREE.LineSegments(gridOwnGeo, gridMat);
    this.gridLeftPocket = new THREE.LineSegments(gridLeftPocketGeo, gridMat);
    this.gridRightPocket = new THREE.LineSegments(gridRightPocketGeo, gridMat);
    this.gridFullArena = new THREE.LineSegments(gridFullGeo, gridMat);

    this.ownedOverlayGeos.push(gridOwnGeo, gridLeftPocketGeo, gridRightPocketGeo, gridFullGeo);
    this.ownedOverlayMats.push(gridMat);

    this.deployGridGroup.add(
      this.gridOwnHalf,
      this.gridLeftPocket,
      this.gridRightPocket,
      this.gridFullArena
    );
    this.deployGridGroup.visible = false;
    this.scene.add(this.deployGridGroup);

    // Build 3D Deploy Preview (tile + range ring + SOLID CENTER DROP PIN!)
    const previewTileGeo = new THREE.PlaneGeometry(1, 1);
    const previewTileMat = new THREE.MeshBasicMaterial({
      color: 0x5ac8fa,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewTile = new THREE.Mesh(previewTileGeo, previewTileMat);
    this.previewTile.rotation.x = -Math.PI / 2;
    this.previewTile.position.y = 0.09;

    const previewRingGeo = new THREE.RingGeometry(0.92, 1.0, 40);
    const previewRingMat = new THREE.MeshBasicMaterial({
      color: 0x5ac8fa,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewRing = new THREE.Mesh(previewRingGeo, previewRingMat);
    this.previewRing.rotation.x = -Math.PI / 2;
    this.previewRing.position.y = 0.1;

    const previewDotGeo = new THREE.CircleGeometry(0.32, 24);
    const previewDotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewSolidDot = new THREE.Mesh(previewDotGeo, previewDotMat);
    this.previewSolidDot.rotation.x = -Math.PI / 2;
    this.previewSolidDot.position.y = 0.12;

    // Dedicated instance material so preview color updates never mutate palette's shared matCache
    this.previewPinGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    this.previewPinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.05,
      emissive: 0x5ac8fa,
      emissiveIntensity: 0.55
    });
    this.previewPinMesh = new THREE.Mesh(this.previewPinGeo, this.previewPinMat);
    this.previewPinMesh.castShadow = false;
    this.previewPinMesh.receiveShadow = false;
    this.previewPinMesh.position.y = 0.45;

    this.previewHoloValidMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.92,
      roughness: 0.32,
      metalness: 0.12,
      transparent: true,
      opacity: 0.86,
      depthWrite: true
    });
    this.previewHoloInvalidMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.92,
      roughness: 0.32,
      metalness: 0.12,
      transparent: true,
      opacity: 0.86,
      depthWrite: true
    });

    const spellDomeGeo = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.previewSpellDomeMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewSpellDomeMesh = new THREE.Mesh(spellDomeGeo, this.previewSpellDomeMat);
    this.previewSpellDomeMesh.visible = false;

    const spellInnerGeo = new THREE.RingGeometry(0.42, 0.5, 32);
    spellInnerGeo.rotateX(-Math.PI / 2);
    const spellInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.previewSpellInnerRing = new THREE.Mesh(spellInnerGeo, spellInnerMat);
    this.previewSpellInnerRing.visible = false;

    this.ownedOverlayGeos.push(
      previewTileGeo,
      previewRingGeo,
      previewDotGeo,
      this.previewPinGeo,
      spellDomeGeo,
      spellInnerGeo
    );
    this.ownedOverlayMats.push(
      previewTileMat,
      previewRingMat,
      previewDotMat,
      this.previewPinMat,
      this.previewHoloValidMat,
      this.previewHoloInvalidMat,
      this.previewSpellDomeMat,
      spellInnerMat
    );

    this.previewGroup.add(
      this.previewTile,
      this.previewRing,
      this.previewSolidDot,
      this.previewPinMesh,
      this.previewHoloHolder,
      this.previewSpellDomeMesh,
      this.previewSpellInnerRing
    );
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.isDisposed) this.resize();
      });
      this.resizeObserver.observe(glCanvas);
    }

    this.applyGraphicsSettings(this.graphicsSettings);
    this.updateCamera(0);
  }

  private createHpGradient(
    ctx: CanvasRenderingContext2D,
    height: number,
    isMine: boolean
  ): CanvasGradient {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (isMine) {
      grad.addColorStop(0, '#47b8ff');
      grad.addColorStop(0.55, '#269bff');
      grad.addColorStop(1, '#106ce6');
    } else {
      grad.addColorStop(0, '#ff5c78');
      grad.addColorStop(0.55, '#eb3858');
      grad.addColorStop(1, '#be1937');
    }
    return grad;
  }

  private createFlyingCrownSlot(): FlyingCrown3D {
    const group = new THREE.Group();
    const gemMat = new THREE.MeshStandardMaterial({
      color: 0x269bff,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.48,
      roughness: 0.25,
      metalness: 0.2
    });

    const addPart = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
      mat: THREE.Material
    ): void => {
      const m = new THREE.Mesh(this.particleGeo, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.castShadow = false;
      m.receiveShadow = false;
      group.add(m);
    };

    // Thick beveled royal golden band (hollowed crown silhouette with inner velvet dome)
    addPart(0, 0.14, 0.44, 1.24, 0.34, 0.2, this.crownGoldMat);
    addPart(0, 0.14, -0.44, 1.24, 0.34, 0.2, this.crownGoldMat);
    addPart(-0.54, 0.14, 0, 0.2, 0.34, 0.96, this.crownGoldMat);
    addPart(0.54, 0.14, 0, 0.2, 0.34, 0.96, this.crownGoldMat);
    addPart(0, -0.02, 0, 1.32, 0.12, 1.12, this.crownBrightMat);

    // Plush royal team-colored inner cushion + front/back crown band jewels
    addPart(0, 0.34, 0, 0.88, 0.36, 0.72, gemMat);
    addPart(0, 0.56, 0, 0.58, 0.18, 0.46, gemMat);
    addPart(0, 0.16, 0.56, 0.32, 0.2, 0.1, gemMat);
    addPart(0, 0.16, -0.56, 0.32, 0.2, 0.1, gemMat);

    // 4 corner spires + 2 tall front/back center royal spires with glistening golden pearls
    const spires: [number, number, number, number][] = [
      [-0.54, 0.46, 0.44, 0.22],
      [0.54, 0.46, 0.44, 0.22],
      [-0.54, 0.46, -0.44, 0.22],
      [0.54, 0.46, -0.44, 0.22],
      [0, 0.58, 0.46, 0.28],
      [0, 0.58, -0.46, 0.28]
    ];
    for (const [sx, sy, sz, sw] of spires) {
      const h = sx === 0 ? 0.56 : 0.42;
      addPart(sx, sy, sz, sw, h, 0.2, this.crownGoldMat);
      addPart(sx, sy + h * 0.5 + 0.08, sz, sw * 0.85, 0.18, 0.22, this.crownBrightMat);
    }
    // Royal top cross-orb accent
    addPart(0, 0.76, 0, 0.22, 0.22, 0.22, this.crownBrightMat);

    group.visible = false;
    this.scene.add(group);
    return {
      group,
      gemMat,
      active: false,
      startX: 0,
      startY: 0,
      startZ: 0,
      driftX: 0,
      driftZ: 0,
      apexHeight: 10.0,
      baseScale: 1.35,
      age: 0,
      maxAge: FLYING_CROWN_DURATION,
      sparkTimer: 0
    };
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xfff5dc, 0x264136, 0.68);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffe7ba, 2.05);
    sun.position.set(22, 26, 14);
    const shadowRes = this.graphicsSettings.shadowQuality === 'medium' ? 1024 : 2048;
    sun.castShadow = this.graphicsSettings.shadowQuality !== 'off';
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.radius = this.graphicsSettings.preset === 'ultra' ? 2.4 : 2.0;
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 96;
    // Covers full diagonal projection of 18x32 arena corners & stadium stands
    sun.shadow.camera.left = -21;
    sun.shadow.camera.right = 21;
    sun.shadow.camera.top = 21;
    sun.shadow.camera.bottom = -21;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    this.sunLight = sun;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x7db3e8, 0.28);
    rim.position.set(-14, 12, -16);
    this.scene.add(rim);
  }

  /**
   * Hot-apply player-selected graphics settings without silently auto-downgrading quality.
   */
  public applyGraphicsSettings(settings: GraphicsSettings): { requiresReloadForAA: boolean } {
    this.graphicsSettings = { ...settings };
    if (this.contextLost || this.isDisposed) {
      return { requiresReloadForAA: settings.antialias !== this.initialAntialias };
    }

    // 1. Real-time shadow map toggle / resolution switch
    const prevEnabled = this.renderer.shadowMap.enabled;
    const nextEnabled = settings.shadowQuality !== 'off';
    const targetRes = settings.shadowQuality === 'medium' ? 1024 : 2048;

    this.renderer.shadowMap.enabled = nextEnabled;
    this.sunLight.castShadow = nextEnabled;

    if (!nextEnabled) {
      this.disposeSunShadowMap();
    } else {
      if (
        this.sunLight.shadow.mapSize.x !== targetRes ||
        this.sunLight.shadow.mapSize.y !== targetRes
      ) {
        this.disposeSunShadowMap();
        this.sunLight.shadow.mapSize.set(targetRes, targetRes);
      }
      this.sunLight.shadow.radius =
        settings.shadowQuality === 'medium' ? 1.6 : settings.preset === 'ultra' ? 2.4 : 2.0;
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (prevEnabled !== nextEnabled) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material)
          ? mesh.material
          : mesh.material
            ? [mesh.material]
            : [];
        for (const m of mats) {
          if (m instanceof THREE.Material) {
            m.needsUpdate = true;
          }
        }
      });
    }

    // 2. Particle density cap (full = 180, reduced = 60)
    this.maxActiveParticles =
      settings.particleDensity === 'reduced' ? REDUCED_PARTICLES : MAX_PARTICLES;
    for (let i = this.maxActiveParticles; i < this.particlePool.length; i++) {
      this.particlePool[i].active = false;
    }

    // 3. Resolution scale (DPR cap)
    this.resize();

    return { requiresReloadForAA: settings.antialias !== this.initialAntialias };
  }

  /**
   * Immediate optimistic CR deploy confirmation ring (<16ms visual response on playCard).
   */
  public addOptimisticDeployRing(
    wx: number,
    wy: number,
    radius: number,
    isMine: boolean
  ): void {
    const groundY = getTerrainHeight(wx, wy);
    const col = isMine ? 0x5ac8fa : 0xf87171;
    const outer = Math.max(0.95, radius);
    this.spawnVfxEffect('ring', wx, wy, groundY + 0.085, col, Math.max(0.28, outer * 0.35), outer, 0.25, 0.92);
    this.spawnVfxEffect('ring', wx, wy, groundY + 0.1, 0xffffff, 0.2, Math.max(0.55, outer * 0.62), 0.2, 0.85);
  }

  /**
   * Project the crown/rooftop of a tower into canvas CSS pixel coordinates (for flying crown HUD VFX).
   */
  public getTowerScreenPos(towerId: string): { x: number; y: number } | null {
    const info = this.towerCoords.get(towerId);
    if (!info) return null;
    const elev = (info.role === 'king' ? 3.2 : 3.0) * TOWER_VISUAL_SCALE;
    if (!this.projectToHud(info.x, info.y, elev)) return null;
    return { x: this.tmpHudPt.sx, y: this.tmpHudPt.sy };
  }

  /**
   * Clash Royale floating deploy callout ("Card Name" + magenta "-N" elixir droplet).
   * Automatically triggered via centroid grouping on newly deployed units/buildings/traps/spells,
   * and optionally callable directly without affecting existing signatures.
   */
  public triggerDeployFloat(
    worldX: number,
    worldY: number,
    name: string,
    cost: number,
    elevation?: number
  ): void {
    // Deduplicate identical card callouts within 0.22s & 2.2 units to prevent double popups
    for (let i = 0; i < this.deployFloats.length; i++) {
      const f = this.deployFloats[i];
      if (f.name === name && f.age < 0.22 && Math.hypot(f.x - worldX, f.y - worldY) < 2.2) {
        return;
      }
    }
    if (this.deployFloats.length >= MAX_DEPLOY_FLOATS) {
      this.deployFloats.shift();
    }
    this.deployFloats.push({
      x: worldX,
      y: worldY,
      elevation: elevation ?? getTerrainHeight(worldX, worldY) + 1.5,
      name,
      cost,
      age: 0,
      maxAge: DEPLOY_FLOAT_DURATION
    });
  }

  /**
   * Clash Royale opening camera pull-down swoop (0.9s easeOutCubic, non-blocking).
   * Called by client-ui on MATCH_STARTED && !resumed.
   */
  public triggerMatchStartSwoop(): void {
    this.matchSwoopTimer = MATCH_SWOOP_DURATION;
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public setLobbyShowcase(enabled: boolean): void {
    if (this.lobbyShowcase === enabled) return;
    this.resetMatchState();
    this.lobbyShowcase = enabled;
    this.campusMap.setShowcaseMode(enabled);
    if (enabled) {
      this.matchSwoopTimer = 0;
      this.scene.background = this.lobbyBackdropTex;
      this.scene.fog = null;
    } else {
      this.scene.background = this.battleBgColor;
      this.scene.fog = this.battleFog;
    }
    this.updateCamera(0);
  }

  private buildShowcaseSnapshot(timeSec: number): GameStateSnapshot {
    const towers: TowerSnapshot[] = [];
    for (const side of [0, 1] as const) {
      for (const tpl of getTowerTemplates(side)) {
        towers.push({
          id: `showcase_t_${side}_${tpl.role}`,
          owner: side,
          role: tpl.role,
          name: tpl.name,
          x: tpl.x,
          y: tpl.y,
          hp: tpl.maxHp,
          maxHp: tpl.maxHp,
          radius: tpl.radius,
          range: tpl.range,
          awake: false,
          destroyed: false,
          attackAnim: 0
        });
      }
    }
    const dogAng = timeSec * 0.55;
    const droneAng = timeSec * 0.42;
    const dogX = 9 + Math.sin(dogAng) * 3.1;
    const dogY = 20.4 + Math.cos(dogAng * 2) * 0.85;
    const dogFacing = Math.atan2(Math.sin(dogAng * 2) * -1.7, Math.cos(dogAng) * 3.1);
    const droneX = 9 - Math.cos(droneAng) * 3.8;
    const droneY = 14.5 + Math.sin(droneAng) * 1.4;
    const droneFacing = Math.atan2(Math.cos(droneAng) * 1.4, Math.sin(droneAng) * 3.8);

    return {
      tick: Math.floor(timeSec * 20),
      timeRemaining: 180,
      elapsed: timeSec,
      phase: 'playing',
      doubleElixir: false,
      mySide: 0,
      elixir: 5,
      maxElixir: 10,
      hand: ['wild_dog', 'pe_juggernaut', 'club_drone', 'emp_pulse'],
      nextCard: 'archery_senior',
      crowns: [0, 0],
      winner: null,
      towers,
      units: [
        {
          id: 'showcase_dog',
          owner: 0,
          kind: 'wild_dog',
          name: '校犬',
          layer: 'ground',
          x: dogX,
          y: dogY,
          hp: 260,
          maxHp: 260,
          radius: 0.48,
          facing: dogFacing,
          charging: false,
          chargeProgress: 0,
          attackAnim: 0,
          bitePhase: timeSec * 6,
          dancePhase: 0,
          slowTimer: 0,
          stunTimer: 0,
          deployTimer: 0,
          maxDeployTime: 1,
          summonTimer: 0,
          tags: []
        },
        {
          id: 'showcase_drone',
          owner: 0,
          kind: 'club_drone',
          name: '无人机',
          layer: 'air',
          x: droneX,
          y: droneY,
          hp: 340,
          maxHp: 340,
          radius: 0.56,
          facing: droneFacing,
          charging: false,
          chargeProgress: 0,
          attackAnim: 0,
          bitePhase: 0,
          dancePhase: 0,
          slowTimer: 0,
          stunTimer: 0,
          deployTimer: 0,
          maxDeployTime: 1,
          summonTimer: 0,
          tags: []
        }
      ],
      traps: [],
      projectiles: [],
      vfx: []
    };
  }

  public setPreviewOrbit(enabled: boolean): void {
    this.previewOrbit = enabled;
    if (enabled) {
      this.matchSwoopTimer = 0;
      this.resetPreviewCamera();
    } else {
      this.updateCamera(0);
    }
  }

  public resetPreviewCamera(): void {
    this.orbitYaw = 0.24;
    this.orbitPitch = 0.78;
    this.orbitDist = 66;
    this.orbitTarget.set(0, 0.8, 0.5);
  }

  public adjustPreviewOrbit(dx: number, dy: number, wheelDelta = 0): void {
    if (!this.previewOrbit) return;
    this.orbitYaw -= dx * 0.007;
    this.orbitPitch = Math.max(0.24, Math.min(1.32, this.orbitPitch + dy * 0.006));
    if (wheelDelta !== 0) {
      this.orbitDist = Math.max(18, Math.min(95, this.orbitDist + wheelDelta * 0.02));
    }
  }

  public resetMatchState(): void {
    for (const rig of this.towerRigs.values()) {
      this.scene.remove(rig.group);
      rig.dispose();
    }
    for (const rig of this.unitRigs.values()) {
      this.scene.remove(rig.group);
      rig.dispose();
    }
    for (const dying of this.dyingUnits) {
      this.scene.remove(dying.rig.group);
      dying.rig.dispose();
    }
    this.dyingUnits.length = 0;

    for (const rig of this.trapRigs.values()) {
      this.scene.remove(rig.group);
      rig.dispose();
    }
    for (const entry of this.projMeshes.values()) {
      this.disposeProjectile(entry);
    }
    for (const pt of this.particlePool) {
      pt.active = false;
    }
    this.particleInstanced.count = 0;

    for (const fx of this.vfxPool) {
      fx.active = false;
      fx.mesh.visible = false;
    }
    for (const bf of this.blastFlashPool) {
      bf.active = false;
      bf.mesh.visible = false;
    }
    for (const cr of this.flyingCrownPool) {
      cr.active = false;
      cr.group.visible = false;
    }
    for (const pf of this.puffPool) {
      pf.active = false;
    }
    this.puffInstanced.count = 0;
    for (const lt of this.lightningPool) {
      lt.active = false;
      lt.line.visible = false;
    }
    if (this.previewHoloRig) {
      this.previewHoloHolder.remove(this.previewHoloRig.root);
      disposeLoadedJointRig(this.previewHoloRig);
      this.previewHoloRig = null;
      this.previewHoloCardId = null;
    }
    this.previewSpellDomeMesh.visible = false;
    this.previewSpellInnerRing.visible = false;

    this.unitAoInstanced.count = 0;
    this.unitTeamRingInstanced.count = 0;
    this.unitChargeAuraInstanced.count = 0;
    this.unitStunRingInstanced.count = 0;
    this.spellTargetRingInstanced.count = 0;
    this.spellLockTargets.length = 0;

    this.towerRigs.clear();
    this.towerCoords.clear();
    this.unitRigs.clear();
    this.trapRigs.clear();
    this.projMeshes.clear();
    this.seenVfxIds.clear();
    this.localCallouts.length = 0;
    this.deployFloats.length = 0;
    this.deployGroupScratch.clear();
    this.recentlyCollapsedTowers.length = 0;
    this.pendingCascades.length = 0;
    this.latestSnapVfx = [];
    this.shakeTimer = 0;
    this.shakeDuration = 0.25;
    this.shakeIntensity = 0;
    this.impactJoltTimer = 0;
    this.impactJoltMag = 0;
  }

  /**
   * Release all GPU geometries, materials, textures, observers, listeners, and WebGLRenderer.
   */
  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    this.glCanvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.glCanvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.resetMatchState();
    this.matchSwoopTimer = 0;

    this.scene.remove(this.campusMap.group);
    this.campusMap.dispose();

    this.scene.remove(this.particleInstanced);
    this.particleInstanced.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.particlePool.length = 0;

    this.scene.remove(this.unitAoInstanced);
    this.unitAoInstanced.dispose();
    this.unitAoGeo.dispose();
    this.unitAoMat.dispose();

    this.scene.remove(this.unitTeamRingInstanced);
    this.unitTeamRingInstanced.dispose();
    this.unitTeamRingGeo.dispose();
    this.unitTeamRingMat.dispose();

    this.scene.remove(this.unitChargeAuraInstanced);
    this.unitChargeAuraInstanced.dispose();
    this.unitChargeAuraGeo.dispose();
    this.unitChargeAuraMat.dispose();

    this.scene.remove(this.unitStunRingInstanced);
    this.unitStunRingInstanced.dispose();
    this.unitStunRingGeo.dispose();
    this.unitStunRingMat.dispose();

    this.scene.remove(this.spellTargetRingInstanced);
    this.spellTargetRingInstanced.dispose();
    this.spellTargetRingGeo.dispose();
    this.spellTargetRingMat.dispose();

    for (const fx of this.vfxPool) {
      this.scene.remove(fx.mesh);
      fx.mat.dispose();
    }
    this.vfxPool.length = 0;
    this.vfxRingGeo.dispose();
    this.vfxSlashGeo.dispose();

    for (const bf of this.blastFlashPool) {
      this.scene.remove(bf.mesh);
      bf.mat.dispose();
    }
    this.blastFlashPool.length = 0;
    this.blastFlashGeo.dispose();

    for (const cr of this.flyingCrownPool) {
      this.scene.remove(cr.group);
      cr.gemMat.dispose();
    }
    this.flyingCrownPool.length = 0;
    this.crownGoldMat.dispose();
    this.crownBrightMat.dispose();

    this.scene.remove(this.puffInstanced);
    this.puffInstanced.dispose();
    this.puffGeo.dispose();
    this.puffMat.dispose();
    this.puffPool.length = 0;

    for (const lt of this.lightningPool) {
      this.scene.remove(lt.line);
      lt.geo.dispose();
      lt.mat.dispose();
    }
    this.lightningPool.length = 0;

    if (this.previewHoloRig) {
      this.previewHoloHolder.remove(this.previewHoloRig.root);
      disposeLoadedJointRig(this.previewHoloRig);
      this.previewHoloRig = null;
      this.previewHoloCardId = null;
    }

    this.scene.remove(this.maskGroup);
    this.scene.remove(this.deployGridGroup);
    this.scene.remove(this.previewGroup);
    for (const geo of this.ownedOverlayGeos) geo.dispose();
    for (const mat of this.ownedOverlayMats) mat.dispose();
    this.ownedOverlayGeos.length = 0;
    this.ownedOverlayMats.length = 0;

    disposeModelLoaderCaches();
    disposeProceduralTextureCaches();
    disposePaletteCaches();
    disposeVoxelBatchCache();

    this.scene.clear();
    this.renderer.dispose();
  }

  private disposeProjectile(entry: ProjectileEntry): void {
    entry.disposed = true;
    this.scene.remove(entry.group);
    disposeLoadedJointRig(entry.empRig);
    entry.empRig = undefined;
    if (entry.boltGeo) {
      entry.boltGeo.dispose();
      entry.boltGeo = undefined;
    }
    if (entry.boltMat) {
      entry.boltMat.dispose();
      entry.boltMat = undefined;
    }
    if (entry.extraGeos) {
      for (const g of entry.extraGeos) g.dispose();
      entry.extraGeos.length = 0;
    }
    if (entry.extraMats) {
      for (const m of entry.extraMats) m.dispose();
      entry.extraMats.length = 0;
    }
  }

  public triggerShake(intensity: number, duration = 0.25): void {
    const safeDur = Math.max(0.05, duration);
    if (intensity >= this.shakeIntensity || this.shakeTimer <= 0) {
      this.shakeIntensity = intensity;
      this.shakeDuration = safeDur;
      this.shakeTimer = Math.max(this.shakeTimer, safeDur);
    } else {
      this.shakeTimer = Math.max(this.shakeTimer, safeDur * 0.5);
    }
  }

  private triggerImpactJolt(mag: number): void {
    this.impactJoltMag = Math.max(this.impactJoltMag, mag);
    this.impactJoltTimer = TOWER_IMPACT_JOLT_DURATION;
  }

  public resize(): void {
    const rect = this.glCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.graphicsSettings.dprCap);
    this.width = rect.width;
    this.height = rect.height;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(rect.width, rect.height, false);

    this.hudCanvas.width = Math.round(rect.width * dpr);
    this.hudCanvas.height = Math.round(rect.height * dpr);
    this.hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
  }

  public setMySide(side: Side): void {
    this.mySide = side;
  }

  public worldToScreen(wx: number, wy: number, elevation = 0): { sx: number; sy: number } {
    worldToThreeInto(wx, wy, elevation, this.tmpProjVec).project(this.camera);
    return {
      sx: (this.tmpProjVec.x * 0.5 + 0.5) * this.width,
      sy: (-this.tmpProjVec.y * 0.5 + 0.5) * this.height
    };
  }

  private projectToHud(wx: number, wy: number, elevation: number): boolean {
    worldToThreeInto(wx, wy, elevation, this.tmpProjVec).project(this.camera);
    if (this.tmpProjVec.z < -1 || this.tmpProjVec.z > 1) return false;
    this.tmpHudPt.sx = (this.tmpProjVec.x * 0.5 + 0.5) * this.width;
    this.tmpHudPt.sy = (-this.tmpProjVec.y * 0.5 + 0.5) * this.height;
    return true;
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    this.tmpNdc.set((sx / Math.max(1, this.width)) * 2 - 1, -(sy / Math.max(1, this.height)) * 2 + 1);
    this.raycaster.setFromCamera(this.tmpNdc, this.camera);
    if (this.raycaster.ray.intersectPlane(this.groundPlane, this.tmpHit)) {
      return {
        wx: Math.max(0.7, Math.min(ARENA_WIDTH - 0.7, this.tmpHit.x + 9)),
        wy: Math.max(1.0, Math.min(ARENA_HEIGHT - 1.0, this.tmpHit.z + 16))
      };
    }
    return { wx: 9, wy: this.mySide === 0 ? 22 : 10 };
  }

  private setCameraFov(nextFov: number): void {
    if (Math.abs(this.camera.fov - nextFov) > 0.05) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateCamera(dt: number): void {
    if (this.previewOrbit) {
      this.setCameraFov(33);
      const aspectFactor =
        this.camera.aspect < 0.7 ? 0.7 / Math.max(0.32, this.camera.aspect) : 1;
      const effDist = this.orbitDist * aspectFactor;
      const horiz = Math.cos(this.orbitPitch) * effDist;
      const y = Math.sin(this.orbitPitch) * effDist;
      const x = this.orbitTarget.x + Math.sin(this.orbitYaw) * horiz;
      const z = this.orbitTarget.z + Math.cos(this.orbitYaw) * horiz;
      this.camera.position.set(x, y, z);
      this.camera.lookAt(this.orbitTarget);
    } else if (this.lobbyShowcase) {
      this.setCameraFov(32);
      this.lobbyShowcaseTime += dt;
      const aspect = Math.max(0.35, this.camera.aspect);
      const tanHalfY = Math.tan((32 * Math.PI) / 360);
      const tanHalfX = tanHalfY * aspect;
      const yaw = 0.48 + Math.sin(this.lobbyShowcaseTime * 0.32) * 0.14;
      const pitch = 0.56;
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);

      this.tmpCamDir.set(Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp).normalize();
      // fwd = -dir; camRight = normalize(cross(fwd, worldUp)); camUp = cross(camRight, fwd)
      this.tmpPos.copy(this.tmpCamDir).negate();
      this.tmpCamRight.crossVectors(this.tmpPos, this.worldUpVec).normalize();
      this.tmpCamUp.crossVectors(this.tmpCamRight, this.tmpPos);

      const distW = 21.4 / (0.91 * tanHalfX);
      const distH = 14.8 / (0.39 * tanHalfY);
      const dist = Math.max(distW, distH);
      const verticalBias = aspect < 0.85 ? 0.235 : 0.05;

      this.tmpCamTarget.copy(this.tmpCamUp).multiplyScalar(-verticalBias * dist * tanHalfY);
      this.camera.position.copy(this.tmpCamTarget).addScaledVector(this.tmpCamDir, dist);
      this.camera.lookAt(this.tmpCamTarget);
    } else {
      this.setCameraFov(33);
      const sign = this.mySide === 0 ? 1 : -1;
      // Pull camera cleanly on narrow/portrait aspect ratios so both bottom deployable corners stay in frame
      const aspectFactor =
        this.camera.aspect < 0.7 ? 0.7 / Math.max(0.28, this.camera.aspect) : 1;
      let camY = 38.6 * aspectFactor;
      let camZ = 36.2 * sign * aspectFactor;
      let lookZ = 1.45 * sign;

      if (this.matchSwoopTimer > 0) {
        this.matchSwoopTimer = Math.max(0, this.matchSwoopTimer - dt);
        const progress = 1 - this.matchSwoopTimer / MATCH_SWOOP_DURATION;
        // easeOutCubic pull-down from elevated overview into combat portrait framing
        const remain = (1 - progress) * (1 - progress) * (1 - progress);
        camY += 10.5 * aspectFactor * remain;
        camZ += 6.4 * sign * aspectFactor * remain;
        lookZ -= 2.2 * sign * remain;
      }

      this.camera.position.set(0, camY, camZ);
      this.camera.lookAt(0, 0, lookZ);
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const ratio = this.shakeTimer / Math.max(0.05, this.shakeDuration);
      const peak = this.shakeIntensity * 0.08 * ratio;
      this.camera.position.x += (Math.random() * 2 - 1) * peak;
      this.camera.position.y += (Math.random() * 2 - 1) * peak;
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
    }

    // 80ms crisp impact jolt on tower destruction (punch-in then elastic rebound)
    if (this.impactJoltTimer > 0) {
      this.impactJoltTimer = Math.max(0, this.impactJoltTimer - dt);
      const joltPhase = 1 - this.impactJoltTimer / TOWER_IMPACT_JOLT_DURATION;
      const punch = Math.sin(joltPhase * Math.PI);
      const sign = this.mySide === 0 ? 1 : -1;
      this.camera.position.y -= punch * this.impactJoltMag;
      this.camera.position.z -= punch * this.impactJoltMag * 0.72 * sign;
      if (this.impactJoltTimer === 0) this.impactJoltMag = 0;
    }
  }

  public render(
    snap: GameStateSnapshot | null,
    selectedCard: CardId | null,
    preview: DeployPreview | null,
    timeSec: number
  ): void {
    if (this.isDisposed) return;

    const nowMs = timeSec * 1000;
    const dt =
      this.lastFrameMs > 0
        ? Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000))
        : 0.016;
    this.lastFrameMs = nowMs;

    this.campusMap.update(timeSec);

    const activeSnap =
      snap ?? (this.lobbyShowcase ? this.buildShowcaseSnapshot(timeSec) : null);

    if (activeSnap) {
      this.mySide = activeSnap.mySide;
      this.syncTowers(activeSnap, dt, timeSec);
      this.syncUnits(activeSnap, dt, timeSec);
      this.syncTraps(activeSnap);
      this.syncProjectiles(activeSnap, dt, timeSec);
      this.processVfxParticles(activeSnap);
      if (!this.lobbyShowcase) {
        this.updateDeployMask(activeSnap, selectedCard ?? preview?.cardId ?? null, timeSec);
        this.updateDeployPreview3D(activeSnap, preview, timeSec);
      } else {
        this.maskGroup.visible = false;
        this.deployGridGroup.visible = false;
        this.previewGroup.visible = false;
        this.spellTargetRingInstanced.count = 0;
        this.spellLockTargets.length = 0;
      }
    } else {
      this.maskGroup.visible = false;
      this.deployGridGroup.visible = false;
      this.previewGroup.visible = false;
      this.spellTargetRingInstanced.count = 0;
      this.spellLockTargets.length = 0;
    }

    this.updateDyingUnits(dt);
    this.updateUnitOverlayInstances(timeSec);
    this.updateParticles(dt);
    this.updateElixirPuffs(dt);
    this.updateLightningArcs(dt);
    this.updateVfxEffects(dt);
    this.updateBlastFlashes(dt);
    this.updateFlyingCrowns(dt);
    this.updateLocalTimers(dt);
    this.updateCamera(dt);

    if (!this.contextLost) {
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        console.warn('[ArenaRenderer3D] WebGL render error:', err);
        this.contextLost = true;
      }
    }
    this.drawHudOverlay(activeSnap, this.lobbyShowcase ? null : preview, timeSec);
  }

  private triggerTowerCollapsePresentation(
    wx: number,
    wy: number,
    isKing: boolean,
    isEnemyTower: boolean
  ): void {
    const gy = getTerrainHeight(wx, wy);
    worldToThreeInto(wx, wy, gy + 0.95, this.tmpPos);
    this.triggerShake(isKing ? 8.5 : 5.25, isKing ? 0.55 : 0.38);
    this.triggerImpactJolt(isKing ? 0.75 : 0.45);

    // Bright white-orange radial impact flash dome (cr_gameplay_3crown.mp4 00:55 / 01:11)
    this.spawnBlastFlash(wx, wy, gy + 1.35, 0xfffbeb, 0.55, isKing ? 4.4 : 3.2, 0.22, 0.95);
    this.spawnBlastFlash(wx, wy, gy + 1.2, 0xff8c1a, 0.75, isKing ? 5.6 : 4.1, 0.34, 0.78);

    // Launch giant spinning 3D golden crown high above the ruins
    this.spawnFlyingCrown(wx, wy, gy + 2.0, isKing, isEnemyTower);

    // Tiered gold sparks + stone rubble + rising dark smoke + dual shockwave rings
    this.spawnParticleBurst(
      this.tmpPos,
      isKing ? 30 : 20,
      PALETTE.gold,
      isKing ? 0.38 : 0.32,
      isKing ? 6.8 : 5.6,
      isKing ? 1.05 : 0.9,
      8.8
    );
    this.spawnParticleBurst(
      this.tmpPos,
      isKing ? 22 : 16,
      PALETTE.stoneWall,
      isKing ? 0.42 : 0.36,
      isKing ? 6.0 : 5.0,
      isKing ? 1.0 : 0.88,
      10.5
    );
    this.spawnParticleBurst(
      this.tmpPos,
      isKing ? 16 : 11,
      PALETTE.slate,
      isKing ? 0.48 : 0.42,
      isKing ? 2.8 : 2.3,
      isKing ? 1.15 : 0.98,
      -1.4
    );
    this.spawnVfxEffect(
      'ring',
      wx,
      wy,
      gy + 0.14,
      PALETTE.gold,
      0.55,
      isKing ? 4.6 : 3.4,
      isKing ? 0.65 : 0.52,
      0.95
    );
    this.spawnVfxEffect(
      'ring',
      wx,
      wy,
      gy + 0.18,
      0xf97316,
      0.35,
      isKing ? 3.6 : 2.7,
      isKing ? 0.52 : 0.42,
      0.88
    );
    this.recentlyCollapsedTowers.push({ x: wx, y: wy, ttl: 0.35 });
  }

  private syncTowers(snap: GameStateSnapshot, dt: number, timeSec: number): void {
    const active = this.activeTowerIds;
    active.clear();
    this.latestSnapVfx = snap.vfx;
    for (const t of snap.towers) {
      active.add(t.id);
      this.towerCoords.set(t.id, { x: t.x, y: t.y, role: t.role });
      let rig = this.towerRigs.get(t.id);
      if (!rig) {
        rig = new VoxelTowerRig(t, t.owner === snap.mySide);
        this.towerRigs.set(t.id, rig);
        this.scene.add(rig.group);
      }
      if (!rig.wasDestroyed && t.destroyed) {
        rig.wasDestroyed = true;
        const isKing = t.role === 'king';
        const isEnemyTower = t.owner !== snap.mySide;
        this.triggerTowerCollapsePresentation(t.x, t.y, isKing, isEnemyTower);

        // When King Tower falls, cascade-collapse any surviving Princess Towers on the same side (3-crown spectacle!)
        if (isKing) {
          let cascadeIdx = 0;
          for (const other of snap.towers) {
            if (other.owner !== t.owner || other.role === 'king' || other.destroyed) continue;
            const otherRig = this.towerRigs.get(other.id);
            if (otherRig?.visualCollapsed) continue;
            const alreadyQueued = this.pendingCascades.some((c) => c.towerId === other.id);
            if (!alreadyQueued) {
              this.pendingCascades.push({
                towerId: other.id,
                x: other.x,
                y: other.y,
                isEnemyTower,
                delay: 0.11 + cascadeIdx * 0.08
              });
              cascadeIdx++;
            }
          }
        }
      }
      rig.update(t, dt, timeSec, this.handleTowerSmoke, this.handleKingTowerWake);
    }
    for (const [id, rig] of this.towerRigs.entries()) {
      if (!active.has(id)) {
        this.scene.remove(rig.group);
        rig.dispose();
        this.towerRigs.delete(id);
      }
    }
  }

  private syncUnits(snap: GameStateSnapshot, dt: number, timeSec: number): void {
    const active = this.activeUnitIds;
    active.clear();
    this.deployGroupScratch.clear();
    for (const u of snap.units) {
      active.add(u.id);
      let rig = this.unitRigs.get(u.id);
      if (!rig) {
        rig = new VoxelUnitRig(u, u.owner === snap.mySide);
        this.unitRigs.set(u.id, rig);
        this.scene.add(rig.group);

        // Merge same-frame newly deployed playable units by cardId at centroid (excludes summoned tokens & resumed units)
        if (u.owner === snap.mySide && u.deployTimer > 0 && u.kind in CARD_DEFS) {
          const cardId = u.kind as CardId;
          const elev = u.layer === 'air' ? 2.8 : getTerrainHeight(u.x, u.y) + 1.55;
          const grp = this.deployGroupScratch.get(cardId);
          if (grp) {
            grp.sumX += u.x;
            grp.sumY += u.y;
            grp.sumElev += elev;
            grp.count++;
          } else {
            this.deployGroupScratch.set(cardId, { sumX: u.x, sumY: u.y, sumElev: elev, count: 1 });
          }
        }
      }
      rig.update(u, dt, timeSec, this.handleUnitDropImpact);
    }
    if (this.deployGroupScratch.size > 0) {
      for (const [cardId, grp] of this.deployGroupScratch.entries()) {
        const card = CARD_DEFS[cardId];
        if (card) {
          this.triggerDeployFloat(
            grp.sumX / grp.count,
            grp.sumY / grp.count,
            card.name,
            card.cost,
            grp.sumElev / grp.count
          );
        }
      }
      this.deployGroupScratch.clear();
    }
    for (const [id, rig] of this.unitRigs.entries()) {
      if (!active.has(id)) {
        this.unitRigs.delete(id);
        // Spawn CR-style death dissipation particles + 0.25s shrink/tumble exit
        const burstY = rig.groundY + (rig.isAir ? 2.0 : 0.55);
        worldToThreeInto(rig.visX, rig.visY, burstY, this.tmpPos);
        const teamBurstCol = rig.isMine ? PALETTE.blueLight : PALETTE.redLight;
        this.spawnParticleBurst(this.tmpPos, 7, teamBurstCol, 0.17, 3.4, 0.42, 8.5);
        this.spawnParticleBurst(
          this.tmpPos,
          5,
          rig.isBuilding ? PALETTE.stoneWall : 0xe879f9,
          rig.isBuilding ? 0.22 : 0.14,
          rig.isBuilding ? 3.8 : 2.9,
          0.46,
          rig.isBuilding ? 10.0 : 4.5
        );
        if (!this.lobbyShowcase) {
          this.spawnElixirPuffs(
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            rig.isBuilding ? 0xcbd5e1 : 0xf472b6,
            rig.isBuilding ? 3 : 5
          );
        }

        if (this.dyingUnits.length >= MAX_DYING_UNITS) {
          const evicted = this.dyingUnits.shift()!;
          this.scene.remove(evicted.rig.group);
          evicted.rig.dispose();
        }
        this.dyingUnits.push({ rig, age: 0, maxAge: UNIT_DEATH_DURATION });
      }
    }
  }

  private updateDyingUnits(dt: number): void {
    let writeIdx = 0;
    for (let i = 0; i < this.dyingUnits.length; i++) {
      const entry = this.dyingUnits[i];
      entry.age += dt;
      if (entry.age >= entry.maxAge) {
        this.scene.remove(entry.rig.group);
        entry.rig.dispose();
        continue;
      }
      entry.rig.updateDying(dt, entry.age / entry.maxAge);
      this.dyingUnits[writeIdx++] = entry;
    }
    this.dyingUnits.length = writeIdx;
  }

  /**
   * Batches ALL live + dying units' ground AO shadows, team rings, charge auras & stun halos
   * into 4 global InstancedMesh draw calls (zero per-unit geometry/material allocation).
   */
  private updateUnitOverlayInstances(timeSec: number): void {
    let aoCount = 0;
    let ringCount = 0;
    let chargeCount = 0;
    let stunCount = 0;

    const dummy = this.tmpDummy;
    const col = this.tmpColor;
    const stunSpin = timeSec * 4.2;

    const emitRig = (rig: VoxelUnitRig, isDying: boolean): void => {
      const wx = rig.visX - 9;
      const wz = rig.visY - 16;
      const gy = rig.groundY;
      const scaleFactor = isDying ? rig.deathScale : rig.shadowScale;

      if (aoCount < MAX_UNIT_INSTANCES) {
        const aoR = rig.radius * (rig.isAir ? 1.55 : 1.35) * scaleFactor;
        const aoOffX = rig.isAir ? -0.58 : 0;
        const aoOffZ = rig.isAir ? -0.38 : 0;
        dummy.position.set(wx + aoOffX, gy + (rig.isAir ? 0.015 : 0.012), wz + aoOffZ);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(aoR, 1, aoR);
        dummy.updateMatrix();
        this.unitAoInstanced.setMatrixAt(aoCount++, dummy.matrix);
      }

      if (!isDying && ringCount < MAX_UNIT_INSTANCES) {
        const r = rig.radius * rig.shadowScale;
        dummy.position.set(wx, gy + (rig.isAir ? 0.022 : 0.02), wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(r, 1, r);
        dummy.updateMatrix();
        this.unitTeamRingInstanced.setMatrixAt(ringCount, dummy.matrix);
        col.setHex(rig.isMine ? PALETTE.blueLight : PALETTE.redLight);
        this.unitTeamRingInstanced.setColorAt(ringCount, col);
        ringCount++;
      }

      if (!isDying && rig.isCharging && rig.chargeAuraRadius > 0 && chargeCount < MAX_UNIT_INSTANCES) {
        const pulse = 1 + Math.sin(timeSec * 12) * 0.06;
        const r = rig.chargeAuraRadius * pulse;
        dummy.position.set(wx, gy + 0.028, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(r, 1, r);
        dummy.updateMatrix();
        this.unitChargeAuraInstanced.setMatrixAt(chargeCount++, dummy.matrix);
      }

      if (!isDying && rig.isStunned && stunCount < MAX_UNIT_INSTANCES) {
        const r = rig.radius;
        const y = (rig.isAir ? 0 : gy) + rig.bodyElevation + rig.stunHeight;
        dummy.position.set(wx, y, wz);
        dummy.rotation.set(0, stunSpin, 0);
        dummy.scale.set(r, 1, r);
        dummy.updateMatrix();
        this.unitStunRingInstanced.setMatrixAt(stunCount++, dummy.matrix);
      }
    };

    for (const rig of this.unitRigs.values()) {
      emitRig(rig, false);
    }
    for (let i = 0; i < this.dyingUnits.length; i++) {
      emitRig(this.dyingUnits[i].rig, true);
    }

    this.unitAoInstanced.count = aoCount;
    if (aoCount > 0) this.unitAoInstanced.instanceMatrix.needsUpdate = true;

    this.unitTeamRingInstanced.count = ringCount;
    if (ringCount > 0) {
      this.unitTeamRingInstanced.instanceMatrix.needsUpdate = true;
      if (this.unitTeamRingInstanced.instanceColor) {
        this.unitTeamRingInstanced.instanceColor.needsUpdate = true;
      }
    }

    this.unitChargeAuraInstanced.count = chargeCount;
    if (chargeCount > 0) this.unitChargeAuraInstanced.instanceMatrix.needsUpdate = true;

    this.unitStunRingInstanced.count = stunCount;
    if (stunCount > 0) this.unitStunRingInstanced.instanceMatrix.needsUpdate = true;
  }

  private syncTraps(snap: GameStateSnapshot): void {
    const active = this.activeTrapIds;
    active.clear();
    for (const tr of snap.traps) {
      active.add(tr.id);
      let rig = this.trapRigs.get(tr.id);
      if (!rig) {
        rig = new VoxelTrapRig(tr, tr.owner === snap.mySide);
        this.trapRigs.set(tr.id, rig);
        this.scene.add(rig.group);

        if (tr.owner === snap.mySide && tr.armTimer > 0) {
          const card = CARD_DEFS[tr.cardId];
          if (card) {
            this.triggerDeployFloat(
              tr.x,
              tr.y,
              card.name,
              card.cost,
              getTerrainHeight(tr.x, tr.y) + 1.05
            );
          }
        }
      }
      rig.update(tr, tr.owner === snap.mySide);
    }
    for (const [id, rig] of this.trapRigs.entries()) {
      if (!active.has(id)) {
        this.scene.remove(rig.group);
        rig.dispose();
        this.trapRigs.delete(id);
      }
    }
  }

  private syncProjectiles(snap: GameStateSnapshot, dt: number, timeSec: number): void {
    const active = this.activeProjIds;
    active.clear();
    const lerpAlpha = 1 - Math.exp(-26 * dt);

    for (const p of snap.projectiles) {
      active.add(p.id);
      let entry = this.projMeshes.get(p.id);
      if (!entry) {
        entry = this.createProjectileGroup(p, p.owner === snap.mySide);
        this.projMeshes.set(p.id, entry);
        this.scene.add(entry.group);

        // Spell cast float ("电磁脉冲弹 / -4") right at the player's target drop point
        if (p.style === 'emp_pulse' && p.owner === snap.mySide && p.progress < 0.35) {
          const card = CARD_DEFS.emp_pulse;
          this.triggerDeployFloat(
            p.targetX,
            p.targetY,
            card.name,
            card.cost,
            getTerrainHeight(p.targetX, p.targetY) + 1.15
          );
        }
      } else {
        entry.prevX = entry.visX;
        entry.prevY = entry.visY;
        const jump = Math.hypot(p.x - entry.visX, p.y - entry.visY);
        if (jump > 5.0) {
          entry.visX = p.x;
          entry.visY = p.y;
          entry.visProgress = p.progress;
        } else {
          entry.visX += (p.x - entry.visX) * lerpAlpha;
          entry.visY += (p.y - entry.visY) * lerpAlpha;
          entry.visProgress += (p.progress - entry.visProgress) * lerpAlpha;
        }
      }

      const prog = entry.visProgress;
      const arc =
        p.style === 'emp_pulse'
          ? Math.sin(prog * Math.PI) * 5.2 + 1.2
          : p.style === 'tower_shot'
            ? 2.58 - prog * (2.58 - 0.95)
            : p.style === 'arrow'
              ? 1.15 + Math.sin(prog * Math.PI) * 1.45
              : 1.05 + Math.sin(prog * Math.PI) * 0.8;
      entry.group.position.set(entry.visX - 9, arc, entry.visY - 16);

      if (entry.empRig) {
        entry.group.rotation.set(0, 0, 0);
        if (entry.empRig.ringA) {
          entry.empRig.ringA.rotation.y = timeSec * 4.5;
          entry.empRig.ringA.rotation.z = timeSec * 2.4;
        }
        if (entry.empRig.ringB) {
          entry.empRig.ringB.rotation.x = -timeSec * 4.0;
          entry.empRig.ringB.rotation.y = -timeSec * 3.0;
        }
      } else if (p.style === 'arrow') {
        const dx = p.targetX - entry.visX;
        const dz = p.targetY - entry.visY;
        const slope = Math.cos(prog * Math.PI) * 1.15;
        this.tmpPos.set(entry.visX - 9 + dx, arc + slope, entry.visY - 16 + dz);
        entry.group.lookAt(this.tmpPos);
      } else if (p.style === 'emp_bolt') {
        entry.group.rotation.set(0, 0, 0);
        if (entry.boltGeo) {
          const tgtY = getTerrainHeight(p.targetX, p.targetY) + 0.85;
          const endX = (p.targetX - 9) - entry.group.position.x;
          const endY = tgtY - entry.group.position.y;
          const endZ = (p.targetY - 16) - entry.group.position.z;
          const attr = entry.boltGeo.attributes.position as THREE.BufferAttribute;
          for (let k = 0; k < 7; k++) {
            const frac = k / 6;
            const env = k === 0 || k === 6 ? 0 : Math.sin(frac * Math.PI);
            const jx = (Math.sin(timeSec * 48 + k * 7.3) * 0.24) * env;
            const jy = (Math.cos(timeSec * 41 + k * 5.1) * 0.28) * env;
            const jz = (Math.sin(timeSec * 53 + k * 3.7) * 0.24) * env;
            attr.setXYZ(k, endX * frac + jx, endY * frac + jy, endZ * frac + jz);
          }
          attr.needsUpdate = true;
        }
      } else if (p.style === 'tower_shot') {
        entry.group.rotation.y = timeSec * 7;
        entry.trailTimer = (entry.trailTimer ?? 0) - dt;
        if (entry.trailTimer <= 0 && !this.lobbyShowcase) {
          entry.trailTimer = 0.045;
          this.tmpPos.copy(entry.group.position);
          this.spawnParticleBurst(
            this.tmpPos,
            1,
            p.owner === snap.mySide ? 0xfde047 : 0xfb7185,
            0.1,
            0.75,
            0.22,
            1.2
          );
        }
      } else {
        entry.group.rotation.y = timeSec * 11;
        entry.group.rotation.x = timeSec * 7;
      }
    }
    for (const [id, entry] of this.projMeshes.entries()) {
      if (!active.has(id)) {
        this.disposeProjectile(entry);
        this.projMeshes.delete(id);
      }
    }
  }

  private createProjectileGroup(p: ProjectileSnapshot, isMine: boolean): ProjectileEntry {
    const g = new THREE.Group();
    const extraGeos: THREE.BufferGeometry[] = [];
    const extraMats: THREE.Material[] = [];
    const entry: ProjectileEntry = {
      group: g,
      extraGeos,
      extraMats,
      trailTimer: 0,
      visX: p.x,
      visY: p.y,
      prevX: p.x,
      prevY: p.y,
      visProgress: p.progress
    };
    if (p.style === 'emp_pulse') {
      const orb = makeBox(0.55, 0.55, 0.55, isMine ? PALETTE.purpleEmp : PALETTE.redMain, {
        emissive: isMine ? PALETTE.cyanGlow : PALETTE.redLight,
        emissiveIntensity: 0.9
      });
      g.add(orb);

      const attachEmp = (tpl: THREE.Group) => {
        if (entry.disposed || entry.empRig) return;
        const rig = instantiateCustomModel(tpl, 'emp_pulse', isMine);
        rig.root.position.y = -0.42;
        orb.visible = false;
        g.add(rig.root);
        entry.empRig = rig;
      };
      const cached = getCachedModelSync('emp_pulse');
      if (cached) {
        attachEmp(cached);
      } else {
        void tryLoadCustomModel('emp_pulse').then((tpl) => {
          if (tpl && !entry.disposed && this.projMeshes.get(p.id) === entry) attachEmp(tpl);
        });
      }
    } else if (p.style === 'soccer') {
      const ballGeo = new THREE.IcosahedronGeometry(0.24, 1);
      const ballMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.45,
        metalness: 0.08
      });
      const patchGeo = new THREE.TorusGeometry(0.22, 0.038, 6, 12);
      const patchMat = new THREE.MeshStandardMaterial({
        color: PALETTE.charcoal,
        roughness: 0.6
      });
      extraGeos.push(ballGeo, patchGeo);
      extraMats.push(ballMat, patchMat);
      const ball = new THREE.Mesh(ballGeo, ballMat);
      const patch = new THREE.Mesh(patchGeo, patchMat);
      g.add(ball, patch);
    } else if (p.style === 'emp_bolt') {
      const coreGeo = new THREE.SphereGeometry(0.18, 10, 8);
      const coreMat = new THREE.MeshBasicMaterial({
        color: isMine ? 0x67e8f9 : 0xfda4af
      });
      extraGeos.push(coreGeo);
      extraMats.push(coreMat);
      g.add(new THREE.Mesh(coreGeo, coreMat));

      const pts = new Float32Array(7 * 3);
      const boltGeo = new THREE.BufferGeometry();
      boltGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const boltMat = new THREE.LineBasicMaterial({
        color: isMine ? 0xa5f3fc : 0xfca5a5,
        transparent: true,
        opacity: 0.96,
        depthWrite: false
      });
      const boltLine = new THREE.Line(boltGeo, boltMat);
      boltLine.frustumCulled = false;
      g.add(boltLine);
      entry.boltGeo = boltGeo;
      entry.boltMat = boltMat;
      entry.boltLine = boltLine;
    } else if (p.style === 'tower_shot') {
      const coreGeo = new THREE.SphereGeometry(0.22, 10, 8);
      const haloGeo = new THREE.SphereGeometry(0.35, 10, 8);
      const coreMat = new THREE.MeshBasicMaterial({
        color: isMine ? 0xfef08a : 0xfda4af
      });
      const haloMat = new THREE.MeshBasicMaterial({
        color: isMine ? PALETTE.gold : PALETTE.redMain,
        transparent: true,
        opacity: 0.44,
        depthWrite: false
      });
      extraGeos.push(coreGeo, haloGeo);
      extraMats.push(coreMat, haloMat);
      g.add(new THREE.Mesh(coreGeo, coreMat), new THREE.Mesh(haloGeo, haloMat));
    } else {
      // Sleek 3D path-oriented arrow: shaft + pointed tip + crossed fletching
      const shaftGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.62, 6);
      shaftGeo.rotateX(Math.PI / 2);
      const shaftMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.45,
        metalness: 0.25
      });
      const headGeo = new THREE.ConeGeometry(0.088, 0.22, 6);
      headGeo.rotateX(Math.PI / 2);
      const headMat = new THREE.MeshStandardMaterial({
        color: isMine ? 0x38bdf8 : 0xf43f5e,
        emissive: isMine ? 0x0ea5e9 : 0xe11d48,
        emissiveIntensity: 0.55,
        roughness: 0.3,
        metalness: 0.4
      });
      const vaneGeo = new THREE.BoxGeometry(0.18, 0.022, 0.16);
      const vaneMat = new THREE.MeshBasicMaterial({
        color: isMine ? 0xbae6fd : 0xfecdd3
      });
      extraGeos.push(shaftGeo, headGeo, vaneGeo);
      extraMats.push(shaftMat, headMat, vaneMat);

      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.z = 0.38;
      const vaneA = new THREE.Mesh(vaneGeo, vaneMat);
      vaneA.position.z = -0.26;
      const vaneB = new THREE.Mesh(vaneGeo, vaneMat);
      vaneB.position.z = -0.26;
      vaneB.rotation.z = Math.PI / 2;
      g.add(shaft, head, vaneA, vaneB);
    }
    return entry;
  }

  private acquireParticleSlot(color: number): Particle3D | null {
    const cap = this.maxActiveParticles;
    let oldest: Particle3D | null = null;
    for (let i = 0; i < cap; i++) {
      const slot = this.particlePool[i];
      if (!slot.active) {
        slot.colorHex = color;
        return slot;
      }
      if (!oldest || slot.life < oldest.life) {
        oldest = slot;
      }
    }
    // Recycle oldest near-expired particle instead of dropping high-priority bursts
    if (oldest) {
      oldest.colorHex = color;
      return oldest;
    }
    return null;
  }

  private spawnVfxEffect(
    kind: 'ring' | 'slash',
    wx: number,
    wy: number,
    elevation: number,
    color: number,
    startScale: number,
    endScale: number,
    duration: number,
    opacity = 0.85,
    spinSpeed = 0
  ): void {
    let slot: VfxEffect3D | null = null;
    let oldest: VfxEffect3D | null = null;
    for (let i = 0; i < this.vfxPool.length; i++) {
      const fx = this.vfxPool[i];
      if (!fx.active) {
        slot = fx;
        break;
      }
      if (!oldest || fx.life < oldest.life) {
        oldest = fx;
      }
    }
    if (!slot) {
      if (this.vfxPool.length < MAX_VFX_EFFECTS) {
        const mat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(kind === 'ring' ? this.vfxRingGeo : this.vfxSlashGeo, mat);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.visible = false;
        this.scene.add(mesh);
        slot = {
          mesh,
          mat,
          active: false,
          kind,
          startScale,
          endScale,
          baseOpacity: opacity,
          life: 0,
          maxLife: duration,
          spinSpeed
        };
        this.vfxPool.push(slot);
      } else {
        slot = oldest;
      }
    }
    if (!slot) return;

    slot.kind = kind;
    slot.mesh.geometry = kind === 'ring' ? this.vfxRingGeo : this.vfxSlashGeo;
    slot.mat.color.setHex(color);
    slot.mat.opacity = opacity;
    slot.baseOpacity = opacity;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.life = duration;
    slot.maxLife = duration;
    slot.spinSpeed = spinSpeed;
    slot.active = true;
    slot.mesh.position.set(wx - 9, elevation, wy - 16);
    slot.mesh.rotation.set(0, kind === 'slash' ? Math.random() * Math.PI * 2 : 0, 0);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
  }

  private updateVfxEffects(dt: number): void {
    for (let i = 0; i < this.vfxPool.length; i++) {
      const fx = this.vfxPool[i];
      if (!fx.active) continue;
      fx.life -= dt;
      if (fx.life <= 0) {
        fx.active = false;
        fx.mesh.visible = false;
        continue;
      }
      const t = 1 - fx.life / Math.max(0.01, fx.maxLife);
      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = fx.startScale + (fx.endScale - fx.startScale) * easeOut;
      fx.mesh.scale.setScalar(scale);
      if (fx.spinSpeed !== 0) {
        fx.mesh.rotation.y += fx.spinSpeed * dt;
      }
      fx.mat.opacity = fx.baseOpacity * (1 - t);
    }
  }

  private spawnBlastFlash(
    wx: number,
    wy: number,
    elevation: number,
    color: number,
    startScale: number,
    endScale: number,
    duration: number,
    opacity: number
  ): void {
    let slot: BlastFlash3D | null = null;
    let oldest: BlastFlash3D | null = null;
    for (let i = 0; i < this.blastFlashPool.length; i++) {
      const bf = this.blastFlashPool[i];
      if (!bf.active) {
        slot = bf;
        break;
      }
      if (!oldest || bf.life < oldest.life) {
        oldest = bf;
      }
    }
    slot = slot ?? oldest;
    if (!slot) return;
    slot.active = true;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = opacity;
    slot.life = duration;
    slot.maxLife = duration;
    slot.mat.color.setHex(color);
    slot.mat.opacity = opacity;
    slot.mesh.position.set(wx - 9, elevation, wy - 16);
    slot.mesh.scale.set(startScale, startScale * 0.72, startScale);
    slot.mesh.visible = true;
  }

  private updateBlastFlashes(dt: number): void {
    for (let i = 0; i < this.blastFlashPool.length; i++) {
      const bf = this.blastFlashPool[i];
      if (!bf.active) continue;
      bf.life -= dt;
      if (bf.life <= 0) {
        bf.active = false;
        bf.mesh.visible = false;
        continue;
      }
      const t = 1 - bf.life / Math.max(0.01, bf.maxLife);
      const easeOut = 1 - (1 - t) * (1 - t) * (1 - t);
      const s = bf.startScale + (bf.endScale - bf.startScale) * easeOut;
      bf.mesh.scale.set(s, s * 0.72, s);
      // Fast brilliant impact punch, crisp fade-out
      bf.mat.opacity = bf.baseOpacity * Math.pow(1 - t, 1.45);
    }
  }

  private spawnFlyingCrown(
    wx: number,
    wy: number,
    elevation: number,
    isKing: boolean,
    isEnemyTower: boolean
  ): void {
    let slot: FlyingCrown3D | null = null;
    let oldest: FlyingCrown3D | null = null;
    for (let i = 0; i < this.flyingCrownPool.length; i++) {
      const cr = this.flyingCrownPool[i];
      if (!cr.active) {
        slot = cr;
        break;
      }
      if (!oldest || cr.age > oldest.age) {
        oldest = cr;
      }
    }
    slot = slot ?? oldest;
    if (!slot) return;

    const sx = wx - 9;
    const sz = wy - 16;
    slot.active = true;
    slot.startX = sx;
    slot.startY = elevation;
    slot.startZ = sz;
    // Drift slightly toward arena center so the giant spinning crown stays prominently framed on all aspect ratios
    slot.driftX = -sx * 0.16;
    slot.driftZ = -sz * 0.22;
    slot.apexHeight = isKing ? 4.8 : 4.2;
    slot.baseScale = isKing ? 1.65 : 1.4;
    slot.age = 0;
    slot.maxAge = FLYING_CROWN_DURATION;
    slot.sparkTimer = 0.03;

    // Scoring team royal jewel color (sapphire blue when player takes enemy tower, crimson when enemy takes ours)
    slot.gemMat.color.setHex(isEnemyTower ? 0x269bff : 0xeb3858);
    slot.gemMat.emissive.setHex(isEnemyTower ? 0x1d4ed8 : 0xbe123c);
    slot.group.position.set(sx, elevation, sz);
    slot.group.rotation.set(0.32, 0, 0);
    slot.group.scale.setScalar(slot.baseScale * 0.4);
    slot.group.visible = true;
  }

  private updateFlyingCrowns(dt: number): void {
    const sign = this.mySide === 0 ? 1 : -1;
    for (let i = 0; i < this.flyingCrownPool.length; i++) {
      const cr = this.flyingCrownPool[i];
      if (!cr.active) continue;
      cr.age += dt;
      if (cr.age >= cr.maxAge) {
        cr.active = false;
        cr.group.visible = false;
        continue;
      }

      const u = cr.age / cr.maxAge;
      let lift = 0;
      let scaleMult = 1.0;

      if (u < 0.36) {
        // Explosive launch upward + pop-in overshoot
        const p = u / 0.36;
        const easeOut = 1 - Math.pow(1 - p, 3);
        lift = cr.apexHeight * easeOut;
        scaleMult = p < 0.5 ? 0.42 + (p / 0.5) * 1.02 : 1.44 - ((p - 0.5) / 0.5) * 0.22;
      } else if (u < 0.72) {
        // Proud heroic apex hang with gentle celebratory bob
        const p = (u - 0.36) / 0.36;
        lift = cr.apexHeight + Math.sin(p * Math.PI * 2) * 0.32;
        scaleMult = 1.22 + Math.sin(p * Math.PI) * 0.08;
      } else {
        // Swift celebratory soar-away & dissolve burst
        const p = (u - 0.72) / 0.28;
        const easeIn = p * p;
        lift = cr.apexHeight + easeIn * 2.4;
        scaleMult = Math.max(0.02, 1.22 * (1 - easeIn));
      }

      const driftFrac = Math.min(1, u * 1.35);
      cr.group.position.set(
        cr.startX + cr.driftX * driftFrac,
        cr.startY + lift,
        cr.startZ + cr.driftZ * driftFrac
      );
      cr.group.scale.setScalar(cr.baseScale * scaleMult);
      cr.group.rotation.y += dt * (u < 0.4 ? 10.5 : 5.4);
      cr.group.rotation.x = 0.34 * sign;
      cr.group.rotation.z = Math.sin(cr.age * 10.5) * 0.22 * (1 - u * 0.65);

      // Sparkling golden trail particles during ascent & apex
      cr.sparkTimer -= dt;
      if (cr.sparkTimer <= 0 && u < 0.85) {
        cr.sparkTimer = 0.065;
        this.tmpPos.copy(cr.group.position);
        this.spawnParticleBurst(
          this.tmpPos,
          2,
          Math.random() < 0.5 ? PALETTE.gold : PALETTE.warmLamp,
          0.22,
          1.8,
          0.42,
          3.2
        );
      }
    }
  }

  private spawnParticleBurst(
    origin: THREE.Vector3,
    count: number,
    color: number,
    size: number,
    speed: number,
    life: number,
    gravity = 9.5
  ): void {
    const scaledCount =
      this.graphicsSettings.particleDensity === 'reduced'
        ? Math.max(1, Math.ceil(count * 0.45))
        : count;
    for (let i = 0; i < scaledCount; i++) {
      const slot = this.acquireParticleSlot(color);
      if (!slot) break;
      slot.active = true;
      slot.baseSize = size;
      slot.x = origin.x;
      slot.y = origin.y;
      slot.z = origin.z;
      slot.rx = 0;
      slot.ry = 0;

      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.7);
      slot.vx = Math.cos(angle) * spd;
      slot.vy = 1.5 + Math.random() * speed * 0.7;
      slot.vz = Math.sin(angle) * spd;
      slot.gravity = gravity;
      slot.life = life;
      slot.maxLife = life;
      slot.vRot = (Math.random() - 0.5) * 10;
    }
  }

  private spawnDustRing(
    wx: number,
    wy: number,
    gy: number,
    count: number,
    radius: number,
    speed: number,
    size: number,
    life: number,
    colorA: number,
    colorB: number
  ): void {
    const scaledCount =
      this.graphicsSettings.particleDensity === 'reduced'
        ? Math.max(3, Math.ceil(count * 0.5))
        : count;
    const baseX = wx - 9;
    const baseZ = wy - 16;
    for (let i = 0; i < scaledCount; i++) {
      const slot = this.acquireParticleSlot(i % 2 === 0 ? colorA : colorB);
      if (!slot) break;
      const angle = (i / scaledCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const spd = speed * (0.72 + Math.random() * 0.45);
      slot.active = true;
      slot.baseSize = size * (0.8 + Math.random() * 0.4);
      slot.x = baseX + cos * radius;
      slot.y = gy + 0.14;
      slot.z = baseZ + sin * radius;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.vx = cos * spd;
      slot.vy = 0.45 + Math.random() * 0.85;
      slot.vz = sin * spd;
      slot.gravity = 5.2;
      slot.life = life * (0.82 + Math.random() * 0.32);
      slot.maxLife = slot.life;
      slot.vRot = (Math.random() - 0.5) * 7;
    }
  }

  private spawnSparkRing(
    wx: number,
    wy: number,
    gy: number,
    count: number,
    radius: number,
    speed: number,
    size: number,
    life: number,
    colorA: number,
    colorB: number
  ): void {
    const scaledCount =
      this.graphicsSettings.particleDensity === 'reduced'
        ? Math.max(6, Math.ceil(count * 0.5))
        : count;
    const baseX = wx - 9;
    const baseZ = wy - 16;
    for (let i = 0; i < scaledCount; i++) {
      const slot = this.acquireParticleSlot(i % 2 === 0 ? colorA : colorB);
      if (!slot) break;
      const angle = (i / scaledCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const spd = speed * (0.75 + Math.random() * 0.5);
      slot.active = true;
      slot.baseSize = size * (0.85 + Math.random() * 0.45);
      slot.x = baseX + cos * radius;
      slot.y = gy + 0.45 + Math.random() * 0.35;
      slot.z = baseZ + sin * radius;
      slot.rx = Math.random() * Math.PI;
      slot.ry = Math.random() * Math.PI;
      slot.vx = cos * spd;
      slot.vy = 2.6 + Math.random() * 2.8;
      slot.vz = sin * spd;
      slot.gravity = 6.5;
      slot.life = life * (0.8 + Math.random() * 0.35);
      slot.maxLife = slot.life;
      slot.vRot = (Math.random() - 0.5) * 12;
    }
  }

  private updateLocalTimers(dt: number): void {
    let cw = 0;
    for (let i = 0; i < this.localCallouts.length; i++) {
      const c = this.localCallouts[i];
      c.ttl -= dt;
      if (c.ttl > 0) {
        this.localCallouts[cw++] = c;
      }
    }
    this.localCallouts.length = cw;

    let dfw = 0;
    for (let i = 0; i < this.deployFloats.length; i++) {
      const f = this.deployFloats[i];
      f.age += dt;
      if (f.age < f.maxAge) {
        this.deployFloats[dfw++] = f;
      }
    }
    this.deployFloats.length = dfw;

    let tw = 0;
    for (let i = 0; i < this.recentlyCollapsedTowers.length; i++) {
      const r = this.recentlyCollapsedTowers[i];
      r.ttl -= dt;
      if (r.ttl > 0) {
        this.recentlyCollapsedTowers[tw++] = r;
      }
    }
    this.recentlyCollapsedTowers.length = tw;

    // Trigger delayed King-kill cascade explosions on surviving Princess Towers
    let pw = 0;
    for (let i = 0; i < this.pendingCascades.length; i++) {
      const c = this.pendingCascades[i];
      c.delay -= dt;
      if (c.delay <= 0) {
        const rig = this.towerRigs.get(c.towerId);
        if (rig && !rig.visualCollapsed) {
          rig.forceVisualCollapse();
          this.triggerTowerCollapsePresentation(c.x, c.y, false, c.isEnemyTower);
        }
      } else {
        this.pendingCascades[pw++] = c;
      }
    }
    this.pendingCascades.length = pw;
  }

  private processVfxParticles(snap: GameStateSnapshot): void {
    const active = this.activeVfxIds;
    active.clear();

    for (const v of snap.vfx) {
      active.add(v.id);
      if (this.seenVfxIds.has(v.id)) continue;
      this.seenVfxIds.add(v.id);
      const groundY = getTerrainHeight(v.x, v.y);
      worldToThreeInto(v.x, v.y, groundY + 0.55, this.tmpPos);

      if (v.kind === 'crown_explosion') {
        let handledByTowerCollapse = false;
        for (let i = 0; i < this.recentlyCollapsedTowers.length; i++) {
          const rec = this.recentlyCollapsedTowers[i];
          if (Math.hypot(rec.x - v.x, rec.y - v.y) < 2.5) {
            handledByTowerCollapse = true;
            break;
          }
        }
        if (handledByTowerCollapse) {
          // syncTowers already played the tiered Princess/King collapse shake, jolt & rubble burst
          this.spawnVfxEffect(
            'ring',
            v.x,
            v.y,
            groundY + 0.24,
            0xfef08a,
            0.45,
            (v.radius ?? 3.1) * 0.9,
            0.42,
            0.84
          );
        } else {
          this.triggerShake(5.25, 0.38);
          this.triggerImpactJolt(0.45);
          this.spawnParticleBurst(this.tmpPos, 20, PALETTE.gold, 0.34, 5.8, 0.92);
          this.spawnParticleBurst(this.tmpPos, 14, PALETTE.stoneWall, 0.35, 4.6, 0.85);
          this.spawnVfxEffect(
            'ring',
            v.x,
            v.y,
            groundY + 0.09,
            PALETTE.gold,
            0.6,
            v.radius ?? 3.1,
            0.58,
            0.92
          );
        }
      } else if (v.kind === 'emp_blast') {
        const radius = v.radius ?? 3.2;
        const empColor = parseHexColor(v.color, PALETTE.purpleEmp);
        this.triggerShake(4, 0.22);
        this.spawnParticleBurst(this.tmpPos, 14, PALETTE.cyanGlow, 0.24, 5.2, 0.55, 2.0);
        this.spawnBlastFlash(v.x, v.y, groundY + 0.65, 0xa5f3fc, 0.45, radius * 0.72, 0.24, 0.72);
        // Dramatic dual expanding 3D EMP shockwave rings + 6 jagged 3D lightning arcs
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.12, empColor, 0.45, radius, 0.48, 0.92);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.16, PALETTE.cyanGlow, 0.25, radius * 0.88, 0.36, 0.85);
        const cx3 = v.x - 9;
        const cz3 = v.y - 16;
        for (let b = 0; b < 6; b++) {
          const ang = (b / 6) * Math.PI * 2 + Math.random() * 0.45;
          const dist = radius * (0.72 + Math.random() * 0.28);
          this.spawnLightningArc(
            cx3,
            groundY + 1.1,
            cz3,
            cx3 + Math.cos(ang) * dist,
            groundY + 0.25 + Math.random() * 0.55,
            cz3 + Math.sin(ang) * dist,
            b % 2 === 0 ? 0xa5f3fc : 0xe879f9,
            0.28
          );
        }
      } else if (v.kind === 'spike_pop') {
        this.triggerShake(2.5, 0.14);
        this.spawnParticleBurst(this.tmpPos, 10, PALETTE.chrome, 0.18, 3.8, 0.45);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.08, PALETTE.cyanGlow, 0.35, v.radius ?? 1.9, 0.34, 0.78);
      } else if (v.kind === 'summon_burst') {
        const summonColor = parseHexColor(v.color, 0x34d399);
        this.spawnParticleBurst(this.tmpPos, 12, summonColor, 0.22, 3.4, 0.6, 1.5);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.08, summonColor, 0.3, v.radius ?? 1.5, 0.44, 0.8);
      } else if (v.kind === 'deploy_ring') {
        const deployColor = parseHexColor(v.color, 0x5ac8fa);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.07, deployColor, 0.25, v.radius ?? 1.05, 0.42, 0.82);
      } else if (v.kind === 'reveal_ping') {
        const pingColor = parseHexColor(v.color, 0x38bdf8);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.1, pingColor, 0.25, v.radius ?? 1.7, 0.55, 0.9);
        this.spawnParticleBurst(this.tmpPos, 6, pingColor, 0.16, 2.8, 0.4, 1.5);
      } else if (v.kind === 'bite_slash') {
        const slashColor = parseHexColor(v.color, 0xf59e0b);
        this.spawnVfxEffect('slash', v.x, v.y, groundY + 0.68, slashColor, 0.45, (v.radius ?? 0.55) * 1.9, 0.22, 0.92, 10);
        this.spawnParticleBurst(this.tmpPos, 5, slashColor, 0.13, 2.6, 0.28, 6.0);
      }
    }

    // Sliding prune: evict only expired VFX IDs so active events never replay or double-shake
    for (const id of this.seenVfxIds) {
      if (!active.has(id)) {
        this.seenVfxIds.delete(id);
      }
    }
  }

  private updateParticles(dt: number): void {
    const cap = this.maxActiveParticles;
    const dummy = this.tmpDummy;
    const col = this.tmpColor;
    let writeIdx = 0;

    for (let i = 0; i < cap; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.08, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.rx += p.vRot * dt;
      p.ry += p.vRot * dt;
      const s = p.baseSize * Math.max(0.05, p.life / p.maxLife);

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      this.particleInstanced.setMatrixAt(writeIdx, dummy.matrix);
      col.setHex(p.colorHex);
      this.particleInstanced.setColorAt(writeIdx, col);
      writeIdx++;
    }

    this.particleInstanced.count = writeIdx;
    if (writeIdx > 0) {
      this.particleInstanced.instanceMatrix.needsUpdate = true;
      if (this.particleInstanced.instanceColor) {
        this.particleInstanced.instanceColor.needsUpdate = true;
      }
    }
  }

  private spawnElixirPuffs(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number
  ): void {
    for (let k = 0; k < count; k++) {
      let slot: ElixirPuff3D | null = null;
      let oldest: ElixirPuff3D | null = null;
      for (let i = 0; i < MAX_PUFFS; i++) {
        const p = this.puffPool[i];
        if (!p.active) {
          slot = p;
          break;
        }
        if (!oldest || p.age / p.maxAge > oldest.age / oldest.maxAge) oldest = p;
      }
      const target = slot ?? oldest;
      if (!target) return;
      const ang = (k / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 0.65 + Math.random() * 0.85;
      target.active = true;
      target.x = x + Math.cos(ang) * 0.24;
      target.y = y + 0.25 + Math.random() * 0.3;
      target.z = z + Math.sin(ang) * 0.24;
      target.vx = Math.cos(ang) * spd;
      target.vy = 1.6 + Math.random() * 1.1;
      target.vz = Math.sin(ang) * spd;
      target.age = 0;
      target.maxAge = 0.48 + Math.random() * 0.2;
      target.baseRadius = 0.48 + Math.random() * 0.28;
      target.colorHex = k % 2 === 0 ? colorHex : 0xffa6ff;
    }
  }

  private updateElixirPuffs(dt: number): void {
    const dummy = this.tmpDummy;
    const col = this.tmpColor;
    let writeIdx = 0;
    for (let i = 0; i < MAX_PUFFS; i++) {
      const p = this.puffPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }
      const prog = p.age / p.maxAge;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy *= 0.94;
      // Cartoon Elixir pop: swell quickly to 1.45x then pinch smoothly to zero
      const scaleCurve =
        prog < 0.35
          ? 0.55 + (prog / 0.35) * 0.9
          : 1.45 * Math.max(0.04, 1 - (prog - 0.35) / 0.65);
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(p.baseRadius * scaleCurve);
      dummy.updateMatrix();
      this.puffInstanced.setMatrixAt(writeIdx, dummy.matrix);
      col.setHex(p.colorHex);
      this.puffInstanced.setColorAt(writeIdx, col);
      writeIdx++;
    }
    this.puffInstanced.count = writeIdx;
    if (writeIdx > 0) {
      this.puffInstanced.instanceMatrix.needsUpdate = true;
      if (this.puffInstanced.instanceColor) {
        this.puffInstanced.instanceColor.needsUpdate = true;
      }
    }
  }

  private spawnLightningArc(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    colorHex: number,
    duration = 0.25
  ): void {
    let slot: LightningArc3D | null = null;
    let oldest: LightningArc3D | null = null;
    for (let i = 0; i < MAX_LIGHTNING_ARCS; i++) {
      const lt = this.lightningPool[i];
      if (!lt.active) {
        slot = lt;
        break;
      }
      if (!oldest || lt.age > oldest.age) oldest = lt;
    }
    const target = slot ?? oldest;
    if (!target) return;
    target.active = true;
    target.age = 0;
    target.maxAge = duration;
    target.mat.color.setHex(colorHex);
    target.mat.opacity = 0.96;
    target.line.visible = true;

    const attr = target.geo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < 7; k++) {
      const f = k / 6;
      const env = k === 0 || k === 6 ? 0 : Math.sin(f * Math.PI);
      attr.setXYZ(
        k,
        x0 + (x1 - x0) * f + (Math.random() - 0.5) * 0.72 * env,
        y0 + (y1 - y0) * f + (Math.random() - 0.5) * 0.64 * env,
        z0 + (z1 - z0) * f + (Math.random() - 0.5) * 0.72 * env
      );
    }
    attr.needsUpdate = true;
  }

  private updateLightningArcs(dt: number): void {
    for (let i = 0; i < MAX_LIGHTNING_ARCS; i++) {
      const lt = this.lightningPool[i];
      if (!lt.active) continue;
      lt.age += dt;
      if (lt.age >= lt.maxAge) {
        lt.active = false;
        lt.line.visible = false;
        continue;
      }
      lt.mat.opacity = Math.max(0, 1 - lt.age / lt.maxAge);
    }
  }

  private updateDeployMask(
    snap: GameStateSnapshot,
    selectedCard: CardId | null,
    timeSec: number
  ): void {
    if (!selectedCard) {
      this.maskGroup.visible = false;
      this.deployGridGroup.visible = false;
      return;
    }
    const card = CARD_DEFS[selectedCard];
    if (!card) {
      this.maskGroup.visible = false;
      this.deployGridGroup.visible = false;
      return;
    }

    const zFlip = snap.mySide === 0 ? 1 : -1;
    this.deployGridGroup.visible = true;

    if (card.kind === 'spell') {
      this.maskGroup.visible = false;
      this.gridFullArena.visible = true;
      this.gridOwnHalf.visible = false;
      this.gridLeftPocket.visible = false;
      this.gridRightPocket.visible = false;
      return;
    }

    this.maskGroup.visible = true;
    this.maskGroup.scale.z = zFlip;
    const enemySide: Side = snap.mySide === 0 ? 1 : 0;
    let leftDown = false;
    let rightDown = false;
    for (const t of snap.towers) {
      if (t.owner !== enemySide || !t.destroyed || t.role === 'king') continue;
      if (t.x < ARENA_WIDTH / 2) leftDown = true;
      else if (t.x > ARENA_WIDTH / 2) rightDown = true;
    }

    // Activate the exact Clash Royale crimson forbidden-zone cutout polygon (0..3)
    const variantIdx = (leftDown ? 1 : 0) | (rightDown ? 2 : 0);
    for (let i = 0; i < this.crimsonMaskVariants.length; i++) {
      const active = i === variantIdx;
      this.crimsonMaskVariants[i].fill.visible = active;
      this.crimsonMaskVariants[i].border.visible = active;
    }
    // Crisp Clash Royale breathing crimson membrane + luminous #FF3B4E perimeter frame
    this.crimsonFillMat.opacity = 0.275 + Math.sin(timeSec * 4.5) * 0.025;
    this.crimsonBorderMat.opacity = 0.91 + Math.sin(timeSec * 6.0) * 0.07;

    // 1x1 chessboard snap grid exclusively over legal deployable tiles (including unlocked pockets)
    this.gridFullArena.visible = false;
    this.gridOwnHalf.visible = true;
    this.gridOwnHalf.scale.z = zFlip;
    this.gridLeftPocket.visible = leftDown;
    this.gridLeftPocket.scale.z = zFlip;
    this.gridRightPocket.visible = rightDown;
    this.gridRightPocket.scale.z = zFlip;
  }

  private updateDeployPreview3D(
    snap: GameStateSnapshot,
    preview: DeployPreview | null,
    timeSec: number
  ): void {
    this.spellLockTargets.length = 0;
    if (!preview) {
      this.previewGroup.visible = false;
      this.previewHoloHolder.visible = false;
      this.previewSpellDomeMesh.visible = false;
      this.previewSpellInnerRing.visible = false;
      this.spellTargetRingInstanced.count = 0;
      return;
    }
    const card = CARD_DEFS[preview.cardId];
    if (!card) {
      this.previewGroup.visible = false;
      this.previewHoloHolder.visible = false;
      this.previewSpellDomeMesh.visible = false;
      this.previewSpellInnerRing.visible = false;
      this.spellTargetRingInstanced.count = 0;
      return;
    }

    const check = isValidDeployPosition(
      snap.mySide,
      preview.worldX,
      preview.worldY,
      card,
      snap.towers
    );

    this.previewGroup.visible = true;
    const groundY = getTerrainHeight(preview.worldX, preview.worldY);
    const pos = worldToThreeInto(preview.worldX, preview.worldY, groundY, this.tmpPos);
    const tileX = Math.floor(preview.worldX) + 0.5 - 9;
    const tileZ = Math.floor(preview.worldY) + 0.5 - 16;

    this.previewTile.position.set(tileX, groundY + 0.045, tileZ);
    (this.previewTile.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0x5ac8fa : 0xff453a
    );

    const unitRadiusOrRange = card.unit
      ? card.unit.range > 0
        ? card.unit.range
        : card.unit.radius + 0.35
      : undefined;
    const r = card.spell?.radius ?? card.trap?.triggerRadius ?? unitRadiusOrRange ?? 1.2;
    this.previewRing.position.set(pos.x, groundY + 0.055, pos.z);
    this.previewRing.scale.set(r, r, 1);
    (this.previewRing.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0x5ac8fa : 0xff453a
    );

    this.previewSolidDot.position.set(pos.x, groundY + 0.07, pos.z);
    (this.previewSolidDot.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0xffffff : 0xff453a
    );

    if (card.spell) {
      this.previewHoloHolder.visible = false;
      this.previewPinMesh.visible = false;
      const pulse = 1 + Math.sin(timeSec * 5.2) * 0.03;
      this.previewSpellDomeMesh.visible = true;
      this.previewSpellDomeMesh.position.set(pos.x, groundY + 0.06, pos.z);
      this.previewSpellDomeMesh.scale.set(r * pulse, r * 0.72 * pulse, r * pulse);
      this.previewSpellDomeMat.color.setHex(check.ok ? 0x67e8f9 : 0xff453a);
      this.previewSpellDomeMat.opacity = check.ok ? 0.22 : 0.28;

      this.previewSpellInnerRing.visible = true;
      this.previewSpellInnerRing.position.set(pos.x, groundY + 0.08, pos.z);
      this.previewSpellInnerRing.scale.setScalar(r * (0.9 + Math.sin(timeSec * 6.5) * 0.08));
    } else {
      this.previewSpellDomeMesh.visible = false;
      this.previewSpellInnerRing.visible = false;
      const modelKey = card.unit?.kind ?? card.id;
      if (this.previewHoloCardId !== preview.cardId) {
        if (this.previewHoloRig) {
          this.previewHoloHolder.remove(this.previewHoloRig.root);
          disposeLoadedJointRig(this.previewHoloRig);
          this.previewHoloRig = null;
        }
        const tpl = getCachedModelSync(modelKey);
        if (tpl) {
          this.previewHoloCardId = preview.cardId;
          const rig = instantiateCustomModel(tpl, modelKey, true);
          for (const mesh of rig.meshes) {
            mesh.castShadow = false;
            mesh.receiveShadow = false;
          }
          this.previewHoloHolder.add(rig.root);
          this.previewHoloRig = rig;
        } else {
          this.previewHoloCardId = null;
          void tryLoadCustomModel(modelKey);
        }
      }

      if (this.previewHoloRig) {
        const holoMat = check.ok ? this.previewHoloValidMat : this.previewHoloInvalidMat;
        for (const mesh of this.previewHoloRig.meshes) {
          mesh.material = holoMat;
        }
        const hoverElev = card.unit?.layer === 'air' ? 2.15 : 0.18;
        this.previewHoloHolder.visible = true;
        this.previewHoloHolder.scale.setScalar(1.14);
        this.previewHoloHolder.position.set(
          pos.x,
          groundY + hoverElev + Math.sin(timeSec * 4.5) * 0.08,
          pos.z
        );
        this.previewHoloHolder.rotation.y =
          (snap.mySide === 0 ? Math.PI : 0) + Math.sin(timeSec * 2.2) * 0.14;
        this.previewPinMesh.visible = false;
      } else {
        this.previewHoloHolder.visible = false;
        this.previewPinMesh.visible = true;
        this.previewPinMesh.position.set(pos.x, groundY + 0.4 + Math.sin(timeSec * 8) * 0.1, pos.z);
        this.previewPinMesh.rotation.y = timeSec * 3.5;
        this.previewPinMat.color.setHex(check.ok ? 0xffffff : 0xff453a);
        this.previewPinMat.emissive.setHex(check.ok ? 0x5ac8fa : 0xff453a);
      }
    }

    // Spell target lock-on highlights matching exact server blast radius formulas
    let lockCount = 0;
    if (card.spell && check.ok) {
      const spellRad = card.spell.radius;
      const enemySide: Side = snap.mySide === 0 ? 1 : 0;
      const pulse = 1.18 + Math.sin(timeSec * 14) * 0.1;
      const dummy = this.tmpDummy;

      for (const u of snap.units) {
        if (u.owner !== enemySide || u.hp <= 0) continue;
        const rig = this.unitRigs.get(u.id);
        const ux = rig ? rig.visX : u.x;
        const uy = rig ? rig.visY : u.y;
        if (Math.hypot(u.x - preview.worldX, u.y - preview.worldY) <= spellRad + u.radius * 0.4) {
          const gy = getTerrainHeight(ux, uy);
          if (lockCount < MAX_SPELL_TARGETS) {
            const ringScale = Math.max(0.55, u.radius * 1.15) * pulse;
            dummy.position.set(ux - 9, gy + 0.075, uy - 16);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(ringScale, 1, ringScale);
            dummy.updateMatrix();
            this.spellTargetRingInstanced.setMatrixAt(lockCount++, dummy.matrix);
          }
          this.spellLockTargets.push({
            wx: ux,
            wy: uy,
            elev: gy + (u.layer === 'air' ? 2.2 : 1.05),
            isTower: false
          });
        }
      }

      for (const t of snap.towers) {
        if (t.owner !== enemySide || t.destroyed) continue;
        if (Math.hypot(t.x - preview.worldX, t.y - preview.worldY) <= spellRad + t.radius) {
          if (lockCount < MAX_SPELL_TARGETS) {
            const ringScale = t.radius * 1.18 * pulse;
            dummy.position.set(t.x - 9, 0.12, t.y - 16);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(ringScale, 1, ringScale);
            dummy.updateMatrix();
            this.spellTargetRingInstanced.setMatrixAt(lockCount++, dummy.matrix);
          }
          this.spellLockTargets.push({
            wx: t.x,
            wy: t.y,
            elev: (t.role === 'king' ? 2.8 : 2.6) * TOWER_VISUAL_SCALE,
            isTower: true
          });
        }
      }

      if (card.spell.destroysHiddenTraps) {
        for (const tr of snap.traps) {
          if (tr.owner !== enemySide) continue;
          if (Math.hypot(tr.x - preview.worldX, tr.y - preview.worldY) <= spellRad + 0.5) {
            const gy = getTerrainHeight(tr.x, tr.y);
            if (lockCount < MAX_SPELL_TARGETS) {
              const ringScale = 0.9 * pulse;
              dummy.position.set(tr.x - 9, gy + 0.075, tr.y - 16);
              dummy.rotation.set(0, 0, 0);
              dummy.scale.set(ringScale, 1, ringScale);
              dummy.updateMatrix();
              this.spellTargetRingInstanced.setMatrixAt(lockCount++, dummy.matrix);
            }
            this.spellLockTargets.push({ wx: tr.x, wy: tr.y, elev: gy + 0.4, isTower: false });
          }
        }
      }
    }

    this.spellTargetRingInstanced.count = lockCount;
    if (lockCount > 0) {
      this.spellTargetRingInstanced.instanceMatrix.needsUpdate = true;
    }
  }

  private drawGlassPill(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    opts?: {
      textColor?: string;
      bg?: string;
      border?: string;
      fontSize?: number;
      padX?: number;
      height?: number;
      dotColor?: string;
    }
  ): void {
    const fontSize = opts?.fontSize ?? 10;
    const padX = opts?.padX ?? 7;
    const height = opts?.height ?? 16;
    const dotSize = opts?.dotColor ? 4.5 : 0;
    const dotGap = opts?.dotColor ? 4.5 : 0;

    ctx.save();
    ctx.font = `600 ${fontSize}px ${HUD_FONT}`;
    const textWidth = ctx.measureText(text).width;
    const totalWidth = textWidth + padX * 2 + dotSize + dotGap;
    const x = cx - totalWidth / 2;
    const y = cy - height / 2;

    ctx.fillStyle = opts?.bg ?? 'rgba(14, 15, 20, 0.62)';
    ctx.beginPath();
    ctx.roundRect(x, y, totalWidth, height, 999);
    ctx.fill();

    ctx.strokeStyle = opts?.border ?? 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    if (opts?.dotColor) {
      ctx.fillStyle = opts.dotColor;
      ctx.beginPath();
      ctx.arc(x + padX + dotSize / 2, cy, dotSize / 2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = opts?.textColor ?? '#f5f5f7';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX + dotSize + dotGap, cy + 0.5);
    ctx.restore();
  }

  private drawHudOverlay(
    snap: GameStateSnapshot | null,
    preview: DeployPreview | null,
    timeSec: number
  ): void {
    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, this.width, this.height);
    if (!snap || this.lobbyShowcase) return;

    for (const tower of snap.towers) {
      const rig = this.towerRigs.get(tower.id);
      if (tower.destroyed || rig?.visualCollapsed) continue;

      const isMine = tower.owner === snap.mySide;
      if (
        !this.projectToHud(
          tower.x,
          tower.y,
          (tower.role === 'king' ? 3.62 : 3.55) * TOWER_VISUAL_SCALE + 0.14
        )
      ) {
        continue;
      }
      const sx = this.tmpHudPt.sx;
      const sy = this.tmpHudPt.sy;
      const isKing = tower.role === 'king';

      this.drawHpBar(
        ctx,
        sx,
        sy - 1,
        isKing ? 58 : 50,
        isKing ? 7 : 6.5,
        tower.hp,
        rig ? rig.drainHp : tower.hp,
        tower.maxHp,
        isMine,
        true,
        isKing
      );

      if (isKing && !tower.awake) {
        const zY = sy - 10 + Math.sin(timeSec * 3) * 2.5;
        this.drawFramelessTag(ctx, sx + 34, zY, 'Zzz', '#bfdbfe', '#071326', 10);
      }
    }

    for (const u of snap.units) {
      const rig = this.unitRigs.get(u.id);
      const wx = rig ? rig.visX : u.x;
      const wy = rig ? rig.visY : u.y;
      const baseElev = u.layer === 'air' ? 0 : getTerrainHeight(wx, wy);
      const elev =
        baseElev +
        (u.kind === 'club_drone'
          ? 2.85
          : u.kind === 'disco_zombie'
            ? 2.3
            : u.kind === 'campus_tesla'
              ? 2.4
              : u.kind === 'buyi_kennel'
                ? 1.92
                : u.kind === 'pe_juggernaut'
                  ? 1.95
                  : u.kind === 'wild_dog' ||
                      u.kind === 'weak_wild_dog' ||
                      u.kind === 'buyi_wild_dog'
                    ? 1.35
                    : 1.8);
      if (!this.projectToHud(wx, wy, elev)) continue;
      const sx = this.tmpHudPt.sx;
      const sy = this.tmpHudPt.sy;
      const isMine = u.owner === snap.mySide;
      const isBuilding =
        u.kind === 'campus_tesla' || u.kind === 'buyi_kennel';
      const showUnitHp = u.hp < u.maxHp || u.deployTimer > 0 || isBuilding;

      if (showUnitHp) {
        this.drawHpBar(
          ctx,
          sx,
          sy,
          28,
          4,
          u.hp,
          rig ? rig.drainHp : u.hp,
          u.maxHp,
          isMine,
          false
        );
      }

      // CR-style circular 1s deploy countdown clock above activating units/buildings
      if (u.deployTimer > 0 && u.maxDeployTime > 0) {
        const progress = 1 - Math.max(0, Math.min(1, u.deployTimer / u.maxDeployTime));
        this.drawDeployClock(ctx, sx, sy - 13, progress, isMine);
      }

      if (u.slowTimer > 0) {
        this.drawFramelessTag(ctx, sx, sy + 12, '减速', '#a5f3fc', '#082f49', 9.5);
      }
    }

    for (const tr of snap.traps) {
      if (!this.projectToHud(tr.x, tr.y, getTerrainHeight(tr.x, tr.y) + 0.2)) continue;
      const sx = this.tmpHudPt.sx;
      const sy = this.tmpHudPt.sy;
      if (tr.armTimer > 0) {
        const armProgress = 1 - Math.max(0, Math.min(1, tr.armTimer / 0.6));
        this.drawDeployClock(ctx, sx, sy - 10, armProgress, tr.owner === snap.mySide);
      }
      const label = tr.revealed ? '已显形地刺' : `隐形地刺 · ${tr.charges}`;
      this.drawFramelessTag(
        ctx,
        sx,
        sy + 13,
        label,
        tr.revealed ? '#fda4af' : '#bae6fd',
        '#09101d',
        9.5
      );
    }

    // Draw crisp HUD lock-on chevrons over enemy units/towers inside spell blast preview
    if (this.spellLockTargets.length > 0) {
      const pulseR = 11 + Math.sin(timeSec * 14) * 1.8;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 69, 58, 0.95)';
      ctx.fillStyle = 'rgba(255, 59, 48, 0.22)';
      ctx.lineWidth = 1.75;
      for (let i = 0; i < this.spellLockTargets.length; i++) {
        const tgt = this.spellLockTargets[i];
        if (!this.projectToHud(tgt.wx, tgt.wy, tgt.elev)) continue;
        const r = tgt.isTower ? pulseR * 1.35 : pulseR;
        ctx.beginPath();
        ctx.arc(this.tmpHudPt.sx, this.tmpHudPt.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (preview) {
      const card = CARD_DEFS[preview.cardId];
      if (card) {
        const check = isValidDeployPosition(
          snap.mySide,
          preview.worldX,
          preview.worldY,
          card,
          snap.towers
        );
        if (
          this.projectToHud(
            preview.worldX,
            preview.worldY,
            getTerrainHeight(preview.worldX, preview.worldY) + 0.12
          )
        ) {
          const sx = this.tmpHudPt.sx;
          const sy = this.tmpHudPt.sy;
          const pinCol = check.ok ? '#5ac8fa' : '#ff453a';

          ctx.save();
          ctx.fillStyle = pinCol;
          ctx.strokeStyle = 'rgba(12, 13, 18, 0.85)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(sx - 1.3, sy - 1.3, 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          const lockSuffix =
            card.spell && check.ok && this.spellLockTargets.length > 0
              ? ` · 命中 ${this.spellLockTargets.length}`
              : '';
          const msg = check.ok ? `${card.name}${lockSuffix}` : '不可部署';
          this.drawFramelessTag(
            ctx,
            sx,
            card.spell ? sy - 20 : sy - 38,
            msg,
            check.ok ? '#f8fafc' : '#fecaca',
            check.ok ? '#0a1224' : '#450a0a',
            11
          );
        }
      }
    }

    for (const v of snap.vfx) {
      if (v.kind === 'callout' && v.text) {
        this.drawCallout(ctx, v);
      }
    }
    for (let i = 0; i < this.localCallouts.length; i++) {
      this.drawCallout(ctx, this.localCallouts[i]);
    }
    for (let i = 0; i < this.deployFloats.length; i++) {
      this.drawDeployFloat(ctx, this.deployFloats[i]);
    }
  }

  /**
   * Clash Royale floating deploy callout: bold black-outlined white card name + glowing magenta
   * elixir teardrop "-N" floating smoothly upward 28px and fading out over 0.95s (zero black box).
   */
  private drawDeployFloat(ctx: CanvasRenderingContext2D, f: DeployFloatCallout): void {
    if (!this.projectToHud(f.x, f.y, f.elevation)) return;
    const progress = Math.max(0, Math.min(1, f.age / Math.max(0.05, f.maxAge)));
    const popScale =
      progress < 0.14
        ? 0.58 + (progress / 0.14) * 0.56
        : progress < 0.26
          ? 1.14 - ((progress - 0.14) / 0.12) * 0.14
          : 1.0;
    const riseY = Math.pow(progress, 0.72) * 28;
    const alpha = progress < 0.62 ? 1.0 : Math.max(0, 1 - (progress - 0.62) / 0.38);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(this.tmpHudPt.sx, this.tmpHudPt.sy - riseY);
    ctx.scale(popScale, popScale);

    // 1. Frameless Supercell bold black-outlined white Card Name (e.g. "野狗")
    ctx.font = `800 13px ${HUD_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // Subtle crisp vertical drop shadow + heavy dark outline
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = 'rgba(10, 12, 18, 0.96)';
    ctx.strokeText(f.name, 0, -9.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(f.name, 0, -9.5);

    // 2. Radiant magenta elixir teardrop icon + bold "-N" right beneath card name
    ctx.save();
    ctx.translate(0, 9.5);

    // Soft magenta glow halo behind droplet
    ctx.fillStyle = 'rgba(236, 58, 232, 0.32)';
    ctx.beginPath();
    ctx.arc(0, 0.5, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // Classic Clash Royale teardrop silhouette
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.bezierCurveTo(3.4, -5.2, 7.6, -1.6, 7.6, 2.6);
    ctx.arc(0, 2.6, 7.6, 0, Math.PI, false);
    ctx.bezierCurveTo(-7.6, -1.6, -3.4, -5.2, 0, -10.5);
    ctx.closePath();

    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(14, 10, 22, 0.96)';
    ctx.stroke();

    ctx.fillStyle = this.elixirDropGrad;
    ctx.fill();

    // Crisp specular shine highlight on upper-left cheek of droplet
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.beginPath();
    ctx.ellipse(-2.6, -1.4, 1.45, 2.45, -0.35, 0, Math.PI * 2);
    ctx.fill();

    // Bold outlined "-N" elixir deduction text centered across the glowing droplet
    const costText = `-${f.cost}`;
    ctx.font = `800 11.5px ${HUD_FONT}`;
    ctx.lineWidth = 2.9;
    ctx.strokeStyle = 'rgba(10, 12, 18, 0.96)';
    ctx.strokeText(costText, 0, 2.2);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(costText, 0, 2.2);

    ctx.restore();
    ctx.restore();
  }

  private drawDeployClock(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    progress: number,
    isMine: boolean
  ): void {
    const r = 9.5;
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + progress * Math.PI * 2;

    ctx.save();
    // Soft glowing team-colored outer aura (cr_ref_action.png / cr_ref_battle_hud.png)
    ctx.fillStyle = isMine ? 'rgba(38, 155, 255, 0.30)' : 'rgba(235, 56, 88, 0.30)';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Miniature golden stopwatch crown/button nub at 12 o'clock
    ctx.fillStyle = 'rgba(10, 12, 18, 0.94)';
    ctx.beginPath();
    ctx.roundRect(cx - 2.8, cy - r - 4.0, 5.6, 3.4, 1.4);
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.roundRect(cx - 1.8, cy - r - 3.2, 3.6, 2.0, 0.9);
    ctx.fill();

    // Crisp dark outer rim
    ctx.fillStyle = 'rgba(10, 12, 18, 0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Recessed clock face
    ctx.fillStyle = 'rgba(20, 26, 40, 0.92)';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.8, 0, Math.PI * 2);
    ctx.fill();

    // High-contrast Clash Royale sweeping team sector
    ctx.fillStyle = isMine ? '#269bff' : '#eb3858';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r - 1.2, startAngle, endAngle, false);
    ctx.closePath();
    ctx.fill();

    // Bright inner specular edge along the active sector
    ctx.strokeStyle = isMine ? 'rgba(186, 230, 253, 0.85)' : 'rgba(254, 205, 211, 0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1.8, startAngle, endAngle, false);
    ctx.stroke();

    // Metallic golden circular bezel ring
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(254, 240, 138, 0.92)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 0.25, -Math.PI * 0.85, -Math.PI * 0.15, false);
    ctx.stroke();

    // Sweeping crisp white clock hand + glowing center pin
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(endAngle) * (r - 2.4), cy + Math.sin(endAngle) * (r - 2.4));
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 1.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawFramelessTag(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    textColor: string,
    strokeColor = '#071124',
    fontSize = 10.5
  ): void {
    ctx.save();
    ctx.font = `900 ${fontSize}px ${HUD_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.6, fontSize * 0.28);
    ctx.strokeStyle = strokeColor;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1.4;
    ctx.strokeText(text, cx, cy);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = textColor;
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }

  private drawCallout(
    ctx: CanvasRenderingContext2D,
    v: { x: number; y: number; text?: string; color?: string; ttl: number; maxTtl: number }
  ): void {
    if (!this.projectToHud(v.x, v.y, 1.9)) return;
    const progress = 1 - Math.max(0, v.ttl / Math.max(0.05, v.maxTtl));
    const popScale =
      progress < 0.16
        ? 0.6 + (progress / 0.16) * 0.65
        : progress < 0.3
          ? 1.25 - ((progress - 0.16) / 0.14) * 0.25
          : 1.0;

    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, progress - 0.55) / 0.45);
    ctx.translate(this.tmpHudPt.sx, this.tmpHudPt.sy - progress * 26);
    ctx.scale(popScale, popScale);

    ctx.font = `900 12px ${HUD_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = '#090d1a';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1.5;
    ctx.strokeText(v.text!, 0, 0.5);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = v.color ?? '#ffffff';
    ctx.fillText(v.text!, 0, 0.5);
    ctx.restore();
  }

  /**
   * Compact golden-rimmed team crown crest anchored to the left edge of Clash Royale tower HP bars.
   */
  private drawTowerCrownBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    isMine: boolean,
    isKing: boolean
  ): void {
    const w = isKing ? 14 : 12.5;
    const h = isKing ? 11.5 : 10.5;
    const hw = w / 2;
    const hh = h / 2;

    ctx.save();
    ctx.translate(cx, cy);

    // Build iconic 3-peak royal crown silhouette path
    ctx.beginPath();
    ctx.moveTo(-hw + 1.2, hh);
    ctx.lineTo(-hw, -hh * 0.45);
    ctx.lineTo(-hw * 0.36, hh * 0.08);
    ctx.lineTo(0, -hh);
    ctx.lineTo(hw * 0.36, hh * 0.08);
    ctx.lineTo(hw, -hh * 0.45);
    ctx.lineTo(hw - 1.2, hh);
    ctx.closePath();

    // Bold dark outline for instant legibility over bright tiles
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(10, 12, 18, 0.96)';
    ctx.stroke();

    // Rich metallic gold fill
    ctx.fillStyle = '#facc15';
    ctx.fill();

    // Top bright golden highlight rim
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // Vibrant team-colored royal gem band across crown base
    ctx.fillStyle = isMine ? '#269bff' : '#eb3858';
    ctx.fillRect(-hw + 1.8, hh - 3.2, w - 3.6, 2.3);

    // Center micro jewel dot
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-0.9, hh - 2.9, 1.8, 1.5);
    ctx.restore();
  }

  private drawHpBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    width: number,
    height: number,
    hp: number,
    trailHp: number,
    maxHp: number,
    isMine: boolean,
    showNumber: boolean,
    isKing = false
  ): void {
    const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    const trailRatio = Math.max(ratio, Math.min(1, trailHp / Math.max(1, maxHp)));
    // Slight rightward offset on towers so bar + left crown badge center harmoniously above rooftop
    const x = cx - width / 2 + (showNumber ? 3 : 1);
    const r = showNumber ? 2.5 : 1.5;

    ctx.save();
    ctx.translate(x, y);

    // Crisp dark outer frame
    ctx.fillStyle = 'rgba(10, 12, 18, 0.94)';
    ctx.beginPath();
    ctx.roundRect(-1.5, -1.5, width + 3, height + 3, r + 1);
    ctx.fill();

    // Deep recessed empty bar trough
    ctx.fillStyle = 'rgba(18, 22, 32, 0.96)';
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, r);
    ctx.fill();

    // Razor-sharp pure white 120ms damage drain chunk (drainHp)
    if (trailRatio > ratio) {
      const drainW = Math.max(2, width * trailRatio);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(0, 0, drainW, height, r);
      ctx.fill();
    }

    // Vibrant Clash Royale sky-blue / rose-crimson fill + crisp glossy top highlight
    if (ratio > 0) {
      const fillW = Math.max(2, width * ratio);
      ctx.fillStyle = showNumber
        ? isMine
          ? this.hpGradTowerMine
          : this.hpGradTowerEnemy
        : isMine
          ? this.hpGradUnitMine
          : this.hpGradUnitEnemy;
      ctx.beginPath();
      ctx.roundRect(0, 0, fillW, height, r);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.fillRect(0.6, 0.4, Math.max(0, fillW - 1.2), showNumber ? 1.8 : 1.15);
    }

    if (showNumber) {
      // Left-anchored golden-rimmed team crown badge (cr_ref_start.png / cr_ref_action.png)
      this.drawTowerCrownBadge(ctx, -2.5, height / 2 - 0.5, isMine, isKing);

      // Bold white black-outlined HP figure floating cleanly RIGHT ABOVE the sleek bar
      const hpText = String(Math.max(0, Math.round(hp)));
      ctx.font = `800 ${isKing ? 11 : 10.5}px ${HUD_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = 3.0;
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.96)';
      ctx.strokeText(hpText, width / 2 + 1, -2.2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(hpText, width / 2 + 1, -2.2);
    } else {
      // Crisp left-edge mini team-colored crest tab on sleek unit HP bars (cr_ref_action.png)
      const tabW = 5.2;
      const tabH = height + 2.4;
      const tabX = -4.2;
      const tabY = -1.2;
      ctx.fillStyle = 'rgba(10, 12, 18, 0.96)';
      ctx.beginPath();
      ctx.roundRect(tabX - 0.8, tabY - 0.8, tabW + 1.6, tabH + 1.6, 1.8);
      ctx.fill();
      ctx.fillStyle = isMine ? '#269bff' : '#eb3858';
      ctx.beginPath();
      ctx.roundRect(tabX, tabY, tabW, tabH, 1.2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.82)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }

    ctx.restore();
  }
}
