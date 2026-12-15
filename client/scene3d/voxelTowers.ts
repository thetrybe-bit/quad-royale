import * as THREE from 'three';
import type { TowerSnapshot } from '../../shared/types.js';
import {
  disposeLoadedJointRig,
  getCachedModelSync,
  getHitFlashMaterial,
  instantiateCustomModel,
  setJointRigHitFlash,
  tryLoadCustomModel,
  type LoadedJointRig
} from './modelLoader.js';
import { makeBox, PALETTE, worldToThreeInto } from './palette.js';
import { createContactShadow } from './proceduralTextures.js';
import { VoxelBatcher } from './voxelBatch.js';

export const TOWER_VISUAL_SCALE = 0.85;

const tmpTargetPos = new THREE.Vector3();
const tmpSmokePos = new THREE.Vector3();

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

export class VoxelTowerRig {
  public readonly group = new THREE.Group();
  private intactGroup = new THREE.Group();
  private fallbackGroup = new THREE.Group();
  private glbContainer = new THREE.Group();
  private rubbleGroup = new THREE.Group();
  private turretPivot = new THREE.Group();
  private barrelGroup = new THREE.Group();
  private muzzleFlash: THREE.Mesh | null = null;
  private awakeRing: THREE.Mesh | null = null;

  private glbRig: LoadedJointRig | null = null;
  private glbMuzzleFlash: THREE.Mesh | null = null;
  private fallbackBuilt = false;
  private fallbackMeshes: THREE.Mesh[] = [];
  private fallbackOrigMats: (THREE.Material | THREE.Material[])[] = [];
  private fallbackFlashing = false;
  private rubbleBuilt = false;
  private disposed = false;
  private ownedGeos: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];
  private baseFacingYaw: number;
  private teamMain: number;
  private teamDark: number;

  public readonly role: TowerSnapshot['role'];
  public readonly worldX: number;
  public readonly worldY: number;
  public wasDestroyed: boolean;
  public visualCollapsed = false;
  private isMine: boolean;
  private currentAwake: boolean;
  private wakeSpringAge = -1;
  private turretYaw = 0;
  private baseTurretY = 2.65;
  private lastHp: number;
  public drainHp: number;
  private drainHoldTimer = 0;
  public get trailHp(): number {
    return this.drainHp;
  }
  private hitFlash = 0;
  private recoil = 0;
  private smokeTimer = 0;
  private rubbleSmokeRemaining = 0;
  private rubbleSmokeTimer = 0;

  constructor(tower: TowerSnapshot, isMine: boolean) {
    this.role = tower.role;
    this.worldX = tower.x;
    this.worldY = tower.y;
    this.wasDestroyed = tower.destroyed;
    this.isMine = isMine;
    this.currentAwake = tower.awake;
    this.lastHp = tower.hp;
    this.drainHp = tower.hp;

    worldToThreeInto(tower.x, tower.y, 0, this.group.position);
    this.group.scale.setScalar(TOWER_VISUAL_SCALE);

    const frontDir = tower.owner === 0 ? -1 : 1; // Faces toward center river
    this.baseFacingYaw = tower.owner === 0 ? Math.PI : 0;
    this.turretYaw = this.baseFacingYaw;

    // Soft ground contact shadow AO decal + grounded stone pad so tower anchors into courtyard
    const towerAo = createContactShadow(
      tower.role === 'king' ? 2.65 : 2.2,
      tower.role === 'king' ? 2.65 : 2.2,
      0.56,
      0.056 / TOWER_VISUAL_SCALE
    );
    this.intactGroup.add(towerAo);

    const padSize = tower.role === 'king' ? 3.2 : 2.62;
    const courtyardPad = makeBox(padSize, 0.06, padSize, PALETTE.mortarDark, {
      roughness: 0.94,
      metalness: 0.0,
      castShadow: false,
      receiveShadow: true
    });
    courtyardPad.position.y = 0.042 / TOWER_VISUAL_SCALE;
    this.intactGroup.add(courtyardPad);

    // Ground team identification ring positioned cleanly above courtyardPad top (local 0.0794)
    const teamRingGeo =
      tower.role === 'king'
        ? new THREE.RingGeometry(1.76, 1.94, 44)
        : new THREE.RingGeometry(1.42, 1.58, 40);
    teamRingGeo.rotateX(-Math.PI / 2);
    const teamRingMat = new THREE.MeshBasicMaterial({
      color: isMine ? PALETTE.blueLight : PALETTE.redLight,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.ownedGeos.push(teamRingGeo);
    this.ownedMats.push(teamRingMat);
    const teamRing = new THREE.Mesh(teamRingGeo, teamRingMat);
    teamRing.position.y = 0.092;
    this.intactGroup.add(teamRing);

    // Golden awake ring for King Tower (built unconditionally so GLB & fallback both display it)
    if (tower.role === 'king') {
      const ringGeo = new THREE.RingGeometry(1.98, 2.2, 44);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: PALETTE.gold,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      this.ownedGeos.push(ringGeo);
      this.ownedMats.push(ringMat);
      this.awakeRing = new THREE.Mesh(ringGeo, ringMat);
      this.awakeRing.position.y = 0.102;
      this.awakeRing.visible = tower.awake;
      this.intactGroup.add(this.awakeRing);
    }

    const teamMain = isMine ? PALETTE.blueMain : PALETTE.redMain;
    const teamDark = isMine ? PALETTE.blueDark : PALETTE.redDark;
    const teamLight = isMine ? PALETTE.blueLight : PALETTE.redLight;
    const roofTileHighlight = isMine ? PALETTE.roofTileBlueLight : PALETTE.roofTileRedLight;
    this.teamMain = teamMain;
    this.teamDark = teamDark;

    // Custom GLB Container facing center river
    this.glbContainer.rotation.y = this.baseFacingYaw;
    this.intactGroup.add(this.glbContainer);

    // Lazy fallback: only construct procedural voxel fallback & GPU buffers if GLB isn't cached yet
    const modelId = tower.role === 'king' ? 'tower_king' : 'tower_princess';
    const cached = getCachedModelSync(modelId);
    if (cached) {
      this.attachGlb(cached);
    } else {
      this.buildFallbackTower(tower, teamMain, teamDark, teamLight, roofTileHighlight, frontDir);
      void tryLoadCustomModel(modelId).then((tpl) => {
        if (tpl && !this.disposed) this.attachGlb(tpl);
      });
    }

    if (tower.destroyed) {
      this.ensureRubbleBuilt();
    }
    this.intactGroup.visible = !tower.destroyed;
    this.rubbleGroup.visible = tower.destroyed;

    this.group.add(this.intactGroup);
    this.group.add(this.rubbleGroup);
  }

  private buildFallbackTower(
    tower: TowerSnapshot,
    teamMain: number,
    teamDark: number,
    teamLight: number,
    roofTileHighlight: number,
    frontDir: number
  ): void {
    if (this.fallbackBuilt) return;
    this.fallbackBuilt = true;

    const staticBatch = new VoxelBatcher();
    if (tower.role === 'king') {
      this.buildKingTower(staticBatch, teamMain, teamDark, teamLight, roofTileHighlight, frontDir);
      this.baseTurretY = 2.78;
    } else {
      this.buildPrincessSchool(staticBatch, teamMain, teamDark, teamLight, roofTileHighlight, frontDir);
      this.baseTurretY = 2.68;
    }
    staticBatch.build(this.fallbackGroup);

    // Fine Detailed Rooftop Rotating Turret & Recoiling Barrel (Procedural Fallback)
    const startRetracted = tower.role === 'king' && !tower.awake;
    this.turretPivot.position.set(0, startRetracted ? this.baseTurretY - 0.85 : this.baseTurretY, 0);
    this.turretPivot.visible = !startRetracted;
    this.turretPivot.rotation.y = this.turretYaw;

    const turretRing = makeBox(0.84, 0.14, 0.84, PALETTE.slate);
    turretRing.position.y = 0.07;
    this.turretPivot.add(turretRing);

    const turretBase = makeBox(0.72, 0.24, 0.72, PALETTE.charcoal);
    turretBase.position.y = 0.24;
    this.turretPivot.add(turretBase);

    const turretArmor = makeBox(0.62, 0.2, 0.62, teamMain);
    turretArmor.position.y = 0.42;
    this.turretPivot.add(turretArmor);

    for (const ox of [-0.34, 0.34]) {
      const pod = makeBox(0.14, 0.18, 0.32, PALETTE.slate);
      pod.position.set(ox, 0.38, 0.08);
      const lens = makeBox(0.1, 0.1, 0.06, PALETTE.cyanGlow, {
        emissive: PALETTE.cyanGlow,
        emissiveIntensity: 0.75
      });
      lens.position.set(ox, 0.38, 0.26);
      this.turretPivot.add(pod, lens);
    }

    this.barrelGroup.position.set(0, 0.38, 0.24);
    const barrel = makeBox(0.22, 0.2, 0.72, PALETTE.slate);
    barrel.position.set(0, 0, 0.34);
    this.barrelGroup.add(barrel);

    for (const fz of [0.22, 0.4, 0.56]) {
      const fin = makeBox(0.27, 0.25, 0.06, PALETTE.charcoal);
      fin.position.set(0, 0, fz);
      this.barrelGroup.add(fin);
    }

    const muzzleRing = makeBox(0.28, 0.26, 0.1, PALETTE.gold);
    muzzleRing.position.set(0, 0, 0.72);
    this.barrelGroup.add(muzzleRing);

    this.muzzleFlash = makeBox(0.4, 0.4, 0.4, PALETTE.warmLamp, {
      emissive: PALETTE.gold,
      emissiveIntensity: 1.5,
      roughness: 0.2,
      castShadow: false
    });
    this.muzzleFlash.position.set(0, 0, 0.94);
    this.muzzleFlash.visible = false;
    this.barrelGroup.add(this.muzzleFlash);

    this.turretPivot.add(this.barrelGroup);
    this.fallbackGroup.add(this.turretPivot);
    this.intactGroup.add(this.fallbackGroup);

    this.fallbackGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh !== this.muzzleFlash) {
        this.fallbackMeshes.push(mesh);
        this.fallbackOrigMats.push(mesh.material);
      }
    });
  }

  private ensureRubbleBuilt(): void {
    if (this.rubbleBuilt) return;
    this.rubbleBuilt = true;
    this.buildRubble(this.teamMain, this.teamDark);
  }

  /**
   * Visual-only cascade collapse for surviving Princess Towers when their King Tower explodes.
   */
  public forceVisualCollapse(): void {
    if (this.visualCollapsed) return;
    this.visualCollapsed = true;
    this.wasDestroyed = true;
    this.ensureRubbleBuilt();
    setJointRigHitFlash(this.glbRig, false);
    this.setFallbackHitFlash(false);
    this.intactGroup.visible = false;
    this.rubbleGroup.visible = true;
    this.rubbleSmokeRemaining = 4.2;
    this.rubbleSmokeTimer = 0.08;
  }

  private setFallbackHitFlash(active: boolean): void {
    if (!this.fallbackBuilt || this.fallbackFlashing === active) return;
    this.fallbackFlashing = active;
    if (active) {
      const flashMat = getHitFlashMaterial();
      for (let i = 0; i < this.fallbackMeshes.length; i++) {
        this.fallbackMeshes[i].material = flashMat;
      }
    } else {
      for (let i = 0; i < this.fallbackMeshes.length; i++) {
        this.fallbackMeshes[i].material = this.fallbackOrigMats[i];
      }
    }
  }

  private attachGlb(template: THREE.Group): void {
    if (this.disposed || this.glbRig) return;
    const modelId = this.role === 'king' ? 'tower_king' : 'tower_princess';
    const rig = instantiateCustomModel(template, modelId, this.isMine);
    this.glbRig = rig;
    this.glbContainer.add(rig.root);
    if (this.fallbackBuilt) {
      this.setFallbackHitFlash(false);
      this.fallbackGroup.visible = false;
    }

    // Keep sleeping King Tower turret retracted immediately on frame 0 (no pop-down flash)
    if (this.role === 'king' && rig.turret && !this.currentAwake) {
      const restY = rig.rest.turret?.pos.y ?? 2.82;
      rig.turret.position.y = restY - 0.72;
      rig.turret.visible = false;
    }

    if (rig.barrel) {
      const flash = makeBox(0.38, 0.38, 0.38, PALETTE.warmLamp, {
        emissive: PALETTE.gold,
        emissiveIntensity: 1.5,
        roughness: 0.2,
        castShadow: false
      });
      flash.position.set(0, 0, this.role === 'king' ? 0.8 : 0.72);
      flash.visible = false;
      rig.barrel.add(flash);
      this.glbMuzzleFlash = flash;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.setFallbackHitFlash(false);
    disposeLoadedJointRig(this.glbRig);
    this.glbRig = null;
    for (const geo of this.ownedGeos) geo.dispose();
    for (const mat of this.ownedMats) mat.dispose();
    this.ownedGeos.length = 0;
    this.ownedMats.length = 0;
    this.fallbackMeshes.length = 0;
    this.fallbackOrigMats.length = 0;
    for (const grp of [this.fallbackGroup, this.rubbleGroup]) {
      grp.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
    }
  }

  private buildPrincessSchool(
    b: VoxelBatcher,
    teamMain: number,
    teamDark: number,
    teamLight: number,
    roofLight: number,
    frontDir: number
  ): void {
    b.add(0, 0.09, 0, 2.52, 0.18, 2.52, PALETTE.plinthStone);
    b.add(0, 0.22, 0, 2.34, 0.1, 2.34, PALETTE.stoneWall);
    b.add(0, 0.06, frontDir * 1.38, 0.96, 0.12, 0.34, PALETTE.stoneTrim);
    b.add(0, 0.16, frontDir * 1.24, 0.88, 0.1, 0.24, PALETTE.plinthStone);

    b.add(0, 1.0, 0, 2.1, 1.48, 2.04, PALETTE.creamBuilding);
    b.add(0, 0.98, 0, 2.18, 0.1, 2.12, PALETTE.stoneTrim);
    b.add(0, 1.72, 0, 2.22, 0.16, 2.16, teamMain);

    for (const [qx, qz] of [
      [-1.02, -0.99],
      [1.02, -0.99],
      [-1.02, 0.99],
      [1.02, 0.99]
    ]) {
      for (let qy = 0.36; qy <= 1.56; qy += 0.28) {
        b.add(qx, qy, qz, 0.2, 0.18, 0.2, PALETTE.stoneWall);
      }
    }

    for (const rowY of [0.64, 1.32]) {
      for (const wx of [-0.64, 0, 0.64]) {
        for (const zSide of [-1, 1]) {
          if (zSide === frontDir && rowY < 0.8 && wx === 0) continue;
          const wz = zSide * 1.03;
          b.add(wx, rowY - 0.17, wz + zSide * 0.02, 0.38, 0.06, 0.1, PALETTE.stoneTrim);
          b.add(wx, rowY, wz, 0.32, 0.3, 0.06, PALETTE.glassTeal, { roughness: 0.2 });
          b.add(wx - 0.07, rowY + 0.06, wz + zSide * 0.015, 0.1, 0.1, 0.05, PALETTE.glassHighlight, {
            roughness: 0.15,
            castShadow: false
          });
          b.add(wx, rowY, wz + zSide * 0.02, 0.04, 0.3, 0.04, PALETTE.stoneTrim, { castShadow: false });
          b.add(wx, rowY, wz + zSide * 0.02, 0.32, 0.04, 0.04, PALETTE.stoneTrim, { castShadow: false });
        }
      }
      for (const wz of [-0.52, 0.52]) {
        for (const xSide of [-1, 1]) {
          const wx = xSide * 1.06;
          b.add(wx + xSide * 0.02, rowY - 0.17, wz, 0.1, 0.06, 0.4, PALETTE.stoneTrim);
          b.add(wx, rowY, wz, 0.06, 0.3, 0.34, PALETTE.glassTeal, { roughness: 0.2 });
          b.add(wx + xSide * 0.02, rowY, wz, 0.04, 0.3, 0.04, PALETTE.stoneTrim, { castShadow: false });
        }
      }
    }

    b.add(0, 0.58, frontDir * 1.12, 0.88, 0.66, 0.32, PALETTE.stoneWall);
    b.add(0, 0.54, frontDir * 1.24, 0.5, 0.52, 0.12, PALETTE.barkDark);
    b.add(-0.11, 0.54, frontDir * 1.27, 0.18, 0.48, 0.08, PALETTE.barkWood);
    b.add(0.11, 0.54, frontDir * 1.27, 0.18, 0.48, 0.08, PALETTE.barkWood);
    b.add(0, 0.96, frontDir * 1.18, 1.02, 0.12, 0.46, teamDark);
    b.add(0, 1.06, frontDir * 1.16, 0.9, 0.1, 0.38, teamMain);

    for (let step = 0; step < 4; step++) {
      const w = 2.38 - step * 0.26;
      const d = 2.32 - step * 0.26;
      const ry = 1.84 + step * 0.13;
      const col = step === 0 ? teamDark : step % 2 === 1 ? teamMain : roofLight;
      b.add(0, ry, 0, w, 0.13, d, col);
    }

    b.add(0, 2.48, frontDir * 0.46, 0.92, 0.66, 0.78, PALETTE.creamShade);
    b.add(0, 2.86, frontDir * 0.46, 1.02, 0.12, 0.88, teamDark);
    b.add(0, 2.96, frontDir * 0.46, 0.82, 0.1, 0.68, teamMain);

    const cz = frontDir * 0.87;
    b.add(0, 2.5, cz, 0.58, 0.58, 0.08, PALETTE.goldDark);
    b.add(0, 2.5, cz + frontDir * 0.02, 0.46, 0.46, 0.08, PALETTE.stoneTrim);
    for (const [tx, ty] of [
      [0, 0.18],
      [0.18, 0],
      [0, -0.18],
      [-0.18, 0]
    ]) {
      b.add(tx, 2.5 + ty, cz + frontDir * 0.05, 0.05, 0.05, 0.04, PALETTE.charcoal, { castShadow: false });
    }
    b.add(0, 2.56, cz + frontDir * 0.05, 0.05, 0.14, 0.05, PALETTE.charcoal, { castShadow: false });
    b.add(0.06, 2.5, cz + frontDir * 0.05, 0.12, 0.04, 0.05, PALETTE.redMain, { castShadow: false });

    b.add(0, 2.6, 0, 1.24, 0.14, 1.24, PALETTE.stoneWall);
    for (const cx of [-0.56, 0, 0.56]) {
      b.add(cx, 2.71, -0.56, 0.18, 0.1, 0.12, PALETTE.stoneTrim);
      b.add(cx, 2.71, 0.56, 0.18, 0.1, 0.12, PALETTE.stoneTrim);
    }
    for (const [fx, fz] of [
      [-0.98, -0.98],
      [0.98, -0.98],
      [-0.98, 0.98],
      [0.98, 0.98]
    ]) {
      b.add(fx, 2.28, fz, 0.07, 0.64, 0.07, PALETTE.chrome);
      b.add(fx + 0.14, 2.52, fz, 0.26, 0.14, 0.05, teamLight);
      b.add(fx + 0.28, 2.52, fz, 0.1, 0.09, 0.05, PALETTE.gold);
    }
  }

  private buildKingTower(
    b: VoxelBatcher,
    teamMain: number,
    teamDark: number,
    _teamLight: number,
    roofLight: number,
    frontDir: number
  ): void {
    b.add(0, 0.1, 0, 3.24, 0.2, 3.24, PALETTE.plinthStone);
    b.add(0, 0.24, 0, 3.04, 0.1, 3.04, PALETTE.stoneWall);
    b.add(0, 0.07, frontDir * 1.76, 1.44, 0.14, 0.42, PALETTE.stoneTrim);
    b.add(0, 0.18, frontDir * 1.56, 1.32, 0.12, 0.3, PALETTE.plinthStone);

    b.add(0, 1.12, 0, 2.74, 1.7, 2.64, PALETTE.creamBuilding);
    b.add(0, 1.06, 0, 2.84, 0.1, 2.74, PALETTE.stoneTrim);
    b.add(0, 1.94, 0, 2.88, 0.16, 2.78, teamMain);

    for (const [bx, bz] of [
      [-1.26, -1.2],
      [1.26, -1.2],
      [-1.26, 1.2],
      [1.26, 1.2]
    ]) {
      b.add(bx, 1.32, bz, 0.44, 2.08, 0.44, PALETTE.stoneWall);
      b.add(bx, 2.4, bz, 0.54, 0.14, 0.54, teamDark);
      b.add(bx, 2.52, bz, 0.42, 0.12, 0.42, teamMain);
      b.add(bx, 2.64, bz, 0.18, 0.12, 0.18, PALETTE.gold);
    }

    for (const wx of [-0.76, 0.76]) {
      for (const zSide of [-1, 1]) {
        const wz = zSide * 1.33;
        b.add(wx, 1.14, wz, 0.38, 0.72, 0.08, PALETTE.glassTeal, { roughness: 0.2 });
        b.add(wx - 0.08, 1.26, wz + zSide * 0.02, 0.1, 0.24, 0.05, PALETTE.glassHighlight, {
          castShadow: false
        });
        b.add(wx, 1.14, wz + zSide * 0.02, 0.05, 0.72, 0.05, PALETTE.stoneTrim, { castShadow: false });
        b.add(wx, 1.14, wz + zSide * 0.02, 0.38, 0.05, 0.05, PALETTE.stoneTrim, { castShadow: false });
      }
    }

    b.add(0, 0.72, frontDir * 1.34, 0.88, 0.94, 0.18, PALETTE.stoneWall);
    b.add(-0.18, 0.68, frontDir * 1.4, 0.28, 0.78, 0.1, PALETTE.barkWood);
    b.add(0.18, 0.68, frontDir * 1.4, 0.28, 0.78, 0.1, PALETTE.barkWood);
    b.add(0, 1.24, frontDir * 1.38, 1.02, 0.14, 0.26, teamMain);

    for (let step = 0; step < 4; step++) {
      const w = 2.94 - step * 0.28;
      const d = 2.84 - step * 0.28;
      const ry = 2.08 + step * 0.14;
      b.add(0, ry, 0, w, 0.14, d, step === 0 ? teamDark : step % 2 === 1 ? teamMain : roofLight);
    }

    // Elevated stone parapet terrace + closed low slate cupola hatch
    b.add(0, 2.74, 0, 1.66, 0.14, 1.66, PALETTE.stoneWall);
    b.add(0, 2.84, -0.78, 1.66, 0.1, 0.1, PALETTE.stoneTrim);
    b.add(0, 2.84, 0.78, 1.66, 0.1, 0.1, PALETTE.stoneTrim);
    b.add(-0.78, 2.84, 0, 0.1, 0.1, 1.46, PALETTE.stoneTrim);
    b.add(0.78, 2.84, 0, 0.1, 0.1, 1.46, PALETTE.stoneTrim);
    b.add(0, 2.85, 0, 1.06, 0.08, 1.06, PALETTE.slate);
    b.add(0, 2.93, 0, 0.78, 0.1, 0.78, teamDark);
    b.add(0, 3.01, 0, 0.36, 0.08, 0.36, PALETTE.goldDark);
  }

  private buildRubble(teamMain: number, teamDark: number): void {
    const rb = new VoxelBatcher();
    const isKing = this.role === 'king';
    const scale = isKing ? 1.22 : 1.0;

    // 1. Charred scorched crater footprint + cracked stone foundation slab
    rb.add(0, 0.06, 0, 2.86 * scale, 0.08, 2.86 * scale, PALETTE.charcoal, {
      roughness: 0.96,
      castShadow: false
    });
    rb.add(0, 0.13, 0, 2.52 * scale, 0.16, 2.52 * scale, PALETTE.plinthDark, { roughness: 0.95 });
    rb.add(0, 0.18, 0, 2.18 * scale, 0.14, 2.18 * scale, PALETTE.slate, { roughness: 0.94 });

    // 2. Uneven shattered masonry corner stumps & broken parapet walls
    const stumps: [number, number, number, number, number, number, number, number][] = [
      [-0.88, 0.38, -0.84, 0.56, 0.48, 0.52, PALETTE.stoneWall, 0.12],
      [0.86, 0.34, -0.82, 0.52, 0.4, 0.48, PALETTE.creamShade, -0.18],
      [-0.84, 0.32, 0.86, 0.48, 0.36, 0.54, PALETTE.stoneWall, -0.15],
      [0.84, 0.42, 0.84, 0.58, 0.54, 0.5, PALETTE.plinthStone, 0.22],
      [0.04, 0.3, -0.92, 0.78, 0.28, 0.32, PALETTE.stoneTrim, 0.08],
      [-0.12, 0.28, 0.92, 0.72, 0.24, 0.34, PALETTE.stoneWall, -0.1]
    ];
    for (const [x, y, z, w, h, d, col, ry] of stumps) {
      rb.add(x * scale, y, z * scale, w * scale, h * scale, d * scale, col, { rotY: ry });
    }

    // 3. Central mound of tumbled masonry blocks, shattered team roof shards & charred timber
    const debris: [number, number, number, number, number, number, number, number][] = [
      [-0.36, 0.34, -0.28, 0.52, 0.34, 0.46, PALETTE.stoneWall, 0.48],
      [0.34, 0.38, 0.24, 0.48, 0.38, 0.44, PALETTE.creamShade, -0.62],
      [-0.08, 0.42, 0.42, 0.54, 0.26, 0.42, teamMain, 0.35],
      [0.44, 0.3, -0.36, 0.46, 0.24, 0.38, teamDark, -0.45],
      [-0.56, 0.28, 0.26, 0.42, 0.28, 0.38, PALETTE.pebbleGray, 0.88],
      [0.18, 0.36, -0.14, 0.44, 0.3, 0.36, PALETTE.slate, -0.3],
      [-0.24, 0.28, 0.08, 0.68, 0.16, 0.2, PALETTE.barkDark, 0.72],
      [0.32, 0.26, -0.02, 0.62, 0.15, 0.18, PALETTE.barkWood, -0.92],
      [-0.48, 0.24, -0.58, 0.36, 0.22, 0.34, PALETTE.stoneTrim, 0.54],
      [0.58, 0.24, 0.56, 0.38, 0.22, 0.32, teamMain, -0.78]
    ];
    for (const [x, y, z, w, h, d, col, ry] of debris) {
      rb.add(x * scale, y, z * scale, w * scale, h * scale, d * scale, col, { rotY: ry });
    }

    // 4. Outer spilled rubble stones & pebble chunks breaking outside the plinth edge
    const pebbles: [number, number, number, number, number][] = [
      [-1.34, 0.14, -0.42, 0.34, PALETTE.stoneWall],
      [1.36, 0.14, 0.38, 0.32, PALETTE.pebbleGray],
      [-0.52, 0.13, 1.38, 0.3, PALETTE.creamShade],
      [0.48, 0.13, -1.36, 0.32, PALETTE.stoneTrim],
      [-1.24, 0.12, 1.12, 0.28, PALETTE.slate],
      [1.26, 0.12, -1.14, 0.26, PALETTE.stoneWall],
      [0.14, 0.11, 1.48, 0.24, teamDark],
      [-1.44, 0.11, 0.28, 0.22, PALETTE.pebbleGray]
    ];
    for (const [x, y, z, s, col] of pebbles) {
      rb.add(x * scale, y, z * scale, s * scale, s * 0.62 * scale, s * 0.9 * scale, col, {
        rotY: x * 1.3 + z
      });
    }

    // 5. Subtle glowing scorched embers nestled inside the crater center
    rb.add(-0.08 * scale, 0.27, -0.06 * scale, 0.24, 0.1, 0.22, 0xf97316, {
      emissive: 0xf97316,
      emissiveIntensity: 0.7,
      roughness: 0.4,
      castShadow: false
    });
    rb.add(0.24 * scale, 0.25, 0.14 * scale, 0.18, 0.08, 0.18, PALETTE.goldDark, {
      emissive: 0xea580c,
      emissiveIntensity: 0.55,
      roughness: 0.4,
      castShadow: false
    });

    rb.build(this.rubbleGroup);
  }

  public update(
    tower: TowerSnapshot,
    dt: number,
    timeSec: number,
    onSmoke?: (worldPos: THREE.Vector3) => void,
    onKingWake?: (tower: TowerSnapshot) => void
  ): void {
    const justWoke = this.role === 'king' && !this.currentAwake && tower.awake;
    this.currentAwake = tower.awake;
    if (justWoke) {
      this.wakeSpringAge = 0;
      onKingWake?.(tower);
    }

    // White damage drain: hold pre-hit HP chunk for 0.12s, then drain smoothly down
    if (tower.hp < this.lastHp) {
      if (this.drainHp < this.lastHp) {
        this.drainHp = this.lastHp;
      }
      this.drainHoldTimer = 0.12;
      this.hitFlash = 0.08;
      this.recoil = 1.0;
    } else if (tower.hp > this.drainHp) {
      this.drainHp = tower.hp;
      this.drainHoldTimer = 0;
    }
    this.lastHp = tower.hp;

    if (this.drainHoldTimer > 0) {
      this.drainHoldTimer = Math.max(0, this.drainHoldTimer - dt);
    } else if (this.drainHp > tower.hp) {
      const rate = Math.max(tower.maxHp * 0.55, (this.drainHp - tower.hp) * 6.0);
      this.drainHp = Math.max(tower.hp, this.drainHp - rate * dt);
    }

    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.recoil = Math.max(0, this.recoil - dt * 5);

    const collapsed = tower.destroyed || this.visualCollapsed;
    if (collapsed) {
      if (!this.rubbleBuilt) {
        this.rubbleSmokeRemaining = 24.0;
        this.rubbleSmokeTimer = 0.08;
      }
      this.ensureRubbleBuilt();
      setJointRigHitFlash(this.glbRig, false);
      this.setFallbackHitFlash(false);
    }
    this.intactGroup.visible = !collapsed;
    this.rubbleGroup.visible = collapsed;
    if (collapsed) {
      if (this.rubbleSmokeRemaining > 0 && onSmoke) {
        this.rubbleSmokeRemaining = Math.max(0, this.rubbleSmokeRemaining - dt);
        this.rubbleSmokeTimer -= dt;
        if (this.rubbleSmokeTimer <= 0) {
          this.rubbleSmokeTimer = this.rubbleSmokeRemaining > 19.5 ? 0.28 : 0.72;
          tmpSmokePos.set(
            this.group.position.x + (Math.random() - 0.5) * 0.85,
            0.48 * TOWER_VISUAL_SCALE,
            this.group.position.z + (Math.random() - 0.5) * 0.85
          );
          onSmoke(tmpSmokePos);
        }
      }
      return;
    }

    // Zero-clone pure-white hit flash on damage
    if (this.glbRig) {
      setJointRigHitFlash(this.glbRig, this.hitFlash > 0);
    } else {
      this.setFallbackHitFlash(this.hitFlash > 0);
    }

    const shake = this.recoil * 0.06;
    this.intactGroup.position.set(
      (Math.random() - 0.5) * shake,
      -this.recoil * 0.05,
      (Math.random() - 0.5) * shake
    );

    if (this.role === 'king' && this.awakeRing) {
      this.awakeRing.visible = tower.awake;
      if (tower.awake) {
        const wakePulse =
          this.wakeSpringAge >= 0 && this.wakeSpringAge < 0.65
            ? 1 + Math.sin((this.wakeSpringAge / 0.65) * Math.PI) * 0.18
            : 1 + Math.sin(timeSec * 5) * 0.04;
        this.awakeRing.scale.set(wakePulse, 1, wakePulse);
      }
    }

    if (tower.awake && tower.targetX !== undefined && tower.targetY !== undefined) {
      worldToThreeInto(tower.targetX, tower.targetY, 0, tmpTargetPos);
      const dx = tmpTargetPos.x - this.group.position.x;
      const dz = tmpTargetPos.z - this.group.position.z;
      const desiredYaw = Math.atan2(dx, dz);
      this.turretYaw = lerpAngle(this.turretYaw, desiredYaw, Math.min(1, dt * 12));
    } else if (tower.awake) {
      const defaultYaw = tower.owner === 0 ? Math.PI : 0;
      const idleScan = defaultYaw + Math.sin(timeSec * 1.1 + (this.isMine ? 0 : 1.5)) * 0.25;
      this.turretYaw = lerpAngle(this.turretYaw, idleScan, Math.min(1, dt * 3));
    }

    // Advance spring-overshoot rise timer when King Tower wakes up
    const WAKE_SPRING_DUR = 0.65;
    let springNorm = -1;
    let springPopScale = 1.0;
    if (this.wakeSpringAge >= 0) {
      this.wakeSpringAge += dt;
      if (this.wakeSpringAge >= WAKE_SPRING_DUR) {
        this.wakeSpringAge = -1;
      } else {
        const u = this.wakeSpringAge / WAKE_SPRING_DUR;
        // Underdamped spring: rises briskly past 1.0 (~1.24 overshoot) and settles cleanly
        springNorm = 1 - Math.exp(-7.2 * u) * Math.cos(u * Math.PI * 2.5);
        springPopScale = 1 + Math.sin(Math.min(1, u * 2.4) * Math.PI) * 0.12 * (1 - u);
      }
    }

    if (this.glbRig) {
      if (this.role === 'king' && this.glbRig.turret) {
        const restY = this.glbRig.rest.turret?.pos.y ?? 2.82;
        if (springNorm >= 0 && tower.awake) {
          this.glbRig.turret.position.y = restY - 0.72 + 0.72 * springNorm;
          this.glbRig.turret.scale.setScalar(springPopScale);
          this.glbRig.turret.visible = true;
        } else {
          const targetY = tower.awake ? restY : restY - 0.72;
          this.glbRig.turret.position.y +=
            (targetY - this.glbRig.turret.position.y) * Math.min(1, dt * 8);
          this.glbRig.turret.scale.setScalar(1);
          this.glbRig.turret.visible =
            tower.awake || this.glbRig.turret.position.y > restY - 0.62;
        }
      }

      if (this.glbRig.turret) {
        this.glbRig.turret.rotation.y = this.turretYaw - this.baseFacingYaw;
      }

      if (this.glbRig.barrel) {
        const restZ = this.glbRig.rest.barrel?.pos.z ?? 0.2;
        const kick = tower.attackAnim > 0 ? Math.sin((tower.attackAnim / 0.22) * Math.PI) * 0.26 : 0;
        this.glbRig.barrel.position.z = restZ - kick;
      }
      if (this.glbMuzzleFlash) {
        this.glbMuzzleFlash.visible = tower.attackAnim > 0.12;
      }
    } else if (this.fallbackBuilt) {
      if (this.role === 'king') {
        if (springNorm >= 0 && tower.awake) {
          this.turretPivot.position.y = this.baseTurretY - 0.85 + 0.85 * springNorm;
          this.turretPivot.scale.setScalar(springPopScale);
          this.turretPivot.visible = true;
        } else {
          const targetY = tower.awake ? this.baseTurretY : this.baseTurretY - 0.85;
          this.turretPivot.position.y +=
            (targetY - this.turretPivot.position.y) * Math.min(1, dt * 8);
          this.turretPivot.scale.setScalar(1);
          this.turretPivot.visible =
            tower.awake || this.turretPivot.position.y > this.baseTurretY - 0.75;
        }
      }

      this.turretPivot.rotation.y = this.turretYaw;
      const kick = tower.attackAnim > 0 ? Math.sin((tower.attackAnim / 0.22) * Math.PI) * 0.28 : 0;
      this.barrelGroup.position.z = 0.24 - kick;
      if (this.muzzleFlash) {
        this.muzzleFlash.visible = tower.attackAnim > 0.12;
      }
    }

    if (tower.hp < tower.maxHp * 0.5 && onSmoke) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.22;
        tmpSmokePos.set(
          this.group.position.x + (Math.random() - 0.5) * 0.62,
          2.45 * TOWER_VISUAL_SCALE,
          this.group.position.z + (Math.random() - 0.5) * 0.62
        );
        onSmoke(tmpSmokePos);
      }
    }
  }
}
