import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getMatteNoiseBumpTexture } from './proceduralTextures.js';

export const ALL_MODEL_IDS = [
  'tower_king',
  'tower_princess',
  'campus_tesla',
  'disco_zombie',
  'pe_juggernaut',
  'archery_senior',
  'roller_charger',
  'wild_dog',
  'weak_wild_dog',
  'club_drone',
  'hidden_spikes',
  'emp_pulse',
  'buyi_kennel',
  'buyi_wild_dog'
] as const;

export interface JointRestTransform {
  pos: THREE.Vector3;
  rot: THREE.Euler;
}

export interface LoadedJointRig {
  root: THREE.Group;
  body?: THREE.Object3D;
  turret?: THREE.Object3D;
  barrel?: THREE.Object3D;
  head?: THREE.Object3D;
  jaw?: THREE.Object3D;
  armL?: THREE.Object3D;
  armR?: THREE.Object3D;
  legL?: THREE.Object3D;
  legR?: THREE.Object3D;
  legFL?: THREE.Object3D;
  legFR?: THREE.Object3D;
  legBL?: THREE.Object3D;
  legBR?: THREE.Object3D;
  tail?: THREE.Object3D;
  rotorFL?: THREE.Object3D;
  rotorFR?: THREE.Object3D;
  rotorBL?: THREE.Object3D;
  rotorBR?: THREE.Object3D;
  spikes?: THREE.Object3D;
  ringA?: THREE.Object3D;
  ringB?: THREE.Object3D;
  rest: Record<string, JointRestTransform>;
  materials: THREE.MeshStandardMaterial[];
  ownedMaterials: THREE.Material[];
  meshes: THREE.Mesh[];
  origMaterials: (THREE.Material | THREE.Material[])[];
  hitFlashing?: boolean;
}

interface TeamColorSwap {
  fromHex: number;
  toHex: number;
  emissiveHex?: number;
  maxMetalness?: number;
}

const ENEMY_COLOR_SWAPS: Record<string, TeamColorSwap[]> = {
  tower_princess: [
    { fromHex: 0x334768, toHex: 0x991b1b, maxMetalness: 0.4 },
    { fromHex: 0x475f85, toHex: 0xdc2626, maxMetalness: 0.4 },
    { fromHex: 0xe8a838, toHex: 0xef4444, maxMetalness: 0.4 },
    { fromHex: 0x38bdf8, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  tower_king: [
    { fromHex: 0x283c63, toHex: 0x881337, maxMetalness: 0.4 },
    { fromHex: 0x3b5998, toHex: 0xe11d48, maxMetalness: 0.4 },
    { fromHex: 0x38bdf8, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  campus_tesla: [
    { fromHex: 0x36475e, toHex: 0x991b1b, maxMetalness: 0.4 }
  ],
  pe_juggernaut: [
    { fromHex: 0x283852, toHex: 0x7f1d1d, maxMetalness: 0.4 },
    { fromHex: 0xea580c, toHex: 0xb91c1c, maxMetalness: 0.4 },
    { fromHex: 0xf97316, toHex: 0xef4444, maxMetalness: 0.4 }
  ],
  club_drone: [
    { fromHex: 0x334155, toHex: 0x7f1d1d, maxMetalness: 0.4 },
    { fromHex: 0x38bdf8, toHex: 0xf87171, maxMetalness: 0.4 },
    { fromHex: 0x22d3ee, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  buyi_kennel: [
    { fromHex: 0x1e3a8a, toHex: 0x7f1d1d, maxMetalness: 0.4 },
    { fromHex: 0x2563eb, toHex: 0xdc2626, maxMetalness: 0.4 }
  ],
  buyi_wild_dog: [
    { fromHex: 0x1e3a8a, toHex: 0x7f1d1d, maxMetalness: 0.4 },
    { fromHex: 0x2563eb, toHex: 0xdc2626, maxMetalness: 0.4 }
  ],
  disco_zombie: [
    { fromHex: 0x10b981, toHex: 0xdc2626, maxMetalness: 0.4 },
    { fromHex: 0x34d399, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  archery_senior: [
    { fromHex: 0x312e81, toHex: 0x991b1b, maxMetalness: 0.4 },
    { fromHex: 0x1e1b4b, toHex: 0x7f1d1d, maxMetalness: 0.4 },
    { fromHex: 0x9333ea, toHex: 0xef4444, maxMetalness: 0.4 },
    { fromHex: 0x7e22ce, toHex: 0xdc2626, maxMetalness: 0.4 }
  ],
  roller_charger: [
    { fromHex: 0xec4899, toHex: 0xdc2626, maxMetalness: 0.4 },
    { fromHex: 0x22d3ee, toHex: 0xf97316, emissiveHex: 0xea580c },
    { fromHex: 0xf472b6, toHex: 0xf87171, emissiveHex: 0xdc2626 }
  ],
  wild_dog: [
    { fromHex: 0xa86430, toHex: 0x991b1b, maxMetalness: 0.4 },
    { fromHex: 0x6b4023, toHex: 0x5c1818, maxMetalness: 0.4 },
    { fromHex: 0xd19b63, toHex: 0xc2413b, maxMetalness: 0.4 },
    { fromHex: 0xf59e0b, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  weak_wild_dog: [
    { fromHex: 0x9fb89a, toHex: 0xb87a7f, maxMetalness: 0.4 },
    { fromHex: 0x526950, toHex: 0x6e2b33, maxMetalness: 0.4 },
    { fromHex: 0xcad9c5, toHex: 0xdbb4b8, maxMetalness: 0.4 },
    { fromHex: 0x34d399, toHex: 0xef4444, emissiveHex: 0xdc2626 },
    { fromHex: 0x6ee7b7, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  hidden_spikes: [
    { fromHex: 0x22d3ee, toHex: 0xfb7185, emissiveHex: 0xe11d48 },
    { fromHex: 0x38bdf8, toHex: 0xef4444, emissiveHex: 0xdc2626 }
  ],
  emp_pulse: [
    { fromHex: 0x818cf8, toHex: 0xf43f5e, emissiveHex: 0xe11d48 },
    { fromHex: 0x22d3ee, toHex: 0xfb923c, emissiveHex: 0xea580c },
    { fromHex: 0xc084fc, toHex: 0xfb7185, emissiveHex: 0xdc2626 }
  ]
};

const JOINT_BINDINGS = [
  ['body', 'Body'],
  ['turret', 'Turret'],
  ['barrel', 'Barrel'],
  ['head', 'Head'],
  ['jaw', 'Jaw'],
  ['armL', 'Arm_L'],
  ['armR', 'Arm_R'],
  ['legL', 'Leg_L'],
  ['legR', 'Leg_R'],
  ['legFL', 'Leg_FL'],
  ['legFR', 'Leg_FR'],
  ['legBL', 'Leg_BL'],
  ['legBR', 'Leg_BR'],
  ['tail', 'Tail'],
  ['rotorFL', 'Rotor_FL'],
  ['rotorFR', 'Rotor_FR'],
  ['rotorBL', 'Rotor_BL'],
  ['rotorBR', 'Rotor_BR'],
  ['spikes', 'Spikes'],
  ['ringA', 'Ring_A'],
  ['ringB', 'Ring_B']
] as const;

const RETRY_COOLDOWN_MS = 5000;

const loader = new GLTFLoader();
const promiseCache = new Map<string, Promise<THREE.Group | null>>();
const resolvedCache = new Map<string, THREE.Group>();
const failedUntil = new Map<string, number>();
const sharedMaterialVariantCache = new Map<string, Map<THREE.Material, THREE.Material>>();
const tmpRgb = { r: 0, g: 0, b: 0 };
let sharedHitFlashMat: THREE.MeshStandardMaterial | null = null;

/**
 * Single shared warm shaded hit-flash material preserving 3D directional lighting instead of flat white blowout.
 */
export function getHitFlashMaterial(): THREE.MeshStandardMaterial {
  if (!sharedHitFlashMat) {
    sharedHitFlashMat = new THREE.MeshStandardMaterial({
      color: 0xffe4e6,
      emissive: 0xff8570,
      emissiveIntensity: 0.42,
      roughness: 0.6,
      metalness: 0.05
    });
  }
  return sharedHitFlashMat;
}

/**
 * Toggle zero-clone pure-white hit flash on a LoadedJointRig by swapping mesh material pointers
 * and restoring exact original shared material references when cleared.
 */
export function setJointRigHitFlash(
  rig: LoadedJointRig | null | undefined,
  active: boolean
): void {
  if (!rig) return;
  const currentlyActive = rig.hitFlashing === true;
  if (currentlyActive === active) return;
  rig.hitFlashing = active;

  if (active) {
    const flashMat = getHitFlashMaterial();
    for (let i = 0; i < rig.meshes.length; i++) {
      rig.meshes[i].material = flashMat;
    }
  } else {
    for (let i = 0; i < rig.meshes.length; i++) {
      rig.meshes[i].material = rig.origMaterials[i];
    }
  }
}

function srgbChannelMatches(color: THREE.Color, targetHex: number, tolerance = 6): boolean {
  color.getRGB(tmpRgb, THREE.SRGBColorSpace);
  const r = Math.round(tmpRgb.r * 255);
  const g = Math.round(tmpRgb.g * 255);
  const b = Math.round(tmpRgb.b * 255);
  const tr = (targetHex >> 16) & 0xff;
  const tg = (targetHex >> 8) & 0xff;
  const tb = targetHex & 0xff;
  return (
    Math.abs(r - tr) <= tolerance &&
    Math.abs(g - tg) <= tolerance &&
    Math.abs(b - tb) <= tolerance
  );
}

/**
 * Attempt to load a custom .glb model from /models/<id>.glb.
 * Returns null gracefully when unavailable and allows retry after a brief cooldown.
 */
export function tryLoadCustomModel(id: string): Promise<THREE.Group | null> {
  const cached = resolvedCache.get(id);
  if (cached) return Promise.resolve(cached);

  const existing = promiseCache.get(id);
  if (existing) return existing;

  const retryAt = failedUntil.get(id);
  if (retryAt !== undefined && Date.now() < retryAt) {
    return Promise.resolve(null);
  }

  const promise = new Promise<THREE.Group | null>((resolve) => {
    loader.load(
      `/models/${id}.glb`,
      (gltf) => {
        gltf.scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        gltf.scene.updateMatrixWorld(true);
        failedUntil.delete(id);
        resolvedCache.set(id, gltf.scene);
        promiseCache.delete(id);
        resolve(gltf.scene);
      },
      undefined,
      () => {
        promiseCache.delete(id);
        failedUntil.set(id, Date.now() + RETRY_COOLDOWN_MS);
        resolve(null);
      }
    );
  });
  promiseCache.set(id, promise);
  return promise;
}

export function getCachedModelSync(id: string): THREE.Group | null {
  return resolvedCache.get(id) ?? null;
}

export function preloadAllCustomModelsWithProgress(
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  const total: number = ALL_MODEL_IDS.length;
  let loaded = 0;
  onProgress?.(0, total);
  if (total === 0) return Promise.resolve();

  const tasks = ALL_MODEL_IDS.map((id) =>
    tryLoadCustomModel(id).finally(() => {
      loaded++;
      onProgress?.(loaded, total);
    })
  );
  return Promise.all(tasks).then(() => undefined);
}

export function preloadAllCustomModels(): void {
  void preloadAllCustomModelsWithProgress();
}

export function bindStandardJoints(root: THREE.Group): LoadedJointRig {
  const rest: Record<string, JointRestTransform> = {};
  const rig: LoadedJointRig = {
    root,
    rest,
    materials: [],
    ownedMaterials: [],
    meshes: [],
    origMaterials: []
  };

  for (const [prop, nodeName] of JOINT_BINDINGS) {
    const obj = root.getObjectByName(nodeName);
    if (obj) {
      rig[prop] = obj;
      rest[prop] = {
        pos: obj.position.clone(),
        rot: obj.rotation.clone()
      };
    }
  }

  return rig;
}

function buildStyledMaterialClone(
  mat: THREE.Material,
  swaps?: TeamColorSwap[]
): THREE.Material {
  const cloned = mat.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    if (swaps) {
      for (const swap of swaps) {
        if (swap.maxMetalness !== undefined && cloned.metalness > swap.maxMetalness) {
          continue;
        }
        if (srgbChannelMatches(cloned.color, swap.fromHex)) {
          cloned.color.setHex(swap.toHex);
          if (swap.emissiveHex !== undefined) {
            cloned.emissive.setHex(swap.emissiveHex);
          }
          break;
        }
      }
    }
    // Preserve glossy glass (roughness < 0.25) and emissive glow surfaces;
    // only matte-stylize non-metallic clay/stone/fabric surfaces.
    const hasEmissive =
      cloned.emissiveIntensity > 0 &&
      cloned.emissive.r + cloned.emissive.g + cloned.emissive.b > 0.01;
    const isGlass = cloned.roughness < 0.25;
    if (cloned.metalness < 0.4 && !hasEmissive && !isGlass) {
      cloned.roughness = Math.max(cloned.roughness, 0.86);
      cloned.metalness = Math.min(cloned.metalness, 0.04);
      if (!cloned.bumpMap) {
        cloned.bumpMap = getMatteNoiseBumpTexture();
        cloned.bumpScale = 0.012;
      }
    }
  }
  return cloned;
}

/**
 * Clone a cached GLB template with deduplicated shared materials per (modelId, isMine),
 * optional per-instance material isolation (for per-trap stealth opacity),
 * enemy team color remapping, and all 21 standard joint bindings.
 */
export function instantiateCustomModel(
  template: THREE.Group,
  modelId: string,
  isMine: boolean,
  opts?: { isolateMaterials?: boolean }
): LoadedJointRig {
  const root = template.clone(true);
  const rig = bindStandardJoints(root);
  const swaps = !isMine ? ENEMY_COLOR_SWAPS[modelId] : undefined;
  const isolate = opts?.isolateMaterials === true;

  let matMap: Map<THREE.Material, THREE.Material>;
  if (isolate) {
    matMap = new Map<THREE.Material, THREE.Material>();
  } else {
    const variantKey = `${modelId}:${isMine ? 'mine' : 'enemy'}`;
    let cachedMap = sharedMaterialVariantCache.get(variantKey);
    if (!cachedMap) {
      cachedMap = new Map<THREE.Material, THREE.Material>();
      sharedMaterialVariantCache.set(variantKey, cachedMap);
    }
    matMap = cachedMap;
  }

  const seenRigMats = new Set<THREE.Material>();

  const resolveMat = (src: THREE.Material): THREE.Material => {
    let target = matMap.get(src);
    if (!target) {
      target = buildStyledMaterialClone(src, swaps);
      matMap.set(src, target);
      if (isolate) {
        rig.ownedMaterials.push(target);
      }
    }
    if (target instanceof THREE.MeshStandardMaterial && !seenRigMats.has(target)) {
      seenRigMats.add(target);
      rig.materials.push(target);
    }
    return target;
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(resolveMat);
    } else if (mesh.material) {
      mesh.material = resolveMat(mesh.material);
    }
    rig.meshes.push(mesh);
    rig.origMaterials.push(mesh.material);
  });

  return rig;
}

/**
 * Dispose only per-instance owned materials on a LoadedJointRig.
 * Shared variant materials, geometries, and textures remain cached for future instances.
 */
export function disposeLoadedJointRig(rig: LoadedJointRig | null | undefined): void {
  if (!rig) return;
  setJointRigHitFlash(rig, false);
  for (const mat of rig.ownedMaterials) {
    mat.dispose();
  }
  rig.ownedMaterials.length = 0;
  rig.materials.length = 0;
  rig.meshes.length = 0;
  rig.origMaterials.length = 0;
}

/**
 * Dispose all cached GLB templates and shared team-variant materials (called on full renderer teardown).
 */
export function disposeModelLoaderCaches(): void {
  if (sharedHitFlashMat) {
    sharedHitFlashMat.dispose();
    sharedHitFlashMat = null;
  }
  for (const variantMap of sharedMaterialVariantCache.values()) {
    for (const mat of variantMap.values()) {
      mat.dispose();
    }
    variantMap.clear();
  }
  sharedMaterialVariantCache.clear();

  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  for (const tpl of resolvedCache.values()) {
    tpl.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
        disposedGeos.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        if (!disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
    });
  }
  resolvedCache.clear();
  promiseCache.clear();
  failedUntil.clear();
}
