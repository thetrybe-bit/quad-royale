import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { exportGLB, verifyGLB } from './voxelMesher.mjs';

/**
 * Create a stylized PBR material matching Campus Royale's lighting & palette.
 */
export function makeMat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.05,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide
  });
}

export const mats = {
  clay: (color, extra = {}) => makeMat(color, { roughness: 0.76, metalness: 0.04, ...extra }),
  satin: (color, extra = {}) => makeMat(color, { roughness: 0.45, metalness: 0.15, ...extra }),
  metal: (color, roughness = 0.30, metalness = 0.78, extra = {}) =>
    makeMat(color, { roughness, metalness, ...extra }),
  glow: (color, emissiveColor = color, intensity = 0.9, extra = {}) =>
    makeMat(color, {
      roughness: 0.22,
      metalness: 0.08,
      emissive: emissiveColor,
      emissiveIntensity: intensity,
      ...extra
    }),
  glass: (color, extra = {}) =>
    makeMat(color, { roughness: 0.18, metalness: 0.12, ...extra })
};

/**
 * Attach a geometry + material as a shadow-casting mesh with positive-scale transforms.
 */
export function addMesh(parent, geo, mat, opts = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  if (opts.name) mesh.name = opts.name;
  if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

export function rbox(parent, w, h, d, mat, opts = {}) {
  const r = opts.r ?? Math.min(w, h, d) * 0.18;
  const segs = opts.segs ?? 2;
  const geo = new RoundedBoxGeometry(w, h, d, segs, r);
  return addMesh(parent, geo, mat, opts);
}

export function cyl(parent, rTop, rBot, h, mat, opts = {}) {
  const segs = opts.segs ?? 16;
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  return addMesh(parent, geo, mat, opts);
}

export function capsule(parent, r, len, mat, opts = {}) {
  const geo = new THREE.CapsuleGeometry(r, len, opts.capSegs ?? 6, opts.radSegs ?? 12);
  return addMesh(parent, geo, mat, opts);
}

export function sphere(parent, r, mat, opts = {}) {
  const geo = new THREE.SphereGeometry(r, opts.wSegs ?? 14, opts.hSegs ?? 10);
  return addMesh(parent, geo, mat, opts);
}

export function cone(parent, r, h, mat, opts = {}) {
  const geo = new THREE.ConeGeometry(r, h, opts.segs ?? 12);
  return addMesh(parent, geo, mat, opts);
}

export function torus(parent, r, tubeRadius, mat, opts = {}) {
  const geo = new THREE.TorusGeometry(
    r,
    tubeRadius,
    opts.rSegs ?? 10,
    opts.tSegs ?? 20,
    opts.arc ?? Math.PI * 2
  );
  return addMesh(parent, geo, mat, opts);
}

export function tube(parent, points3D, r, mat, opts = {}) {
  const curve = new THREE.CatmullRomCurve3(
    points3D.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    opts.closed ?? false
  );
  const geo = new THREE.TubeGeometry(curve, opts.tubSegs ?? 16, r, opts.radSegs ?? 8, opts.closed ?? false);
  return addMesh(parent, geo, mat, opts);
}

export function lathe(parent, pts2D, mat, opts = {}) {
  const vecs = pts2D.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y));
  const geo = new THREE.LatheGeometry(vecs, opts.segs ?? 18);
  return addMesh(parent, geo, mat, opts);
}

export function extrude(parent, shape, depth, mat, opts = {}) {
  const bevel = opts.bevel ?? true;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel,
    bevelThickness: opts.bevelThickness ?? 0.02,
    bevelSize: opts.bevelSize ?? 0.015,
    bevelSegments: opts.bevelSegments ?? 2,
    curveSegments: opts.curveSegments ?? 10
  });
  if (opts.centerZ ?? true) {
    geo.translate(0, 0, -depth / 2);
  }
  return addMesh(parent, geo, mat, opts);
}

/**
 * Symmetric helper invoking fn(-1) and fn(+1) without negative scaling.
 */
export function mirrorPos(fn) {
  fn(-1);
  fn(1);
}

/**
 * Export .glb, verify binary & node hierarchy, and validate ground/bounds constraints.
 */
export async function finalizeModel(root, outPath, requiredNodes, limits = {}) {
  await exportGLB(root, outPath);
  const stats = await verifyGLB(outPath, root, requiredNodes);

  if (limits.grounded !== false) {
    const tol = limits.groundTol ?? 0.005;
    if (Math.abs(stats.box.min.y) > tol) {
      throw new Error(`Expected grounded minY ≈ 0 (±${tol}), got ${stats.box.min.y.toFixed(4)}`);
    }
  }
  if (limits.maxW && stats.size.x > limits.maxW) {
    throw new Error(`Width ${stats.size.x.toFixed(4)} exceeds limit ${limits.maxW}`);
  }
  if (limits.maxH && stats.size.y > limits.maxH) {
    throw new Error(`Height ${stats.size.y.toFixed(4)} exceeds limit ${limits.maxH}`);
  }
  if (limits.maxL && stats.size.z > limits.maxL) {
    throw new Error(`Length ${stats.size.z.toFixed(4)} exceeds limit ${limits.maxL}`);
  }
  return stats;
}
