import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  sphere,
  cone,
  torus,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/buyi_kennel.glb');

async function main() {
  // Buyi ethnic architecture palette: blue-grey slate stone, warm aged timber, indigo batik, crimson/silver accents
  const slateBase = mats.clay(0x475569);
  const slateLight = mats.clay(0x64748b);
  const slateRoof = mats.clay(0x334155);
  const slateRoofEdge = mats.clay(0x1e293b);
  const timberDark = mats.clay(0x5c3a21);
  const timberMain = mats.clay(0x7c4d2b);
  const timberLight = mats.clay(0xa46c40);
  const indigoBatik = mats.satin(0x1e3a8a);
  const indigoMid = mats.satin(0x2563eb);
  const batikWhite = mats.clay(0xf1f5f9);
  const brocadeRed = mats.satin(0xc83e3b);
  const brocadeGold = mats.satin(0xeab308);
  const silver = mats.metal(0xcbd5e1, 0.25, 0.85);
  const bronze = mats.metal(0xb45309, 0.32, 0.80);
  const interiorDark = mats.clay(0x1c140f);
  const lanternGlow = mats.glow(0xfbbf24, 0xf59e0b, 0.85);
  const boneWhite = mats.clay(0xf5f0e6);

  const root = new THREE.Group();
  root.name = 'BuyiKennel';

  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // 1. Blue-grey Buyi stone plinth (minY = 0) + front stone steps (+Z)
  rbox(body, 1.56, 0.16, 1.56, slateBase, { r: 0.04, pos: [0, 0.08, 0] });
  rbox(body, 1.40, 0.10, 1.40, slateLight, { r: 0.03, pos: [0, 0.21, 0] });
  // Front entry stone steps (+Z)
  rbox(body, 0.66, 0.08, 0.22, slateLight, { r: 0.02, pos: [0, 0.04, 0.80] });
  rbox(body, 0.56, 0.08, 0.18, slateBase, { r: 0.02, pos: [0, 0.12, 0.72] });

  // 2. Stilt wooden foundation deck & 4 corner timber columns (干栏式木构)
  rbox(body, 1.28, 0.08, 1.28, timberDark, { r: 0.02, pos: [0, 0.30, 0] });
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      cyl(body, 0.065, 0.072, 0.88, timberDark, { segs: 12, pos: [sx * 0.54, 0.76, sz * 0.52] });
      // Stone column base pad (柱础石)
      cyl(body, 0.085, 0.095, 0.08, slateBase, { segs: 10, pos: [sx * 0.54, 0.34, sz * 0.52] });
    });
  });

  // Carved wooden side veranda railings
  mirrorPos((sx) => {
    rbox(body, 0.05, 0.05, 0.96, timberLight, { r: 0.01, pos: [sx * 0.54, 0.52, 0] });
    for (const zOff of [-0.28, 0, 0.28]) {
      rbox(body, 0.04, 0.18, 0.04, timberMain, { r: 0.01, pos: [sx * 0.54, 0.43, zOff] });
    }
  });

  // 3. Main timber cabin walls (with dark kennel interior)
  rbox(body, 0.98, 0.72, 0.94, timberMain, { r: 0.04, pos: [0, 0.70, -0.02] });
  // Horizontal timber plank trims
  for (const yOff of [0.46, 0.68, 0.90]) {
    rbox(body, 1.02, 0.04, 0.98, timberDark, { r: 0.01, pos: [0, yOff, -0.02] });
  }

  // Front arched doghouse doorway (+Z)
  rbox(body, 0.46, 0.50, 0.16, interiorDark, { r: 0.02, pos: [0, 0.58, 0.40] });
  cyl(body, 0.23, 0.23, 0.16, interiorDark, {
    segs: 14,
    pos: [0, 0.82, 0.40],
    rot: [Math.PI / 2, 0, 0]
  });
  // Doorframe timber posts & lintel
  mirrorPos((sx) => {
    rbox(body, 0.07, 0.56, 0.08, timberLight, { r: 0.015, pos: [sx * 0.26, 0.62, 0.48] });
  });
  rbox(body, 0.62, 0.08, 0.09, timberLight, { r: 0.02, pos: [0, 0.94, 0.48] });

  // 4. Buyi Indigo Batik Curtains & Valance (布依族蓝白蜡染布帘)
  // Upper batik valance above doorway
  rbox(body, 0.54, 0.14, 0.04, indigoBatik, { r: 0.01, pos: [0, 0.88, 0.52] });
  // White batik diamond/dot pattern on valance
  for (const xDot of [-0.18, -0.09, 0, 0.09, 0.18]) {
    rbox(body, 0.04, 0.04, 0.045, batikWhite, {
      r: 0.005,
      pos: [xDot, 0.88, 0.525],
      rot: [0, 0, Math.PI / 4]
    });
  }
  // Tied-back side curtains
  mirrorPos((sx) => {
    rbox(body, 0.10, 0.42, 0.04, indigoBatik, {
      r: 0.015,
      pos: [sx * 0.20, 0.62, 0.51],
      rot: [0, 0, -sx * 0.12]
    });
    // White batik trim stripe + crimson tie sash
    rbox(body, 0.025, 0.38, 0.045, batikWhite, {
      r: 0.005,
      pos: [sx * 0.17, 0.62, 0.512],
      rot: [0, 0, -sx * 0.12]
    });
    rbox(body, 0.12, 0.04, 0.055, brocadeRed, { r: 0.01, pos: [sx * 0.21, 0.56, 0.515] });
  });

  // Side indigo batik banners with red/gold ethnic trim
  mirrorPos((sx) => {
    rbox(body, 0.03, 0.34, 0.44, indigoMid, { r: 0.01, pos: [sx * 0.51, 0.74, -0.02] });
    rbox(body, 0.035, 0.05, 0.46, brocadeRed, { r: 0.005, pos: [sx * 0.51, 0.90, -0.02] });
    rbox(body, 0.035, 0.04, 0.46, brocadeGold, { r: 0.005, pos: [sx * 0.51, 0.58, -0.02] });
    for (const zDot of [-0.14, 0, 0.14]) {
      rbox(body, 0.04, 0.05, 0.05, batikWhite, {
        r: 0.005,
        pos: [sx * 0.51, 0.74, -0.02 + zDot],
        rot: [Math.PI / 4, 0, 0]
      });
    }
  });

  // 5. Buyi Layered Slate-Tile Pitched Roof with Upturned Eaves (青灰石板瓦双坡屋顶)
  // Gable wall triangles (front & back)
  mirrorPos((sz) => {
    rbox(body, 0.92, 0.24, 0.08, timberMain, { r: 0.02, pos: [0, 1.12, sz * 0.44] });
    rbox(body, 0.54, 0.20, 0.08, timberMain, { r: 0.02, pos: [0, 1.28, sz * 0.44] });
  });

  // Sloped roof panels (left -X and right +X slopes)
  mirrorPos((sx) => {
    // Main timber roof deck (tucked cleanly underneath all 3 slate shingle tiers)
    rbox(body, 0.82, 0.05, 1.34, timberDark, {
      r: 0.02,
      pos: [sx * 0.37, 1.18, 0],
      rot: [0, 0, -sx * 0.52]
    });
    // Overlapping Buyi slate-stone shingle tiers (3 stepped layers cleanly above timber deck)
    for (let i = 0; i < 3; i++) {
      const t = i / 2;
      const rx = sx * (0.62 - t * 0.22);
      const ry = 1.16 + t * 0.145;
      rbox(body, 0.36, 0.055, 1.44, i % 2 === 0 ? slateRoof : slateBase, {
        r: 0.015,
        pos: [rx, ry, 0],
        rot: [0, 0, -sx * 0.52]
      });
    }
    // Upturned eaves corner tips (翘角飞檐)
    mirrorPos((sz) => {
      rbox(body, 0.22, 0.06, 0.16, slateRoofEdge, {
        r: 0.015,
        pos: [sx * 0.74, 1.07, sz * 0.68],
        rot: [0, 0, sx * 0.22]
      });
    });
  });

  // Top roof ridge beam (正脊) + decorative ridge finials
  rbox(body, 0.16, 0.12, 1.50, slateRoofEdge, { r: 0.03, pos: [0, 1.47, 0] });
  rbox(body, 0.10, 0.05, 1.54, silver, { r: 0.01, pos: [0, 1.54, 0] });
  mirrorPos((sz) => {
    cone(body, 0.07, 0.16, brocadeGold, { segs: 8, pos: [0, 1.60, sz * 0.72] });
  });

  // Front gable emblem: wooden bone crest + indigo ribbon
  rbox(body, 0.28, 0.08, 0.05, boneWhite, { r: 0.025, pos: [0, 1.24, 0.52] });
  mirrorPos((sx) => {
    sphere(body, 0.045, boneWhite, { pos: [sx * 0.14, 1.27, 0.52] });
    sphere(body, 0.045, boneWhite, { pos: [sx * 0.14, 1.21, 0.52] });
  });

  // 6. Front hanging lanterns under eaves + dog bowl at steps
  mirrorPos((sx) => {
    cyl(body, 0.015, 0.015, 0.12, bronze, { segs: 6, pos: [sx * 0.48, 0.96, 0.58] });
    cyl(body, 0.055, 0.055, 0.12, lanternGlow, { segs: 10, pos: [sx * 0.48, 0.85, 0.58] });
    cyl(body, 0.065, 0.05, 0.03, brocadeRed, { segs: 10, pos: [sx * 0.48, 0.91, 0.58] });
    cyl(body, 0.05, 0.065, 0.03, brocadeRed, { segs: 10, pos: [sx * 0.48, 0.79, 0.58] });
  });

  // Small wooden dog bowl with bone beside the front steps
  cyl(body, 0.10, 0.12, 0.07, bronze, { segs: 12, pos: [0.44, 0.195, 0.56] });
  rbox(body, 0.12, 0.035, 0.04, boneWhite, {
    r: 0.01,
    pos: [0.44, 0.23, 0.56],
    rot: [0, 0.4, 0]
  });

  await finalizeModel(root, OUT_PATH, [{ name: 'Body', parent: 'BuyiKennel' }], {
    maxW: 2.0,
    maxH: 2.2,
    maxL: 2.0
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
