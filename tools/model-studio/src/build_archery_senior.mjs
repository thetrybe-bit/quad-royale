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
  tube,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/archery_senior.glb');

async function main() {
  const skin = mats.clay(0xfbd3b5);
  const blouseWhite = mats.clay(0xf8fafc);
  const hakamaIndigo = mats.satin(0x312e81);
  const hakamaShade = mats.satin(0x1e1b4b);
  const obiPurple = mats.satin(0x9333ea);
  const hairBrown = mats.clay(0x4a2c18);
  const bowViolet = mats.satin(0x7e22ce);
  const gold = mats.metal(0xfacc15, 0.26, 0.84);
  const leather = mats.satin(0x78350f);
  const bootDark = mats.satin(0x1e293b);
  const stringMat = mats.metal(0xe2e8f0, 0.4, 0.4);
  const eyeDark = mats.satin(0x1e1b4b);

  const root = new THREE.Group();
  root.name = 'ArcherySenior';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Flared pleated kyudo hakama skirt + crisp vertical pleat ribs tucked cleanly along skirt cone
  cyl(body, 0.16, 0.30, 0.46, hakamaIndigo, { segs: 16, pos: [0, 0.56, 0] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rbox(body, 0.028, 0.38, 0.028, hakamaShade, {
      r: 0.008,
      pos: [Math.sin(a) * 0.21, 0.53, Math.cos(a) * 0.21],
      rot: [Math.cos(a) * 0.29, a, -Math.sin(a) * 0.29]
    });
  }
  // Waist obi sash + bow knot at back
  cyl(body, 0.165, 0.165, 0.10, obiPurple, { segs: 16, pos: [0, 0.78, 0] });
  rbox(body, 0.14, 0.09, 0.07, obiPurple, { r: 0.02, pos: [0, 0.78, -0.18] });

  // White kyudo blouse + rounded shoulder cap + dark chest guard (muneate)
  cyl(body, 0.19, 0.15, 0.32, blouseWhite, { segs: 14, pos: [0, 0.95, 0], scale: [1.12, 1, 0.85] });
  sphere(body, 0.18, blouseWhite, { pos: [0, 1.09, 0], scale: [1.16, 0.38, 0.88] });
  rbox(body, 0.24, 0.20, 0.06, hakamaShade, { r: 0.03, pos: [0, 0.98, 0.14] });
  rbox(body, 0.08, 0.16, 0.04, obiPurple, { r: 0.015, pos: [0, 0.98, 0.17] });

  // Back-mounted leather quiver with feathered arrows
  const quiver = new THREE.Group();
  quiver.position.set(0.11, 0.98, -0.17);
  quiver.rotation.z = -0.32;
  body.add(quiver);
  cyl(quiver, 0.065, 0.05, 0.42, leather, { segs: 12 });
  cyl(quiver, 0.07, 0.07, 0.05, gold, { segs: 12, pos: [0, 0.19, 0] });
  for (const [ax, az] of [
    [-0.02, 0],
    [0.02, 0.02],
    [0, -0.02]
  ]) {
    cyl(quiver, 0.01, 0.01, 0.18, gold, { segs: 6, pos: [ax, 0.28, az] });
    cone(quiver, 0.03, 0.06, obiPurple, { segs: 6, pos: [ax, 0.37, az], rot: [Math.PI, 0, 0] });
  }

  // Head (Pivot at neck base [0, 1.12, 0])
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 1.12, 0);
  body.add(head);

  cyl(head, 0.065, 0.075, 0.10, skin, { segs: 10, pos: [0, 0.04, 0] });
  sphere(head, 0.185, skin, { pos: [0, 0.22, 0.01] });
  // Crisp anime-inspired dark eyes
  mirrorPos((sx) => {
    rbox(head, 0.045, 0.06, 0.03, eyeDark, { r: 0.015, pos: [sx * 0.075, 0.22, 0.175] });
  });
  // Smooth hair cap + swept bangs + flowing curved high ponytail with purple ribbon bow
  sphere(head, 0.198, hairBrown, { pos: [0, 0.25, -0.02], scale: [1.02, 1.0, 1.05] });
  rbox(head, 0.28, 0.10, 0.10, hairBrown, { r: 0.04, pos: [0, 0.34, 0.11], rot: [0.22, 0, 0] });
  // Ribbon bow at ponytail root
  rbox(head, 0.18, 0.08, 0.06, obiPurple, { r: 0.025, pos: [0, 0.34, -0.20] });
  tube(
    head,
    [
      [0, 0.33, -0.19],
      [0, 0.24, -0.28],
      [0, 0.08, -0.29],
      [0, -0.08, -0.25]
    ],
    0.052,
    hairBrown,
    { tubSegs: 12, radSegs: 8 }
  );

  // Arm_L (-X): holds curved recurve bow forward +Z with bowstring & nocked arrow
  const armL = new THREE.Group();
  armL.name = 'Arm_L';
  armL.position.set(-0.22, 1.04, 0.04);
  body.add(armL);

  sphere(armL, 0.072, blouseWhite, { pos: [0, 0, 0] });
  capsule(armL, 0.058, 0.24, skin, { pos: [0, -0.02, 0.16], rot: [Math.PI / 2, 0, 0] });
  // Curved recurve bow limbs (TubeGeometry)
  tube(
    armL,
    [
      [0, 0.42, 0.24],
      [0, 0.26, 0.38],
      [0, 0.0, 0.42],
      [0, -0.26, 0.38],
      [0, -0.42, 0.24]
    ],
    0.026,
    bowViolet,
    { tubSegs: 18, radSegs: 8 }
  );
  // Gold grip & tips
  cyl(armL, 0.036, 0.036, 0.14, gold, { segs: 10, pos: [0, 0, 0.42] });
  // Taut bowstring
  cyl(armL, 0.008, 0.008, 0.84, stringMat, { segs: 6, pos: [0, 0, 0.24] });
  // Nocked arrow pointing +Z with purple fletching vanes
  cyl(armL, 0.012, 0.012, 0.46, gold, { segs: 8, pos: [0.03, 0, 0.42], rot: [Math.PI / 2, 0, 0] });
  rbox(armL, 0.04, 0.04, 0.08, obiPurple, { r: 0.005, pos: [0.03, 0, 0.21] });
  cone(armL, 0.030, 0.075, gold, { segs: 8, pos: [0.03, 0, 0.67], rot: [Math.PI / 2, 0, 0] });

  // Arm_R (+X): gloved drawing hand + blouse shoulder puff
  const armR = new THREE.Group();
  armR.name = 'Arm_R';
  armR.position.set(0.22, 1.04, 0);
  body.add(armR);

  sphere(armR, 0.072, blouseWhite, { pos: [0, 0, 0] });

  capsule(armR, 0.055, 0.24, skin, { pos: [0, -0.16, 0.02], rot: [-0.15, 0, 0] });
  rbox(armR, 0.11, 0.12, 0.11, leather, { r: 0.03, pos: [0, -0.31, 0.05] });

  // Leg_L & Leg_R beneath hakama (sole flush at Y = 0)
  for (const [name, sx] of [
    ['Leg_L', -1],
    ['Leg_R', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.11, 0.42, 0);
    body.add(leg);

    capsule(leg, 0.062, 0.24, skin, { pos: [0, -0.18, 0] });
    rbox(leg, 0.13, 0.10, 0.22, bootDark, { r: 0.035, pos: [0, -0.37, 0.03] });
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'ArcherySenior' },
      { name: 'Head', parent: 'Body' },
      { name: 'Arm_L', parent: 'Body' },
      { name: 'Arm_R', parent: 'Body' },
      { name: 'Leg_L', parent: 'Body' },
      { name: 'Leg_R', parent: 'Body' }
    ],
    { grounded: true, maxW: 0.85, maxH: 1.62, maxL: 1.15 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
