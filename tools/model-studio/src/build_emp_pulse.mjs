import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  sphere,
  torus,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/emp_pulse.glb');

async function main() {
  const titanium = mats.metal(0x283548, 0.34, 0.80);
  const copper = mats.metal(0xd97706, 0.28, 0.82);
  const steel = mats.metal(0x94a3b8, 0.25, 0.85);
  const corePlasma = mats.glow(0x818cf8, 0x6366f1, 1.2);
  const cyanArc = mats.glow(0x22d3ee, 0x06b6d4, 1.0);
  const violetArc = mats.glow(0xc084fc, 0xa855f7, 0.9);

  const root = new THREE.Group();
  root.name = 'EmpPulse';

  const centerY = 0.42;

  // 1. BODY (Armored magnetic core housing + plasma orb + 6 electrodes)
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  sphere(body, 0.20, corePlasma, { pos: [0, centerY, 0], wSegs: 18, hSegs: 14 });
  torus(body, 0.24, 0.036, titanium, { pos: [0, centerY, 0] });
  torus(body, 0.24, 0.036, titanium, { pos: [0, centerY, 0], rot: [0, Math.PI / 2, 0] });
  torus(body, 0.24, 0.032, steel, { pos: [0, centerY, 0], rot: [Math.PI / 2, 0, 0] });

  // 6 projecting electrode emitters
  const axes = [
    [1, 0, 0, [0, 0, -Math.PI / 2]],
    [-1, 0, 0, [0, 0, Math.PI / 2]],
    [0, 1, 0, [0, 0, 0]],
    [0, -1, 0, [Math.PI, 0, 0]],
    [0, 0, 1, [Math.PI / 2, 0, 0]],
    [0, 0, -1, [-Math.PI / 2, 0, 0]]
  ];
  for (const [ax, ay, az, rot] of axes) {
    cyl(body, 0.045, 0.06, 0.12, copper, {
      segs: 12,
      pos: [ax * 0.27, centerY + ay * 0.27, az * 0.27],
      rot
    });
    sphere(body, 0.048, cyanArc, {
      pos: [ax * 0.34, centerY + ay * 0.34, az * 0.34]
    });
  }

  // 2. RING_A (tilted spinning cyan-indigo gyro energy torus)
  const ringA = new THREE.Group();
  ringA.name = 'Ring_A';
  ringA.position.set(0, centerY, 0);
  ringA.rotation.set(0.45, 0.2, 0.35);
  body.add(ringA);

  torus(ringA, 0.34, 0.024, cyanArc, { rSegs: 10, tSegs: 28 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    rbox(ringA, 0.06, 0.06, 0.09, titanium, {
      r: 0.015,
      pos: [Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0],
      rot: [0, 0, a]
    });
  }

  // 3. RING_B (orthogonal spinning violet-copper gyro ring)
  const ringB = new THREE.Group();
  ringB.name = 'Ring_B';
  ringB.position.set(0, centerY, 0);
  ringB.rotation.set(-0.55, 0.4, -0.45);
  body.add(ringB);

  torus(ringB, 0.30, 0.022, violetArc, { rSegs: 10, tSegs: 28 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    sphere(ringB, 0.036, copper, { pos: [Math.cos(a) * 0.30, Math.sin(a) * 0.30, 0] });
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'EmpPulse' },
      { name: 'Ring_A', parent: 'Body' },
      { name: 'Ring_B', parent: 'Body' }
    ],
    { grounded: false, maxW: 0.85, maxH: 0.85, maxL: 0.85 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
