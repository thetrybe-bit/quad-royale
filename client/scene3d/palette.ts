import * as THREE from 'three';

export const PALETTE = {
  // Architectural Plinth & Stone
  plinthDark: 0x263142,
  plinthStone: 0xe7dec8,
  stoneWall: 0xd6ccb6,
  stoneTrim: 0xf4efe2,
  creamBuilding: 0xf6f1e4,
  creamShade: 0xe4dcc8,
  soilDark: 0x4b382a,
  soilMid: 0x5c4635,
  mossStone: 0x7a9668,
  pebbleGray: 0x8d99a8,

  // Playable Campus Turf & Plaza
  grassLight: 0x6fae56,
  grassDark: 0x5c9646,
  grassBright: 0x76b85c,
  grassMid: 0x67a44f,
  grassDeep: 0x5f9a49,
  grassTuft: 0x4f883e,
  plazaLight: 0xf4edd8,
  plazaDark: 0xe6dcc2,
  paverA: 0xefe8d8,
  paverB: 0xe6decb,
  paverC: 0xdcd3be,
  mortarDark: 0xbcb29d,
  curbStone: 0xd5ccb6,
  hedgeGreen: 0x347c36,
  treeLeafA: 0x4ca946,
  treeLeafB: 0x3d943c,
  leafSun: 0x5ec052,
  leafMid: 0x48a243,
  leafShadow: 0x2d6d2e,
  sakuraPink: 0xf7a8c4,
  sakuraLight: 0xfbcfe0,
  sakuraDeep: 0xe982a9,
  sakuraMid: 0xf59ec0,
  sakuraPale: 0xfde2ec,
  barkWood: 0x7c5338,
  barkDark: 0x5f3e29,

  // Running Track, Bridges & Props
  trackRed: 0xc96241,
  trackDark: 0xb65437,
  trackLine: 0xfaf6ec,
  bridgeWood: 0xb66b30,
  bridgePlank: 0x9c5522,
  bridgeWoodLight: 0xd88b45,
  bridgeSteel: 0x334155,
  benchWood: 0xb5723d,
  flowerYellow: 0xfde047,
  flowerRed: 0xfb7185,
  flowerWhite: 0xf8fafc,

  // Water
  riverBed: 0x164e63,
  riverWater: 0x2da6bd,
  riverFoam: 0xe0f7fa,

  // Teams & Accents
  blueMain: 0x2563eb,
  blueLight: 0x60a5fa,
  blueDark: 0x1e40af,
  roofTileBlueLight: 0x3b82f6,
  redMain: 0xdc2626,
  redLight: 0xf87171,
  redDark: 0x991b1b,
  roofTileRedLight: 0xef4444,

  // Metals, Glass, Gold
  charcoal: 0x1e293b,
  slate: 0x475569,
  chrome: 0xcbd5e1,
  glassTeal: 0x38667d,
  glassHighlight: 0x7cb5cc,
  copperAccent: 0xd97706,
  gold: 0xfacc15,
  goldDark: 0xca8a04,
  warmLamp: 0xfef08a,
  cyanGlow: 0x22d3ee,
  purpleEmp: 0x818cf8
} as const;

export interface VoxelMatOpts {
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
}

export const DEFAULT_VOXEL_ROUGHNESS = 0.88;
export const DEFAULT_VOXEL_METALNESS = 0.02;

const matCache = new Map<string, THREE.MeshStandardMaterial>();
const boxGeoCache = new Map<string, THREE.BoxGeometry>();

export function getVoxelMat(color: number, opts?: VoxelMatOpts): THREE.MeshStandardMaterial {
  const r = opts?.roughness ?? DEFAULT_VOXEL_ROUGHNESS;
  const m = opts?.metalness ?? DEFAULT_VOXEL_METALNESS;
  const em = opts?.emissive ?? 0x000000;
  const ei = opts?.emissiveIntensity ?? 0;
  const tr = opts?.transparent ?? false;
  const op = opts?.opacity ?? 1;
  const key = `${color}_${r}_${m}_${em}_${ei}_${tr}_${op}`;

  let mat = matCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color,
      roughness: r,
      metalness: m,
      emissive: em,
      emissiveIntensity: ei,
      transparent: tr,
      opacity: op
    });
    matCache.set(key, mat);
  }
  return mat;
}

export function getBoxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`;
  let geo = boxGeoCache.get(key);
  if (!geo) {
    geo = new THREE.BoxGeometry(w, h, d);
    boxGeoCache.set(key, geo);
  }
  return geo;
}

export function makeBox(
  w: number,
  h: number,
  d: number,
  color: number,
  opts?: VoxelMatOpts & { castShadow?: boolean; receiveShadow?: boolean }
): THREE.Mesh {
  const mesh = new THREE.Mesh(getBoxGeo(w, h, d), getVoxelMat(color, opts));
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = opts?.receiveShadow ?? true;
  return mesh;
}

export function worldToThreeInto(
  wx: number,
  wy: number,
  elevation: number,
  out: THREE.Vector3
): THREE.Vector3 {
  return out.set(wx - 9, elevation, wy - 16);
}

export function worldToThree(wx: number, wy: number, elevation = 0): THREE.Vector3 {
  return new THREE.Vector3(wx - 9, elevation, wy - 16);
}

export function disposePaletteCaches(): void {
  for (const mat of matCache.values()) {
    mat.dispose();
  }
  for (const geo of boxGeoCache.values()) {
    geo.dispose();
  }
  matCache.clear();
  boxGeoCache.clear();
}
