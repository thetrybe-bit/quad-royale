import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  mats,
  rbox,
  cyl,
  cone,
  sphere,
  mirrorPos,
  finalizeModel
} from './sculptKit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/hidden_spikes.glb');

async function main() {
  const deckDark = mats.metal(0x1e293b, 0.42, 0.72);
  const frameSlate = mats.metal(0x475569, 0.35, 0.78);
  const hazardAmber = mats.satin(0xf59e0b);
  const sensorCyan = mats.glow(0x22d3ee, 0x06b6d4, 0.9);
  const steelSpike = mats.metal(0xe2e8f0, 0.24, 0.42);
  const spikeCollar = mats.metal(0x334155, 0.38, 0.75);
  const spikeAccent = mats.glow(0x38bdf8, 0x0ea5e9, 0.65);

  const root = new THREE.Group();
  root.name = 'HiddenSpikes';

  // 1. BODY (armored trap deck plate flush at Y = 0)
  const body = new THREE.Group();
  body.name = 'Body';
  root.add(body);

  // Heavy chamfered trap baseplate (Y = 0..0.09)
  rbox(body, 1.34, 0.09, 1.34, deckDark, { r: 0.03, pos: [0, 0.045, 0] });
  rbox(body, 1.18, 0.04, 1.18, frameSlate, { r: 0.02, pos: [0, 0.09, 0] });

  // Perimeter amber hazard edge trim strips
  for (const side of [-1, 1]) {
    rbox(body, 0.84, 0.03, 0.06, hazardAmber, { r: 0.01, pos: [0, 0.10, side * 0.60] });
    rbox(body, 0.06, 0.03, 0.84, hazardAmber, { r: 0.01, pos: [side * 0.60, 0.10, 0] });
  }

  // 4 corner motion-detector sensor domes
  mirrorPos((sx) => {
    mirrorPos((sz) => {
      cyl(body, 0.06, 0.075, 0.05, frameSlate, { segs: 12, pos: [sx * 0.56, 0.115, sz * 0.56] });
      sphere(body, 0.042, sensorCyan, { pos: [sx * 0.56, 0.14, sz * 0.56] });
    });
  });

  // 9 Armored circular spike collars
  const coords = [-0.36, 0, 0.36];
  for (const sx of coords) {
    for (const sz of coords) {
      cyl(body, 0.095, 0.115, 0.06, spikeCollar, { segs: 12, pos: [sx, 0.12, sz] });
    }
  }

  // 2. SPIKES (animated along Y from hidden -0.36 to popped +0.06)
  const spikes = new THREE.Group();
  spikes.name = 'Spikes';
  body.add(spikes);

  for (const sx of coords) {
    for (const sz of coords) {
      const isCenter = sx === 0 && sz === 0;
      const h = isCenter ? 0.54 : 0.44;
      const r = isCenter ? 0.088 : 0.074;
      // Faceted 4-sided steel spearhead (base slightly inside deck when popped)
      cone(spikes, r, h, steelSpike, {
        segs: 4,
        pos: [sx, 0.08 + h / 2, sz],
        rot: [0, Math.PI / 4, 0]
      });
      cyl(spikes, r * 0.82, r * 0.82, 0.04, spikeAccent, {
        segs: 8,
        pos: [sx, 0.16, sz]
      });
    }
  }

  await finalizeModel(
    root,
    OUT_PATH,
    [
      { name: 'Body', parent: 'HiddenSpikes' },
      { name: 'Spikes', parent: 'Body' }
    ],
    { grounded: true, maxW: 1.45, maxH: 0.70, maxL: 1.45 }
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
