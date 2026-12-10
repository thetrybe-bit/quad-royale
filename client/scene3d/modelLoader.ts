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
}

interface TeamColorSwap {
  fromHex: number;
  toHex: number;
  emissiveHex?: number;
}

const ENEMY_COLOR_SWAPS: Record<string, TeamColorSwap[]> = {
  tower_princess: [
    { fromHex: 0x334768, toHex: 0x991b1b },
    { fromHex: 0x475f85, toHex: 0xdc2626 },
    { fromHex: 0xe8a838, toHex: 0xef4444 },
    { fromHex: 0x38bdf8, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  tower_king: [
    { fromHex: 0x283c63, toHex: 0x881337 },
    { fromHex: 0x3b5998, toHex: 0xe11d48 },
    { fromHex: 0x38bdf8, toHex: 0xfb7185, emissiveHex: 0xe11d48 }
  ],
  campus_tesla: [{ fromHex: 0x36475e, toHex: 0x7f1d1d }],
  pe_juggernaut: [{ fromHex: 0x283852, toHex: 0x7f1d1d }],
  club_drone: [{ fromHex: 0x334155, toHex: 0x7f1d1d }],
  buyi_kennel: [
    { fromHex: 0x1e3a8a, toHex: 0x7f1d1d },
    { fromHex: 0x2563eb, toHex: 0xdc2626 }
  ],
  buyi_wild_dog: [
    { fromHex: 0x1e3a8a, toHex: 0x7f1d1d },
    { fromHex: 0x2563eb, toHex: 0xdc2626 }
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

const loader = new GLTFLoader();
const promiseCache = new Map<string, Promise<THREE.Group | null>>();
const resolvedCache = new Map<string, THREE.Group | null>();
const tmpRgb = { r: 0, g: 0, b: 0 };

function srgbChannelMatches(color: THREE.Color, targetHex: number, tolerance = 14): boolean {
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
 * Returns null gracefully when unavailable and populates the sync cache.
 */
export function tryLoadCustomModel(id: string): Promise<THREE.Group | null> {
  const existing = promiseCache.get(id);
  if (existing) return existing;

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
        resolvedCache.set(id, gltf.scene);
        resolve(gltf.scene);
      },
      undefined,
      () => {
        resolvedCache.set(id, null);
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

export function preloadAllCustomModels(): void {
  for (const id of ALL_MODEL_IDS) {
    void tryLoadCustomModel(id);
  }
}

export function bindStandardJoints(root: THREE.Group): LoadedJointRig {
  const rest: Record<string, JointRestTransform> = {};
  const rig: LoadedJointRig = {
    root,
    rest,
    materials: [],
    ownedMaterials: []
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

/**
 * Clone a cached GLB template with isolated materials, optional enemy team
 * color remapping, and all 21 standard joint bindings.
 */
export function instantiateCustomModel(
  template: THREE.Group,
  modelId: string,
  isMine: boolean
): LoadedJointRig {
  const root = template.clone(true);
  const rig = bindStandardJoints(root);
  const swaps = !isMine ? ENEMY_COLOR_SWAPS[modelId] : undefined;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const cloneMat = (mat: THREE.Material): THREE.Material => {
      const cloned = mat.clone();
      rig.ownedMaterials.push(cloned);
      if (cloned instanceof THREE.MeshStandardMaterial) {
        if (swaps) {
          for (const swap of swaps) {
            if (srgbChannelMatches(cloned.color, swap.fromHex)) {
              cloned.color.setHex(swap.toHex);
              if (swap.emissiveHex !== undefined) {
                cloned.emissive.setHex(swap.emissiveHex);
              }
              break;
            }
          }
        }
        if (cloned.metalness < 0.4) {
          cloned.roughness = Math.max(cloned.roughness, 0.86);
          cloned.metalness = Math.min(cloned.metalness, 0.04);
          if (!cloned.bumpMap) {
            cloned.bumpMap = getMatteNoiseBumpTexture();
            cloned.bumpScale = 0.012;
          }
        }
        rig.materials.push(cloned);
      }
      return cloned;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(cloneMat);
    } else if (mesh.material) {
      mesh.material = cloneMat(mesh.material);
    }
  });

  return rig;
}

/**
 * Dispose only per-instance cloned materials on a LoadedJointRig.
 * Shared geometries and shared textures remain cached for future instances.
 */
export function disposeLoadedJointRig(rig: LoadedJointRig | null | undefined): void {
  if (!rig) return;
  for (const mat of rig.ownedMaterials) {
    mat.dispose();
  }
  rig.ownedMaterials.length = 0;
  rig.materials.length = 0;
}
