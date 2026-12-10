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
  tube,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/weak_wild_dog.glb');

async function main() {
  // Pale undead sage-ash hound with glowing spectral emerald accents (100% smooth low-poly, NO pixel cubes)
  const furSage = mats.clay(0x9fb89a);
  const furDark = mats.clay(0x526950);
  const furBelly = mats.clay(0xcad9c5);
  const bandage = mats.clay(0xd6ccb6);
  const collarGlow = mats.glow(0x34d399, 0x10b981, 0.9);
  const eyeGlow = mats.glow(0x6ee7b7, 0x10b981, 1.25);
  const noseDark = mats.satin(0x1c1917);
  const mouthDark = mats.clay(0x3b1822);
  const fangIvory = mats.satin(0xf5f1e6);
  const tagSteel = mats.metal(0x94a3b8, 0.30, 0.78);

  const root = new THREE.Group();
  root.name = 'WeakWildDog';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Lean arched skeletal-muscular torso (chest capsule -> tucked waist -> haunch)
  capsule(body, 0.145, 0.24, furSage, { pos: [0, 0.36, 0.10], rot: [Math.PI / 2 - 0.15, 0, 0], scale: [0.95, 1, 1.05] });
  capsule(body, 0.115, 0.24, furDark, { pos: [0, 0.38, -0.14], rot: [Math.PI / 2 + 0.10, 0, 0], scale: [0.92, 1, 1.0] });
  // Visible rib ridges along flanks
  for (const rz of [0.02, 0.09, 0.16]) {
    torus(body, 0.125, 0.018, furBelly, { pos: [0, 0.35, rz], scale: [0.96, 1.08, 1] });
  }
  // Glowing spectral emerald collar wrapped snugly around neck-chest junction
  torus(body, 0.125, 0.026, collarGlow, { pos: [0, 0.40, 0.19], rot: [Math.PI / 2 - 0.55, 0, 0], scale: [0.96, 1.04, 1] });
  cyl(body, 0.028, 0.028, 0.015, tagSteel, { segs: 10, pos: [0, 0.29, 0.29], rot: [Math.PI / 2, 0, 0] });

  // Head (Pivot at neck [0, 0.46, 0.25])
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.46, 0.25);
  body.add(head);

  // Angular skull + fierce angled V-brows + glowing neon-green eyes
  rbox(head, 0.26, 0.22, 0.24, furSage, { r: 0.08, pos: [0, 0.08, 0.02] });
  mirrorPos((sx) => {
    rbox(head, 0.11, 0.045, 0.08, furDark, { r: 0.018, pos: [sx * 0.068, 0.155, 0.11], rot: [0.15, 0, -sx * 0.28] });
    sphere(head, 0.040, eyeGlow, { pos: [sx * 0.075, 0.10, 0.125], scale: [1.1, 0.85, 0.8] });
  });

  // Tapered snarling upper muzzle + dark nose + protruding fangs + mouth roof
  rbox(head, 0.15, 0.09, 0.18, furBelly, { r: 0.04, pos: [0, 0.03, 0.18] });
  rbox(head, 0.13, 0.04, 0.15, mouthDark, { r: 0.01, pos: [0, -0.005, 0.16] });
  sphere(head, 0.038, noseDark, { pos: [0, 0.055, 0.27], scale: [1.2, 0.9, 1] });
  mirrorPos((sx) => {
    cone(head, 0.018, 0.06, fangIvory, { segs: 6, pos: [sx * 0.045, -0.02, 0.22], rot: [Math.PI, 0, 0] });
  });

  // Tattered sharp cone ears (asymmetric slight tilt)
  cone(head, 0.055, 0.16, furDark, { segs: 8, pos: [0.095, 0.24, -0.02], rot: [0.1, 0, -0.22] });
  cone(head, 0.050, 0.13, furDark, { segs: 8, pos: [-0.095, 0.22, -0.02], rot: [-0.08, 0, 0.30] });

  // Articulated Jaw (child of Head, Pivot at [0, -0.02, 0.10])
  const jaw = new THREE.Group();
  jaw.name = 'Jaw';
  jaw.position.set(0, -0.02, 0.10);
  head.add(jaw);

  rbox(jaw, 0.13, 0.055, 0.17, furSage, { r: 0.02, pos: [0, -0.015, 0.06] });
  rbox(jaw, 0.10, 0.025, 0.14, mouthDark, { r: 0.01, pos: [0, 0.01, 0.06] });
  mirrorPos((sx) => {
    cone(jaw, 0.015, 0.05, fangIvory, { segs: 6, pos: [sx * 0.04, 0.03, 0.11] });
  });

  // 4 Lean Agile Legs (paws flush on Y = 0)
  for (const [name, sx] of [
    ['Leg_FL', -1],
    ['Leg_FR', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.115, 0.30, 0.16);
    body.add(leg);

    capsule(leg, 0.046, 0.18, furSage, { pos: [0, -0.14, 0] });
    // Tattered bandage wrap on foreleg
    cyl(leg, 0.054, 0.052, 0.09, bandage, { segs: 10, pos: [0, -0.19, 0] });
    // Compact paw touching -0.30 -> world Y = 0
    rbox(leg, 0.10, 0.06, 0.13, furDark, { r: 0.025, pos: [0, -0.27, 0.02] });
  }

  for (const [name, sx] of [
    ['Leg_BL', -1],
    ['Leg_BR', 1]
  ]) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sx * 0.105, 0.30, -0.19);
    body.add(leg);

    capsule(leg, 0.052, 0.12, furDark, { pos: [0, -0.08, -0.02], rot: [0.35, 0, 0] });
    capsule(leg, 0.040, 0.13, furSage, { pos: [0, -0.20, -0.02], rot: [-0.25, 0, 0] });
    rbox(leg, 0.095, 0.06, 0.12, furDark, { r: 0.025, pos: [0, -0.27, 0.01] });
  }

  // Curved scruffy TubeGeometry tail (Pivot at [0, 0.40, -0.28])
  const tail = new THREE.Group();
  tail.name = 'Tail';
  tail.position.set(0, 0.40, -0.28);
  body.add(tail);

  tube(
    tail,
    [
      [0, 0, 0],
      [0, 0.08, -0.10],
      [0, 0.20, -0.16],
      [0, 0.28, -0.12]
    ],
    0.036,
    furDark,
    { tubSegs: 12, radSegs: 8 }
  );
  cone(tail, 0.042, 0.10, furBelly, { segs: 8, pos: [0, 0.31, -0.11], rot: [0.4, 0, 0] });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'WeakWildDog' },
      { name: 'Head', parent: 'Body' },
      { name: 'Jaw', parent: 'Head' },
      { name: 'Leg_FL', parent: 'Body' },
      { name: 'Leg_FR', parent: 'Body' },
      { name: 'Leg_BL', parent: 'Body' },
      { name: 'Leg_BR', parent: 'Body' },
      { name: 'Tail', parent: 'Body' }
    ],
    { grounded: true, maxW: 0.50, maxH: 0.85, maxL: 1.15 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
