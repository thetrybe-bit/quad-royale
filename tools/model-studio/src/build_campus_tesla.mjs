import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  sphere,
  torus,
  tube,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/campus_tesla.glb');

async function main() {
  const stonePlinth = mats.clay(0xd6ccb6);
  const stoneLight = mats.clay(0xe7dec8);
  const slateBooth = mats.satin(0x36475e);
  const steelDark = mats.metal(0x475569, 0.35, 0.65);
  const steelTrim = mats.metal(0x94a3b8, 0.28, 0.80);
  const copper = mats.metal(0xd97706, 0.28, 0.82);
  const gold = mats.metal(0xfacc15, 0.25, 0.85);
  const ceramic = mats.satin(0xf1f5f9);
  const hazardYellow = mats.satin(0xfbbf24);
  const glassCyan = mats.glow(0x22d3ee, 0x06b6d4, 0.65);
  const plasmaGlow = mats.glow(0x67e8f9, 0x22d3ee, 1.15);

  const root = new THREE.Group();
  root.name = 'CampusTesla';

  // 1. BODY (fixed security booth + plinth + power conduits)
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Chamfered octagonal granite plinth (bottom flush at Y = 0)
  cyl(body, 0.80, 0.84, 0.16, stonePlinth, { segs: 8, pos: [0, 0.08, 0], rot: [0, Math.PI / 8, 0] });
  cyl(body, 0.70, 0.76, 0.10, stoneLight, { segs: 8, pos: [0, 0.21, 0], rot: [0, Math.PI / 8, 0] });

  // 4 yellow-black hazard bumper bollards at plinth corners
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      cyl(body, 0.06, 0.07, 0.24, hazardYellow, { segs: 10, pos: [sx * 0.60, 0.28, sz * 0.60] });
      cyl(body, 0.064, 0.064, 0.05, slateBooth, { segs: 10, pos: [sx * 0.60, 0.36, sz * 0.60] });
    });
  });

  // Main beveled security booth shell
  rbox(body, 1.06, 0.96, 1.06, slateBooth, { r: 0.08, pos: [0, 0.74, 0] });

  // Corner armored steel columns
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      rbox(body, 0.14, 0.98, 0.14, steelDark, { r: 0.03, pos: [sx * 0.49, 0.75, sz * 0.49] });
    });
  });

  // Wraparound glowing cyan observation window band (front + left + right)
  rbox(body, 0.86, 0.34, 0.10, glassCyan, { r: 0.02, pos: [0, 0.86, 0.50] });
  mirrorPos((sx) => {
    rbox(body, 0.10, 0.34, 0.78, glassCyan, { r: 0.02, pos: [sx * 0.50, 0.86, 0.04] });
  });
  // Window mullions & sill ledge
  rbox(body, 1.12, 0.06, 1.12, steelTrim, { r: 0.02, pos: [0, 0.66, 0] });
  rbox(body, 0.06, 0.36, 0.05, steelDark, { r: 0.01, pos: [0, 0.86, 0.54] });

  // Rear security access door (-Z)
  rbox(body, 0.44, 0.68, 0.06, steelDark, { r: 0.02, pos: [0, 0.62, -0.52] });
  rbox(body, 0.05, 0.12, 0.04, gold, { r: 0.01, pos: [0.14, 0.62, -0.55] });

  // Side copper power conduits feeding from plinth into roof
  mirrorPos((sx) => {
    tube(
      body,
      [
        [sx * 0.62, 0.24, -0.18],
        [sx * 0.64, 0.56, -0.22],
        [sx * 0.58, 1.02, -0.16],
        [sx * 0.48, 1.24, -0.10]
      ],
      0.042,
      copper,
      { tubSegs: 14, radSegs: 8 }
    );
  });

  // Overhanging beveled eaves cap & circular turret bearing ring
  rbox(body, 1.24, 0.12, 1.24, steelDark, { r: 0.04, pos: [0, 1.24, 0] });
  rbox(body, 1.16, 0.05, 1.16, copper, { r: 0.02, pos: [0, 1.31, 0] });
  cyl(body, 0.46, 0.50, 0.08, steelTrim, { segs: 20, pos: [0, 1.34, 0] });

  // 2. TURRET (rotates around Y at rooftop center)
  const turret = new THREE.Group();
  turret.name = 'Turret';
  turret.position.set(0, 1.34, 0);
  body.add(turret);

  // Armored rotating gimbal base
  cyl(turret, 0.36, 0.42, 0.16, steelDark, { segs: 16, pos: [0, 0.08, 0] });
  rbox(turret, 0.54, 0.26, 0.52, slateBooth, { r: 0.06, pos: [0, 0.24, -0.02] });

  // Twin lateral copper capacitor cylinders with ceramic rings
  mirrorPos((sx) => {
    cyl(turret, 0.10, 0.10, 0.34, copper, { segs: 12, pos: [sx * 0.34, 0.26, -0.02], rot: [Math.PI / 2, 0, 0] });
    cyl(turret, 0.115, 0.115, 0.05, ceramic, { segs: 12, pos: [sx * 0.34, 0.26, 0.06], rot: [Math.PI / 2, 0, 0] });
    cyl(turret, 0.115, 0.115, 0.05, ceramic, { segs: 12, pos: [sx * 0.34, 0.26, -0.10], rot: [Math.PI / 2, 0, 0] });
  });

  // Top targeting sensor pod
  rbox(turret, 0.22, 0.12, 0.22, steelTrim, { r: 0.03, pos: [0, 0.40, 0.10] });
  sphere(turret, 0.065, plasmaGlow, { pos: [0, 0.40, 0.21] });

  // Vertical Tesla Mast + 3 tiered copper/plasma induction rings crowning the turret
  cyl(turret, 0.075, 0.11, 0.44, copper, { segs: 12, pos: [0, 0.56, -0.10] });
  for (const [ry, rr, mat] of [
    [0.48, 0.30, copper],
    [0.62, 0.24, plasmaGlow],
    [0.74, 0.18, copper]
  ]) {
    torus(turret, rr, 0.035, mat, { pos: [0, ry, -0.10], rot: [Math.PI / 2, 0, 0] });
  }
  sphere(turret, 0.10, plasmaGlow, { pos: [0, 0.82, -0.10] });

  // 3. BARREL (child of Turret, recoils along local -Z, muzzle pointing +Z)
  const barrel = new THREE.Group();
  barrel.name = 'Barrel';
  barrel.position.set(0, 0.24, 0.14);
  turret.add(barrel);

  // Breech block
  rbox(barrel, 0.24, 0.22, 0.20, steelDark, { r: 0.04, pos: [0, 0, 0.04] });

  // Twin parallel electromagnetic accelerator rails pointing +Z
  mirrorPos((sx) => {
    rbox(barrel, 0.07, 0.12, 0.58, steelTrim, { r: 0.02, pos: [sx * 0.08, 0, 0.34] });
  });

  // Glowing inner plasma core rail
  cyl(barrel, 0.045, 0.055, 0.56, plasmaGlow, { segs: 12, pos: [0, 0, 0.34], rot: [Math.PI / 2, 0, 0] });

  // Copper induction collars along the barrel
  for (const cz of [0.24, 0.40, 0.54]) {
    torus(barrel, 0.11, 0.026, copper, { pos: [0, 0, cz] });
  }

  // Flared gold focusing emitter ring at muzzle + glowing plasma lens
  cyl(barrel, 0.125, 0.095, 0.09, gold, { segs: 16, pos: [0, 0, 0.64], rot: [Math.PI / 2, 0, 0] });
  sphere(barrel, 0.068, plasmaGlow, { pos: [0, 0, 0.68], scale: [1, 1, 0.6] });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'CampusTesla' },
      { name: 'Turret', parent: 'Body' },
      { name: 'Barrel', parent: 'Turret' }
    ],
    { grounded: true, maxW: 1.75, maxH: 2.35, maxL: 1.75 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
