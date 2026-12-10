import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  capsule,
  sphere,
  cone,
  torus,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/disco_zombie.glb');

async function main() {
  const skinTeal = mats.clay(0x5eead4);
  const skinShade = mats.clay(0x2dd4bf);
  const afroDark = mats.clay(0x1e1b2e);
  const jacketMain = mats.satin(0x10b981);
  const jacketTrim = mats.clay(0xf8fafc);
  const shirtInner = mats.clay(0x1e293b);
  const pantsDark = mats.clay(0x1f2937);
  const shoeWhite = mats.satin(0xf1f5f9);
  const gold = mats.metal(0xfacc15, 0.24, 0.85);
  const visorGlow = mats.glow(0xf43f5e, 0xe11d48, 0.75);
  const teeth = mats.satin(0xf8fafc);
  const ballWhite = mats.satin(0xf8fafc);
  const ballBlack = mats.satin(0x1e293b);
  const summonGlow = mats.glow(0x34d399, 0x10b981, 0.7);

  const root = new THREE.Group();
  root.name = 'DiscoZombie';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Tapered varsity-disco jacket torso + rounded shoulder cap + white center stripe + popped collar
  cyl(body, 0.25, 0.20, 0.54, jacketMain, { segs: 14, pos: [0, 0.79, 0], scale: [1.18, 1, 0.78] });
  sphere(body, 0.235, jacketMain, { pos: [0, 1.03, 0], scale: [1.24, 0.42, 0.84] });
  rbox(body, 0.16, 0.52, 0.24, shirtInner, { r: 0.03, pos: [0, 0.80, 0.09] });
  rbox(body, 0.08, 0.50, 0.26, jacketTrim, { r: 0.02, pos: [0, 0.80, 0.10] });
  // Popped collar around neck
  torus(body, 0.19, 0.05, jacketTrim, { pos: [0, 1.07, -0.02], rot: [Math.PI / 2 - 0.25, 0, 0], arc: Math.PI * 1.45 });
  // Belt + golden buckle + disco medallion
  cyl(body, 0.21, 0.21, 0.08, pantsDark, { segs: 14, pos: [0, 0.54, 0], scale: [1.18, 1, 0.8] });
  rbox(body, 0.12, 0.08, 0.05, gold, { r: 0.015, pos: [0, 0.54, 0.17] });
  cyl(body, 0.075, 0.075, 0.025, gold, { segs: 12, pos: [0, 0.90, 0.22], rot: [Math.PI / 2, 0, 0] });

  // Head (Pivot at neck base [0, 1.08, 0])
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 1.08, 0);
  body.add(head);

  cyl(head, 0.09, 0.11, 0.14, skinShade, { segs: 10, pos: [0, 0.05, 0] });
  rbox(head, 0.38, 0.36, 0.36, skinTeal, { r: 0.12, pos: [0, 0.25, 0.02] });

  // Neon retro disco sunglasses
  rbox(head, 0.38, 0.11, 0.08, visorGlow, { r: 0.03, pos: [0, 0.29, 0.19] });
  rbox(head, 0.06, 0.04, 0.04, gold, { r: 0.01, pos: [0, 0.30, 0.22] });
  // Grinning mouth + teeth
  rbox(head, 0.20, 0.07, 0.04, shirtInner, { r: 0.015, pos: [0, 0.15, 0.19] });
  rbox(head, 0.16, 0.04, 0.03, teeth, { r: 0.01, pos: [0, 0.16, 0.205] });

  // Huge sculpted fluffy afro hair (overlapping spheres for organic volume)
  sphere(head, 0.26, afroDark, { pos: [0, 0.46, -0.02], scale: [1.15, 0.95, 1.08] });
  const curls = [
    [-0.20, 0.46, 0.06, 0.14],
    [0.20, 0.46, 0.06, 0.14],
    [-0.16, 0.56, -0.06, 0.14],
    [0.16, 0.56, -0.06, 0.14],
    [0, 0.60, 0.02, 0.15],
    [0, 0.44, -0.20, 0.16],
    [-0.18, 0.38, -0.14, 0.14],
    [0.18, 0.38, -0.14, 0.14]
  ];
  for (const [cx, cy, cz, cr] of curls) {
    sphere(head, cr, afroDark, { pos: [cx, cy, cz] });
  }

  // Raised Arm_L & Arm_R angled out at elbows, forearms curving inward to cradle soccer ball
  for (const [name, sx] of [
    ['Arm_L', -1],
    ['Arm_R', 1]
  ]) {
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(sx * 0.30, 1.01, 0);
    body.add(arm);

    sphere(arm, 0.105, jacketMain, { pos: [0, 0, 0] });
    capsule(arm, 0.078, 0.26, jacketMain, { pos: [sx * 0.06, 0.18, 0.02], rot: [0, 0, -sx * 0.30] });
    torus(arm, 0.08, 0.022, jacketTrim, { pos: [sx * 0.10, 0.32, 0.03], rot: [Math.PI / 2, -sx * 0.18, 0] });
    capsule(arm, 0.064, 0.24, skinTeal, { pos: [sx * 0.03, 0.48, 0.04], rot: [0, 0, sx * 0.38] });
    sphere(arm, 0.078, skinShade, { pos: [-sx * 0.05, 0.64, 0.05] });
  }

  // Smooth paneled 3D Soccer Ball held overhead between hands + subtle summon ring
  const ballGroup = new THREE.Group();
  ballGroup.position.set(0, 1.72, 0.05);
  body.add(ballGroup);
  sphere(ballGroup, 0.23, ballWhite, { wSegs: 18, hSegs: 14 });
  const patchDirs = [
    [0, 1, 0],
    [0, -1, 0],
    [0.89, 0.44, 0],
    [-0.89, 0.44, 0],
    [0, 0.44, 0.89],
    [0, 0.44, -0.89],
    [0.63, -0.44, 0.63],
    [-0.63, -0.44, 0.63],
    [0.63, -0.44, -0.63],
    [-0.63, -0.44, -0.63]
  ];
  for (const [dx, dy, dz] of patchDirs) {
    const p = new THREE.Vector3(dx, dy, dz).normalize().multiplyScalar(0.215);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    cyl(ballGroup, 0.075, 0.075, 0.03, ballBlack, {
      segs: 5,
      pos: [p.x, p.y, p.z],
      rot: [e.x, e.y, e.z]
    });
  }
  torus(ballGroup, 0.27, 0.018, summonGlow, { rot: [Math.PI / 2, 0, 0] });

  // Flared disco trousers + platform shoes (Leg_L at -X, Leg_R at +X, sole at Y=0)
  for (const [name, sx] of [
    ['Leg_L', -1],
    ['Leg_R', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.14, 0.50, 0);
    body.add(leg);

    cyl(leg, 0.09, 0.125, 0.38, pantsDark, { segs: 12, pos: [0, -0.20, 0] });
    rbox(leg, 0.19, 0.12, 0.28, shoeWhite, { r: 0.04, pos: [0, -0.44, 0.04] });
    rbox(leg, 0.20, 0.04, 0.29, gold, { r: 0.015, pos: [0, -0.48, 0.04] });
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'DiscoZombie' },
      { name: 'Head', parent: 'Body' },
      { name: 'Arm_L', parent: 'Body' },
      { name: 'Arm_R', parent: 'Body' },
      { name: 'Leg_L', parent: 'Body' },
      { name: 'Leg_R', parent: 'Body' }
    ],
    { grounded: true, maxW: 1.05, maxH: 2.08, maxL: 0.90 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
