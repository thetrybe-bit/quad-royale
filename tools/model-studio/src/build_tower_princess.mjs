import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  sphere,
  cone,
  lathe,
  torus,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/tower_princess.glb');

async function main() {
  const plinthStone = mats.clay(0xe4dbc6);
  const stoneWall = mats.clay(0xd2c7b0);
  const creamFacade = mats.clay(0xf6f0e2);
  const creamTrim = mats.clay(0xebe3d0);
  const roofSlate = mats.satin(0x334768);
  const roofTrim = mats.satin(0x475f85);
  const woodDoor = mats.satin(0x6b4226);
  const woodDark = mats.clay(0x4a2c18);
  const glassTeal = mats.glass(0x3a6f87);
  const gold = mats.metal(0xf5c518, 0.25, 0.85);
  const gunmetal = mats.metal(0x334155, 0.35, 0.78);
  const steel = mats.metal(0x94a3b8, 0.28, 0.82);
  const clockFace = mats.clay(0xfbf8ef);
  const clockHandDark = mats.satin(0x1e293b);
  const clockHandRed = mats.satin(0xdc2626);
  const pennantCloth = mats.clay(0xe8a838);
  const opticGlow = mats.glow(0x38bdf8, 0x0ea5e9, 0.8);

  const root = new THREE.Group();
  root.name = 'TowerPrincess';

  // 1. BODY (「锦城一中」教学楼副塔主体)
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Tiered beveled granite plinth + front entrance steps (+Z)
  rbox(body, 2.48, 0.16, 2.48, plinthStone, { r: 0.05, pos: [0, 0.08, 0] });
  rbox(body, 2.30, 0.12, 2.30, stoneWall, { r: 0.04, pos: [0, 0.22, 0] });
  rbox(body, 1.00, 0.10, 0.32, creamTrim, { r: 0.03, pos: [0, 0.05, 1.32] });
  rbox(body, 0.90, 0.10, 0.22, plinthStone, { r: 0.03, pos: [0, 0.15, 1.18] });

  // Main cream-stone school facade
  rbox(body, 2.02, 1.48, 1.98, creamFacade, { r: 0.06, pos: [0, 1.00, 0] });
  rbox(body, 2.12, 0.10, 2.08, creamTrim, { r: 0.03, pos: [0, 0.98, 0] }); // mid cornice belt
  rbox(body, 2.18, 0.16, 2.14, roofSlate, { r: 0.04, pos: [0, 1.72, 0] }); // upper cornice trim

  // Corner stone pilasters
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      rbox(body, 0.24, 1.50, 0.24, stoneWall, { r: 0.04, pos: [sx * 0.95, 1.01, sz * 0.93] });
    });
  });

  // Recessed multi-pane classroom windows with stone sills & mullions
  for (const rowY of [0.64, 1.34]) {
    for (const wx of [-0.58, 0, 0.58]) {
      for (const zSide of [-1, 1]) {
        if (zSide === 1 && rowY < 0.8 && wx === 0) continue; // skip front porch slot
        const wz = zSide * 0.99;
        rbox(body, 0.36, 0.06, 0.10, creamTrim, { r: 0.015, pos: [wx, rowY - 0.18, wz + zSide * 0.02] });
        rbox(body, 0.30, 0.30, 0.06, glassTeal, { r: 0.015, pos: [wx, rowY, wz] });
        rbox(body, 0.04, 0.30, 0.04, creamTrim, { r: 0.01, pos: [wx, rowY, wz + zSide * 0.02] });
      }
    }
    for (const wz of [-0.48, 0.48]) {
      mirrorPos((sx) => {
        const wx = sx * 1.01;
        rbox(body, 0.10, 0.06, 0.38, creamTrim, { r: 0.015, pos: [wx + sx * 0.02, rowY - 0.18, wz] });
        rbox(body, 0.06, 0.30, 0.32, glassTeal, { r: 0.015, pos: [wx, rowY, wz] });
        rbox(body, 0.04, 0.30, 0.04, creamTrim, { r: 0.01, pos: [wx + sx * 0.02, rowY, wz] });
      });
    }
  }

  // Front gatehouse porch & double arched wooden doors (+Z)
  rbox(body, 0.88, 0.68, 0.28, stoneWall, { r: 0.04, pos: [0, 0.58, 1.06] });
  rbox(body, 0.50, 0.52, 0.08, woodDark, { r: 0.02, pos: [0, 0.54, 1.18] });
  mirrorPos((sx) => {
    rbox(body, 0.19, 0.48, 0.06, woodDoor, { r: 0.02, pos: [sx * 0.11, 0.54, 1.21] });
  });
  // Sloped porch canopy awning
  rbox(body, 1.00, 0.10, 0.40, roofSlate, { r: 0.03, pos: [0, 0.97, 1.12], rot: [0.18, 0, 0] });
  rbox(body, 0.90, 0.06, 0.32, roofTrim, { r: 0.02, pos: [0, 1.03, 1.10], rot: [0.18, 0, 0] });

  // Smooth pitched 4-sided hip roof (4-sided frustum rotated 45 deg)
  cyl(body, 0.86, 1.62, 0.72, roofSlate, {
    segs: 4,
    pos: [0, 2.14, 0],
    rot: [0, Math.PI / 4, 0]
  });
  cyl(body, 0.92, 1.68, 0.10, roofTrim, {
    segs: 4,
    pos: [0, 1.82, 0],
    rot: [0, Math.PI / 4, 0]
  });

  // Ornate Front Clocktower Dormer + Round Gold Clock Face facing +Z
  rbox(body, 0.86, 0.68, 0.66, creamTrim, { r: 0.05, pos: [0, 2.38, 0.50] });
  rbox(body, 0.96, 0.12, 0.74, roofSlate, { r: 0.03, pos: [0, 2.75, 0.50] });
  rbox(body, 0.76, 0.08, 0.58, roofTrim, { r: 0.03, pos: [0, 2.84, 0.50] });

  const clockZ = 0.84;
  cyl(body, 0.28, 0.29, 0.07, gold, { segs: 24, pos: [0, 2.40, clockZ], rot: [Math.PI / 2, 0, 0] });
  cyl(body, 0.23, 0.23, 0.08, clockFace, { segs: 24, pos: [0, 2.40, clockZ + 0.01], rot: [Math.PI / 2, 0, 0] });
  // 12-hour ticks (4 major cardinal ticks) + hands
  for (const [tx, ty] of [
    [0, 0.18],
    [0.18, 0],
    [0, -0.18],
    [-0.18, 0]
  ]) {
    rbox(body, 0.035, 0.035, 0.03, clockHandDark, { r: 0.005, pos: [tx, 2.40 + ty, clockZ + 0.045] });
  }
  rbox(body, 0.035, 0.14, 0.03, clockHandDark, { r: 0.008, pos: [0, 2.46, clockZ + 0.05] });
  rbox(body, 0.11, 0.03, 0.03, clockHandRed, { r: 0.008, pos: [0.05, 2.40, clockZ + 0.055] });

  // Rooftop turret deck & crenellated stone parapet
  cyl(body, 0.68, 0.72, 0.16, stoneWall, { segs: 16, pos: [0, 2.58, 0] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rbox(body, 0.18, 0.12, 0.12, creamTrim, {
      r: 0.02,
      pos: [Math.sin(a) * 0.62, 2.70, Math.cos(a) * 0.62],
      rot: [0, a, 0]
    });
  }

  // 4 Corner Flagpoles with Pennants
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      const fx = sx * 0.94;
      const fz = sz * 0.92;
      cyl(body, 0.025, 0.03, 0.68, steel, { segs: 8, pos: [fx, 2.18, fz] });
      sphere(body, 0.045, gold, { pos: [fx, 2.54, fz] });
      cone(body, 0.08, 0.28, pennantCloth, {
        segs: 6,
        pos: [fx + sx * 0.14, 2.42, fz],
        rot: [0, 0, -sx * Math.PI / 2]
      });
    });
  });

  // 2. TURRET (rooftop rotating cannon mount, Pivot at [0, 2.66, 0])
  const turret = new THREE.Group();
  turret.name = 'Turret';
  turret.position.set(0, 2.66, 0);
  body.add(turret);

  cyl(turret, 0.44, 0.48, 0.12, steel, { segs: 20, pos: [0, 0.06, 0] });
  rbox(turret, 0.58, 0.26, 0.56, gunmetal, { r: 0.07, pos: [0, 0.22, -0.02] });
  rbox(turret, 0.46, 0.14, 0.44, roofSlate, { r: 0.05, pos: [0, 0.36, -0.04] });

  // Twin side rangefinder optics
  mirrorPos((sx) => {
    cyl(turret, 0.075, 0.075, 0.24, steel, { segs: 12, pos: [sx * 0.32, 0.26, 0.04], rot: [Math.PI / 2, 0, 0] });
    sphere(turret, 0.055, opticGlow, { pos: [sx * 0.32, 0.26, 0.16] });
  });

  // 3. BARREL (child of Turret, turned heavy cannon barrel pointing +Z, recoils along -Z)
  const barrel = new THREE.Group();
  barrel.name = 'Barrel';
  barrel.position.set(0, 0.26, 0.20);
  turret.add(barrel);

  // Turned cannon profile along +Y then rotated +90 deg on X so muzzle faces +Z
  lathe(
    barrel,
    [
      [0.00, 0.00],
      [0.14, 0.00],
      [0.14, 0.12],
      [0.115, 0.16],
      [0.10, 0.46],
      [0.11, 0.50],
      [0.095, 0.54],
      [0.135, 0.62],
      [0.135, 0.68],
      [0.075, 0.68],
      [0.075, 0.56]
    ],
    gunmetal,
    { segs: 20, rot: [Math.PI / 2, 0, 0] }
  );
  // Gold muzzle crown ring & breech collar
  torus(barrel, 0.118, 0.025, gold, { pos: [0, 0, 0.14] });
  torus(barrel, 0.132, 0.028, gold, { pos: [0, 0, 0.64] });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'TowerPrincess' },
      { name: 'Turret', parent: 'Body' },
      { name: 'Barrel', parent: 'Turret' }
    ],
    { grounded: true, maxW: 2.65, maxH: 3.35, maxL: 2.75 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
