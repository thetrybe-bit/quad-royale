import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  sphere,
  lathe,
  torus,
  extrude,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/tower_king.glb');

async function main() {
  const plinthStone = mats.clay(0xe4dbc6);
  const stoneWall = mats.clay(0xd0c4ac);
  const creamFacade = mats.clay(0xf6f0e2);
  const creamTrim = mats.clay(0xebe3d0);
  // Keep exact hexes so ENEMY_COLOR_SWAPS.tower_king in modelLoader.ts swaps team colors cleanly
  const royalRoof = mats.satin(0x283c63);
  const royalRoofTrim = mats.satin(0x3b5998);
  const woodDoor = mats.satin(0x744626);
  const woodDark = mats.clay(0x4a2c18);
  const glassTeal = mats.glass(0x2b5368);
  const gold = mats.metal(0xf5c518, 0.24, 0.86);
  const goldDark = mats.metal(0xca8a04, 0.30, 0.82);
  const gunmetal = mats.metal(0x334155, 0.34, 0.78);
  const steel = mats.metal(0x94a3b8, 0.28, 0.82);
  const jewelGlow = mats.glow(0x38bdf8, 0x0ea5e9, 0.75);

  const root = new THREE.Group();
  root.name = 'TowerKing';

  // 1. BODY — Collegiate Main Hall Citadel
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Grand beveled granite terrace & 3-tier entrance steps (+Z)
  rbox(body, 3.14, 0.16, 3.14, plinthStone, { r: 0.05, pos: [0, 0.08, 0] });
  rbox(body, 2.90, 0.12, 2.90, stoneWall, { r: 0.04, pos: [0, 0.22, 0] });
  rbox(body, 1.50, 0.08, 0.34, creamTrim, { r: 0.02, pos: [0, 0.04, 1.68] });
  rbox(body, 1.38, 0.08, 0.28, plinthStone, { r: 0.02, pos: [0, 0.12, 1.54] });
  rbox(body, 1.24, 0.08, 0.24, stoneWall, { r: 0.02, pos: [0, 0.20, 1.40] });

  // Layered two-story main limestone facade + shadow eaves
  rbox(body, 2.56, 1.66, 2.44, creamFacade, { r: 0.06, pos: [0, 1.11, 0] });
  rbox(body, 2.68, 0.10, 2.56, creamTrim, { r: 0.03, pos: [0, 1.06, 0] });
  rbox(body, 2.74, 0.14, 2.62, royalRoof, { r: 0.04, pos: [0, 1.90, 0] });

  // 4 Substantial Square Corner Pavilions with low pyramidal slate hip roofs
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      const bx = sx * 1.16;
      const bz = sz * 1.12;
      // Square stone corner turret pier & plinth collar
      rbox(body, 0.56, 0.16, 0.56, plinthStone, { r: 0.03, pos: [bx, 0.34, bz] });
      rbox(body, 0.54, 1.72, 0.54, stoneWall, { r: 0.04, pos: [bx, 1.24, bz] });
      rbox(body, 0.58, 0.09, 0.58, creamTrim, { r: 0.02, pos: [bx, 1.16, bz] });
      // Dark recessed slit windows on outer corner faces
      rbox(body, 0.12, 0.36, 0.04, glassTeal, { r: 0.01, pos: [bx, 1.56, bz + sz * 0.26] });
      rbox(body, 0.04, 0.36, 0.12, glassTeal, { r: 0.01, pos: [bx + sx * 0.26, 1.56, bz] });
      // Overhanging cornice eaves + stately low 4-sided pyramidal hip roof
      rbox(body, 0.64, 0.10, 0.64, royalRoofTrim, { r: 0.02, pos: [bx, 2.14, bz] });
      cyl(body, 0.04, 0.46, 0.36, royalRoof, {
        segs: 4,
        pos: [bx, 2.37, bz],
        rot: [0, Math.PI / 4, 0]
      });
      sphere(body, 0.055, goldDark, { pos: [bx, 2.57, bz] });
    });
  });

  // Multi-bay Tall Arched Windows on front (+Z), rear (-Z), and side facades
  for (const wx of [-0.66, 0.66]) {
    for (const zSide of [-1, 1]) {
      const wz = zSide * 1.23;
      rbox(body, 0.38, 0.07, 0.10, creamTrim, { r: 0.02, pos: [wx, 1.26, wz + zSide * 0.02] });
      rbox(body, 0.32, 0.44, 0.06, glassTeal, { r: 0.02, pos: [wx, 1.52, wz] });
      rbox(body, 0.04, 0.44, 0.04, creamTrim, { r: 0.01, pos: [wx, 1.52, wz + zSide * 0.02] });
      rbox(body, 0.36, 0.07, 0.08, creamTrim, { r: 0.02, pos: [wx, 1.77, wz + zSide * 0.015] });
    }
  }
  for (const wz of [-0.46, 0, 0.46]) {
    mirrorPos((sx) => {
      const wx = sx * 1.29;
      for (const rowY of [0.70, 1.48]) {
        rbox(body, 0.10, 0.06, 0.34, creamTrim, { r: 0.015, pos: [wx + sx * 0.02, rowY - 0.19, wz] });
        rbox(body, 0.06, 0.36, 0.28, glassTeal, { r: 0.02, pos: [wx, rowY, wz] });
        rbox(body, 0.04, 0.36, 0.04, creamTrim, { r: 0.01, pos: [wx + sx * 0.02, rowY, wz] });
      }
    });
  }

  // Rear (-Z) collegiate entrance alcove + tall rose window so friendly rear camera view reads richly
  rbox(body, 0.86, 0.72, 0.16, stoneWall, { r: 0.03, pos: [0, 0.64, -1.24] });
  rbox(body, 0.54, 0.56, 0.08, woodDark, { r: 0.02, pos: [0, 0.58, -1.30] });
  rbox(body, 0.96, 0.12, 0.24, royalRoof, { r: 0.02, pos: [0, 1.04, -1.28] });

  // Hanging team-colored collegiate banners on BOTH front (+Z) and rear (-Z) facades
  for (const zSide of [-1, 1]) {
    for (const bx of [-0.66, 0.66]) {
      const bz = zSide * 1.27;
      rbox(body, 0.28, 0.04, 0.05, goldDark, { r: 0.01, pos: [bx, 1.14, bz] });
      rbox(body, 0.22, 0.54, 0.035, royalRoofTrim, { r: 0.01, pos: [bx, 0.85, bz] });
      rbox(body, 0.14, 0.06, 0.04, gold, { r: 0.01, pos: [bx, 0.60, bz] });
    }
  }

  // Classical Columned Front Portico (+Z) with carved triangular pediment & crest
  rbox(body, 1.12, 0.94, 0.34, stoneWall, { r: 0.03, pos: [0, 0.75, 1.24] });
  rbox(body, 0.66, 0.76, 0.08, woodDark, { r: 0.02, pos: [0, 0.68, 1.36] });
  mirrorPos((sx) => {
    rbox(body, 0.26, 0.72, 0.05, woodDoor, { r: 0.02, pos: [sx * 0.15, 0.68, 1.39] });
    sphere(body, 0.03, gold, { pos: [sx * 0.05, 0.66, 1.43] });
    // Paired turned portico columns framing entrance steps
    for (const cx of [sx * 0.34, sx * 0.52]) {
      rbox(body, 0.14, 0.07, 0.14, creamTrim, { r: 0.015, pos: [cx, 0.31, 1.44] });
      cyl(body, 0.05, 0.058, 0.86, plinthStone, { segs: 12, pos: [cx, 0.77, 1.44] });
      rbox(body, 0.14, 0.07, 0.14, creamTrim, { r: 0.015, pos: [cx, 1.23, 1.44] });
    }
  });
  // Portico entablature & triangular carved pediment
  rbox(body, 1.24, 0.12, 0.34, creamTrim, { r: 0.02, pos: [0, 1.31, 1.42] });
  rbox(body, 1.28, 0.07, 0.36, royalRoofTrim, { r: 0.02, pos: [0, 1.39, 1.41] });
  const pedimentShape = new THREE.Shape();
  pedimentShape.moveTo(-0.56, 0);
  pedimentShape.lineTo(0, 0.28);
  pedimentShape.lineTo(0.56, 0);
  pedimentShape.closePath();
  extrude(body, pedimentShape, 0.24, creamFacade, {
    bevelThickness: 0.02,
    bevelSize: 0.015,
    pos: [0, 1.41, 1.40]
  });
  // Small brass architectural medallion on pediment
  cyl(body, 0.07, 0.07, 0.05, gold, { segs: 16, pos: [0, 1.53, 1.53], rot: [Math.PI / 2, 0, 0] });

  // Steep Tiered Mansard Hip Roof + Overhanging Rim
  cyl(body, 0.98, 1.84, 0.72, royalRoof, {
    segs: 4,
    pos: [0, 2.32, 0],
    rot: [0, Math.PI / 4, 0]
  });
  cyl(body, 1.04, 1.90, 0.10, royalRoofTrim, {
    segs: 4,
    pos: [0, 2.00, 0],
    rot: [0, Math.PI / 4, 0]
  });

  // Symmetrical Front (+Z) & Rear (-Z) Slate Roof Dormers with Oculus Rose Windows
  for (const zSide of [-1, 1]) {
    const dz = zSide * 0.90;
    rbox(body, 0.64, 0.44, 0.44, creamTrim, { r: 0.03, pos: [0, 2.34, dz] });
    rbox(body, 0.74, 0.10, 0.52, royalRoofTrim, { r: 0.02, pos: [0, 2.58, dz] });
    rbox(body, 0.56, 0.09, 0.44, royalRoof, { r: 0.02, pos: [0, 2.66, dz] });
    const oculusZ = dz + zSide * 0.22;
    cyl(body, 0.15, 0.15, 0.06, goldDark, { segs: 18, pos: [0, 2.36, oculusZ], rot: [Math.PI / 2, 0, 0] });
    cyl(body, 0.11, 0.11, 0.07, glassTeal, { segs: 18, pos: [0, 2.36, oculusZ + zSide * 0.01], rot: [Math.PI / 2, 0, 0] });
  }

  // Elevated Octagonal Carved Limestone Parapet Terrace (y = 2.68..2.80) + 8 Merlons
  cyl(body, 0.84, 0.88, 0.14, stoneWall, { segs: 8, pos: [0, 2.71, 0], rot: [0, Math.PI / 8, 0] });
  cyl(body, 0.78, 0.82, 0.08, creamTrim, { segs: 8, pos: [0, 2.79, 0], rot: [0, Math.PI / 8, 0] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rbox(body, 0.22, 0.13, 0.13, plinthStone, {
      r: 0.02,
      pos: [Math.sin(a) * 0.72, 2.86, Math.cos(a) * 0.72],
      rot: [0, a, 0]
    });
  }

  // Closed Low-Profile Octagonal Slate-and-Steel Cupola Hatch at Center (replaces old black hole)
  cyl(body, 0.56, 0.60, 0.06, gunmetal, { segs: 16, pos: [0, 2.84, 0] });
  torus(body, 0.56, 0.024, steel, { pos: [0, 2.86, 0], rot: [Math.PI / 2, 0, 0] });
  cyl(body, 0.18, 0.52, 0.14, royalRoof, { segs: 8, pos: [0, 2.93, 0], rot: [0, Math.PI / 8, 0] });
  cyl(body, 0.10, 0.18, 0.06, steel, { segs: 8, pos: [0, 3.01, 0], rot: [0, Math.PI / 8, 0] });
  sphere(body, 0.06, goldDark, { pos: [0, 3.06, 0] });

  // 2. TURRET (Sovereign armored cannon mount, Pivot centered at [0, 2.82, 0])
  const turret = new THREE.Group();
  turret.name = 'Turret';
  turret.position.set(0, 2.82, 0);
  body.add(turret);

  cyl(turret, 0.52, 0.56, 0.14, steel, { segs: 20, pos: [0, 0.07, 0] });
  rbox(turret, 0.68, 0.30, 0.64, gunmetal, { r: 0.08, pos: [0, 0.27, -0.02] });
  rbox(turret, 0.54, 0.14, 0.50, royalRoof, { r: 0.05, pos: [0, 0.44, -0.04] });
  rbox(turret, 0.60, 0.06, 0.56, gold, { r: 0.02, pos: [0, 0.38, -0.02] });

  mirrorPos((sx) => {
    cyl(turret, 0.14, 0.14, 0.06, goldDark, { segs: 14, pos: [sx * 0.36, 0.28, 0.02], rot: [0, 0, Math.PI / 2] });
    cyl(turret, 0.07, 0.07, 0.24, steel, { segs: 12, pos: [sx * 0.36, 0.38, 0.08], rot: [Math.PI / 2, 0, 0] });
    sphere(turret, 0.055, jewelGlow, { pos: [sx * 0.36, 0.38, 0.20] });
  });

  // 3. BARREL (child of Turret, heavy royal cannon pointing +Z, recoils along -Z)
  const barrel = new THREE.Group();
  barrel.name = 'Barrel';
  barrel.position.set(0, 0.30, 0.24);
  turret.add(barrel);

  lathe(
    barrel,
    [
      [0.00, 0.00],
      [0.16, 0.00],
      [0.16, 0.14],
      [0.13, 0.18],
      [0.115, 0.52],
      [0.125, 0.56],
      [0.11, 0.60],
      [0.155, 0.68],
      [0.155, 0.75],
      [0.088, 0.75],
      [0.088, 0.60]
    ],
    gunmetal,
    { segs: 22, rot: [Math.PI / 2, 0, 0] }
  );
  torus(barrel, 0.14, 0.028, gold, { pos: [0, 0, 0.16] });
  torus(barrel, 0.12, 0.022, goldDark, { pos: [0, 0, 0.38] });
  torus(barrel, 0.152, 0.032, gold, { pos: [0, 0, 0.71] });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'TowerKing' },
      { name: 'Turret', parent: 'Body' },
      { name: 'Barrel', parent: 'Turret' }
    ],
    { grounded: true, maxW: 3.30, maxH: 3.55, maxL: 3.55 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
