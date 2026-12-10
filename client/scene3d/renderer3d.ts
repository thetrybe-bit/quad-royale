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
import { buildCampusMap, type CampusMapHandle } from './campusMap.js';
import {
  disposeLoadedJointRig,
  getCachedModelSync,
  instantiateCustomModel,
  preloadAllCustomModels,
  tryLoadCustomModel,
  type LoadedJointRig
} from './modelLoader.js';
import { getVoxelMat, makeBox, PALETTE, worldToThree } from './palette.js';
import { TOWER_VISUAL_SCALE, VoxelTowerRig } from './voxelTowers.js';
import { VoxelTrapRig, VoxelUnitRig } from './voxelUnits.js';

const HUD_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Rounded", "SF Pro Display", "PingFang SC", sans-serif';

export interface DeployPreview {
  cardId: CardId;
  worldX: number;
  worldY: number;
}

const MAX_PARTICLES = 180;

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

interface ProjectileEntry {
  group: THREE.Group;
  empRig?: LoadedJointRig;
  disposed?: boolean;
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

  private campusMap: CampusMapHandle;
  private towerRigs = new Map<string, VoxelTowerRig>();
  private unitRigs = new Map<string, VoxelUnitRig>();
  private trapRigs = new Map<string, VoxelTrapRig>();
  private projMeshes = new Map<string, ProjectileEntry>();
  private particlePool: Particle3D[] = [];
  private particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private seenVfxIds = new Set<string>();

  // 3D Deploy Overlay Groups
  private maskGroup = new THREE.Group();
  private maskMainMesh: THREE.Mesh;
  private maskLeftPocket: THREE.Mesh;
  private maskRightPocket: THREE.Mesh;
  private previewGroup = new THREE.Group();
  private previewTile: THREE.Mesh;
  private previewRing: THREE.Mesh;
  private previewSolidDot: THREE.Mesh;
  private previewPinMesh: THREE.Mesh;

  // Orbit Camera state for 3D Map Preview
  private previewOrbit = false;
  private orbitYaw = 0.42;
  private orbitPitch = 0.58;
  private orbitDist = 30;
  private orbitTarget = new THREE.Vector3(-2.5, 1.0, 5.5);

  private shakeTimer = 0;
  private shakeIntensity = 0;
  private lastFrameMs = 0;

  constructor(glCanvas: HTMLCanvasElement, hudCanvas: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    const ctx = hudCanvas.getContext('2d');
    if (!ctx) throw new Error('HUD 2D canvas unavailable');
    this.hudCtx = ctx;

    this.renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8ec5e8);
    this.scene.fog = new THREE.Fog(0xcde4f5, 68, 128);

    this.camera = new THREE.PerspectiveCamera(25, 9 / 16, 0.5, 220);

    this.setupLights();
    this.campusMap = buildCampusMap();
    this.scene.add(this.campusMap.group);
    preloadAllCustomModels();

    // Build 3D Deploy Mask planes
    const maskMat = new THREE.MeshBasicMaterial({
      color: 0xff453a,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.maskMainMesh = new THREE.Mesh(new THREE.PlaneGeometry(18, 15), maskMat);
    this.maskMainMesh.rotation.x = -Math.PI / 2;
    this.maskMainMesh.position.y = 0.07;

    const pocketMat = new THREE.MeshBasicMaterial({
      color: 0x30d158,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.maskLeftPocket = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6), pocketMat);
    this.maskLeftPocket.rotation.x = -Math.PI / 2;
    this.maskLeftPocket.position.y = 0.08;

    this.maskRightPocket = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6), pocketMat);
    this.maskRightPocket.rotation.x = -Math.PI / 2;
    this.maskRightPocket.position.y = 0.08;

    this.maskGroup.add(this.maskMainMesh, this.maskLeftPocket, this.maskRightPocket);
    this.maskGroup.visible = false;
    this.scene.add(this.maskGroup);

    // Build 3D Deploy Preview (tile + range ring + SOLID CENTER DROP PIN!)
    this.previewTile = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0x5ac8fa,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.previewTile.rotation.x = -Math.PI / 2;
    this.previewTile.position.y = 0.09;

    this.previewRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 40),
      new THREE.MeshBasicMaterial({
        color: 0x5ac8fa,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.previewRing.rotation.x = -Math.PI / 2;
    this.previewRing.position.y = 0.1;

    this.previewSolidDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.32, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.previewSolidDot.rotation.x = -Math.PI / 2;
    this.previewSolidDot.position.y = 0.12;

    this.previewPinMesh = makeBox(0.28, 0.28, 0.28, 0xffffff, {
      emissive: 0x5ac8fa,
      emissiveIntensity: 0.55,
      castShadow: false
    });
    this.previewPinMesh.position.y = 0.45;

    this.previewGroup.add(
      this.previewTile,
      this.previewRing,
      this.previewSolidDot,
      this.previewPinMesh
    );
    this.previewGroup.visible = false;
    this.scene.add(this.previewGroup);

    this.resize();
    this.updateCamera(0);
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xfff5dc, 0x264136, 0.62);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffecc9, 1.85);
    sun.position.set(18, 28, 15);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 2.2;
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 90;
    sun.shadow.camera.left = -14.5;
    sun.shadow.camera.right = 14.5;
    sun.shadow.camera.top = 20.5;
    sun.shadow.camera.bottom = -20.5;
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

    this.towerRigs.clear();
    this.unitRigs.clear();
    this.trapRigs.clear();
    this.projMeshes.clear();
    this.seenVfxIds.clear();
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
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
    const vec = worldToThree(wx, wy, elevation).project(this.camera);
    return {
      sx: (vec.x * 0.5 + 0.5) * this.width,
      sy: (-vec.y * 0.5 + 0.5) * this.height
    };
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    const ndc = new THREE.Vector2((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
      return {
        wx: Math.max(0.5, Math.min(ARENA_WIDTH - 0.5, hit.x + 9)),
        wy: Math.max(0.5, Math.min(ARENA_HEIGHT - 0.5, hit.z + 16))
      };
    }
    return { wx: 9, wy: 20 };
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
      const aspectFactor = Math.max(1, (9 / 16) / Math.max(0.45, this.camera.aspect));
      this.camera.position.set(0, 48.6 * aspectFactor, 37.6 * sign * aspectFactor);
      this.camera.lookAt(0, 0, -0.35 * sign);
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
      this.syncProjectiles(snap, timeSec);
      this.processVfxParticles(snap);
      this.updateDeployMask(snap, selectedCard);
      this.updateDeployPreview3D(snap, preview, timeSec);
    } else {
      this.maskGroup.visible = false;
      this.previewGroup.visible = false;
    }

    this.updateParticles(dt);
    this.updateCamera(dt);

    this.renderer.render(this.scene, this.camera);
    this.drawHudOverlay(snap, preview, timeSec);
  }

  private syncTowers(snap: GameStateSnapshot, dt: number, timeSec: number): void {
    const active = new Set<string>();
    for (const t of snap.towers) {
      active.add(t.id);
      let rig = this.towerRigs.get(t.id);
      if (!rig) {
        rig = new VoxelTowerRig(t, t.owner === snap.mySide);
        this.towerRigs.set(t.id, rig);
        this.scene.add(rig.group);
      }
      rig.update(t, dt, timeSec, (smokePos) => {
        this.spawnParticleBurst(smokePos, 1, PALETTE.slate, 0.35, 1.2, 0.8, -0.5);
      });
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
    const active = new Set<string>();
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
    const active = new Set<string>();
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

  private syncProjectiles(snap: GameStateSnapshot, timeSec: number): void {
    const active = new Set<string>();
    for (const p of snap.projectiles) {
      active.add(p.id);
      let entry = this.projMeshes.get(p.id);
      if (!entry) {
        entry = this.createProjectileGroup(p);
        this.projMeshes.set(p.id, entry);
        this.scene.add(entry.group);
      }
      const arc =
        p.style === 'emp_pulse'
          ? Math.sin(p.progress * Math.PI) * 5.2 + 1.2
          : p.style === 'tower_shot'
            ? 2.4 * TOWER_VISUAL_SCALE - p.progress * (2.4 * TOWER_VISUAL_SCALE - 0.95)
            : 1.0 + Math.sin(p.progress * Math.PI) * 0.8;
      entry.group.position.copy(worldToThree(p.x, p.y, arc));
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

  private createProjectileGroup(p: ProjectileSnapshot): ProjectileEntry {
    const g = new THREE.Group();
    const entry: ProjectileEntry = { group: g };
    if (p.style === 'emp_pulse') {
      const orb = makeBox(0.55, 0.55, 0.55, PALETTE.purpleEmp, {
        emissive: PALETTE.cyanGlow,
        emissiveIntensity: 0.9
      });
      g.add(orb);

      const attachEmp = (tpl: THREE.Group) => {
        if (entry.disposed || entry.empRig) return;
        const rig = instantiateCustomModel(tpl, 'emp_pulse', true);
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
      const bolt = makeBox(0.34, 0.34, 0.34, PALETTE.cyanGlow, {
        emissive: PALETTE.cyanGlow,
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
    for (const slot of this.particlePool) {
      if (!slot.active) {
        slot.mesh.material = mat;
        return slot;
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
    return null;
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
    for (const v of snap.vfx) {
      if (this.seenVfxIds.has(v.id)) continue;
      this.seenVfxIds.add(v.id);
      const pos = worldToThree(v.x, v.y, 0.6);

      if (v.kind === 'crown_explosion') {
        this.triggerShake(6, 0.35);
        this.spawnParticleBurst(pos, 16, PALETTE.gold, 0.32, 5.5, 0.9);
        this.spawnParticleBurst(pos, 12, PALETTE.stoneWall, 0.35, 4.5, 0.8);
      } else if (v.kind === 'emp_blast') {
        this.triggerShake(4, 0.22);
        this.spawnParticleBurst(pos, 14, PALETTE.cyanGlow, 0.24, 5.2, 0.55, 2.0);
      } else if (v.kind === 'spike_pop') {
        this.triggerShake(2.5, 0.14);
        this.spawnParticleBurst(pos, 10, PALETTE.chrome, 0.18, 3.8, 0.45);
      } else if (v.kind === 'summon_burst') {
        this.spawnParticleBurst(pos, 12, 0x34d399, 0.22, 3.4, 0.6, 1.5);
      }
    }
    if (this.seenVfxIds.size > 500) {
      this.seenVfxIds.clear();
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
    const enemyTowers = snap.towers.filter((t) => t.owner === enemySide);
    const leftDown = enemyTowers.some(
      (t) => t.destroyed && t.x < ARENA_WIDTH / 2 && t.role !== 'king'
    );
    const rightDown = enemyTowers.some(
      (t) => t.destroyed && t.x > ARENA_WIDTH / 2 && t.role !== 'king'
    );

    this.maskMainMesh.position.z = snap.mySide === 0 ? -8.5 : 8.5;
    const pocketZ = snap.mySide === 0 ? -4.0 : 4.0;
    this.maskLeftPocket.visible = leftDown;
    this.maskLeftPocket.position.set(-4.5, 0.08, pocketZ);
    this.maskRightPocket.visible = rightDown;
    this.maskRightPocket.position.set(4.5, 0.08, pocketZ);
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
    const pos = worldToThree(preview.worldX, preview.worldY, 0);
    const tileX = Math.floor(preview.worldX) + 0.5 - 9;
    const tileZ = Math.floor(preview.worldY) + 0.5 - 16;

    this.previewTile.position.set(tileX, 0.09, tileZ);
    (this.previewTile.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0x5ac8fa : 0xff453a
    );

    const unitRadiusOrRange = card.unit
      ? card.unit.range > 0
        ? card.unit.range
        : card.unit.radius + 0.35
      : undefined;
    const r = card.spell?.radius ?? card.trap?.triggerRadius ?? unitRadiusOrRange ?? 1.2;
    this.previewRing.position.set(pos.x, 0.1, pos.z);
    this.previewRing.scale.set(r, r, 1);
    (this.previewRing.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0x5ac8fa : 0xff453a
    );

    this.previewSolidDot.position.set(pos.x, 0.12, pos.z);
    (this.previewSolidDot.material as THREE.MeshBasicMaterial).color.setHex(
      check.ok ? 0xffffff : 0xff453a
    );

    this.previewPinMesh.position.set(pos.x, 0.45 + Math.sin(timeSec * 8) * 0.1, pos.z);
    this.previewPinMesh.rotation.y = timeSec * 3.5;
    const pinMat = this.previewPinMesh.material as THREE.MeshStandardMaterial;
    pinMat.color.setHex(check.ok ? 0xffffff : 0xff453a);
    pinMat.emissive.setHex(check.ok ? 0x5ac8fa : 0xff453a);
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
      const topScreen = this.worldToScreen(
        tower.x,
        tower.y,
        (tower.role === 'king' ? 3.62 : 3.55) * TOWER_VISUAL_SCALE + 0.12
      );

      this.drawHpBar(
        ctx,
        topScreen.sx,
        topScreen.sy - 4,
        tower.role === 'king' ? 58 : 50,
        11,
        tower.hp,
        rig ? rig.trailHp : tower.hp,
        tower.maxHp,
        isMine,
        true
      );

      if (tower.role === 'king' && !tower.awake) {
        const zY = topScreen.sy - 2 + Math.sin(timeSec * 3) * 2;
        this.drawGlassPill(ctx, topScreen.sx + 34, zY, 'Zzz', {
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
      const elev =
        u.kind === 'club_drone'
          ? 2.85
          : u.kind === 'disco_zombie'
            ? 2.3
            : u.kind === 'campus_tesla'
              ? 2.4
              : u.kind === 'buyi_kennel'
                ? 2.35
                : u.kind === 'pe_juggernaut'
                  ? 1.95
                  : u.kind === 'wild_dog' ||
                      u.kind === 'weak_wild_dog' ||
                      u.kind === 'buyi_wild_dog'
                    ? 1.35
                    : 1.8;
      const top = this.worldToScreen(wx, wy, elev);
      const isMine = u.owner === snap.mySide;

      this.drawHpBar(
        ctx,
        top.sx,
        top.sy,
        28,
        4.5,
        u.hp,
        rig ? rig.trailHp : u.hp,
        u.maxHp,
        isMine,
        false
      );

      if (u.slowTimer > 0) {
        this.drawGlassPill(ctx, top.sx, top.sy + 13, '减速', {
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
      const pos = this.worldToScreen(tr.x, tr.y, 0.2);
      const label = tr.revealed ? '已显形地刺' : `隐形地刺 · ${tr.charges}`;
      this.drawGlassPill(ctx, pos.sx, pos.sy + 14, label, {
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
        const pt = this.worldToScreen(preview.worldX, preview.worldY, 0.12);
        const pinCol = check.ok ? '#5ac8fa' : '#ff453a';

        ctx.save();
        ctx.fillStyle = pinCol;
        ctx.strokeStyle = 'rgba(12, 13, 18, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(pt.sx - 1.3, pt.sy - 1.3, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        const msg = check.ok ? `落点 · ${card.name}` : '不可部署';
        this.drawGlassPill(ctx, pt.sx, pt.sy - 20, msg, {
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

    for (const v of snap.vfx) {
      if (v.kind === 'callout' && v.text) {
        this.drawCallout(ctx, v);
      }
    }
  }

  private drawCallout(ctx: CanvasRenderingContext2D, v: VfxEvent): void {
    const pos = this.worldToScreen(v.x, v.y, 1.9);
    const progress = 1 - Math.max(0, v.ttl / Math.max(0.05, v.maxTtl));
    const popScale =
      progress < 0.16
        ? 0.6 + (progress / 0.16) * 0.65
        : progress < 0.3
          ? 1.25 - ((progress - 0.16) / 0.14) * 0.25
          : 1.0;

    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, progress - 0.55) / 0.45);
    ctx.translate(pos.sx, pos.sy - progress * 26);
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

    // Recessed architectural dark bezel
    ctx.fillStyle = 'rgba(12, 14, 18, 0.92)';
    ctx.beginPath();
    ctx.roundRect(x - 1.5, y - 1.5, width + 3, height + 3, r + 1);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // Deep empty bar trough
    ctx.fillStyle = 'rgba(22, 24, 30, 0.95)';
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, r);
    ctx.fill();

    if (trailRatio > ratio) {
      ctx.fillStyle = 'rgba(255, 244, 214, 0.9)';
      ctx.beginPath();
      ctx.roundRect(x, y, width * trailRatio, height, r);
      ctx.fill();
    }

    if (ratio > 0) {
      const fillW = Math.max(2, width * ratio);
      const barGrad = ctx.createLinearGradient(x, y, x, y + height);
      if (isMine) {
        barGrad.addColorStop(0, '#3b8ef3');
        barGrad.addColorStop(1, '#1a62d6');
      } else {
        barGrad.addColorStop(0, '#eb4446');
        barGrad.addColorStop(1, '#b91c24');
      }
      ctx.fillStyle = barGrad;
      ctx.beginPath();
      ctx.roundRect(x, y, fillW, height, r);
      ctx.fill();

      // Delicate 1px specular top edge
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(x + 0.5, y, Math.max(0, fillW - 1), 1);
    }

    if (showNumber) {
      ctx.font = `700 9.5px ${HUD_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = 2;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(Math.max(0, Math.round(hp))), cx, y + height / 2 + 0.5);
    }

    ctx.restore();
  }
}
