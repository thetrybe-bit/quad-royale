import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  capsule,
  sphere,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/roller_charger.glb');

async function main() {
  const skin = mats.clay(0xfbd3b5);
  const jacketGraphite = mats.satin(0x1e293b);
  const magenta = mats.satin(0xec4899);
  const whiteTrim = mats.clay(0xf8fafc);
  const pantsDark = mats.clay(0x334155);
  const steel = mats.metal(0xcbd5e1, 0.26, 0.86);
  const visorCyan = mats.glow(0x22d3ee, 0x06b6d4, 0.85);
  const wheelPink = mats.glow(0xf472b6, 0xec4899, 0.55);

  const root = new THREE.Group();
  root.name = 'RollerCharger';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Sporty cropped windbreaker torso + rounded collar shoulder cap + diagonal speed stripes
  cyl(body, 0.20, 0.16, 0.42, jacketGraphite, { segs: 14, pos: [0, 0.79, 0], scale: [1.18, 1, 0.80] });
  sphere(body, 0.195, jacketGraphite, { pos: [0, 0.99, 0], scale: [1.20, 0.38, 0.82] });
  cyl(body, 0.11, 0.12, 0.06, magenta, { segs: 12, pos: [0, 1.04, 0] });
  rbox(body, 0.34, 0.08, 0.30, magenta, { r: 0.03, pos: [0, 0.86, 0.02], rot: [0, 0, -0.18] });
  rbox(body, 0.34, 0.05, 0.31, whiteTrim, { r: 0.02, pos: [0, 0.78, 0.02], rot: [0, 0, -0.18] });
  // Compact aero backpack booster
  rbox(body, 0.24, 0.26, 0.14, magenta, { r: 0.05, pos: [0, 0.84, -0.18] });
  mirrorPos((sx) => {
    cyl(body, 0.045, 0.055, 0.12, steel, { segs: 10, pos: [sx * 0.07, 0.72, -0.22], rot: [0.35, 0, 0] });
    sphere(body, 0.04, visorCyan, { pos: [sx * 0.07, 0.67, -0.24] });
  });

  // Head (Pivot at neck base [0, 1.04, 0])
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 1.04, 0);
  body.add(head);

  cyl(head, 0.07, 0.08, 0.10, skin, { segs: 10, pos: [0, 0.04, 0] });
  sphere(head, 0.18, skin, { pos: [0, 0.21, 0.01] });
  // Aerodynamic street-skater helmet + sleek unobstructed wraparound cyan visor + side fins
  sphere(head, 0.21, magenta, { pos: [0, 0.25, -0.03], scale: [1.04, 0.96, 1.12] });
  rbox(head, 0.10, 0.12, 0.34, whiteTrim, { r: 0.04, pos: [0, 0.36, -0.03] });
  rbox(head, 0.32, 0.095, 0.12, visorCyan, { r: 0.045, pos: [0, 0.22, 0.185] });
  mirrorPos((sx) => {
    rbox(head, 0.05, 0.14, 0.20, jacketGraphite, { r: 0.02, pos: [sx * 0.21, 0.25, -0.04], rot: [0.15, 0, 0] });
  });

  // Armored forearm charging bracers (Arm_L at -X, Arm_R at +X)
  for (const [name, sx] of [
    ['Arm_L', -1],
    ['Arm_R', 1]
  ]) {
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(sx * 0.26, 0.96, 0);
    body.add(arm);

    capsule(arm, 0.062, 0.18, jacketGraphite, { pos: [0, -0.12, 0] });
    rbox(arm, 0.13, 0.18, 0.14, magenta, { r: 0.04, pos: [0, -0.30, 0.03] });
    sphere(arm, 0.068, skin, { pos: [0, -0.41, 0.04] });
  }

  // Sleek skater legs with knee pads & detailed inline roller skates (wheels touch exact Y = 0)
  for (const [name, sx] of [
    ['Leg_L', -1],
    ['Leg_R', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.14, 0.56, 0);
    body.add(leg);

    capsule(leg, 0.085, 0.26, pantsDark, { pos: [0, -0.18, 0] });
    rbox(leg, 0.15, 0.11, 0.09, magenta, { r: 0.035, pos: [0, -0.22, 0.08] });

    // Inline skate boot + aluminum chassis frame + 4 glowing wheels (wheel radius = 0.045, center at -0.515 -> bottom at -0.56 -> world Y = 0)
    rbox(leg, 0.15, 0.14, 0.28, whiteTrim, { r: 0.04, pos: [0, -0.40, 0.03] });
    rbox(leg, 0.16, 0.06, 0.18, magenta, { r: 0.02, pos: [0, -0.35, 0.02] });
    rbox(leg, 0.07, 0.05, 0.34, steel, { r: 0.01, pos: [0, -0.49, 0.04] });

    for (let wi = 0; wi < 4; wi++) {
      const wz = -0.10 + wi * 0.095;
      const wMat = wi % 2 === 0 ? visorCyan : wheelPink;
      cyl(leg, 0.045, 0.045, 0.04, wMat, {
        segs: 14,
        pos: [0, -0.515, wz],
        rot: [0, 0, Math.PI / 2]
      });
    }
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'RollerCharger' },
      { name: 'Head', parent: 'Body' },
      { name: 'Arm_L', parent: 'Body' },
      { name: 'Arm_R', parent: 'Body' },
      { name: 'Leg_L', parent: 'Body' },
      { name: 'Leg_R', parent: 'Body' }
    ],
    { grounded: true, maxW: 0.85, maxH: 1.60, maxL: 0.85 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
