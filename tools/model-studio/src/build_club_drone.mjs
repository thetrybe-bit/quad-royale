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
const OUT_PATH = path.resolve(__dirname, '../../../public/models/club_drone.glb');

async function main() {
  const hullWhite = mats.satin(0xf1f5f9);
  const hullSlate = mats.satin(0x334155);
  const carbon = mats.metal(0x1e293b, 0.40, 0.55);
  const steel = mats.metal(0x94a3b8, 0.28, 0.82);
  const copper = mats.metal(0xd97706, 0.28, 0.80);
  const cyanGlow = mats.glow(0x22d3ee, 0x06b6d4, 1.0);
  const bladeMat = mats.satin(0x38bdf8);

  const root = new THREE.Group();
  root.name = 'ClubDrone';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Twin curved landing skids resting cleanly at Y = 0
  mirrorPos((sx) => {
    // Skid runner cylinder bottom at Y = 0 (radius = 0.024, center y = 0.024)
    cyl(body, 0.024, 0.024, 0.56, carbon, { segs: 10, pos: [sx * 0.22, 0.024, 0], rot: [Math.PI / 2, 0, 0] });
    sphere(body, 0.024, carbon, { pos: [sx * 0.22, 0.024, 0.28] });
    sphere(body, 0.024, carbon, { pos: [sx * 0.22, 0.024, -0.28] });
    // Angled support struts up to fuselage
    for (const sz of [-0.14, 0.14]) {
      cyl(body, 0.02, 0.02, 0.22, steel, { segs: 8, pos: [sx * 0.19, 0.13, sz], rot: [0, 0, sx * 0.28] });
    }
  });

  // Aerodynamic central quadcopter fuselage
  rbox(body, 0.36, 0.16, 0.44, hullWhite, { r: 0.06, pos: [0, 0.28, 0] });
  rbox(body, 0.28, 0.08, 0.36, hullSlate, { r: 0.03, pos: [0, 0.21, 0] });
  // Glowing front status slit
  rbox(body, 0.22, 0.04, 0.05, cyanGlow, { r: 0.015, pos: [0, 0.29, 0.21] });

  // Top anti-stealth radar dome + ring + twin rear antennae
  cyl(body, 0.14, 0.16, 0.05, hullSlate, { segs: 16, pos: [0, 0.38, -0.02] });
  sphere(body, 0.11, cyanGlow, { pos: [0, 0.41, -0.02], scale: [1, 0.72, 1] });
  torus(body, 0.135, 0.018, steel, { pos: [0, 0.40, -0.02], rot: [Math.PI / 2, 0, 0] });
  mirrorPos((sx) => {
    cyl(body, 0.01, 0.014, 0.18, carbon, { segs: 8, pos: [sx * 0.10, 0.44, -0.18], rot: [-0.25, 0, 0] });
    sphere(body, 0.02, cyanGlow, { pos: [sx * 0.10, 0.52, -0.20] });
  });

  // 4 Carbon X-arms + protective rotor shroud rings + 4 independent Rotor_* nodes
  const rotors = [
    ['Rotor_FL', -1, 1],
    ['Rotor_FR', 1, 1],
    ['Rotor_BL', -1, -1],
    ['Rotor_BR', 1, -1]
  ];
  for (const [name, sx, sz] of rotors) {
    const rx = sx * 0.36;
    const rz = sz * 0.36;
    // Arm connecting body to motor mount
    tube(
      body,
      [
        [sx * 0.14, 0.28, sz * 0.14],
        [rx * 0.96, 0.30, rz * 0.96]
      ],
      0.032,
      carbon,
      { tubSegs: 6, radSegs: 8 }
    );
    // Motor pod & protective shroud ring mounted on Body
    cyl(body, 0.058, 0.052, 0.07, hullSlate, { segs: 12, pos: [rx, 0.31, rz] });
    torus(body, 0.20, 0.018, hullSlate, { pos: [rx, 0.35, rz], rot: [Math.PI / 2, 0, 0] });

    // Spinning Rotor node
    const rotor = new THREE.Group();
    rotor.name = name;
    rotor.position.set(rx, 0.355, rz);
    body.add(rotor);

    cyl(rotor, 0.04, 0.045, 0.04, copper, { segs: 12, pos: [0, 0, 0] });
    rbox(rotor, 0.34, 0.015, 0.055, bladeMat, { r: 0.006, pos: [0, 0.02, 0] });
    rbox(rotor, 0.055, 0.015, 0.34, bladeMat, { r: 0.006, pos: [0, 0.02, 0] });
    sphere(rotor, 0.03, steel, { pos: [0, 0.035, 0] });
  }

  // Underslung rotatable optical recon gimbal Turret (Pivot at [0, 0.16, 0.14])
  const turret = new THREE.Group();
  turret.name = 'Turret';
  turret.position.set(0, 0.16, 0.14);
  body.add(turret);

  cyl(turret, 0.06, 0.06, 0.05, steel, { segs: 12, pos: [0, -0.02, 0] });
  sphere(turret, 0.085, hullSlate, { pos: [0, -0.07, 0.01] });
  cyl(turret, 0.05, 0.055, 0.06, steel, { segs: 12, pos: [0, -0.07, 0.07], rot: [Math.PI / 2, 0, 0] });
  sphere(turret, 0.042, cyanGlow, { pos: [0, -0.07, 0.10] });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'ClubDrone' },
      { name: 'Turret', parent: 'Body' },
      { name: 'Rotor_FL', parent: 'Body' },
      { name: 'Rotor_FR', parent: 'Body' },
      { name: 'Rotor_BL', parent: 'Body' },
      { name: 'Rotor_BR', parent: 'Body' }
    ],
    { grounded: true, maxW: 1.25, maxH: 0.65, maxL: 1.25 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
