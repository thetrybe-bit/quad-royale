import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  capsule,
  sphere,
  torus,
  tube,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/pe_juggernaut.glb');

async function main() {
  const skin = mats.clay(0xf6c9a5);
  const jersey = mats.satin(0x283852);
  const padOrange = mats.satin(0xea580c);
  const padBright = mats.satin(0xf97316);
  const stripeWhite = mats.clay(0xf8fafc);
  const pants = mats.clay(0xd6ccb6);
  const tape = mats.clay(0xf1f5f9);
  const bootBrown = mats.satin(0x5c3a21);
  const steel = mats.metal(0xcbd5e1, 0.28, 0.85);
  const visorDark = mats.glass(0x0f172a);

  const root = new THREE.Group();
  root.name = 'PeJuggernaut';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Broad muscular varsity football torso
  rbox(body, 0.72, 0.64, 0.46, jersey, { r: 0.12, pos: [0, 0.90, 0] });
  // Chest armor plate + varsity number stripe
  rbox(body, 0.56, 0.34, 0.08, padOrange, { r: 0.04, pos: [0, 0.98, 0.21] });
  rbox(body, 0.12, 0.22, 0.03, stripeWhite, { r: 0.01, pos: [0, 0.98, 0.25] });
  // Heavy belt & hip pads
  rbox(body, 0.70, 0.12, 0.44, bootBrown, { r: 0.04, pos: [0, 0.60, 0] });
  rbox(body, 0.14, 0.10, 0.05, steel, { r: 0.02, pos: [0, 0.60, 0.23] });

  // Massive curved football shoulder pauldrons & neck collar roll
  mirrorPos((sx) => {
    sphere(body, 0.23, padBright, { pos: [sx * 0.36, 1.11, 0], scale: [1.02, 0.78, 1.04] });
    rbox(body, 0.28, 0.08, 0.32, stripeWhite, { r: 0.02, pos: [sx * 0.34, 1.22, 0], rot: [0, 0, -sx * 0.22] });
  });
  torus(body, 0.19, 0.06, padOrange, { pos: [0, 1.21, 0], rot: [Math.PI / 2, 0, 0] });

  // Head (Pivot at neck base [0, 1.20, 0])
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 1.20, 0);
  body.add(head);

  // Jaw & face opening inside helmet
  rbox(head, 0.30, 0.24, 0.30, skin, { r: 0.09, pos: [0, 0.16, 0.03] });
  // Heavy rounded football helmet shell
  sphere(head, 0.245, padOrange, { pos: [0, 0.23, -0.025], scale: [1.02, 1.0, 1.08] });
  rbox(head, 0.07, 0.34, 0.44, stripeWhite, { r: 0.02, pos: [0, 0.29, -0.02] });
  // Crisp curved dark visor clearly protruding ahead of helmet brow
  rbox(head, 0.29, 0.095, 0.10, visorDark, { r: 0.035, pos: [0, 0.21, 0.215] });
  // Metallic face-mask cage bars
  for (const fy of [0.10, 0.16]) {
    tube(
      head,
      [
        [-0.17, fy + 0.04, 0.08],
        [-0.14, fy, 0.24],
        [0, fy - 0.01, 0.28],
        [0.14, fy, 0.24],
        [0.17, fy + 0.04, 0.08]
      ],
      0.018,
      steel,
      { tubSegs: 14, radSegs: 6 }
    );
  }

  // Thick powerful arms with taped fists (Arm_L at -X, Arm_R at +X)
  for (const [name, sx] of [
    ['Arm_L', -1],
    ['Arm_R', 1]
  ]) {
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(sx * 0.45, 1.04, 0);
    body.add(arm);

    capsule(arm, 0.11, 0.22, skin, { pos: [0, -0.14, 0] });
    capsule(arm, 0.105, 0.18, skin, { pos: [0, -0.34, 0.06], rot: [-0.28, 0, 0] });
    // Taped forearm guard & chunky fist
    rbox(arm, 0.20, 0.20, 0.22, tape, { r: 0.06, pos: [0, -0.48, 0.10] });
  }

  // Stout athletic legs with knee pads & cleated boots (sole flush at Y = 0)
  for (const [name, sx] of [
    ['Leg_L', -1],
    ['Leg_R', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.21, 0.56, 0);
    body.add(leg);

    capsule(leg, 0.125, 0.24, pants, { pos: [0, -0.18, 0] });
    rbox(leg, 0.20, 0.13, 0.10, padOrange, { r: 0.04, pos: [0, -0.26, 0.10] });
    // Cleated boot (bottom at -0.56 -> world Y = 0)
    rbox(leg, 0.24, 0.18, 0.34, bootBrown, { r: 0.05, pos: [0, -0.45, 0.04] });
    rbox(leg, 0.22, 0.04, 0.32, steel, { r: 0.015, pos: [0, -0.54, 0.04] });
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'PeJuggernaut' },
      { name: 'Head', parent: 'Body' },
      { name: 'Arm_L', parent: 'Body' },
      { name: 'Arm_R', parent: 'Body' },
      { name: 'Leg_L', parent: 'Body' },
      { name: 'Leg_R', parent: 'Body' }
    ],
    { grounded: true, maxW: 1.35, maxH: 1.72, maxL: 0.90 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
