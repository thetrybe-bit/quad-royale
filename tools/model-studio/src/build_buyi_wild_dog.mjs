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
const OUT_PATH = path.resolve(__dirname, '../../../public/models/buyi_wild_dog.glb');

async function main() {
  // African Wild Dog (非洲野犬) mottled tri-color palette: ochre/tan, charcoal black, cream white
  const furTan = mats.clay(0xd49b54);
  const furOchre = mats.clay(0xb87635);
  const furBlack = mats.clay(0x221f1d);
  const furDark = mats.clay(0x3a322d);
  const furWhite = mats.clay(0xf3ede2);
  const earInner = mats.clay(0x2b2421);
  const noseWet = mats.satin(0x141414);
  const eyeAmber = mats.glow(0xd97706, 0x92400e, 0.25);
  const eyePupil = mats.satin(0x0f172a);
  const mouthDark = mats.clay(0x4a1920);
  const tongue = mats.satin(0xe05d6d);
  const fang = mats.satin(0xfaf6ee);
  const claw = mats.clay(0x1f1d1b);

  // Buyi ethnic costume materials
  const buyiIndigo = mats.satin(0x1e3a8a);
  const buyiBlue = mats.satin(0x2563eb);
  const batikWhite = mats.clay(0xf1f5f9);
  const brocadeRed = mats.satin(0xc83e3b);
  const brocadeGold = mats.satin(0xeab308);
  const silver = mats.metal(0xdbeafe, 0.24, 0.85);

  const root = new THREE.Group();
  root.name = 'BuyiWildDog';

  // 1. BODY (smooth organic canine torso + mottled patches + Buyi indigo batik vest)
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Deep chest + tapered waist + rounded hindquarters
  capsule(body, 0.165, 0.24, furTan, {
    pos: [0, 0.48, 0.12],
    rot: [Math.PI / 2 - 0.12, 0, 0],
    capSegs: 10,
    radSegs: 16
  });
  capsule(body, 0.145, 0.22, furOchre, {
    pos: [0, 0.47, -0.14],
    rot: [Math.PI / 2 + 0.08, 0, 0],
    capSegs: 10,
    radSegs: 16
  });
  // White chest ruff (signature African Wild Dog white chest patch)
  sphere(body, 0.14, furWhite, {
    pos: [0, 0.43, 0.23],
    scale: [0.95, 1.05, 0.85],
    wSegs: 16,
    hSegs: 12
  });
  // Mottled black & white painted patches on flanks/rump
  sphere(body, 0.12, furBlack, {
    pos: [-0.07, 0.49, -0.18],
    scale: [0.85, 0.9, 1.1],
    wSegs: 14,
    hSegs: 10
  });
  sphere(body, 0.11, furBlack, {
    pos: [0.08, 0.50, -0.15],
    scale: [0.82, 0.88, 1.05],
    wSegs: 14,
    hSegs: 10
  });
  sphere(body, 0.07, furWhite, {
    pos: [0.09, 0.45, -0.23],
    scale: [0.75, 0.8, 0.9],
    wSegs: 12,
    hSegs: 10
  });

  // Muscular neck bridge
  capsule(body, 0.11, 0.16, furTan, {
    pos: [0, 0.58, 0.28],
    rot: [0.55, 0, 0],
    capSegs: 8,
    radSegs: 14
  });

  // Buyi Indigo Batik Vest (smoothly wrapped around torso with clear radial offset to prevent Z-fighting)
  capsule(body, 0.182, 0.20, buyiIndigo, {
    pos: [0, 0.49, 0.03],
    rot: [Math.PI / 2, 0, 0],
    scale: [1.02, 1.0, 0.96],
    capSegs: 10,
    radSegs: 16
  });
  // Red & gold brocade collar/hem trim rings around the vest (proud of vest radius to prevent Z-fighting)
  cyl(body, 0.192, 0.198, 0.042, brocadeRed, {
    segs: 18,
    pos: [0, 0.50, 0.145],
    rot: [Math.PI / 2, 0, 0]
  });
  cyl(body, 0.198, 0.190, 0.038, brocadeGold, {
    segs: 18,
    pos: [0, 0.49, -0.095],
    rot: [Math.PI / 2, 0, 0]
  });
  // White batik diamond motifs on the back & sides of the vest
  for (const zOff of [-0.04, 0.05]) {
    rbox(body, 0.055, 0.025, 0.055, batikWhite, {
      r: 0.008,
      pos: [0, 0.665, zOff],
      rot: [0, Math.PI / 4, 0]
    });
  }
  mirrorPos((sx) => {
    rbox(body, 0.025, 0.055, 0.055, batikWhite, {
      r: 0.008,
      pos: [sx * 0.182, 0.51, 0.02],
      rot: [Math.PI / 4, 0, 0]
    });
    rbox(body, 0.025, 0.045, 0.045, buyiBlue, {
      r: 0.006,
      pos: [sx * 0.178, 0.51, -0.05]
    });
  });

  // Buyi embroidered neck collar + silver chest bell
  cyl(body, 0.125, 0.135, 0.045, brocadeRed, {
    segs: 16,
    pos: [0, 0.56, 0.26],
    rot: [0.55, 0, 0]
  });
  sphere(body, 0.036, silver, { pos: [0, 0.48, 0.34], wSegs: 12, hSegs: 10 });

  // 2. HEAD (smooth rounded skull + black muzzle + black forehead stripe + huge round African Wild Dog ears)
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.65, 0.33);
  body.add(head);

  // Rounded golden-tan skull
  sphere(head, 0.145, furTan, {
    pos: [0, 0.04, 0.02],
    scale: [1.05, 0.94, 1.05],
    wSegs: 18,
    hSegs: 14
  });
  // Signature black vertical forehead stripe (center brow)
  capsule(head, 0.024, 0.12, furBlack, {
    pos: [0, 0.135, 0.04],
    rot: [1.15, 0, 0],
    capSegs: 6,
    radSegs: 10
  });

  // Buyi Indigo Batik Headscarf / Bandana resting neatly behind the ears
  capsule(head, 0.125, 0.06, buyiIndigo, {
    pos: [0, 0.09, -0.04],
    rot: [0.4, 0, Math.PI / 2],
    scale: [0.85, 1.05, 0.9],
    capSegs: 8,
    radSegs: 14
  });
  rbox(head, 0.06, 0.03, 0.04, brocadeRed, {
    r: 0.01,
    pos: [0, 0.16, -0.04]
  });
  mirrorPos((sx) => {
    sphere(head, 0.018, batikWhite, { pos: [sx * 0.075, 0.13, -0.04], wSegs: 8, hSegs: 8 });
  });

  // Black facial mask around eyes & elongated black muzzle
  mirrorPos((sx) => {
    sphere(head, 0.046, furBlack, {
      pos: [sx * 0.064, 0.055, 0.118],
      scale: [0.92, 0.85, 0.72],
      wSegs: 12,
      hSegs: 10
    });
    // Expressive amber-brown eyes + dark pupil (proud of mask)
    sphere(head, 0.026, eyeAmber, { pos: [sx * 0.068, 0.058, 0.146], wSegs: 12, hSegs: 10 });
    sphere(head, 0.014, eyePupil, { pos: [sx * 0.070, 0.058, 0.166], wSegs: 10, hSegs: 8 });
  });

  // Smooth rounded black snout/muzzle
  capsule(head, 0.068, 0.11, furBlack, {
    pos: [0, 0.00, 0.18],
    rot: [Math.PI / 2 + 0.08, 0, 0],
    scale: [0.98, 1.0, 0.82],
    capSegs: 8,
    radSegs: 14
  });
  // Shiny wet nose tip
  sphere(head, 0.036, noseWet, {
    pos: [0, 0.015, 0.265],
    scale: [1.1, 0.85, 0.8],
    wSegs: 12,
    hSegs: 10
  });
  // Upper canine fangs
  mirrorPos((sx) => {
    cone(head, 0.012, 0.036, fang, {
      segs: 8,
      pos: [sx * 0.036, -0.045, 0.21],
      rot: [Math.PI, 0, 0]
    });
  });

  // Iconic HUGE rounded cupped African Wild Dog ears!
  mirrorPos((sx) => {
    // Outer golden-tan rounded ear dish with dark rim
    sphere(head, 0.095, furTan, {
      pos: [sx * 0.125, 0.185, 0.01],
      rot: [0.1, -sx * 0.25, -sx * 0.32],
      scale: [0.88, 1.22, 0.34],
      wSegs: 16,
      hSegs: 12
    });
    // Dark inner ear bowl (offset forward along +Z to avoid coplanar overlap)
    sphere(head, 0.068, earInner, {
      pos: [sx * 0.122, 0.184, 0.036],
      rot: [0.1, -sx * 0.25, -sx * 0.32],
      scale: [0.76, 1.06, 0.20],
      wSegs: 14,
      hSegs: 10
    });
  });

  // 3. JAW (smooth rounded lower mandible + tongue + lower fangs)
  const jaw = new THREE.Group();
  jaw.name = 'Jaw';
  jaw.position.set(0, -0.04, 0.08);
  head.add(jaw);

  capsule(jaw, 0.048, 0.09, furBlack, {
    pos: [0, -0.015, 0.075],
    rot: [Math.PI / 2, 0, 0],
    scale: [0.95, 1.0, 0.72],
    capSegs: 8,
    radSegs: 12
  });
  capsule(jaw, 0.026, 0.06, tongue, {
    pos: [0, 0.008, 0.085],
    rot: [Math.PI / 2, 0, 0],
    scale: [0.9, 1.0, 0.45],
    capSegs: 6,
    radSegs: 10
  });
  mirrorPos((sx) => {
    cone(jaw, 0.010, 0.030, fang, {
      segs: 8,
      pos: [sx * 0.030, 0.015, 0.115]
    });
  });

  // 4. LEGS (4 smooth rounded limbs with Buyi leg-wrap cuffs, grounded at minY = 0)
  function buildLeg(name, pos, isFront) {
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(pos[0], pos[1], pos[2]);
    body.add(leg);

    // Upper thigh/shoulder
    capsule(leg, 0.056, 0.12, isFront ? furTan : furOchre, {
      pos: [0, -0.07, isFront ? 0 : -0.01],
      rot: [isFront ? 0.06 : -0.18, 0, 0],
      capSegs: 8,
      radSegs: 12
    });
    // Mottled dark spot on upper leg (cleanly proud of leg radius)
    sphere(leg, 0.050, furBlack, {
      pos: [0, -0.08, isFront ? 0.022 : -0.022],
      scale: [0.95, 1.1, 0.95],
      wSegs: 10,
      hSegs: 8
    });
    // Lower slender leg
    capsule(leg, 0.036, 0.15, furTan, {
      pos: [0, -0.23, isFront ? 0.01 : -0.02],
      rot: [isFront ? -0.04 : 0.12, 0, 0],
      capSegs: 8,
      radSegs: 12
    });
    // Buyi white-and-indigo leg-wrap cuff
    cyl(leg, 0.043, 0.043, 0.045, batikWhite, {
      segs: 12,
      pos: [0, -0.27, isFront ? 0.01 : -0.01]
    });
    cyl(leg, 0.045, 0.045, 0.018, buyiIndigo, {
      segs: 12,
      pos: [0, -0.255, isFront ? 0.01 : -0.01]
    });
    // Rounded white paw flush with Y = 0 (pivot Y = 0.36 -> local -0.36 + 0.035 = -0.325)
    sphere(leg, 0.042, furWhite, {
      pos: [0, -0.325, isFront ? 0.025 : 0.01],
      scale: [0.95, 0.83, 1.25],
      wSegs: 12,
      hSegs: 10
    });
    mirrorPos((sx) => {
      sphere(leg, 0.012, claw, { pos: [sx * 0.016, -0.348, isFront ? 0.065 : 0.05], wSegs: 6, hSegs: 6 });
    });
  }

  buildLeg('Leg_FL', [-0.125, 0.36, 0.18], true);
  buildLeg('Leg_FR', [0.125, 0.36, 0.18], true);
  buildLeg('Leg_BL', [-0.115, 0.36, -0.20], false);
  buildLeg('Leg_BR', [0.115, 0.36, -0.20], false);

  // 5. TAIL (smooth curved bushy tail with Buyi ribbon at base and white brush tip)
  const tail = new THREE.Group();
  tail.name = 'Tail';
  tail.position.set(0, 0.50, -0.28);
  body.add(tail);

  tube(
    tail,
    [
      [0, 0, 0],
      [0, 0.04, -0.10],
      [0, 0.12, -0.18],
      [0, 0.22, -0.23]
    ],
    0.034,
    furBlack,
    { tubSegs: 14, radSegs: 10 }
  );
  // White bushy tail tip (classic African Wild Dog signature)
  sphere(tail, 0.052, furWhite, {
    pos: [0, 0.23, -0.23],
    scale: [0.9, 1.1, 1.2],
    wSegs: 12,
    hSegs: 10
  });
  // Buyi indigo & red ribbon band at tail base
  cyl(tail, 0.042, 0.042, 0.035, buyiIndigo, {
    segs: 12,
    pos: [0, 0.015, -0.04],
    rot: [1.1, 0, 0]
  });
  cyl(tail, 0.044, 0.044, 0.014, brocadeRed, {
    segs: 12,
    pos: [0, 0.015, -0.04],
    rot: [1.1, 0, 0]
  });

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'BuyiWildDog' },
      { name: 'Head', parent: 'Body' },
      { name: 'Jaw', parent: 'Head' },
      { name: 'Leg_FL', parent: 'Body' },
      { name: 'Leg_FR', parent: 'Body' },
      { name: 'Leg_BL', parent: 'Body' },
      { name: 'Leg_BR', parent: 'Body' },
      { name: 'Tail', parent: 'Body' }
    ],
    {
      groundTol: 0.01,
      maxW: 0.70,
      maxH: 1.05,
      maxL: 1.45
    }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
