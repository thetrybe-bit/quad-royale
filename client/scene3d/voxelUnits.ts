import * as THREE from 'three';
import type { Side, TrapSnapshot, UnitKind, UnitSnapshot } from '../../shared/types.js';
import { getTerrainHeight } from './campusMap.js';
import {
  disposeLoadedJointRig,
  getCachedModelSync,
  getHitFlashMaterial,
  instantiateCustomModel,
  setJointRigHitFlash,
  tryLoadCustomModel,
  type LoadedJointRig
} from './modelLoader.js';
import { getBoxGeo, makeBox, PALETTE } from './palette.js';

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function getStunRingHeight(kind: UnitKind): number {
  switch (kind) {
    case 'club_drone':
      return 0.62; // bodyGroup already hovers at y=2.0 -> world ~2.62
    case 'wild_dog':
    case 'weak_wild_dog':
    case 'buyi_wild_dog':
      return 0.96;
    case 'buyi_kennel':
      return 1.62;
    case 'campus_tesla':
      return 2.15;
    case 'disco_zombie':
      return 2.05;
    case 'pe_juggernaut':
      return 1.72;
    default:
      return 1.55;
  }
}

const RESETTABLE_JOINTS = [
  'body',
  'head',
  'jaw',
  'armL',
  'armR',
  'legL',
  'legR',
  'legFL',
  'legFR',
  'legBL',
  'legBR',
  'tail',
  'barrel'
] as const;

export class VoxelUnitRig {
  public readonly group = new THREE.Group();
  private bodyGroup = new THREE.Group();
  private proceduralGroup = new THREE.Group();
  private glbRig: LoadedJointRig | null = null;
  private proceduralBuilt = false;
  private fallbackMeshes: THREE.Mesh[] = [];
  private fallbackOrigMats: (THREE.Material | THREE.Material[])[] = [];
  private fallbackFlashing = false;
  private disposed = false;
  private ownedGeos: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];

  private headPivot = new THREE.Group();
  private jawPivot = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private legBL = new THREE.Group();
  private legBR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private tailPivot = new THREE.Group();
  private rotors: THREE.Group[] = [];
  private radarRing: THREE.Mesh | null = null;
  private teslaArcs: THREE.Mesh[] = [];

  public readonly kind: UnitKind;
  public readonly radius: number;
  public readonly isMine: boolean;
  public readonly isAir: boolean;
  public readonly isBuilding: boolean;
  public readonly isHeavy: boolean;
  public readonly stunHeight: number;
  public readonly chargeAuraRadius: number;
  private owner: Side;
  private currentYaw: number;
  private glbTurretYaw: number;
  public visX: number;
  public visY: number;
  public groundY: number;
  public bodyElevation = 0;
  public isCharging = false;
  public isStunned = false;
  public deployScale = 1.0;
  public shadowScale = 1.0;
  public deathScale = 1.0;
  public lastHp: number;
  public drainHp: number;
  private drainHoldTimer = 0;
  public get trailHp(): number {
    return this.drainHp;
  }
  private walkPhase = Math.random() * Math.PI * 2;
  private hitFlash = 0;
  private dropAge = 0;
  private hasDropLanding: boolean;
  private dropLanded: boolean;
  private dropFallDur: number;
  private dropBounceDur: number;
  private dropHeight: number;

  constructor(unit: UnitSnapshot, isMine: boolean) {
    this.kind = unit.kind;
    this.radius = unit.radius;
    this.owner = unit.owner;
    this.isMine = isMine;
    this.isAir = unit.layer === 'air';
    this.isBuilding = unit.layer === 'building';
    this.isHeavy =
      unit.kind === 'pe_juggernaut' ||
      unit.kind === 'disco_zombie' ||
      unit.kind === 'buyi_kennel';
    this.stunHeight = getStunRingHeight(unit.kind);
    this.chargeAuraRadius =
      unit.kind === 'buyi_wild_dog' ? 0.56 : unit.kind === 'roller_charger' ? 0.72 : 0;
    this.glbTurretYaw = unit.owner === 0 ? Math.PI : 0;
    this.currentYaw =
      unit.layer === 'building'
        ? unit.owner === 0
          ? Math.PI
          : 0
        : Math.atan2(Math.cos(unit.facing), Math.sin(unit.facing));
    this.visX = unit.x;
    this.visY = unit.y;
    this.lastHp = unit.hp;
    this.drainHp = unit.hp;
    this.isCharging = unit.charging;
    this.isStunned = unit.stunTimer > 0;

    // Trigger Supercell air-drop landing slam for newly deployed units/buildings
    this.hasDropLanding = unit.deployTimer > 0;
    this.dropLanded = !this.hasDropLanding;
    const isQuickSummon = unit.maxDeployTime < 0.5;
    this.dropFallDur = this.isAir ? 0.36 : isQuickSummon ? 0.13 : 0.2;
    this.dropBounceDur = this.isAir ? 0 : isQuickSummon ? 0.16 : 0.22;
    this.dropHeight = this.isAir ? 2.1 : isQuickSummon ? 1.05 : 1.8;
    this.shadowScale = this.hasDropLanding ? 0.36 : 1.0;

    this.groundY = getTerrainHeight(unit.x, unit.y);
    this.group.position.set(unit.x - 9, this.isAir ? 0 : this.groundY, unit.y - 16);
    this.bodyGroup.rotation.y = this.currentYaw;

    // Shared auxiliary visuals required by both GLB and procedural fallback
    if (unit.kind === 'club_drone') {
      this.bodyGroup.position.y = 2.0;
      this.bodyElevation = 2.0;
      this.attachRadarRing(unit.detectRadius ?? 4.5);
    } else if (unit.kind === 'campus_tesla') {
      this.attachTeslaArcs();
    }

    this.group.add(this.bodyGroup);

    // Lazy fallback: only construct procedural voxel mesh tree when GLB is not yet cached
    const cached = getCachedModelSync(unit.kind);
    if (cached) {
      this.attachGlb(cached);
    } else {
      const teamColor = isMine ? PALETTE.blueMain : PALETTE.redMain;
      this.buildProceduralFallback(unit, teamColor);
      void tryLoadCustomModel(unit.kind).then((tpl) => {
        if (tpl && !this.disposed) this.attachGlb(tpl);
      });
    }
  }

  private buildProceduralFallback(unit: UnitSnapshot, teamColor: number): void {
    if (this.proceduralBuilt) return;
    this.proceduralBuilt = true;
    this.bodyGroup.add(this.proceduralGroup);

    switch (unit.kind) {
      case 'wild_dog':
        this.buildDog('wild', teamColor);
        break;
      case 'weak_wild_dog':
        this.buildDog('weak', teamColor);
        break;
      case 'buyi_wild_dog':
        this.buildDog('buyi', teamColor);
        break;
      case 'buyi_kennel':
        this.buildBuyiKennel(teamColor);
        break;
      case 'disco_zombie':
        this.buildDiscoZombie(teamColor);
        break;
      case 'roller_charger':
        this.buildRollerCharger(teamColor);
        break;
      case 'club_drone':
        this.buildClubDrone(teamColor);
        break;
      case 'pe_juggernaut':
        this.buildPeJuggernaut(teamColor);
        break;
      case 'archery_senior':
        this.buildArcherySenior(teamColor);
        break;
      case 'campus_tesla':
        this.buildCampusTesla(teamColor);
        break;
      default:
        this.buildPeJuggernaut(teamColor);
    }

    this.proceduralGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        this.fallbackMeshes.push(mesh);
        this.fallbackOrigMats.push(mesh.material);
      }
    });
  }

  private attachRadarRing(detectRadius: number): void {
    const radGeo = new THREE.RingGeometry(detectRadius - 0.1, detectRadius, 48);
    radGeo.rotateX(-Math.PI / 2);
    const radMat = new THREE.MeshBasicMaterial({
      color: this.isMine ? PALETTE.cyanGlow : PALETTE.redLight,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.ownedGeos.push(radGeo);
    this.ownedMats.push(radMat);
    this.radarRing = new THREE.Mesh(radGeo, radMat);
    this.radarRing.position.y = Math.max(0.095, this.groundY + 0.028);
    this.group.add(this.radarRing);
  }

  private attachTeslaArcs(): void {
    for (let i = 0; i < 3; i++) {
      const arc = makeBox(0.14, 0.14, 0.14, PALETTE.cyanGlow, {
        emissive: PALETTE.cyanGlow,
        emissiveIntensity: 1.2,
        castShadow: false
      });
      arc.position.set(0, 2.08, 0);
      this.bodyGroup.add(arc);
      this.teslaArcs.push(arc);
    }
  }

  private setFallbackHitFlash(active: boolean): void {
    if (!this.proceduralBuilt || this.fallbackFlashing === active) return;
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
    const rig = instantiateCustomModel(template, this.kind, this.isMine);
    this.glbRig = rig;
    this.bodyGroup.add(rig.root);
    if (this.proceduralBuilt) {
      this.setFallbackHitFlash(false);
      this.proceduralGroup.visible = false;
    }

    if (this.kind === 'campus_tesla' || this.kind === 'buyi_kennel') {
      this.bodyGroup.rotation.y = this.owner === 0 ? Math.PI : 0;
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
  }

  private resetGlbJoints(rig: LoadedJointRig): void {
    for (const key of RESETTABLE_JOINTS) {
      const obj = rig[key];
      const r = rig.rest[key];
      if (obj && r) {
        obj.position.copy(r.pos);
        obj.rotation.copy(r.rot);
      }
    }
    if (rig.body) {
      rig.body.scale.set(1, 1, 1);
    }
  }

  private buildDog(variant: 'wild' | 'weak' | 'buyi', teamColor: number): void {
    const isWeak = variant === 'weak';
    const isBuyi = variant === 'buyi';
    const furMain = isWeak ? 0xa3c99a : isBuyi ? 0xd49b54 : 0xc67d3b;
    const furDark = isWeak ? 0x5c7d56 : isBuyi ? 0x221f1d : 0x78431b;
    const collarCol = isWeak ? 0x34d399 : isBuyi ? 0xc83e3b : teamColor;

    const torso = makeBox(0.46, 0.36, 0.72, furMain);
    torso.position.set(0, 0.42, 0);
    this.proceduralGroup.add(torso);

    if (isBuyi) {
      // Buyi batik vest + white diamond trim + crimson hem on procedural fallback
      const vestCol = this.isMine ? 0x1e3a8a : 0x7f1d1d;
      const vest = makeBox(0.5, 0.38, 0.42, vestCol);
      vest.position.set(0, 0.43, 0.02);
      const vestTrim = makeBox(0.51, 0.08, 0.44, 0xc83e3b);
      vestTrim.position.set(0, 0.44, 0.21);
      const motif = makeBox(0.14, 0.06, 0.14, 0xf1f5f9);
      motif.position.set(0, 0.63, 0.02);
      motif.rotation.y = Math.PI / 4;
      this.proceduralGroup.add(vest, vestTrim, motif);
    }

    const collar = makeBox(
      0.5,
      0.14,
      0.16,
      collarCol,
      isWeak ? { emissive: 0x10b981, emissiveIntensity: 0.4 } : undefined
    );
    collar.position.set(0, 0.45, 0.3);
    this.proceduralGroup.add(collar);

    const makeLeg = (pivot: THREE.Group, lx: number, lz: number) => {
      pivot.position.set(lx, 0.32, lz);
      const legMesh = makeBox(0.14, 0.32, 0.14, furDark);
      legMesh.position.y = -0.16;
      pivot.add(legMesh);
      this.proceduralGroup.add(pivot);
    };
    makeLeg(this.legL, -0.16, 0.24);
    makeLeg(this.legR, 0.16, 0.24);
    makeLeg(this.legBL, -0.16, -0.24);
    makeLeg(this.legBR, 0.16, -0.24);

    this.headPivot.position.set(0, 0.56, 0.42);
    const skull = makeBox(0.42, 0.32, 0.38, furMain);
    skull.position.set(0, 0.1, 0.08);
    this.headPivot.add(skull);

    if (isBuyi) {
      const scarf = makeBox(0.44, 0.12, 0.2, this.isMine ? 0x1e3a8a : 0x7f1d1d);
      scarf.position.set(0, 0.24, -0.02);
      this.headPivot.add(scarf);
    }

    for (const ex of [-0.14, 0.14]) {
      const ear = makeBox(isBuyi ? 0.14 : 0.11, isBuyi ? 0.22 : 0.18, 0.1, furDark);
      ear.position.set(ex, 0.31, 0.02);
      this.headPivot.add(ear);

      const eye = makeBox(
        0.08,
        0.08,
        0.05,
        isWeak ? 0x34d399 : 0xffffff,
        isWeak ? { emissive: 0x34d399, emissiveIntensity: 0.9 } : undefined
      );
      eye.position.set(ex * 0.9, 0.14, 0.27);
      this.headPivot.add(eye);
    }

    const snout = makeBox(0.24, 0.12, 0.22, furDark);
    snout.position.set(0, 0.06, 0.32);
    this.headPivot.add(snout);

    this.jawPivot.position.set(0, 0.0, 0.2);
    const lowerJaw = makeBox(0.2, 0.09, 0.2, 0xfef2f2);
    lowerJaw.position.set(0, -0.04, 0.12);
    this.jawPivot.add(lowerJaw);
    this.headPivot.add(this.jawPivot);
    this.proceduralGroup.add(this.headPivot);

    this.tailPivot.position.set(0, 0.55, -0.36);
    const tail = makeBox(0.12, 0.28, 0.12, furDark);
    tail.position.set(0, 0.12, -0.08);
    tail.rotation.x = -0.5;
    this.tailPivot.add(tail);
    this.proceduralGroup.add(this.tailPivot);
  }

  private buildDiscoZombie(teamColor: number): void {
    const skin = 0x5eead4;

    for (const [pivot, lx] of [
      [this.legL, -0.18],
      [this.legR, 0.18]
    ] as [THREE.Group, number][]) {
      pivot.position.set(lx, 0.45, 0);
      const pants = makeBox(0.22, 0.34, 0.22, PALETTE.charcoal);
      pants.position.y = -0.17;
      const shoe = makeBox(0.24, 0.12, 0.3, PALETTE.stoneTrim);
      shoe.position.set(0, -0.39, 0.04);
      pivot.add(pants, shoe);
      this.proceduralGroup.add(pivot);
    }

    const torso = makeBox(0.62, 0.62, 0.38, teamColor);
    torso.position.y = 0.78;
    this.proceduralGroup.add(torso);

    const stripe = makeBox(0.2, 0.58, 0.4, PALETTE.stoneTrim);
    stripe.position.y = 0.78;
    this.proceduralGroup.add(stripe);

    this.headPivot.position.set(0, 1.12, 0);
    const head = makeBox(0.5, 0.48, 0.48, skin);
    head.position.y = 0.24;
    const band = makeBox(0.53, 0.1, 0.51, PALETTE.redMain);
    band.position.y = 0.36;
    this.headPivot.add(head, band);
    this.proceduralGroup.add(this.headPivot);

    for (const [pivot, ax] of [
      [this.armL, -0.38],
      [this.armR, 0.38]
    ] as [THREE.Group, number][]) {
      pivot.position.set(ax, 1.02, 0);
      const sleeve = makeBox(0.18, 0.56, 0.18, skin);
      sleeve.position.set(0, 0.34, 0);
      sleeve.rotation.z = ax < 0 ? -0.18 : 0.18;
      pivot.add(sleeve);
      this.proceduralGroup.add(pivot);
    }

    const ball = new THREE.Group();
    ball.position.set(0, 1.82, 0);
    const ballCore = makeBox(0.46, 0.46, 0.46, 0xffffff);
    const patchA = makeBox(0.48, 0.18, 0.18, PALETTE.charcoal);
    const patchB = makeBox(0.18, 0.48, 0.18, PALETTE.charcoal);
    const patchC = makeBox(0.18, 0.18, 0.48, PALETTE.charcoal);
    ball.add(ballCore, patchA, patchB, patchC);
    this.proceduralGroup.add(ball);
  }

  private buildBuyiKennel(teamColor: number): void {
    const base = makeBox(1.5, 0.24, 1.5, PALETTE.plinthStone);
    base.position.y = 0.12;
    const cabin = makeBox(1.16, 0.84, 1.12, PALETTE.barkWood);
    cabin.position.y = 0.66;
    const curtain = makeBox(0.56, 0.56, 0.1, teamColor);
    curtain.position.set(0, 0.58, 0.56);
    const roof = makeBox(1.46, 0.34, 1.38, PALETTE.slate);
    roof.position.y = 1.24;
    this.proceduralGroup.add(base, cabin, curtain, roof);
  }

  private buildRollerCharger(teamColor: number): void {
    const jacket = teamColor;

    for (const [pivot, lx] of [
      [this.legL, -0.16],
      [this.legR, 0.16]
    ] as [THREE.Group, number][]) {
      pivot.position.set(lx, 0.46, 0);
      const leg = makeBox(0.18, 0.34, 0.18, PALETTE.charcoal);
      leg.position.y = -0.17;
      const skate = makeBox(0.2, 0.12, 0.34, 0xec4899, { emissive: 0xec4899, emissiveIntensity: 0.35 });
      skate.position.set(0, -0.39, 0.04);
      pivot.add(leg, skate);
      this.proceduralGroup.add(pivot);
    }

    const torso = makeBox(0.5, 0.56, 0.34, jacket);
    torso.position.y = 0.76;
    this.proceduralGroup.add(torso);

    this.headPivot.position.set(0, 1.06, 0);
    const face = makeBox(0.42, 0.38, 0.4, 0xfbd3b5);
    face.position.y = 0.19;
    const helmet = makeBox(0.48, 0.26, 0.46, 0xec4899);
    helmet.position.y = 0.32;
    const visor = makeBox(0.44, 0.12, 0.1, PALETTE.cyanGlow, { emissive: PALETTE.cyanGlow, emissiveIntensity: 0.5 });
    visor.position.set(0, 0.24, 0.21);
    this.headPivot.add(face, helmet, visor);
    this.proceduralGroup.add(this.headPivot);

    for (const [pivot, ax] of [
      [this.armL, -0.34],
      [this.armR, 0.34]
    ] as [THREE.Group, number][]) {
      pivot.position.set(ax, 0.96, 0);
      const arm = makeBox(0.16, 0.44, 0.16, PALETTE.stoneTrim);
      arm.position.y = -0.18;
      pivot.add(arm);
      this.proceduralGroup.add(pivot);
    }
  }

  private buildClubDrone(teamColor: number): void {
    this.bodyGroup.position.y = 2.0;

    const hull = makeBox(0.64, 0.36, 0.64, PALETTE.stoneTrim);
    const cap = makeBox(0.54, 0.16, 0.54, teamColor);
    cap.position.y = 0.22;
    const eye = makeBox(0.32, 0.22, 0.12, PALETTE.cyanGlow, {
      emissive: PALETTE.cyanGlow,
      emissiveIntensity: 0.9
    });
    eye.position.set(0, 0, 0.32);
    this.proceduralGroup.add(hull, cap, eye);

    for (const [rx, rz] of [
      [-0.48, -0.48],
      [0.48, -0.48],
      [-0.48, 0.48],
      [0.48, 0.48]
    ]) {
      const arm = makeBox(0.32, 0.08, 0.12, PALETTE.slate);
      arm.position.set(rx * 0.65, 0.06, rz * 0.65);
      arm.rotation.y = Math.atan2(rx, rz);
      this.proceduralGroup.add(arm);

      const rotorPivot = new THREE.Group();
      rotorPivot.position.set(rx, 0.14, rz);
      const bladeA = makeBox(0.46, 0.03, 0.08, PALETTE.cyanGlow);
      const bladeB = makeBox(0.08, 0.03, 0.46, PALETTE.cyanGlow);
      rotorPivot.add(bladeA, bladeB);
      this.proceduralGroup.add(rotorPivot);
      this.rotors.push(rotorPivot);
    }
  }

  private buildPeJuggernaut(teamColor: number): void {
    for (const [pivot, lx] of [
      [this.legL, -0.24],
      [this.legR, 0.24]
    ] as [THREE.Group, number][]) {
      pivot.position.set(lx, 0.52, 0);
      const leg = makeBox(0.28, 0.4, 0.28, PALETTE.plinthStone);
      leg.position.y = -0.2;
      const boot = makeBox(0.3, 0.14, 0.36, PALETTE.barkWood);
      boot.position.set(0, -0.45, 0.04);
      pivot.add(leg, boot);
      this.proceduralGroup.add(pivot);
    }

    const torso = makeBox(0.84, 0.74, 0.54, teamColor);
    torso.position.y = 0.9;
    this.proceduralGroup.add(torso);

    const pads = makeBox(1.16, 0.32, 0.6, 0xf97316);
    pads.position.y = 1.16;
    this.proceduralGroup.add(pads);

    this.headPivot.position.set(0, 1.32, 0);
    const face = makeBox(0.46, 0.4, 0.44, 0xfbd3b5);
    face.position.y = 0.2;
    const helmet = makeBox(0.52, 0.28, 0.5, 0xea580c);
    helmet.position.y = 0.34;
    this.headPivot.add(face, helmet);
    this.proceduralGroup.add(this.headPivot);

    for (const [pivot, ax] of [
      [this.armL, -0.62],
      [this.armR, 0.62]
    ] as [THREE.Group, number][]) {
      pivot.position.set(ax, 1.12, 0);
      const arm = makeBox(0.26, 0.58, 0.26, 0xfbd3b5);
      arm.position.y = -0.26;
      pivot.add(arm);
      this.proceduralGroup.add(pivot);
    }
  }

  private buildArcherySenior(teamColor: number): void {
    for (const [pivot, lx] of [
      [this.legL, -0.14],
      [this.legR, 0.14]
    ] as [THREE.Group, number][]) {
      pivot.position.set(lx, 0.44, 0);
      const leg = makeBox(0.16, 0.36, 0.16, 0xfbd3b5);
      leg.position.y = -0.18;
      const shoe = makeBox(0.18, 0.1, 0.24, PALETTE.charcoal);
      shoe.position.set(0, -0.39, 0.03);
      pivot.add(leg, shoe);
      this.proceduralGroup.add(pivot);
    }

    const skirt = makeBox(0.5, 0.28, 0.36, PALETTE.blueDark);
    skirt.position.y = 0.54;
    const shirt = makeBox(0.44, 0.46, 0.3, PALETTE.stoneTrim);
    shirt.position.y = 0.88;
    const tie = makeBox(0.12, 0.24, 0.32, teamColor);
    tie.position.y = 0.92;
    this.proceduralGroup.add(skirt, shirt, tie);

    this.headPivot.position.set(0, 1.14, 0);
    const head = makeBox(0.4, 0.4, 0.38, 0xfbd3b5);
    head.position.y = 0.2;
    const hair = makeBox(0.44, 0.24, 0.42, 0x5c3a21);
    hair.position.y = 0.32;
    const ribbon = makeBox(0.18, 0.14, 0.22, 0xa855f7);
    ribbon.position.set(0, 0.32, -0.24);
    this.headPivot.add(head, hair, ribbon);
    this.proceduralGroup.add(this.headPivot);

    this.armL.position.set(-0.28, 1.02, 0.12);
    const armLMesh = makeBox(0.14, 0.14, 0.42, 0xfbd3b5);
    armLMesh.position.z = 0.22;
    const bow = makeBox(0.08, 0.72, 0.12, 0x9333ea);
    bow.position.set(0, 0, 0.44);
    this.armL.add(armLMesh, bow);
    this.proceduralGroup.add(this.armL);

    this.armR.position.set(0.28, 1.02, 0);
    const armRMesh = makeBox(0.14, 0.4, 0.14, 0xfbd3b5);
    armRMesh.position.y = -0.16;
    this.armR.add(armRMesh);
    this.proceduralGroup.add(this.armR);
  }

  private buildCampusTesla(teamColor: number): void {
    const base = makeBox(1.45, 0.35, 1.45, PALETTE.plinthStone);
    base.position.y = 0.175;
    const kiosk = makeBox(1.18, 0.85, 1.18, PALETTE.charcoal);
    kiosk.position.y = 0.78;
    const glass = makeBox(1.22, 0.38, 1.22, PALETTE.cyanGlow, {
      emissive: PALETTE.cyanGlow,
      emissiveIntensity: 0.35
    });
    glass.position.y = 0.8;
    const trim = makeBox(1.26, 0.14, 1.26, teamColor);
    trim.position.y = 1.22;
    const mast = makeBox(0.28, 0.65, 0.28, 0xd97706);
    mast.position.y = 1.58;
    const coil = makeBox(0.68, 0.2, 0.68, 0xb45309);
    coil.position.y = 1.94;
    this.proceduralGroup.add(base, kiosk, glass, trim, mast, coil);
  }

  public update(
    u: UnitSnapshot,
    dt: number,
    timeSec: number,
    onDropImpact?: (rig: VoxelUnitRig) => void
  ): void {
    const lerpAlpha = 1 - Math.exp(-18 * dt);
    const jump = Math.hypot(u.x - this.visX, u.y - this.visY);
    if (jump > 4.0) {
      this.visX = u.x;
      this.visY = u.y;
    } else {
      this.visX += (u.x - this.visX) * lerpAlpha;
      this.visY += (u.y - this.visY) * lerpAlpha;
      if (jump > 0.012 && u.deployTimer <= 0 && u.stunTimer <= 0) {
        this.walkPhase += dt * (u.charging ? 18 : 11);
      }
    }

    // White damage drain: hold pre-hit HP chunk for 0.12s, then smoothly catch up
    if (u.hp < this.lastHp) {
      if (this.drainHp < this.lastHp) {
        this.drainHp = this.lastHp;
      }
      this.drainHoldTimer = 0.12;
      this.hitFlash = 0.085;
    } else if (u.hp > this.drainHp) {
      this.drainHp = u.hp;
      this.drainHoldTimer = 0;
    }
    this.lastHp = u.hp;

    if (this.drainHoldTimer > 0) {
      this.drainHoldTimer = Math.max(0, this.drainHoldTimer - dt);
    } else if (this.drainHp > u.hp) {
      const rate = Math.max(u.maxHp * 0.65, (this.drainHp - u.hp) * 6.5);
      this.drainHp = Math.max(u.hp, this.drainHp - rate * dt);
    }

    this.hitFlash = Math.max(0, this.hitFlash - dt);

    // Zero-clone pure-white hit flash on damage
    if (this.glbRig) {
      setJointRigHitFlash(this.glbRig, this.hitFlash > 0);
    } else {
      this.setFallbackHitFlash(this.hitFlash > 0);
    }

    const groundY = getTerrainHeight(this.visX, this.visY);
    this.groundY = groundY;
    if (this.isAir) {
      this.group.position.set(this.visX - 9, 0, this.visY - 16);
      if (this.radarRing) {
        this.radarRing.position.y = Math.max(0.095, groundY + 0.028);
      }
    } else {
      this.group.position.set(this.visX - 9, groundY, this.visY - 16);
    }

    if (u.layer !== 'building') {
      const targetYaw = Math.atan2(Math.cos(u.facing), Math.sin(u.facing));
      this.currentYaw =
        jump > 4.0 ? targetYaw : lerpAngle(this.currentYaw, targetYaw, Math.min(1, dt * 16));
      this.bodyGroup.rotation.y = this.currentYaw;
    } else if (this.kind === 'campus_tesla' || this.kind === 'buyi_kennel') {
      this.bodyGroup.rotation.y = this.owner === 0 ? Math.PI : 0;
    }

    // Air-drop gravity fall + impact squash-and-stretch + shadow expansion (Supercell feel)
    let dropOffsetX = 0;
    let dropOffsetY = 0;
    let dropBankZ = 0;
    let dropScaleXZ = 1.0;
    let dropScaleY = 1.0;
    let shadowScale = 1.0;

    if (this.hasDropLanding) {
      this.dropAge += dt;
      if (this.isAir) {
        // Air units swoop smoothly from side-above into hover altitude
        if (this.dropAge < this.dropFallDur) {
          const t = this.dropAge / this.dropFallDur;
          const easeOut = 1 - (1 - t) * (1 - t) * (1 - t);
          const rem = 1 - easeOut;
          const sideDir = this.isMine ? -1 : 1;
          dropOffsetX = sideDir * 1.45 * rem;
          dropOffsetY = this.dropHeight * rem;
          dropBankZ = sideDir * -0.32 * rem;
          shadowScale = 0.36 + 0.64 * easeOut;
        } else {
          this.dropLanded = true;
          this.hasDropLanding = false;
        }
      } else if (this.dropAge < this.dropFallDur) {
        // Gravity-accelerated descent from Y + 1.8
        const f = this.dropAge / this.dropFallDur;
        const f2 = f * f;
        dropOffsetY = this.dropHeight * (1 - f2);
        dropScaleY = 1.0 + 0.1 * f;
        dropScaleXZ = 1.0 - 0.05 * f;
        shadowScale = 0.36 + 0.64 * f2;
      } else {
        if (!this.dropLanded) {
          this.dropLanded = true;
          onDropImpact?.(this);
        }
        const bAge = this.dropAge - this.dropFallDur;
        if (bAge < this.dropBounceDur) {
          const b = bAge / this.dropBounceDur;
          if (b < 0.38) {
            // Impact squash: scaleY 1.0 -> 0.84, scaleXZ 1.0 -> 1.12
            const p = Math.sin((b / 0.38) * (Math.PI / 2));
            dropScaleY = 1.0 - 0.16 * p;
            dropScaleXZ = 1.0 + 0.12 * p;
            shadowScale = 1.0 + 0.1 * p;
          } else if (b < 0.72) {
            // Elastic overshoot rebound: scaleY 0.84 -> 1.06, scaleXZ 1.12 -> 0.97
            const p = (b - 0.38) / 0.34;
            const s = p * p * (3 - 2 * p);
            dropScaleY = 0.84 + 0.22 * s;
            dropScaleXZ = 1.12 - 0.15 * s;
            shadowScale = 1.1 - 0.12 * s;
          } else {
            // Settle cleanly back to 1.0
            const p = (b - 0.72) / 0.28;
            const s = p * p * (3 - 2 * p);
            dropScaleY = 1.06 - 0.06 * s;
            dropScaleXZ = 0.97 + 0.03 * s;
            shadowScale = 0.98 + 0.02 * s;
          }
        } else {
          this.hasDropLanding = false;
        }
      }
    }

    // Subtle anticipation pulse while deployTimer > 0 (after landing)
    const deployPulse =
      u.deployTimer > 0 && this.dropLanded ? 1 + Math.sin(timeSec * 15) * 0.028 : 1.0;
    this.deployScale = this.dropLanded ? deployPulse : Math.max(0.45, shadowScale);
    this.shadowScale = shadowScale;
    this.deathScale = 1.0;

    const hitScale = this.hitFlash > 0 ? 1.08 : 1.0;
    const baseScale = this.glbRig
      ? 1.0
      : this.kind === 'weak_wild_dog'
        ? 0.78
        : this.kind === 'wild_dog'
          ? 0.96
          : 1.0;
    const commonScale = baseScale * hitScale * deployPulse;
    this.bodyGroup.scale.set(
      commonScale * dropScaleXZ,
      commonScale * dropScaleY,
      commonScale * dropScaleXZ
    );

    this.isStunned = u.stunTimer > 0;
    this.isCharging = u.charging;

    const atkWave = u.attackAnim > 0 ? Math.sin((u.attackAnim / 0.25) * Math.PI) : 0;
    const isMoving = jump > 0.01 && u.deployTimer <= 0 && u.stunTimer <= 0 && u.attackAnim <= 0;
    const legSwing = isMoving ? Math.sin(this.walkPhase) * 0.65 : 0;

    // Reset base elevation before rig animations so additive dropOffsetY can never accumulate
    this.bodyGroup.position.y = this.isAir ? 2.0 : 0;
    if (this.glbRig) {
      this.updateGlbAnimation(u, dt, timeSec, atkWave, isMoving, legSwing);
    } else if (this.proceduralBuilt) {
      this.updateProceduralAnimation(u, dt, timeSec, atkWave, isMoving, legSwing);
    }

    // Apply air-drop elevation / aerial swoop offset after rig animations set base bodyGroup.position.y
    this.bodyGroup.position.x = dropOffsetX;
    this.bodyGroup.position.y += dropOffsetY;
    this.bodyGroup.rotation.z = dropBankZ;
    this.bodyElevation = this.bodyGroup.position.y;
  }

  /**
   * 0.25s lightweight death dissipation animation (pop + shrink/tumble, zero material clone).
   */
  public updateDying(dt: number, progress: number): void {
    const t = Math.max(0, Math.min(1, progress));
    this.isCharging = false;
    this.isStunned = false;
    if (this.radarRing) this.radarRing.visible = false;

    const flashActive = t < 0.28;
    if (this.glbRig) {
      setJointRigHitFlash(this.glbRig, flashActive);
    } else {
      this.setFallbackHitFlash(flashActive);
    }

    const pop = 1 + Math.sin(t * Math.PI) * 0.16;
    const s = Math.max(0.01, (1 - t * t) * pop);
    this.deathScale = s;
    const baseScale = this.glbRig
      ? 1.0
      : this.kind === 'weak_wild_dog'
        ? 0.78
        : this.kind === 'wild_dog'
          ? 0.96
          : 1.0;

    if (this.isBuilding) {
      this.bodyGroup.scale.set(baseScale * (1 + t * 0.12), baseScale * s, baseScale * (1 + t * 0.12));
    } else {
      this.bodyGroup.scale.setScalar(baseScale * s);
      this.bodyGroup.position.y += (0.85 - t * 2.1) * dt;
      this.bodyGroup.rotation.z += dt * 4.5;
    }
    this.bodyElevation = this.bodyGroup.position.y;
  }

  private applyKennelSummonMotion(target: THREE.Object3D, u: UnitSnapshot, timeSec: number): void {
    // Gentle lantern/roof breathing + summon anticipation squash & post-spawn pop
    let sx = 1;
    let sy = 1;
    let sz = 1;
    let rotZ = 0;

    if (u.deployTimer <= 0 && u.stunTimer <= 0) {
      const breath = Math.sin(timeSec * 2.6) * 0.014;
      sy += breath;
      sx -= breath * 0.5;
      sz -= breath * 0.5;

      if (u.summonTimer > 0 && u.summonTimer < 0.72) {
        const pre = 1 - u.summonTimer / 0.72;
        const squash = Math.sin(pre * Math.PI);
        sx += squash * 0.075;
        sy -= squash * 0.065;
        sz += squash * 0.075;
        rotZ = Math.sin(pre * Math.PI * 3) * 0.042;
      } else if (u.summonTimer > 5.45) {
        const post = Math.min(1, (5.8 - u.summonTimer) / 0.35);
        const pop = Math.sin(post * Math.PI);
        sx -= pop * 0.05;
        sy += pop * 0.085;
        sz -= pop * 0.05;
      }
    }

    target.scale.set(sx, sy, sz);
    target.rotation.z = rotZ;
  }

  private updateGlbAnimation(
    u: UnitSnapshot,
    dt: number,
    timeSec: number,
    atkWave: number,
    isMoving: boolean,
    legSwing: number
  ): void {
    const rig = this.glbRig!;
    this.resetGlbJoints(rig);

    if (
      this.kind === 'wild_dog' ||
      this.kind === 'weak_wild_dog' ||
      this.kind === 'buyi_wild_dog'
    ) {
      this.bodyGroup.position.y = 0;
      if (rig.legFL) rig.legFL.rotation.x += legSwing;
      if (rig.legBR) rig.legBR.rotation.x += legSwing;
      if (rig.legFR) rig.legFR.rotation.x -= legSwing;
      if (rig.legBL) rig.legBL.rotation.x -= legSwing;
      if (rig.body) {
        rig.body.position.y += isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.11 : 0;
        if (this.kind === 'buyi_wild_dog' && u.charging) {
          rig.body.rotation.x += 0.14;
        }
      }
      if (rig.jaw) {
        rig.jaw.rotation.x +=
          u.attackAnim > 0 ? atkWave * 0.8 : 0.1 + Math.abs(Math.sin(u.bitePhase)) * 0.14;
      }
      if (rig.head) {
        rig.head.rotation.x -= atkWave * 0.12;
      }
      if (rig.tail) {
        rig.tail.rotation.y += Math.sin(timeSec * 12) * 0.45;
      }
    } else if (this.kind === 'buyi_kennel') {
      this.bodyGroup.position.y = 0;
      if (rig.body) {
        this.applyKennelSummonMotion(rig.body, u, timeSec);
      }
    } else if (this.kind === 'disco_zombie') {
      this.bodyGroup.position.y = 0;
      if (rig.legL) rig.legL.rotation.x += legSwing;
      if (rig.legR) rig.legR.rotation.x -= legSwing;
      const sway = Math.sin(u.dancePhase) * 0.14;
      if (rig.armL) rig.armL.rotation.z += sway;
      if (rig.armR) rig.armR.rotation.z += sway;
      if (rig.head) rig.head.rotation.z -= sway * 0.7;
      if (rig.body) {
        rig.body.position.y += Math.abs(Math.cos(u.dancePhase)) * 0.08;
        rig.body.rotation.x += atkWave * 0.22;
      }
    } else if (this.kind === 'club_drone') {
      this.bodyGroup.position.y = 2.0 + Math.sin(timeSec * 4.5) * 0.14;
      const dRot = dt * (u.attackAnim > 0 ? 34 : 22);
      if (rig.rotorFL) rig.rotorFL.rotation.y += dRot;
      if (rig.rotorFR) rig.rotorFR.rotation.y += dRot;
      if (rig.rotorBL) rig.rotorBL.rotation.y += dRot;
      if (rig.rotorBR) rig.rotorBR.rotation.y += dRot;
      if (rig.turret) {
        rig.turret.rotation.y = Math.sin(timeSec * 1.8) * 0.55;
      }
      if (this.radarRing) {
        this.radarRing.visible = u.deployTimer <= 0;
        const pulse = 0.96 + Math.sin(timeSec * 4) * 0.04;
        this.radarRing.scale.set(pulse, 1, pulse);
      }
    } else if (this.kind === 'campus_tesla') {
      this.bodyGroup.position.y = 0;
      const bodyYaw = this.owner === 0 ? Math.PI : 0;
      const desiredWorldYaw = Math.atan2(Math.cos(u.facing), Math.sin(u.facing));
      this.glbTurretYaw = lerpAngle(this.glbTurretYaw, desiredWorldYaw, Math.min(1, dt * 12));
      if (rig.turret) {
        rig.turret.rotation.y = this.glbTurretYaw - bodyYaw;
      }
      if (rig.barrel) {
        const restZ = rig.rest.barrel?.pos.z ?? 0.14;
        rig.barrel.position.z = restZ - atkWave * 0.22;
      }
      for (let idx = 0; idx < this.teslaArcs.length; idx++) {
        const angle = timeSec * 7 + idx * 2.1;
        this.teslaArcs[idx].position.set(
          Math.cos(angle) * 0.42,
          2.08 + Math.sin(angle * 2) * 0.1,
          Math.sin(angle) * 0.42
        );
      }
    } else {
      // Standard humanoids (pe_juggernaut, archery_senior, roller_charger)
      this.bodyGroup.position.y = 0;
      if (rig.legL) rig.legL.rotation.x += legSwing;
      if (rig.legR) rig.legR.rotation.x -= legSwing;
      if (rig.body) {
        rig.body.position.y += isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.07 : 0;
        if (this.kind === 'roller_charger' && u.charging) {
          rig.body.rotation.x += 0.16;
        }
      }
      if (u.attackAnim > 0) {
        if (this.kind === 'archery_senior') {
          if (rig.armR) rig.armR.rotation.x -= 0.8 + atkWave * 0.5;
          if (rig.armL) rig.armL.rotation.x -= 0.18;
        } else {
          if (rig.armR) rig.armR.rotation.x -= atkWave * 1.4;
          if (rig.armL) rig.armL.rotation.x -= atkWave * 0.85;
        }
      } else {
        if (rig.armR) rig.armR.rotation.x -= legSwing * 0.55;
        if (rig.armL && this.kind !== 'archery_senior') {
          rig.armL.rotation.x += legSwing * 0.55;
        }
      }
    }
  }

  private updateProceduralAnimation(
    u: UnitSnapshot,
    dt: number,
    timeSec: number,
    atkWave: number,
    isMoving: boolean,
    legSwing: number
  ): void {
    this.legL.rotation.x = legSwing;
    this.legR.rotation.x = -legSwing;
    this.legBL.rotation.x = -legSwing;
    this.legBR.rotation.x = legSwing;

    if (
      this.kind === 'wild_dog' ||
      this.kind === 'weak_wild_dog' ||
      this.kind === 'buyi_wild_dog'
    ) {
      this.jawPivot.rotation.x =
        u.attackAnim > 0 ? atkWave * 0.85 : 0.08 + Math.abs(Math.sin(u.bitePhase)) * 0.15;
      this.tailPivot.rotation.y = Math.sin(timeSec * 12) * 0.45;
      this.bodyGroup.position.y = isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.14 : 0;
      this.bodyGroup.rotation.x = this.kind === 'buyi_wild_dog' && u.charging ? 0.14 : 0;
    } else if (this.kind === 'buyi_kennel') {
      this.bodyGroup.position.y = 0;
      this.applyKennelSummonMotion(this.proceduralGroup, u, timeSec);
    } else if (this.kind === 'disco_zombie') {
      const sway = Math.sin(u.dancePhase) * 0.14;
      this.armL.rotation.z = sway;
      this.armR.rotation.z = sway;
      this.headPivot.rotation.z = -sway * 0.8;
      this.bodyGroup.position.y = Math.abs(Math.cos(u.dancePhase)) * 0.12;
      this.bodyGroup.rotation.x = atkWave * 0.24;
    } else if (this.kind === 'club_drone') {
      this.bodyGroup.position.y = 2.0 + Math.sin(timeSec * 5) * 0.16;
      for (let i = 0; i < this.rotors.length; i++) {
        this.rotors[i].rotation.y += dt * 28;
      }
      if (this.radarRing) {
        this.radarRing.visible = u.deployTimer <= 0;
        const pulse = 0.96 + Math.sin(timeSec * 4) * 0.04;
        this.radarRing.scale.set(pulse, 1, pulse);
      }
    } else if (this.kind === 'campus_tesla') {
      this.bodyGroup.position.y = 0;
      for (let idx = 0; idx < this.teslaArcs.length; idx++) {
        const angle = timeSec * 7 + idx * 2.1;
        this.teslaArcs[idx].position.set(
          Math.cos(angle) * 0.42,
          2.08 + Math.sin(angle * 2) * 0.12,
          Math.sin(angle) * 0.42
        );
      }
    } else {
      this.bodyGroup.position.y = isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.08 : 0;
      this.bodyGroup.rotation.x = this.kind === 'roller_charger' && u.charging ? 0.16 : 0;
      if (u.attackAnim > 0) {
        this.armR.rotation.x = -atkWave * 1.45;
        this.armL.rotation.x = this.kind === 'archery_senior' ? -0.25 : -atkWave * 0.85;
      } else {
        this.armR.rotation.x = -legSwing * 0.5;
        this.armL.rotation.x = this.kind === 'archery_senior' ? 0 : legSwing * 0.5;
      }
    }
  }
}

export class VoxelTrapRig {
  public readonly group = new THREE.Group();
  private proceduralGroup = new THREE.Group();
  private glbRig: LoadedJointRig | null = null;
  private proceduralBuilt = false;
  private disposed = false;
  private ownedGeos: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];
  private lastStealthDim: boolean | null = null;
  private plate: THREE.Mesh | null = null;
  private plateMat: THREE.MeshStandardMaterial | null = null;
  private spikesGroup = new THREE.Group();
  private ring: THREE.Mesh;

  constructor(trap: TrapSnapshot, isMine: boolean) {
    const groundY = getTerrainHeight(trap.x, trap.y);
    this.group.position.set(trap.x - 9, groundY, trap.y - 16);

    const ringGeo = new THREE.RingGeometry(trap.triggerRadius - 0.08, trap.triggerRadius, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isMine ? PALETTE.cyanGlow : PALETTE.redLight,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.ownedGeos.push(ringGeo);
    this.ownedMats.push(ringMat);
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.position.y = 0.022;
    this.group.add(this.ring);

    const cached = getCachedModelSync('hidden_spikes');
    if (cached) {
      this.attachGlb(cached, trap, isMine);
    } else {
      this.buildProceduralTrap(trap, isMine);
      void tryLoadCustomModel('hidden_spikes').then((tpl) => {
        if (tpl && !this.disposed) this.attachGlb(tpl, trap, isMine);
      });
    }
  }

  private buildProceduralTrap(trap: TrapSnapshot, isMine: boolean): void {
    if (this.proceduralBuilt) return;
    this.proceduralBuilt = true;

    // Per-instance material so stealth opacity toggles never mutate global palette cache
    this.plateMat = new THREE.MeshStandardMaterial({
      color: PALETTE.slate,
      roughness: 0.88,
      metalness: 0.02,
      transparent: true,
      opacity: isMine && !trap.revealed ? 0.55 : 1.0
    });
    this.ownedMats.push(this.plateMat);
    this.plate = new THREE.Mesh(getBoxGeo(1.3, 0.08, 1.3), this.plateMat);
    this.plate.castShadow = true;
    this.plate.receiveShadow = true;
    this.plate.position.y = 0.04;
    this.proceduralGroup.add(this.plate);

    for (const sx of [-0.36, 0, 0.36]) {
      for (const sz of [-0.36, 0, 0.36]) {
        const spike = makeBox(0.14, 0.52, 0.14, PALETTE.chrome, { metalness: 0.45, roughness: 0.3 });
        spike.position.set(sx, 0.26, sz);
        this.spikesGroup.add(spike);
      }
    }
    this.spikesGroup.position.y = trap.revealed ? 0.05 : -0.52;
    this.spikesGroup.visible = trap.revealed;
    this.proceduralGroup.add(this.spikesGroup);
    this.group.add(this.proceduralGroup);
  }

  private attachGlb(template: THREE.Group, trap: TrapSnapshot, isMine: boolean): void {
    if (this.disposed || this.glbRig) return;
    // Isolate materials per trap so each trap controls its own stealth transparency independently
    const rig = instantiateCustomModel(template, 'hidden_spikes', isMine, { isolateMaterials: true });
    this.glbRig = rig;
    if (this.proceduralBuilt) {
      this.proceduralGroup.visible = false;
    }
    this.group.add(rig.root);

    if (rig.spikes) {
      const restY = rig.rest.spikes?.pos.y ?? 0;
      rig.spikes.position.y = restY + (trap.revealed ? 0.02 : -0.54);
      rig.spikes.visible = trap.revealed;
    }
    this.applyStealthOpacity(isMine && !trap.revealed);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    disposeLoadedJointRig(this.glbRig);
    this.glbRig = null;
    for (const geo of this.ownedGeos) geo.dispose();
    for (const mat of this.ownedMats) mat.dispose();
    this.ownedGeos.length = 0;
    this.ownedMats.length = 0;
  }

  private applyStealthOpacity(dim: boolean): void {
    if (!this.glbRig || this.lastStealthDim === dim) return;
    this.lastStealthDim = dim;
    for (const mat of this.glbRig.materials) {
      mat.transparent = dim;
      mat.opacity = dim ? 0.55 : 1.0;
      mat.needsUpdate = true;
    }
  }

  public update(trap: TrapSnapshot, isMine: boolean): void {
    const groundY = getTerrainHeight(trap.x, trap.y);
    this.group.position.set(trap.x - 9, groundY, trap.y - 16);
    if (this.glbRig) {
      if (this.glbRig.spikes) {
        const restY = this.glbRig.rest.spikes?.pos.y ?? 0;
        const targetY =
          restY + (trap.revealed ? (trap.triggeredFlash > 0 ? 0.08 : 0.02) : -0.54);
        this.glbRig.spikes.position.y += (targetY - this.glbRig.spikes.position.y) * 0.35;
        this.glbRig.spikes.visible = trap.revealed || this.glbRig.spikes.position.y > restY - 0.5;
      }
      this.applyStealthOpacity(isMine && !trap.revealed);
    } else if (this.proceduralBuilt && this.plateMat) {
      const popHeight = trap.revealed ? (trap.triggeredFlash > 0 ? 0.24 : 0.05) : -0.52;
      this.spikesGroup.position.y += (popHeight - this.spikesGroup.position.y) * 0.35;
      this.spikesGroup.visible = trap.revealed || this.spikesGroup.position.y > -0.48;
      this.plateMat.opacity = isMine && !trap.revealed ? 0.55 : 1.0;
    }
  }
}
