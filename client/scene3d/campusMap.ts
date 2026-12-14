import * as THREE from 'three';
import { BRIDGES, RIVER_MAX_Y, RIVER_MIN_Y } from '../../shared/constants.js';
import { makeBox, PALETTE } from './palette.js';
import {
  cloneWithRepeat,
  createContactShadow,
  getCobbleTextures,
  getGrassTextures,
  getTrackTextures,
  getWaterTextures,
  getWoodBridgeTextures
} from './proceduralTextures.js';
import { VoxelBatcher } from './voxelBatch.js';

interface WaterWave {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  speed: number;
  phase: number;
  kind: 'ripple' | 'foam';
}

export interface CampusMapHandle {
  group: THREE.Group;
  update: (timeSec: number) => void;
  dispose: () => void;
}

/**
 * Exact visual terrain elevation in Three.js world Y for arena coordinates (wx, wy):
 * - Arched timber bridges: smoothstep approach ramp (0.048 -> 0.21) + deck arch (0.21 -> 0.38)
 * - Limestone cobblestone walkways: 0.048
 * - Meadow turf lawn: 0.042
 */
export function getTerrainHeight(wx: number, wy: number): number {
  const x = wx - 9;
  const z = wy - 16;
  const absZ = Math.abs(z);

  if (absZ <= 1.58) {
    for (let i = 0; i < BRIDGES.length; i++) {
      const b = BRIDGES[i];
      if (wx >= b.xMin - 0.12 && wx <= b.xMax + 0.12) {
        if (absZ <= 1.27) {
          const t = z / 2.54;
          return 0.21 + (1 - 4 * t * t) * 0.17;
        }
        const u = (1.58 - absZ) / (1.58 - 1.27);
        const smooth = u * u * (3 - 2 * u);
        return 0.048 + (0.21 - 0.048) * smooth;
      }
    }
  }

  // Cobblestone lane strips & horizontal plaza strips
  if (
    ((Math.abs(x + 5) <= 1.04 || Math.abs(x - 5) <= 1.04) && absZ >= 1.1 && absZ <= 10.0) ||
    (Math.abs(x) <= 5.6 && (Math.abs(z + 9) <= 1.02 || Math.abs(z - 9) <= 1.02))
  ) {
    return 0.048;
  }

  return 0.042;
}

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function addFineVoxelTree(
  batch: VoxelBatcher,
  group: THREE.Group,
  cx: number,
  cz: number,
  sakura: boolean,
  scale = 1
): void {
  const treeAo = createContactShadow(1.15 * scale, 1.15 * scale, 0.44, 0.052);
  treeAo.position.set(cx, 0.052, cz);
  group.add(treeAo);
  // Root flare + sculpted trunk + subtle upper branches
  for (const [rx, rz] of [
    [-0.14, 0],
    [0.14, 0],
    [0, -0.14],
    [0, 0.14]
  ]) {
    batch.add(cx + rx * scale, 0.08 * scale, cz + rz * scale, 0.14 * scale, 0.16 * scale, 0.14 * scale, PALETTE.barkDark);
  }
  for (let i = 0; i < 5; i++) {
    const segW = (0.24 - i * 0.02) * scale;
    batch.add(
      cx + (i === 4 ? 0.05 * scale : 0),
      (0.12 + i * 0.22) * scale,
      cz,
      segW,
      0.24 * scale,
      segW,
      i % 2 === 0 ? PALETTE.barkWood : PALETTE.barkDark
    );
  }
  // Fork branches
  batch.add(cx - 0.2 * scale, 1.05 * scale, cz + 0.06 * scale, 0.14 * scale, 0.14 * scale, 0.22 * scale, PALETTE.barkDark);
  batch.add(cx + 0.18 * scale, 1.12 * scale, cz - 0.08 * scale, 0.14 * scale, 0.14 * scale, 0.22 * scale, PALETTE.barkWood);

  // 32 organic clustered canopy micro-voxels (0.26..0.38 size)
  const colA = sakura ? PALETTE.sakuraDeep : PALETTE.leafShadow;
  const colB = sakura ? PALETTE.sakuraMid : PALETTE.leafMid;
  const colC = sakura ? PALETTE.sakuraPale : PALETTE.leafSun;

  const offsets: [number, number, number, number][] = [
    [0, 1.38, 0, 0.42],
    [-0.36, 1.32, 0.18, 0.36],
    [0.36, 1.34, -0.16, 0.36],
    [0.14, 1.3, 0.36, 0.34],
    [-0.18, 1.3, -0.36, 0.34],
    [-0.44, 1.48, -0.22, 0.34],
    [0.44, 1.46, 0.24, 0.34],
    [-0.24, 1.52, 0.42, 0.32],
    [0.24, 1.5, -0.42, 0.32],
    [0, 1.62, 0, 0.4],
    [-0.32, 1.66, -0.05, 0.34],
    [0.32, 1.64, 0.08, 0.34],
    [0.06, 1.66, 0.32, 0.32],
    [-0.08, 1.64, -0.32, 0.32],
    [-0.48, 1.38, 0.04, 0.28],
    [0.48, 1.4, -0.04, 0.28],
    [-0.22, 1.82, 0.18, 0.3],
    [0.22, 1.84, -0.18, 0.3],
    [0.16, 1.82, 0.22, 0.28],
    [-0.16, 1.84, -0.22, 0.28],
    [0, 1.98, 0, 0.32],
    [-0.14, 2.04, 0.08, 0.24],
    [0.14, 2.02, -0.08, 0.24],
    [0, 2.14, 0, 0.22],
    [-0.36, 1.24, -0.32, 0.28],
    [0.36, 1.22, 0.32, 0.28],
    [-0.3, 1.2, 0.34, 0.26],
    [0.3, 1.22, -0.34, 0.26],
    [0.04, 1.42, -0.46, 0.26],
    [-0.04, 1.44, 0.46, 0.26]
  ];

  offsets.forEach(([ox, oy, oz, sz], idx) => {
    const col = oy > 1.78 ? colC : idx % 3 === 0 ? colA : colB;
    batch.add(
      cx + ox * scale,
      oy * scale,
      cz + oz * scale,
      sz * scale,
      sz * 0.92 * scale,
      sz * scale,
      col
    );
  });

  // Fallen sakura petals around tree base
  if (sakura) {
    for (let p = 0; p < 5; p++) {
      const px = cx + (hash2(cx + p, cz) - 0.5) * 1.4 * scale;
      const pz = cz + (hash2(cz, cx + p) - 0.5) * 1.4 * scale;
      batch.add(px, 0.045, pz, 0.1, 0.03, 0.1, p % 2 === 0 ? PALETTE.sakuraPink : PALETTE.sakuraPale, {
        castShadow: false
      });
    }
  }
}

function addFineCampusLamp(batch: VoxelBatcher, x: number, z: number): void {
  batch.add(x, 0.09, z, 0.26, 0.18, 0.26, PALETTE.charcoal);
  batch.add(x, 0.22, z, 0.18, 0.1, 0.18, PALETTE.slate);
  batch.add(x, 0.86, z, 0.09, 1.2, 0.09, PALETTE.charcoal);
  // Multi-pane glowing lantern head
  batch.add(x, 1.5, z, 0.28, 0.08, 0.28, PALETTE.charcoal);
  batch.add(x, 1.63, z, 0.22, 0.22, 0.22, PALETTE.warmLamp, {
    emissive: PALETTE.warmLamp,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    castShadow: false
  });
  for (const [fx, fz] of [
    [-0.1, -0.1],
    [0.1, -0.1],
    [-0.1, 0.1],
    [0.1, 0.1]
  ]) {
    batch.add(x + fx, 1.63, z + fz, 0.04, 0.24, 0.04, PALETTE.charcoal, { castShadow: false });
  }
  batch.add(x, 1.78, z, 0.3, 0.07, 0.3, PALETTE.charcoal);
  batch.add(x, 1.84, z, 0.14, 0.07, 0.14, PALETTE.goldDark);
}

function addFineBleachers(batch: VoxelBatcher, x: number, z: number, facingSign: number): void {
  // Concrete base
  batch.add(x + facingSign * 0.4, 0.08, z, 1.6, 0.16, 4.6, PALETTE.plinthStone);
  for (let tier = 0; tier < 4; tier++) {
    const tx = x + facingSign * (tier * 0.38);
    const th = 0.22 + tier * 0.22;
    batch.add(tx, th / 2 + 0.1, z, 0.36, th, 4.4, PALETTE.stoneWall);
    // Individual micro seat planks along Z
    const seatCol = tier === 1 ? PALETTE.blueMain : tier === 2 ? PALETTE.redMain : PALETTE.gold;
    for (let s = -4; s <= 4; s++) {
      batch.add(tx, th + 0.14, z + s * 0.46, 0.26, 0.07, 0.38, seatCol);
    }
  }
  // End handrails
  for (const rz of [-2.22, 2.22]) {
    batch.add(x + facingSign * 0.55, 0.72, z + rz, 1.4, 0.07, 0.07, PALETTE.chrome);
  }
}

function addCampusBench(batch: VoxelBatcher, x: number, z: number): void {
  // Iron legs
  batch.add(x, 0.1, z - 0.34, 0.34, 0.18, 0.07, PALETTE.charcoal);
  batch.add(x, 0.1, z + 0.34, 0.34, 0.18, 0.07, PALETTE.charcoal);
  // 3 fine cedar seat slats + 2 backrest slats
  for (const sx of [-0.1, 0, 0.1]) {
    batch.add(x + sx, 0.22, z, 0.08, 0.05, 0.84, PALETTE.benchWood);
  }
  batch.add(x + 0.14, 0.34, z - 0.34, 0.06, 0.24, 0.06, PALETTE.charcoal);
  batch.add(x + 0.14, 0.34, z + 0.34, 0.06, 0.24, 0.06, PALETTE.charcoal);
  batch.add(x + 0.13, 0.4, z, 0.05, 0.1, 0.84, PALETTE.benchWood);
}

export function buildCampusMap(): CampusMapHandle {
  const group = new THREE.Group();
  const batch = new VoxelBatcher();
  const waves: WaterWave[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  // 1. Geological Floating Diorama Plinth Cutaway
  batch.add(0, -1.9, 0, 25.4, 1.2, 38.6, PALETTE.plinthDark, { castShadow: false });
  batch.add(0, -1.16, 0, 24.8, 0.36, 38.0, PALETTE.soilDark, { castShadow: false });
  batch.add(0, -0.84, 0, 24.4, 0.32, 37.6, PALETTE.plinthStone, { castShadow: false });

  // Outer geological stone & soil micro-bricks along perimeter edges
  for (let gx = -12; gx <= 12; gx += 1.2) {
    for (const ez of [-18.9, 18.9]) {
      const h = 0.24 + hash2(gx, ez) * 0.14;
      batch.add(gx, -1.08, ez, 0.56, h, 0.26, hash2(gx, 1) > 0.5 ? PALETTE.soilMid : PALETTE.pebbleGray, {
        castShadow: false
      });
    }
  }
  for (let gz = -18; gz <= 18; gz += 1.2) {
    for (const ex of [-12.3, 12.3]) {
      const h = 0.24 + hash2(ex, gz) * 0.14;
      batch.add(ex, -1.08, gz, 0.26, h, 0.56, hash2(1, gz) > 0.5 ? PALETTE.soilMid : PALETTE.pebbleGray, {
        castShadow: false
      });
    }
  }

  // Outer lawn base slabs (north & south halves split cleanly at river)
  batch.add(0, -0.42, -9.85, 24.1, 0.78, 17.6, PALETTE.grassDeep, { castShadow: false });
  batch.add(0, -0.42, 9.85, 24.1, 0.78, 17.6, PALETTE.grassDeep, { castShadow: false });

  // 2. Painterly Meadow Turf & Staggered Limestone Cobblestone Walkways
  const grassTex = getGrassTextures();
  const lawnGeo = new THREE.PlaneGeometry(24.1, 17.6);
  lawnGeo.rotateX(-Math.PI / 2);
  ownedGeos.push(lawnGeo);

  for (const [lz, zAlignOffset] of [
    [-9.85, 0.525],
    [9.85, 0.475]
  ] as const) {
    const lawnMap = cloneWithRepeat(grassTex.map, 24.1 / 2, 17.6 / 2, -0.025, zAlignOffset);
    const lawnBump = cloneWithRepeat(grassTex.bumpMap, 24.1 / 2, 17.6 / 2, -0.025, zAlignOffset);
    ownedTextures.push(lawnMap, lawnBump);
    const lawnMat = new THREE.MeshStandardMaterial({
      map: lawnMap,
      bumpMap: lawnBump,
      bumpScale: 0.055,
      roughness: 0.94,
      metalness: 0.0
    });
    ownedMats.push(lawnMat);
    const lawnMesh = new THREE.Mesh(lawnGeo, lawnMat);
    lawnMesh.position.set(0, 0.042, lz);
    lawnMesh.receiveShadow = true;
    lawnMesh.castShadow = false;
    group.add(lawnMesh);
  }

  // Mortar backing + textured cobblestone walkway strips (deduplicated by dimensions)
  const cobbleTex = getCobbleTextures();
  const cobbleTemplates = new Map<string, { geo: THREE.PlaneGeometry; mat: THREE.MeshStandardMaterial }>();
  const addCobbleStrip = (w: number, d: number, cx: number, cz: number) => {
    const key = `${w}_${d}`;
    let tpl = cobbleTemplates.get(key);
    if (!tpl) {
      const map = cloneWithRepeat(cobbleTex.map, w / 2, d / 2);
      const bumpMap = cloneWithRepeat(cobbleTex.bumpMap, w / 2, d / 2);
      ownedTextures.push(map, bumpMap);
      const mat = new THREE.MeshStandardMaterial({
        map,
        bumpMap,
        bumpScale: 0.065,
        roughness: 0.9,
        metalness: 0.02
      });
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      ownedGeos.push(geo);
      ownedMats.push(mat);
      tpl = { geo, mat };
      cobbleTemplates.set(key, tpl);
    }
    const mesh = new THREE.Mesh(tpl.geo, tpl.mat);
    mesh.position.set(cx, 0.048, cz);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
  };

  for (const laneX of [-5.0, 5.0]) {
    batch.add(laneX, -0.015, -5.55, 2.24, 0.08, 8.95, PALETTE.mortarDark, { castShadow: false });
    batch.add(laneX, -0.015, 5.55, 2.24, 0.08, 8.95, PALETTE.mortarDark, { castShadow: false });
    addCobbleStrip(2.08, 8.9, laneX, -5.55);
    addCobbleStrip(2.08, 8.9, laneX, 5.55);
  }
  batch.add(0, -0.015, -9.0, 11.4, 0.08, 2.16, PALETTE.mortarDark, { castShadow: false });
  batch.add(0, -0.015, 9.0, 11.4, 0.08, 2.16, PALETTE.mortarDark, { castShadow: false });
  addCobbleStrip(11.2, 2.04, 0, -9.0);
  addCobbleStrip(11.2, 2.04, 0, 9.0);

  // Subtle ground AO bands along riverbanks, side hedges & end walls
  const addAoBand = (w: number, d: number, cx: number, cz: number, opacity = 0.22) => {
    const band = createContactShadow(w / 2, d / 2, opacity, 0.045);
    band.position.set(cx, 0.045, cz);
    group.add(band);
  };
  for (const bankZ of [-1.26, 1.26]) {
    addAoBand(23.6, 0.65, 0, bankZ, 0.24);
  }
  for (const sideX of [-9.04, 9.04]) {
    addAoBand(0.9, 31.6, sideX, 0, 0.22);
  }
  for (const endZ of [-16.1, 16.1]) {
    addAoBand(18.2, 0.85, 0, endZ, 0.22);
  }

  // Tiny micro-grass tufts & flowers near outer arena margins
  for (let gx = 0; gx < 18; gx++) {
    if (gx !== 0 && gx !== 17) continue;
    for (let gy = 0; gy < 32; gy++) {
      const wy = gy + 0.5;
      if (wy >= RIVER_MIN_Y && wy <= RIVER_MAX_Y) continue;
      const wx = gx + 0.5;
      const n = hash2(gx, gy);
      if (n > 0.45) {
        const tx = wx - 9 + (n - 0.5) * 0.4;
        const tz = wy - 16 + (hash2(gy, gx) - 0.5) * 0.4;
        batch.add(tx, 0.075, tz, 0.12, 0.08, 0.12, PALETTE.grassTuft);
        if (n > 0.78) {
          batch.add(
            tx + 0.08,
            0.09,
            tz,
            0.09,
            0.06,
            0.09,
            gy % 2 === 0 ? PALETTE.flowerYellow : PALETTE.flowerWhite
          );
        }
      }
    }
  }

  // Beveled stone curb edging along plaza walkways
  for (let wy = 6.25; wy <= 25.75; wy += 0.5) {
    if (wy >= RIVER_MIN_Y - 0.3 && wy <= RIVER_MAX_Y + 0.3) continue;
    const z = wy - 16;
    for (const curbX of [-6.06, -3.94, 3.94, 6.06]) {
      batch.add(curbX, 0.045, z, 0.12, 0.09, 0.46, PALETTE.curbStone, { castShadow: false });
    }
  }

  // 3. Micro-Voxel Stepped River Embankment & Bed (Z in [-1, 1])
  batch.add(0, -0.86, 0, 24.0, 0.22, 2.4, PALETTE.riverBed, { castShadow: false });

  // Riverbed pebbles
  for (let rx = -10.5; rx <= 10.5; rx += 0.65) {
    const n = hash2(rx, 99);
    batch.add(rx, -0.72, (n - 0.5) * 1.3, 0.24, 0.08, 0.22, PALETTE.pebbleGray, { castShadow: false });
  }

  // Staggered dressed stone embankment blocks + mossy stones along banks
  for (let bx = -11.75; bx <= 11.75; bx += 0.48) {
    for (const bankZ of [-1.06, 1.06]) {
      const n = hash2(bx * 2, bankZ);
      const topCol = n > 0.78 ? PALETTE.mossStone : n > 0.4 ? PALETTE.stoneTrim : PALETTE.stoneWall;
      batch.add(bx, 0.04 + (n - 0.5) * 0.015, bankZ, 0.45, 0.16, 0.22, topCol);
      batch.add(bx, -0.2, bankZ * 0.96, 0.46, 0.32, 0.16, PALETTE.stoneWall, { castShadow: false });
      batch.add(bx, -0.52, bankZ * 0.94, 0.46, 0.32, 0.16, n > 0.6 ? PALETTE.mossStone : PALETTE.slate, {
        castShadow: false
      });
    }
  }

  // Textured animated depth-graded alpine river plane
  const waterTex = getWaterTextures();
  const waterMap = cloneWithRepeat(waterTex.map, 6, 1);
  const waterBump = cloneWithRepeat(waterTex.bumpMap, 6, 1);
  ownedTextures.push(waterMap, waterBump);
  const waterGeo = new THREE.PlaneGeometry(23.9, 1.94);
  waterGeo.rotateX(-Math.PI / 2);
  ownedGeos.push(waterGeo);
  const waterMat = new THREE.MeshStandardMaterial({
    map: waterMap,
    bumpMap: waterBump,
    bumpScale: 0.045,
    roughness: 0.24,
    metalness: 0.08,
    transparent: true,
    opacity: 0.92
  });
  ownedMats.push(waterMat);
  const waterSurface = new THREE.Mesh(waterGeo, waterMat);
  waterSurface.position.set(0, -0.2, 0);
  waterSurface.receiveShadow = true;
  group.add(waterSurface);

  // Subtle animated shimmer specks
  for (let i = 0; i < 14; i++) {
    const wLen = 0.22 + (i % 3) * 0.1;
    const wave = makeBox(wLen, 0.02, 0.05, PALETTE.riverFoam, {
      roughness: 0.3,
      transparent: true,
      opacity: 0.45,
      castShadow: false,
      receiveShadow: false
    });
    const baseX = -10.5 + i * 1.6;
    const baseZ = ((i % 5) - 2) * 0.28;
    wave.position.set(baseX, -0.18, baseZ);
    group.add(wave);
    waves.push({
      mesh: wave,
      baseX,
      baseZ,
      speed: 0.55 + (i % 4) * 0.12,
      phase: i * 0.9,
      kind: 'ripple'
    });
  }

  // 4. Textured Arched Timber Bridges + Contact Shadows
  const woodTex = getWoodBridgeTextures();
  const deckMat = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    bumpMap: woodTex.bumpMap,
    bumpScale: 0.05,
    roughness: 0.88,
    metalness: 0.02
  });
  ownedMats.push(deckMat);
  const deckGeoCache = new Map<number, THREE.BoxGeometry>();

  for (const b of BRIDGES) {
    const bx = b.centerX - 9;
    const bw = b.xMax - b.xMin;

    // Stacked ashlar stone piers in water + subtle foam
    for (const pz of [-0.72, 0.72]) {
      for (let sx = -1; sx <= 1; sx++) {
        batch.add(bx + sx * 0.78, -0.34, pz, 0.68, 0.84, 0.36, sx === 0 ? PALETTE.stoneWall : PALETTE.mossStone);
      }
      const foam = makeBox(0.22, 0.03, 0.1, PALETTE.riverFoam, {
        transparent: true,
        opacity: 0.45,
        castShadow: false
      });
      foam.position.set(bx, -0.17, pz * 1.32);
      group.add(foam);
      waves.push({ mesh: foam, baseX: bx, baseZ: pz * 1.32, speed: 0, phase: bx + pz, kind: 'foam' });
    }

    // Sub-deck cedar stringers
    for (const sx of [bx - bw / 2 + 0.24, bx, bx + bw / 2 - 0.24]) {
      batch.add(sx, 0.08, 0, 0.22, 0.16, 2.58, PALETTE.barkDark);
    }

    // Arched textured cedar deck mesh with seamless grain & seams (shared by width)
    let deckGeo = deckGeoCache.get(bw);
    if (!deckGeo) {
      deckGeo = new THREE.BoxGeometry(bw - 0.08, 0.08, 2.54, 1, 1, 16);
      const posAttr = deckGeo.attributes.position;
      for (let vi = 0; vi < posAttr.count; vi++) {
        const z = posAttr.getZ(vi);
        const t = z / 2.54;
        const archLift = (1 - 4 * t * t) * 0.17;
        posAttr.setY(vi, posAttr.getY(vi) + archLift);
      }
      deckGeo.computeVertexNormals();
      deckGeoCache.set(bw, deckGeo);
      ownedGeos.push(deckGeo);
    }
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.set(bx, 0.17, 0);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    // Bridge approach contact shadows
    for (const approachZ of [-1.32, 1.32]) {
      const endAo = createContactShadow(bw * 0.56, 0.58, 0.45, 0.052);
      endAo.position.set(bx, 0.052, approachZ);
      group.add(endAo);
    }

    // Delicate micro-voxel balustrade railings + corner stone bollards + glowing lanterns
    for (const rx of [bx - bw / 2 + 0.1, bx + bw / 2 - 0.1]) {
      // Top handrail
      batch.add(rx, 0.49, 0, 0.09, 0.07, 2.48, PALETTE.bridgeSteel);
      batch.add(rx, 0.34, 0, 0.06, 0.04, 2.44, PALETTE.slate);

      // Vertical balusters spaced every 0.28
      for (let bz = -1.12; bz <= 1.13; bz += 0.28) {
        const t = bz / 2.52;
        const archLift = (1 - 4 * t * t) * 0.14;
        batch.add(rx, 0.32 + archLift, bz, 0.07, 0.28, 0.07, PALETTE.charcoal);
      }

      // Carved stone corner bollards + warm lanterns
      for (const bz of [-1.24, 1.24]) {
        batch.add(rx, 0.3, bz, 0.24, 0.34, 0.24, PALETTE.stoneWall);
        batch.add(rx, 0.5, bz, 0.28, 0.08, 0.28, PALETTE.stoneTrim);
        batch.add(rx, 0.64, bz, 0.18, 0.2, 0.18, PALETTE.warmLamp, {
          emissive: PALETTE.warmLamp,
          emissiveIntensity: 0.85,
          roughness: 0.25
        });
        batch.add(rx, 0.77, bz, 0.24, 0.06, 0.24, PALETTE.charcoal);
      }
    }
  }

  // 5. Micro-Voxel Campus Perimeter (Textured Running Tracks, Hedges, Trees, Benches, Bleachers, Lamps)
  const trackTex = getTrackTextures();
  const trackMap = cloneWithRepeat(trackTex.map, 1, 8);
  const trackBump = cloneWithRepeat(trackTex.bumpMap, 1, 8);
  ownedTextures.push(trackMap, trackBump);
  const trackMat = new THREE.MeshStandardMaterial({
    map: trackMap,
    bumpMap: trackBump,
    bumpScale: 0.045,
    roughness: 0.94,
    metalness: 0.0
  });
  const trackGeo = new THREE.PlaneGeometry(1.85, 15.8);
  trackGeo.rotateX(-Math.PI / 2);
  ownedGeos.push(trackGeo);
  ownedMats.push(trackMat);

  for (const sideSign of [-1, 1]) {
    const trackX = sideSign * 10.1;

    // Textured terracotta running track + dual-lane white markings (shared geo/mat across all 4 halves)
    for (const halfZ of [-9.0, 9.0]) {
      const tMesh = new THREE.Mesh(trackGeo, trackMat);
      tMesh.position.set(trackX, 0.048, halfZ);
      tMesh.receiveShadow = true;
      group.add(tMesh);

      batch.add(trackX + sideSign * 0.45, 0.02, halfZ, 0.82, 0.05, 15.6, PALETTE.trackDark, {
        castShadow: false
      });
      // White lane edge borders
      batch.add(trackX - 0.86, 0.055, halfZ, 0.06, 0.025, 15.6, PALETTE.trackLine, { castShadow: false });
      batch.add(trackX + 0.86, 0.055, halfZ, 0.06, 0.025, 15.6, PALETTE.trackLine, { castShadow: false });
      // Crisp dashed center lane line
      for (let dz = -7.2; dz <= 7.2; dz += 0.9) {
        batch.add(trackX, 0.056, halfZ + dz, 0.06, 0.025, 0.48, PALETTE.trackLine, {
          castShadow: false
        });
      }
    }

    // Layered micro-shrub hedges with flower buds separating arena from track
    for (let hz = -15.2; hz <= 15.2; hz += 1.45) {
      if (Math.abs(hz) < 1.9) continue;
      const hx = sideSign * 9.12;
      batch.add(hx, 0.14, hz, 0.38, 0.26, 1.15, PALETTE.leafShadow);
      batch.add(hx, 0.3, hz, 0.26, 0.16, 0.95, PALETTE.hedgeGreen);
      if (Math.abs(Math.round(hz * 2)) % 3 === 0) {
        batch.add(
          hx - sideSign * 0.06,
          0.4,
          hz + 0.18,
          0.1,
          0.08,
          0.1,
          hz > 0 ? PALETTE.flowerYellow : PALETTE.flowerRed
        );
      }
    }

    // Micro-detailed bleachers & benches
    addFineBleachers(batch, sideSign * 11.15, -7.2, sideSign);
    addFineBleachers(batch, sideSign * 11.15, 7.2, sideSign);
    addCampusBench(batch, sideSign * 11.2, -2.5);
    addCampusBench(batch, sideSign * 11.2, 2.5);

    // Lush 30-voxel campus trees along outer flanks
    const treeSpots = [-14.4, -11.2, -3.7, 3.7, 11.2, 14.4];
    treeSpots.forEach((tz, idx) => {
      addFineVoxelTree(batch, group, sideSign * 11.35, tz, idx % 2 === 1, 0.92 + (idx % 2) * 0.14);
    });

    // Tall slender campus lamps
    addFineCampusLamp(batch, sideSign * 9.25, -2.1);
    addFineCampusLamp(batch, sideSign * 9.25, 2.1);
    addFineCampusLamp(batch, sideSign * 9.25, -11.0);
    addFineCampusLamp(batch, sideSign * 9.25, 11.0);
  }

  // End-zone fine stone balustrade wall, benches & sakura/oak trees behind Z = +-16
  for (const zSign of [-1, 1]) {
    const wz = zSign * 16.35;
    batch.add(0, 0.14, wz, 18.2, 0.28, 0.44, PALETTE.stoneWall);
    batch.add(0, 0.34, wz, 18.4, 0.1, 0.5, PALETTE.stoneTrim);
    for (let px = -8.5; px <= 8.5; px += 1.7) {
      batch.add(px, 0.32, wz, 0.34, 0.44, 0.56, PALETTE.plinthStone);
    }

    for (const tx of [-7.8, -4.6, 4.6, 7.8]) {
      addFineVoxelTree(batch, group, tx, zSign * 17.65, Math.abs(tx) > 6, 0.95);
    }
    addFineCampusLamp(batch, -2.6, zSign * 16.75);
    addFineCampusLamp(batch, 2.6, zSign * 16.75);
  }

  batch.build(group);

  return {
    group,
    update(timeSec: number) {
      waterMap.offset.x = (timeSec * 0.045) % 1;
      waterBump.offset.x = (timeSec * 0.062) % 1;
      for (const w of waves) {
        if (w.kind === 'ripple') {
          const span = 22.4;
          const shifted = ((w.baseX + 11.2 + timeSec * w.speed) % span) - 11.2;
          w.mesh.position.x = shifted;
          w.mesh.position.y = -0.18 + Math.sin(timeSec * 3.4 + w.phase) * 0.016;
        } else {
          w.mesh.position.x = w.baseX + Math.sin(timeSec * 2.5 + w.phase) * 0.12;
          w.mesh.position.y = -0.17 + Math.cos(timeSec * 4.2 + w.phase) * 0.015;
        }
      }
    },
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
      for (const geo of ownedGeos) geo.dispose();
      for (const mat of ownedMats) mat.dispose();
      for (const tex of ownedTextures) tex.dispose();
      ownedGeos.length = 0;
      ownedMats.length = 0;
      ownedTextures.length = 0;
      waves.length = 0;
      group.clear();
    }
  };
}
