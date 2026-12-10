import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { VoxelGrid, exportGLB, verifyGLB } from './voxelMesher.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../../../public/models/wild_dog.glb');

// 1/16 tile base resolution: macro silhouettes align to 0.125 (2*V),
// feral details (hackles, fangs, claws, scar, notched ear) use 0.0625 (1*V).
const V = 0.0625;

function createMaterials() {
  const std = (color, roughness = 0.8, metalness = 0.05, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

  return {
    furSoot: std(0x3b271c, 0.85, 0.04),
    furDark: std(0x6b4023, 0.82, 0.05),
    furMain: std(0xa86430, 0.80, 0.05),
    furTan: std(0xd19b63, 0.80, 0.04),
    furCream: std(0xe8dbc3, 0.82, 0.03),
    earInner: std(0x9c5a52, 0.82, 0.04),
    scar: std(0xc46868, 0.78, 0.04),
    noseWet: std(0x1c1917, 0.26, 0.08),
    eyeAmber: std(0xf59e0b, 0.22, 0.05, {
      emissive: 0xd97706,
      emissiveIntensity: 0.35
    }),
    eyePupil: std(0x111827, 0.18, 0.06),
    mouthDark: std(0x5c1922, 0.65, 0.02),
    tongue: std(0xe05d6d, 0.55, 0.02),
    fang: std(0xf9f5eb, 0.28, 0.05),
    claw: std(0x262220, 0.42, 0.10)
  };
}

function buildBodyGrid() {
  const g = new VoxelGrid();

  // Deep, muscular predatory chest (iz = +1..+4)
  g.fill(-3, 5, 1, 3, 9, 4, 'furMain');
  g.fill(-2, 4, 2, 2, 4, 4, 'furTan'); // deep ribcage sternum
  g.fill(-2, 5, 4, 2, 8, 5, 'furCream'); // shaggy chest ruff
  g.fill(-1, 4, 3, 1, 6, 5, 'furCream'); // lower ruff tufts
  g.set(0, 3, 4, 'furCream'); // stray shaggy chest tip

  // Sculpted muscular shoulders (tawny-dark ridge, not overly dark blob)
  g.fillMirrorX(3, 6, 2, 3, 9, 4, 'furMain');
  g.fillMirrorX(3, 8, 2, 3, 9, 3, 'furDark');
  g.fillMirrorX(4, 7, 2, 4, 8, 3, 'furTan');

  // Lean, hungry tucked waist / flanks (iz = -2..0)
  g.fill(-2, 6, -2, 2, 9, 0, 'furMain');
  g.fill(-1, 5, -1, 1, 5, 0, 'furCream'); // tucked underbelly
  g.fillMirrorX(2, 6, -2, 2, 7, 0, 'furTan');

  // Sinewy hind haunches & rump (iz = -5..-3)
  g.fill(-2, 6, -4, 2, 9, -3, 'furMain');
  g.fillMirrorX(3, 6, -4, 3, 8, -3, 'furTan');
  g.fill(-2, 7, -5, 2, 9, -5, 'furDark');
  g.fill(-1, 6, -5, 1, 6, -5, 'furTan');

  // Dark dorsal saddle coat
  g.fill(-2, 9, -4, 2, 10, 4, 'furDark');
  g.fill(-1, 10, -3, 1, 10, 4, 'furSoot');

  // Muscular forward-leaning neck bridge into Head socket
  g.fill(-2, 7, 4, 2, 10, 5, 'furDark');
  g.fill(-1, 8, 5, 1, 10, 6, 'furMain');

  // Jagged bristled dorsal hackles (炸毛背鬃) along neck & spine
  g.fill(-1, 11, 2, 1, 11, 4, 'furSoot');
  g.set(0, 12, 4, 'furSoot');
  g.set(0, 12, 2, 'furSoot');
  g.set(0, 11, 0, 'furSoot');
  g.set(0, 11, -2, 'furDark');
  g.set(0, 11, -4, 'furSoot');
  g.mirrorX(1, 11, 3, 'furDark');
  g.mirrorX(1, 11, -1, 'furDark');

  return g;
}

function buildHeadGrid() {
  const g = new VoxelGrid();

  // Angular predatory skull (iz = -2..+2, iy = 0..3)
  g.fill(-3, 0, -1, 3, 3, 2, 'furMain');
  g.fill(-2, 1, -2, 2, 3, -2, 'furDark'); // occiput
  g.fill(-2, 4, -1, 2, 4, 1, 'furSoot'); // dark crown crest
  g.set(0, 4, 2, 'furSoot');

  // Scruffy ragged cheek ruffs flaring outward
  g.fillMirrorX(4, 0, 0, 4, 1, 1, 'furTan');
  g.mirrorX(4, 2, 0, 'furMain');
  g.mirrorX(4, 1, -1, 'furDark');
  g.mirrorX(4, 0, 2, 'furCream');

  // Solid throat / upper palate backing so open jaw shows zero gaps
  g.fill(-2, -1, -1, 2, 0, 1, 'furDark');
  g.fill(-2, -1, 1, 2, -1, 2, 'mouthDark');
  g.fill(-1, 0, 2, 1, 0, 5, 'mouthDark');

  // Furrowed angry V-brow ridge (furSoot) cleanly ABOVE the eyes (iy = 3, iz = 2..3)
  g.fill(-3, 3, 2, 3, 3, 2, 'furSoot');
  g.fill(-1, 3, 3, 1, 3, 3, 'furSoot');
  g.set(0, 2, 3, 'furSoot'); // angry bridge crease between eyes!

  // Fierce visible amber eyes recessed cleanly behind unobstructed front-3/4 sockets
  // Right & Left eye at iy = 2, iz = 2: amber outer iris + dark forward-glaring pupil
  g.mirrorX(2, 2, 2, 'eyePupil');
  g.mirrorX(3, 2, 2, 'eyeAmber');
  g.mirrorX(3, 1, 2, 'furDark'); // lower cheek under eye
  g.mirrorX(2, 1, 2, 'furTan');

  // Street-fight scar cutting across right brow & cheek (-X side)
  g.set(-2, 3, 2, 'scar');
  g.set(-3, 1, 2, 'scar');
  g.set(-4, 1, 1, 'scar');

  // Elongated snarling upper muzzle (iz = +3..+6) — tapered bridge so eyes stay 100% visible!
  g.fill(-2, 0, 3, 2, 1, 4, 'furTan');
  g.fill(-1, 2, 3, 1, 2, 5, 'furSoot'); // narrow dark snout bridge
  g.fill(-1, 1, 5, 1, 1, 6, 'furCream'); // snarling whisker lip
  g.fill(-1, 0, 3, 1, 0, 5, 'mouthDark'); // upper mouth roof
  g.set(-2, 0, 5, 'furTan');
  g.set(2, 0, 5, 'furTan');

  // Wet shiny black nose at muzzle tip
  g.fill(-1, 1, 7, 1, 1, 7, 'noseWet');
  g.set(0, 2, 6, 'noseWet');

  // Protruding upper ivory canine fangs + front incisors
  g.mirrorX(1, -1, 5, 'fang');
  g.set(0, 0, 6, 'fang');

  // Asymmetric wolf ears:
  // Right ear (+X): tall, sharp, alert
  g.fill(2, 4, 0, 3, 5, 1, 'furMain');
  g.set(3, 4, 0, 'furDark');
  g.set(3, 5, 0, 'furSoot');
  g.set(3, 6, 0, 'furSoot');
  g.set(2, 6, 0, 'furDark');
  g.set(2, 4, 1, 'earInner');
  g.set(2, 5, 1, 'earInner');

  // Left ear (-X): battle-bitten notched outer rim!
  g.fill(-3, 4, 0, -2, 5, 1, 'furMain');
  g.set(-2, 6, 0, 'furSoot');
  g.del(-3, 5, 1); // jagged bite notch!
  g.del(-3, 5, 0);
  g.set(-3, 4, 0, 'furSoot');
  g.set(-2, 4, 1, 'earInner');

  return g;
}

function buildJawGrid() {
  const g = new VoxelGrid();

  // Solid hinge anchor tucked inside Head cheeks (iz = -1..0)
  g.fill(-2, 0, -1, 2, 0, 0, 'mouthDark');
  g.fill(-1, -1, -1, 1, -1, 0, 'furDark');

  // Lower mandible extending forward (iz = +1..+3)
  g.fill(-1, -1, 1, 1, -1, 3, 'furTan');
  g.set(0, -1, 3, 'furCream'); // scruffy chin tip
  g.fill(-1, 0, 1, 1, 0, 2, 'mouthDark');

  // Snarling pink tongue & sharp lower canine fangs
  g.set(0, 0, 1, 'tongue');
  g.set(0, 0, 2, 'tongue');
  g.set(0, 0, 3, 'tongue');
  g.mirrorX(1, 0, 2, 'fang');

  return g;
}

function buildFrontLegGrid() {
  const g = new VoxelGrid();
  // Local ix = 0..1 with offset [-0.5*V, 0, 0] -> centered on local X = 0
  // Pivot is at Y = 6*V; iy = -6 sits at exact world Y = 0.0000
  g.fill(0, -1, -1, 1, 0, 1, 'furMain'); // muscular shoulder cap
  g.set(0, 0, -1, 'furDark');
  g.set(1, 0, -1, 'furDark');
  g.fill(0, -3, 0, 1, -2, 1, 'furMain'); // upper foreleg
  g.fill(0, -5, 0, 1, -4, 0, 'furTan'); // sinewy wrist
  g.fill(0, -6, 0, 1, -6, 0, 'furCream'); // compact athletic paw
  g.set(0, -6, 1, 'claw'); // sharp dark front toe claws
  g.set(1, -6, 1, 'claw');
  return g;
}

function buildBackLegGrid() {
  const g = new VoxelGrid();
  // Angulated canine hind leg: muscular thigh -> backward hock -> paw at iy = -6
  g.fill(0, -2, -1, 1, 0, 1, 'furMain'); // thigh tucked into hip
  g.set(0, -1, -1, 'furDark');
  g.set(1, -1, -1, 'furDark');
  g.fill(0, -3, -2, 1, -2, -1, 'furDark'); // hock angle backward
  g.fill(0, -4, -1, 1, -4, -1, 'furTan'); // lower shin
  g.fill(0, -5, -1, 1, -5, 0, 'furTan');
  g.fill(0, -6, 0, 1, -6, 0, 'furCream'); // compact hind paw
  g.set(0, -6, 1, 'claw');
  g.set(1, -6, 1, 'claw');
  return g;
}

function buildTailGrid() {
  const g = new VoxelGrid();
  // Dynamic arched sickle-brush wild tail sweeping -Z and +Y
  g.fill(0, 0, -1, 0, 0, 0, 'furDark');
  g.fill(0, 1, -2, 0, 1, -1, 'furMain');
  g.set(-1, 1, -1, 'furDark');
  g.set(1, 1, -1, 'furDark');
  g.fill(0, 2, -3, 0, 2, -2, 'furSoot');
  g.set(0, 3, -3, 'furMain');
  g.set(0, 3, -4, 'furCream'); // pale scruffy brush tip
  g.set(0, 4, -4, 'furSoot');
  return g;
}

async function main() {
  const materials = createMaterials();

  const root = new THREE.Group();
  root.name = 'WildDog';

  const body = new THREE.Group();
  body.name = 'Body';
  body.position.set(0, 0, 0);
  body.add(...buildBodyGrid().buildMeshes(V, materials, 'Body'));
  root.add(body);

  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 9 * V, 4.5 * V);
  head.add(...buildHeadGrid().buildMeshes(V, materials, 'Head'));
  body.add(head);

  const jaw = new THREE.Group();
  jaw.name = 'Jaw';
  jaw.position.set(0, -1 * V, 2.5 * V);
  jaw.add(...buildJawGrid().buildMeshes(V, materials, 'Jaw'));
  head.add(jaw);

  const legFL = new THREE.Group();
  legFL.name = 'Leg_FL';
  legFL.position.set(-2.5 * V, 6 * V, 3 * V);
  legFL.add(...buildFrontLegGrid().buildMeshes(V, materials, 'Leg_FL', [-0.5 * V, 0, 0]));
  body.add(legFL);

  const legFR = new THREE.Group();
  legFR.name = 'Leg_FR';
  legFR.position.set(2.5 * V, 6 * V, 3 * V);
  legFR.add(...buildFrontLegGrid().buildMeshes(V, materials, 'Leg_FR', [-0.5 * V, 0, 0]));
  body.add(legFR);

  const legBL = new THREE.Group();
  legBL.name = 'Leg_BL';
  legBL.position.set(-2.0 * V, 6 * V, -3.5 * V);
  legBL.add(...buildBackLegGrid().buildMeshes(V, materials, 'Leg_BL', [-0.5 * V, 0, 0]));
  body.add(legBL);

  const legBR = new THREE.Group();
  legBR.name = 'Leg_BR';
  legBR.position.set(2.0 * V, 6 * V, -3.5 * V);
  legBR.add(...buildBackLegGrid().buildMeshes(V, materials, 'Leg_BR', [-0.5 * V, 0, 0]));
  body.add(legBR);

  const tail = new THREE.Group();
  tail.name = 'Tail';
  tail.position.set(0, 8 * V, -5 * V);
  tail.add(...buildTailGrid().buildMeshes(V, materials, 'Tail'));
  body.add(tail);

  await exportGLB(root, OUT_PATH);

  const stats = await verifyGLB(OUT_PATH, root, [
    { name: 'Body', parent: 'WildDog' },
    { name: 'Head', parent: 'Body' },
    { name: 'Jaw', parent: 'Head' },
    { name: 'Leg_FL', parent: 'Body' },
    { name: 'Leg_FR', parent: 'Body' },
    { name: 'Leg_BL', parent: 'Body' },
    { name: 'Leg_BR', parent: 'Body' },
    { name: 'Tail', parent: 'Body' }
  ]);

  if (Math.abs(stats.box.min.y) > 1e-5) {
    throw new Error(`Expected minY = 0, got ${stats.box.min.y}`);
  }
  if (stats.box.max.y > 1.05 || stats.size.x > 0.65 || stats.size.z > 1.45) {
    throw new Error(`Wild dog dimensions exceed target bounds: ${JSON.stringify(stats.size)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
