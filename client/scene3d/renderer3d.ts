import * as THREE from 'three';
import { CARD_DEFS } from '../../shared/cards.js';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  isValidDeployPosition
} from '../../shared/constants.js';
import type {
  CardId,
  GameStateSnapshot,
  ProjectileSnapshot,
  Side,
  VfxEvent
} from '../../shared/types.js';
import {
  buildCampusMap,
  getTerrainHeight,
  type CampusMapHandle
} from './campusMap.js';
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
  getVoxelMat,
  makeBox,
  PALETTE,
  worldToThreeInto
} from './palette.js';
import { disposeProceduralTextureCaches } from './proceduralTextures.js';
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
const MAX_VFX_EFFECTS = 40;

function parseHexColor(color: string | undefined, fallback: number): number {
  if (!color || color[0] !== '#') return fallback;
  const parsed = Number.parseInt(color.slice(1), 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

interface Particle3D {
  mesh: THREE.Mesh;
  active: boolean;
  baseSize: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  vRot: number;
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
  disposed?: boolean;
  visX: number;
  visY: number;
  visProgress: number;
}

export class ArenaRenderer3D {
  private glCanvas: HTMLCanvasElement;
  private hudCanvas: HTMLCanvasElement;
  private hudCtx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private width = 360;
  private height = 640;
  private mySide: Side = 0;
  private contextLost = false;
  private isDisposed = false;
  private resizeObserver: ResizeObserver | null = null;

  private campusMap: CampusMapHandle;
  private towerRigs = new Map<string, VoxelTowerRig>();
  private unitRigs = new Map<string, VoxelUnitRig>();
  private trapRigs = new Map<string, VoxelTrapRig>();
  private projMeshes = new Map<string, ProjectileEntry>();
  private particlePool: Particle3D[] = [];
  private particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private vfxPool: VfxEffect3D[] = [];
  private vfxRingGeo: THREE.RingGeometry;
  private vfxSlashGeo: THREE.PlaneGeometry;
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
  private tmpHudPt = { sx: 0, sy: 0 };

  // Cached 2D HUD HP bar gradients (rendered in translated bar-local coordinates)
  private hpGradTowerMine: CanvasGradient;
  private hpGradTowerEnemy: CanvasGradient;
  private hpGradUnitMine: CanvasGradient;
  private hpGradUnitEnemy: CanvasGradient;

  // 3D Deploy Overlay Groups & Owned Resources
  private maskGroup = new THREE.Group();
  private maskMainMesh: THREE.Mesh;
  private maskLeftPocket: THREE.Mesh;
  private maskRightPocket: THREE.Mesh;
  private previewGroup = new THREE.Group();
  private previewTile: THREE.Mesh;
  private previewRing: THREE.Mesh;
  private previewSolidDot: THREE.Mesh;
  private previewPinMesh: THREE.Mesh;
  private previewPinGeo: THREE.BoxGeometry;
  private previewPinMat: THREE.MeshStandardMaterial;
  private ownedOverlayGeos: THREE.BufferGeometry[] = [];
  private ownedOverlayMats: THREE.Material[] = [];

  // Orbit Camera state for 3D Map Preview
  private previewOrbit = false;
  private orbitYaw = 0.42;
  private orbitPitch = 0.58;
  private orbitDist = 30;
  private orbitTarget = new THREE.Vector3(-2.5, 1.0, 5.5);

  private shakeTimer = 0;
  private shakeIntensity = 0;
  private lastFrameMs = 0;

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.resize();
  };

  private readonly handleTowerSmoke = (smokePos: THREE.Vector3): void => {
    this.spawnParticleBurst(smokePos, 1, PALETTE.slate, 0.35, 1.2, 0.8, -0.5);
  };

  constructor(glCanvas: HTMLCanvasElement, hudCanvas: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    const ctx = hudCanvas.getContext('2d');
    if (!ctx) throw new Error('HUD 2D canvas unavailable');
    this.hudCtx = ctx;

    this.hpGradTowerMine = this.createHpGradient(ctx, 11, true);
    this.hpGradTowerEnemy = this.createHpGradient(ctx, 11, false);
    this.hpGradUnitMine = this.createHpGradient(ctx, 4.5, true);
    this.hpGradUnitEnemy = this.createHpGradient(ctx, 4.5, false);

    this.renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    glCanvas.addEventListener('webglcontextlost', this.onContextLost, false);
    glCanvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8ec5e8);
    this.scene.fog = new THREE.Fog(0xcde4f5, 68, 128);

    this.camera = new THREE.PerspectiveCamera(25, 9 / 16, 0.5, 220);

    this.vfxRingGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    this.vfxRingGeo.rotateX(-Math.PI / 2);
    this.vfxSlashGeo = new THREE.PlaneGeometry(1.15, 0.24);
    this.vfxSlashGeo.rotateX(-Math.PI / 2);

    this.setupLights();
    this.campusMap = buildCampusMap();
    this.scene.add(this.campusMap.group);
    preloadAllCustomModels();

    // Build 3D Deploy Mask planes (main red mask covers enemy half + river + bank buffer)
    const maskMainGeo = new THREE.PlaneGeometry(18, 17.2);
    const maskMat = new THREE.MeshBasicMaterial({
      color: 0xff453a,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.maskMainMesh = new THREE.Mesh(maskMainGeo, maskMat);
    this.maskMainMesh.rotation.x = -Math.PI / 2;
    this.maskMainMesh.position.y = 0.072;

    const pocketGeo = new THREE.PlaneGeometry(8.3, 5.8);
    const pocketMat = new THREE.MeshBasicMaterial({
      color: 0x30d158,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.maskLeftPocket = new THREE.Mesh(pocketGeo, pocketMat);
    this.maskLeftPocket.rotation.x = -Math.PI / 2;
    this.maskLeftPocket.position.y = 0.082;

    this.maskRightPocket = new THREE.Mesh(pocketGeo, pocketMat);
    this.maskRightPocket.rotation.x = -Math.PI / 2;
    this.maskRightPocket.position.y = 0.082;

    this.ownedOverlayGeos.push(maskMainGeo, pocketGeo);
    this.ownedOverlayMats.push(maskMat, pocketMat);

    this.maskGroup.add(this.maskMainMesh, this.maskLeftPocket, this.maskRightPocket);
    this.maskGroup.visible = false;
    this.scene.add(this.maskGroup);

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

    this.ownedOverlayGeos.push(previewTileGeo, previewRingGeo, previewDotGeo, this.previewPinGeo);
    this.ownedOverlayMats.push(previewTileMat, previewRingMat, previewDotMat, this.previewPinMat);

    this.previewGroup.add(
      this.previewTile,
      this.previewRing,
      this.previewSolidDot,
      this.previewPinMesh
    );
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.isDisposed) this.resize();
      });
      this.resizeObserver.observe(glCanvas);
    }

    this.resize();
    this.updateCamera(0);
  }

  private createHpGradient(
    ctx: CanvasRenderingContext2D,
    height: number,
    isMine: boolean
  ): CanvasGradient {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (isMine) {
      grad.addColorStop(0, '#3b8ef3');
      grad.addColorStop(1, '#1a62d6');
    } else {
      grad.addColorStop(0, '#eb4446');
      grad.addColorStop(1, '#b91c24');
    }
    return grad;
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xfff5dc, 0x264136, 0.62);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffecc9, 1.85);
    sun.position.set(18, 28, 15);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 2.0;
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 90;
    // Covers full diagonal projection of 18x32 arena corners (+-18.05) & perimeter trees (+-18.33)
    sun.shadow.camera.left = -19.5;
    sun.shadow.camera.right = 19.5;
    sun.shadow.camera.top = 16.5;
    sun.shadow.camera.bottom = -16.5;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x7db3e8, 0.28);
    rim.position.set(-14, 12, -16);
    this.scene.add(rim);
  }

  public setPreviewOrbit(enabled: boolean): void {
    this.previewOrbit = enabled;
    if (enabled) {
      this.resetPreviewCamera();
    } else {
      this.updateCamera(0);
    }
  }

  public resetPreviewCamera(): void {
    this.orbitYaw = 0.42;
    this.orbitPitch = 0.58;
    this.orbitDist = 30;
    this.orbitTarget.set(-2.5, 1.0, 5.5);
  }

  public adjustPreviewOrbit(dx: number, dy: number, wheelDelta = 0): void {
    if (!this.previewOrbit) return;
    this.orbitYaw -= dx * 0.007;
    this.orbitPitch = Math.max(0.24, Math.min(1.32, this.orbitPitch + dy * 0.006));
    if (wheelDelta !== 0) {
      this.orbitDist = Math.max(12, Math.min(60, this.orbitDist + wheelDelta * 0.02));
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
    for (const rig of this.trapRigs.values()) {
      this.scene.remove(rig.group);
      rig.dispose();
    }
    for (const entry of this.projMeshes.values()) {
      this.disposeProjectile(entry);
    }
    for (const pt of this.particlePool) {
      pt.active = false;
      pt.mesh.visible = false;
    }
    for (const fx of this.vfxPool) {
      fx.active = false;
      fx.mesh.visible = false;
    }

    this.towerRigs.clear();
    this.unitRigs.clear();
    this.trapRigs.clear();
    this.projMeshes.clear();
    this.seenVfxIds.clear();
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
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

    this.scene.remove(this.campusMap.group);
    this.campusMap.dispose();

    for (const pt of this.particlePool) {
      this.scene.remove(pt.mesh);
    }
    this.particlePool.length = 0;
    this.particleGeo.dispose();

    for (const fx of this.vfxPool) {
      this.scene.remove(fx.mesh);
      fx.mat.dispose();
    }
    this.vfxPool.length = 0;
    this.vfxRingGeo.dispose();
    this.vfxSlashGeo.dispose();

    this.scene.remove(this.maskGroup);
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
  }

  public triggerShake(intensity: number, duration = 0.25): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  public resize(): void {
    const rect = this.glCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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

  private updateCamera(dt: number): void {
    if (this.previewOrbit) {
      const horiz = Math.cos(this.orbitPitch) * this.orbitDist;
      const y = Math.sin(this.orbitPitch) * this.orbitDist;
      const x = this.orbitTarget.x + Math.sin(this.orbitYaw) * horiz;
      const z = this.orbitTarget.z + Math.cos(this.orbitYaw) * horiz;
      this.camera.position.set(x, y, z);
      this.camera.lookAt(this.orbitTarget);
    } else {
      const sign = this.mySide === 0 ? 1 : -1;
      // Pull camera cleanly on narrow/portrait aspect ratios so both bottom deployable corners stay in frame
      const aspectFactor =
        this.camera.aspect < 0.7 ? 0.7 / Math.max(0.28, this.camera.aspect) : 1;
      this.camera.position.set(0, 52.0 * aspectFactor, 38.8 * sign * aspectFactor);
      this.camera.lookAt(0, 0, 0.45 * sign);
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const mag = this.shakeIntensity * 0.08 * (this.shakeTimer / 0.25);
      this.camera.position.x += (Math.random() - 0.5) * mag;
      this.camera.position.y += (Math.random() - 0.5) * mag;
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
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

    if (snap) {
      this.mySide = snap.mySide;
      this.syncTowers(snap, dt, timeSec);
      this.syncUnits(snap, dt, timeSec);
      this.syncTraps(snap);
      this.syncProjectiles(snap, dt, timeSec);
      this.processVfxParticles(snap);
      this.updateDeployMask(snap, selectedCard);
      this.updateDeployPreview3D(snap, preview, timeSec);
    } else {
      this.maskGroup.visible = false;
      this.previewGroup.visible = false;
    }

    this.updateParticles(dt);
    this.updateVfxEffects(dt);
    this.updateCamera(dt);

    if (!this.contextLost) {
      this.renderer.render(this.scene, this.camera);
    }
    this.drawHudOverlay(snap, preview, timeSec);
  }

  private syncTowers(snap: GameStateSnapshot, dt: number, timeSec: number): void {
    const active = this.activeTowerIds;
    active.clear();
    for (const t of snap.towers) {
      active.add(t.id);
      let rig = this.towerRigs.get(t.id);
      if (!rig) {
        rig = new VoxelTowerRig(t, t.owner === snap.mySide);
        this.towerRigs.set(t.id, rig);
        this.scene.add(rig.group);
      }
      rig.update(t, dt, timeSec, this.handleTowerSmoke);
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
    for (const u of snap.units) {
      active.add(u.id);
      let rig = this.unitRigs.get(u.id);
      if (!rig) {
        rig = new VoxelUnitRig(u, u.owner === snap.mySide);
        this.unitRigs.set(u.id, rig);
        this.scene.add(rig.group);
      }
      rig.update(u, dt, timeSec);
    }
    for (const [id, rig] of this.unitRigs.entries()) {
      if (!active.has(id)) {
        this.scene.remove(rig.group);
        rig.dispose();
        this.unitRigs.delete(id);
      }
    }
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
      } else {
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
      } else {
        entry.group.rotation.y = timeSec * 12;
        entry.group.rotation.x = timeSec * 8;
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
    const entry: ProjectileEntry = {
      group: g,
      visX: p.x,
      visY: p.y,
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
      const ball = makeBox(0.36, 0.36, 0.36, 0xffffff);
      const patch = makeBox(0.38, 0.14, 0.14, PALETTE.charcoal);
      g.add(ball, patch);
    } else if (p.style === 'emp_bolt') {
      const bolt = makeBox(0.34, 0.34, 0.34, isMine ? PALETTE.cyanGlow : PALETTE.redLight, {
        emissive: isMine ? PALETTE.cyanGlow : PALETTE.redMain,
        emissiveIntensity: 1.0
      });
      g.add(bolt);
    } else if (p.style === 'tower_shot') {
      const shot = makeBox(0.34, 0.34, 0.34, PALETTE.gold, {
        emissive: PALETTE.gold,
        emissiveIntensity: 1.1
      });
      g.add(shot);
    } else {
      const arrow = makeBox(0.16, 0.16, 0.48, 0xf8fafc);
      g.add(arrow);
    }
    return entry;
  }

  private acquireParticleSlot(color: number): Particle3D | null {
    const mat = getVoxelMat(color, { roughness: 0.85, metalness: 0.05 });
    let oldest: Particle3D | null = null;
    for (let i = 0; i < this.particlePool.length; i++) {
      const slot = this.particlePool[i];
      if (!slot.active) {
        slot.mesh.material = mat;
        return slot;
      }
      if (!oldest || slot.life < oldest.life) {
        oldest = slot;
      }
    }
    if (this.particlePool.length < MAX_PARTICLES) {
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      const slot: Particle3D = {
        mesh,
        active: false,
        baseSize: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 9.5,
        life: 0,
        maxLife: 1,
        vRot: 0
      };
      this.particlePool.push(slot);
      return slot;
    }
    // Recycle oldest near-expired particle instead of dropping high-priority bursts
    if (oldest) {
      oldest.mesh.material = mat;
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

  private spawnParticleBurst(
    origin: THREE.Vector3,
    count: number,
    color: number,
    size: number,
    speed: number,
    life: number,
    gravity = 9.5
  ): void {
    for (let i = 0; i < count; i++) {
      const slot = this.acquireParticleSlot(color);
      if (!slot) break;
      slot.active = true;
      slot.baseSize = size;
      slot.mesh.position.copy(origin);
      slot.mesh.rotation.set(0, 0, 0);
      slot.mesh.scale.setScalar(size);
      slot.mesh.visible = true;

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
        this.triggerShake(6, 0.35);
        this.spawnParticleBurst(this.tmpPos, 16, PALETTE.gold, 0.32, 5.5, 0.9);
        this.spawnParticleBurst(this.tmpPos, 12, PALETTE.stoneWall, 0.35, 4.5, 0.8);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.09, PALETTE.gold, 0.6, v.radius ?? 2.8, 0.55, 0.9);
      } else if (v.kind === 'emp_blast') {
        const radius = v.radius ?? 3.2;
        const empColor = parseHexColor(v.color, PALETTE.purpleEmp);
        this.triggerShake(4, 0.22);
        this.spawnParticleBurst(this.tmpPos, 14, PALETTE.cyanGlow, 0.24, 5.2, 0.55, 2.0);
        // Dramatic dual expanding 3D EMP shockwave rings matching exact blast radius
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.12, empColor, 0.45, radius, 0.48, 0.92);
        this.spawnVfxEffect('ring', v.x, v.y, groundY + 0.16, PALETTE.cyanGlow, 0.25, radius * 0.88, 0.36, 0.85);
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
    for (const p of this.particlePool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.08, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.vRot * dt;
      p.mesh.rotation.y += p.vRot * dt;
      const s = p.baseSize * Math.max(0.05, p.life / p.maxLife);
      p.mesh.scale.setScalar(s);
    }
  }

  private updateDeployMask(snap: GameStateSnapshot, selectedCard: CardId | null): void {
    if (!selectedCard) {
      this.maskGroup.visible = false;
      return;
    }
    const card = CARD_DEFS[selectedCard];
    if (!card || card.kind === 'spell') {
      this.maskGroup.visible = false;
      return;
    }

    this.maskGroup.visible = true;
    const enemySide: Side = snap.mySide === 0 ? 1 : 0;
    let leftDown = false;
    let rightDown = false;
    for (const t of snap.towers) {
      if (t.owner !== enemySide || !t.destroyed || t.role === 'king') continue;
      if (t.x < ARENA_WIDTH / 2) leftDown = true;
      else if (t.x > ARENA_WIDTH / 2) rightDown = true;
    }

    // Red forbidden zone covers enemy half + river + bank buffer (wy in [0, 17.2] or [14.8, 32])
    this.maskMainMesh.position.z = snap.mySide === 0 ? -7.4 : 7.4;
    const pocketZ = snap.mySide === 0 ? -4.1 : 4.1;
    this.maskLeftPocket.visible = leftDown;
    this.maskLeftPocket.position.set(-4.15, 0.082, pocketZ);
    this.maskRightPocket.visible = rightDown;
    this.maskRightPocket.position.set(4.15, 0.082, pocketZ);
  }

  private updateDeployPreview3D(
    snap: GameStateSnapshot,
    preview: DeployPreview | null,
    timeSec: number
  ): void {
    if (!preview) {
      this.previewGroup.visible = false;
      return;
    }
    const card = CARD_DEFS[preview.cardId];
    if (!card) {
      this.previewGroup.visible = false;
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

    this.previewPinMesh.position.set(pos.x, groundY + 0.4 + Math.sin(timeSec * 8) * 0.1, pos.z);
    this.previewPinMesh.rotation.y = timeSec * 3.5;
    this.previewPinMat.color.setHex(check.ok ? 0xffffff : 0xff453a);
    this.previewPinMat.emissive.setHex(check.ok ? 0x5ac8fa : 0xff453a);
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
    if (!snap) return;

    for (const tower of snap.towers) {
      if (tower.destroyed) continue;

      const rig = this.towerRigs.get(tower.id);
      const isMine = tower.owner === snap.mySide;
      if (
        !this.projectToHud(
          tower.x,
          tower.y,
          (tower.role === 'king' ? 3.62 : 3.55) * TOWER_VISUAL_SCALE + 0.12
        )
      ) {
        continue;
      }
      const sx = this.tmpHudPt.sx;
      const sy = this.tmpHudPt.sy;

      this.drawHpBar(
        ctx,
        sx,
        sy - 4,
        tower.role === 'king' ? 58 : 50,
        11,
        tower.hp,
        rig ? rig.trailHp : tower.hp,
        tower.maxHp,
        isMine,
        true
      );

      if (tower.role === 'king' && !tower.awake) {
        const zY = sy - 2 + Math.sin(timeSec * 3) * 2;
        this.drawGlassPill(ctx, sx + 34, zY, 'Zzz', {
          fontSize: 8.5,
          height: 13,
          padX: 5,
          bg: 'rgba(12, 16, 24, 0.72)',
          border: 'rgba(147, 197, 253, 0.28)',
          textColor: '#bfdbfe'
        });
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

      this.drawHpBar(
        ctx,
        sx,
        sy,
        28,
        4.5,
        u.hp,
        rig ? rig.trailHp : u.hp,
        u.maxHp,
        isMine,
        false
      );

      if (u.slowTimer > 0) {
        this.drawGlassPill(ctx, sx, sy + 13, '减速', {
          fontSize: 9,
          height: 14,
          padX: 5.5,
          bg: 'rgba(14, 22, 32, 0.72)',
          border: 'rgba(90, 200, 250, 0.38)',
          textColor: '#a5f3fc'
        });
      }
    }

    for (const tr of snap.traps) {
      if (!this.projectToHud(tr.x, tr.y, getTerrainHeight(tr.x, tr.y) + 0.2)) continue;
      const label = tr.revealed ? '已显形地刺' : `隐形地刺 · ${tr.charges}`;
      this.drawGlassPill(ctx, this.tmpHudPt.sx, this.tmpHudPt.sy + 14, label, {
        fontSize: 9.5,
        height: 15,
        padX: 6.5,
        bg: 'rgba(12, 14, 20, 0.68)',
        border: tr.revealed ? 'rgba(255, 105, 97, 0.42)' : 'rgba(90, 200, 250, 0.36)',
        textColor: tr.revealed ? '#fda4af' : '#bae6fd'
      });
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

          const msg = check.ok ? `落点 · ${card.name}` : '不可部署';
          this.drawGlassPill(ctx, sx, sy - 20, msg, {
            fontSize: 10.5,
            height: 18,
            padX: 8,
            bg: 'rgba(14, 15, 22, 0.78)',
            border: check.ok ? 'rgba(90, 200, 250, 0.5)' : 'rgba(255, 69, 58, 0.52)',
            textColor: check.ok ? '#f5f5f7' : '#fecaca',
            dotColor: pinCol
          });
        }
      }
    }

    for (const v of snap.vfx) {
      if (v.kind === 'callout' && v.text) {
        this.drawCallout(ctx, v);
      }
    }
  }

  private drawCallout(ctx: CanvasRenderingContext2D, v: VfxEvent): void {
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

    ctx.font = `700 11.5px ${HUD_FONT}`;
    const tw = ctx.measureText(v.text!).width;
    ctx.fillStyle = 'rgba(14, 15, 20, 0.8)';
    ctx.strokeStyle = v.color ?? 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.roundRect(-tw / 2 - 9, -11, tw + 18, 22, 999);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = v.color ?? '#f5f5f7';
    ctx.fillText(v.text!, 0, 0.5);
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
    showNumber: boolean
  ): void {
    const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    const trailRatio = Math.max(ratio, Math.min(1, trailHp / Math.max(1, maxHp)));
    const x = cx - width / 2;
    const r = showNumber ? 3 : 2;

    ctx.save();
    ctx.translate(x, y);

    // Recessed architectural dark bezel
    ctx.fillStyle = 'rgba(12, 14, 18, 0.92)';
    ctx.beginPath();
    ctx.roundRect(-1.5, -1.5, width + 3, height + 3, r + 1);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // Deep empty bar trough
    ctx.fillStyle = 'rgba(22, 24, 30, 0.95)';
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, r);
    ctx.fill();

    if (trailRatio > ratio) {
      ctx.fillStyle = 'rgba(255, 244, 214, 0.9)';
      ctx.beginPath();
      ctx.roundRect(0, 0, width * trailRatio, height, r);
      ctx.fill();
    }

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

      // Delicate 1px specular top edge
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(0.5, 0, Math.max(0, fillW - 1), 1);
    }

    if (showNumber) {
      ctx.font = `700 9.5px ${HUD_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = 2;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(Math.max(0, Math.round(hp))), width / 2, height / 2 + 0.5);
    }

    ctx.restore();
  }
}
