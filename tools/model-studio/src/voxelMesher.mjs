import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

/**
 * Integer-lattice voxel grid with hidden-face culling and outward CCW winding.
 */
export class VoxelGrid {
  constructor() {
    /** @type {Map<string, string>} */
    this.cells = new Map();
  }

  /** @private */
  static key(ix, iy, iz) {
    return `${ix},${iy},${iz}`;
  }

  set(ix, iy, iz, mat) {
    this.cells.set(VoxelGrid.key(ix, iy, iz), mat);
  }

  del(ix, iy, iz) {
    this.cells.delete(VoxelGrid.key(ix, iy, iz));
  }

  get(ix, iy, iz) {
    return this.cells.get(VoxelGrid.key(ix, iy, iz));
  }

  fill(x0, y0, z0, x1, y1, z1, mat) {
    const sx = Math.min(x0, x1);
    const ex = Math.max(x0, x1);
    const sy = Math.min(y0, y1);
    const ey = Math.max(y0, y1);
    const sz = Math.min(z0, z1);
    const ez = Math.max(z0, z1);
    for (let ix = sx; ix <= ex; ix++) {
      for (let iy = sy; iy <= ey; iy++) {
        for (let iz = sz; iz <= ez; iz++) {
          this.set(ix, iy, iz, mat);
        }
      }
    }
  }

  mirrorX(ix, iy, iz, mat) {
    this.set(ix, iy, iz, mat);
    if (ix !== 0) {
      this.set(-ix, iy, iz, mat);
    }
  }

  fillMirrorX(x0, y0, z0, x1, y1, z1, mat) {
    this.fill(x0, y0, z0, x1, y1, z1, mat);
    this.fill(-x1, y0, z0, -x0, y1, z1, mat);
  }

  /**
   * Build face-culled THREE.Mesh objects grouped by material name.
   * Each voxel (ix, iy, iz) spans:
   *   x: [(ix - 0.5)*v + ox, (ix + 0.5)*v + ox]
   *   y: [iy*v + oy,         (iy + 1)*v + oy]
   *   z: [(iz - 0.5)*v + oz, (iz + 0.5)*v + oz]
   *
   * @param {number} voxelSize
   * @param {Record<string, THREE.Material>} materials
   * @param {string} namePrefix
   * @param {[number, number, number]} [offset]
   * @returns {THREE.Mesh[]}
   */
  buildMeshes(voxelSize, materials, namePrefix, offset = [0, 0, 0]) {
    const [ox, oy, oz] = offset;
    /** @type {Map<string, { positions: number[], normals: number[], uvs: number[], indices: number[] }>} */
    const buckets = new Map();

    const getBucket = (matName) => {
      let b = buckets.get(matName);
      if (!b) {
        b = { positions: [], normals: [], uvs: [], indices: [] };
        buckets.set(matName, b);
      }
      return b;
    };

    const pushQuad = (b, v0, v1, v2, v3, n) => {
      const base = b.positions.length / 3;
      b.positions.push(
        v0[0], v0[1], v0[2],
        v1[0], v1[1], v1[2],
        v2[0], v2[1], v2[2],
        v3[0], v3[1], v3[2]
      );
      for (let i = 0; i < 4; i++) {
        b.normals.push(n[0], n[1], n[2]);
      }
      b.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    for (const [k, matName] of this.cells.entries()) {
      const [ixStr, iyStr, izStr] = k.split(',');
      const ix = Number(ixStr);
      const iy = Number(iyStr);
      const iz = Number(izStr);

      if (!materials[matName]) {
        throw new Error(`Unknown material "${matName}" at voxel (${ix}, ${iy}, ${iz})`);
      }

      const b = getBucket(matName);
      const x0 = (ix - 0.5) * voxelSize + ox;
      const x1 = (ix + 0.5) * voxelSize + ox;
      const y0 = iy * voxelSize + oy;
      const y1 = (iy + 1) * voxelSize + oy;
      const z0 = (iz - 0.5) * voxelSize + oz;
      const z1 = (iz + 0.5) * voxelSize + oz;

      // +X
      if (!this.get(ix + 1, iy, iz)) {
        pushQuad(b, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
      }
      // -X
      if (!this.get(ix - 1, iy, iz)) {
        pushQuad(b, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
      }
      // +Y
      if (!this.get(ix, iy + 1, iz)) {
        pushQuad(b, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
      }
      // -Y
      if (!this.get(ix, iy - 1, iz)) {
        pushQuad(b, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
      }
      // +Z
      if (!this.get(ix, iy, iz + 1)) {
        pushQuad(b, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
      }
      // -Z
      if (!this.get(ix, iy, iz - 1)) {
        pushQuad(b, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
      }
    }

    const meshes = [];
    for (const [matName, b] of buckets.entries()) {
      if (b.indices.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uvs, 2));
      geo.setIndex(b.indices);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, materials[matName]);
      mesh.name = `${namePrefix}_${matName}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      meshes.push(mesh);
    }
    return meshes;
  }
}

function ensureFileReaderPolyfill() {
  if (typeof globalThis.FileReader !== 'undefined') return;

  globalThis.FileReader = class NodeFileReader {
    constructor() {
      this.result = null;
      this.onloadend = null;
      this.onerror = null;
    }

    readAsArrayBuffer(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          if (typeof this.onloadend === 'function') {
            this.onloadend({ target: this });
          }
        })
        .catch((err) => {
          if (typeof this.onerror === 'function') {
            this.onerror(err);
          }
        });
    }

    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const mime = blob.type || 'application/octet-stream';
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${mime};base64,${b64}`;
          if (typeof this.onloadend === 'function') {
            this.onloadend({ target: this });
          }
        })
        .catch((err) => {
          if (typeof this.onerror === 'function') {
            this.onerror(err);
          }
        });
    }
  };
}

const PROTECTED_JOINT_NAMES = new Set([
  'Body', 'Turret', 'Barrel', 'Head', 'Jaw',
  'Arm_L', 'Arm_R', 'Leg_L', 'Leg_R',
  'Leg_FL', 'Leg_FR', 'Leg_BL', 'Leg_BR', 'Tail',
  'Rotor_FL', 'Rotor_FR', 'Rotor_BL', 'Rotor_BR',
  'Spikes', 'Ring_A', 'Ring_B'
]);

function getMaterialSignature(mat) {
  if (!mat) return 'null';
  const parts = [
    mat.type || 'Material',
    mat.color ? mat.color.getHexString() : '',
    mat.roughness !== undefined ? mat.roughness.toFixed(6) : '',
    mat.metalness !== undefined ? mat.metalness.toFixed(6) : '',
    mat.emissive ? mat.emissive.getHexString() : '',
    mat.emissiveIntensity !== undefined ? mat.emissiveIntensity.toFixed(6) : '',
    mat.transparent ? '1' : '0',
    mat.opacity !== undefined ? mat.opacity.toFixed(6) : '1',
    mat.alphaTest !== undefined ? mat.alphaTest.toFixed(6) : '0',
    String(mat.side ?? THREE.FrontSide),
    mat.depthWrite === false ? '0' : '1',
    mat.flatShading ? '1' : '0',
    mat.vertexColors ? '1' : '0',
    mat.map?.uuid ?? '',
    mat.normalMap?.uuid ?? '',
    mat.roughnessMap?.uuid ?? '',
    mat.metalnessMap?.uuid ?? '',
    mat.emissiveMap?.uuid ?? '',
    mat.aoMap?.uuid ?? '',
    mat.bumpMap?.uuid ?? ''
  ];
  return parts.join('|');
}

function getGeometryAttrSignature(geo) {
  const keys = Object.keys(geo.attributes).sort();
  return keys.map((k) => `${k}:${geo.attributes[k].itemSize}`).join(',');
}

function isIdentityMatrix(m) {
  const e = m.elements;
  return (
    e[0] === 1 && e[1] === 0 && e[2] === 0 && e[3] === 0 &&
    e[4] === 0 && e[5] === 1 && e[6] === 0 && e[7] === 0 &&
    e[8] === 0 && e[9] === 0 && e[10] === 1 && e[11] === 0 &&
    e[12] === 0 && e[13] === 0 && e[14] === 0 && e[15] === 1
  );
}

/**
 * Losslessly weld exact duplicate vertices (pos, normal, uv, color within tolerance)
 * while preserving exact FP32 vertex coordinates and emitting compact Uint16/Uint32 indices.
 * @param {THREE.BufferGeometry} geo
 * @param {number} [tol=1e-6]
 * @returns {THREE.BufferGeometry}
 */
export function weldGeometryLossless(geo, tol = 1e-6) {
  const posAttr = geo.attributes.position;
  if (!posAttr) return geo;

  const allowedAttrs = new Set(['position', 'normal', 'uv', 'color']);
  for (const k of Object.keys(geo.attributes)) {
    if (!allowedAttrs.has(k)) {
      return geo;
    }
  }

  const normAttr = geo.attributes.normal || null;
  const uvAttr = geo.attributes.uv || null;
  const colAttr = geo.attributes.color || null;
  const colSize = colAttr ? colAttr.itemSize : 0;

  const srcIdx = geo.getIndex();
  const triIndexCount = srcIdx ? srcIdx.count : posAttr.count;

  const outPos = [];
  const outNorm = normAttr ? [] : null;
  const outUv = uvAttr ? [] : null;
  const outCol = colAttr ? [] : null;
  const outIndices = new Uint32Array(triIndexCount);

  /** @type {Map<string, number[]>} */
  const buckets = new Map();
  let uniqueCount = 0;

  const quant = (v) => {
    const q = Math.round((v === 0 ? 0 : v) * 1e4);
    return q === 0 ? 0 : q;
  };

  for (let i = 0; i < triIndexCount; i++) {
    const vi = srcIdx ? srcIdx.getX(i) : i;
    const px = posAttr.getX(vi);
    const py = posAttr.getY(vi);
    const pz = posAttr.getZ(vi);
    const nx = normAttr ? normAttr.getX(vi) : 0;
    const ny = normAttr ? normAttr.getY(vi) : 0;
    const nz = normAttr ? normAttr.getZ(vi) : 0;
    const u = uvAttr ? uvAttr.getX(vi) : 0;
    const v = uvAttr ? uvAttr.getY(vi) : 0;
    const c0 = colAttr ? colAttr.getX(vi) : 0;
    const c1 = colAttr ? colAttr.getY(vi) : 0;
    const c2 = colAttr ? colAttr.getZ(vi) : 0;
    const c3 = colAttr && colSize === 4 ? colAttr.getW(vi) : 0;

    let key = `${quant(px)},${quant(py)},${quant(pz)}`;
    if (normAttr) key += `|${quant(nx)},${quant(ny)},${quant(nz)}`;
    if (uvAttr) key += `|${quant(u)},${quant(v)}`;
    if (colAttr) key += `|${quant(c0)},${quant(c1)},${quant(c2)}${colSize === 4 ? ',' + quant(c3) : ''}`;

    let list = buckets.get(key);
    let found = -1;
    if (list) {
      for (let j = 0; j < list.length; j++) {
        const cand = list[j];
        const p3 = cand * 3;
        if (
          Math.abs(outPos[p3] - px) > tol ||
          Math.abs(outPos[p3 + 1] - py) > tol ||
          Math.abs(outPos[p3 + 2] - pz) > tol
        ) {
          continue;
        }
        if (
          outNorm &&
          (Math.abs(outNorm[p3] - nx) > tol ||
            Math.abs(outNorm[p3 + 1] - ny) > tol ||
            Math.abs(outNorm[p3 + 2] - nz) > tol)
        ) {
          continue;
        }
        if (outUv) {
          const u2 = cand * 2;
          if (Math.abs(outUv[u2] - u) > tol || Math.abs(outUv[u2 + 1] - v) > tol) {
            continue;
          }
        }
        if (outCol) {
          const cc = cand * colSize;
          if (
            Math.abs(outCol[cc] - c0) > tol ||
            Math.abs(outCol[cc + 1] - c1) > tol ||
            Math.abs(outCol[cc + 2] - c2) > tol ||
            (colSize === 4 && Math.abs(outCol[cc + 3] - c3) > tol)
          ) {
            continue;
          }
        }
        found = cand;
        break;
      }
    }

    if (found === -1) {
      found = uniqueCount++;
      outPos.push(px, py, pz);
      if (outNorm) outNorm.push(nx, ny, nz);
      if (outUv) outUv.push(u, v);
      if (outCol) {
        if (colSize === 4) outCol.push(c0, c1, c2, c3);
        else outCol.push(c0, c1, c2);
      }
      if (!list) {
        list = [found];
        buckets.set(key, list);
      } else {
        list.push(found);
      }
    }
    outIndices[i] = found;
  }

  // Keep original if already indexed and vertex count did not decrease (downsizing Uint32 -> Uint16 if possible)
  if (srcIdx && uniqueCount >= posAttr.count) {
    if (posAttr.count <= 65534 && !(srcIdx.array instanceof Uint16Array)) {
      const u16 = new Uint16Array(srcIdx.count);
      for (let i = 0; i < srcIdx.count; i++) u16[i] = srcIdx.getX(i);
      geo.setIndex(new THREE.BufferAttribute(u16, 1));
    }
    return geo;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  if (outNorm) out.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  if (outUv) out.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  if (outCol) out.setAttribute('color', new THREE.Float32BufferAttribute(outCol, colSize));

  // glTF 2.0 forbids 65535 (0xFFFF) as a vertex index in UNSIGNED_SHORT accessors
  if (uniqueCount <= 65534) {
    const u16 = new Uint16Array(triIndexCount);
    u16.set(outIndices);
    out.setIndex(new THREE.BufferAttribute(u16, 1));
  } else {
    out.setIndex(new THREE.BufferAttribute(outIndices, 1));
  }

  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function mergeBakedGeometries(geos) {
  const first = geos[0];
  const hasNorm = Boolean(first.attributes.normal);
  const hasUv = Boolean(first.attributes.uv);
  const hasCol = Boolean(first.attributes.color);
  const colSize = hasCol ? first.attributes.color.itemSize : 0;

  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    const idx = g.getIndex();
    totalIndices += idx ? idx.count : g.attributes.position.count;
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = hasNorm ? new Float32Array(totalVerts * 3) : null;
  const uvArr = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colArr = hasCol ? new Float32Array(totalVerts * colSize) : null;
  const idxArr = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const vc = p.count;
    for (let i = 0; i < vc; i++) {
      const o3 = (vOffset + i) * 3;
      posArr[o3] = p.getX(i);
      posArr[o3 + 1] = p.getY(i);
      posArr[o3 + 2] = p.getZ(i);
    }
    if (normArr) {
      const n = g.attributes.normal;
      for (let i = 0; i < vc; i++) {
        const o3 = (vOffset + i) * 3;
        normArr[o3] = n.getX(i);
        normArr[o3 + 1] = n.getY(i);
        normArr[o3 + 2] = n.getZ(i);
      }
    }
    if (uvArr) {
      const u = g.attributes.uv;
      for (let i = 0; i < vc; i++) {
        const o2 = (vOffset + i) * 2;
        uvArr[o2] = u.getX(i);
        uvArr[o2 + 1] = u.getY(i);
      }
    }
    if (colArr) {
      const c = g.attributes.color;
      for (let i = 0; i < vc; i++) {
        const oc = (vOffset + i) * colSize;
        colArr[oc] = c.getX(i);
        colArr[oc + 1] = c.getY(i);
        colArr[oc + 2] = c.getZ(i);
        if (colSize === 4) colArr[oc + 3] = c.getW(i);
      }
    }
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        idxArr[iOffset++] = idx.getX(i) + vOffset;
      }
    } else {
      for (let i = 0; i < vc; i++) {
        idxArr[iOffset++] = vOffset + i;
      }
    }
    vOffset += vc;
  }

  const combined = new THREE.BufferGeometry();
  combined.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  if (normArr) combined.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  if (uvArr) combined.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  if (colArr) combined.setAttribute('color', new THREE.BufferAttribute(colArr, colSize));
  combined.setIndex(new THREE.BufferAttribute(idxArr, 1));
  return weldGeometryLossless(combined, 1e-6);
}

/**
 * Losslessly optimize a Three.js hierarchy before GLB export:
 * 1. Deduplicate identical materials across the full hierarchy.
 * 2. Merge sibling static leaf meshes sharing the same parent joint & canonical material
 *    (baking each sibling's local transform into parent joint space).
 * 3. Weld exact duplicate vertices (<= 1e-6) into compact Uint16/Uint32 indexed buffers
 *    while preserving full FP32 coordinates, normals, UVs, and all 21 joint nodes.
 * @param {THREE.Object3D} rootObject
 */
export function optimizeHierarchyLossless(rootObject) {
  // Pass 1: Global material deduplication
  /** @type {Map<string, THREE.Material>} */
  const canonicalMats = new Map();
  rootObject.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => {
        const sig = getMaterialSignature(m);
        if (!canonicalMats.has(sig)) canonicalMats.set(sig, m);
        return canonicalMats.get(sig);
      });
    } else {
      const sig = getMaterialSignature(obj.material);
      if (!canonicalMats.has(sig)) canonicalMats.set(sig, obj.material);
      obj.material = canonicalMats.get(sig);
    }
  });

  // Collect all container nodes (snapshot before mutating children)
  const parents = [];
  rootObject.traverse((obj) => {
    if (obj.children && obj.children.length > 0) {
      parents.push(obj);
    }
  });

  // Pass 2: Merge sibling leaf meshes per (parent, material, shadow flags, attribute layout)
  for (const parent of parents) {
    /** @type {Map<string, THREE.Mesh[]>} */
    const buckets = new Map();

    for (const child of parent.children) {
      if (
        !child.isMesh ||
        !child.geometry?.attributes?.position ||
        Array.isArray(child.material) ||
        child.children.length > 0 ||
        PROTECTED_JOINT_NAMES.has(child.name)
      ) {
        continue;
      }
      child.updateMatrix();
      if (child.matrix.determinant() < 0) {
        continue;
      }
      const key = [
        getMaterialSignature(child.material),
        child.castShadow ? '1' : '0',
        child.receiveShadow ? '1' : '0',
        getGeometryAttrSignature(child.geometry)
      ].join('||');

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = [];
        buckets.set(key, bucket);
      }
      bucket.push(child);
    }

    for (const bucket of buckets.values()) {
      if (bucket.length === 1) {
        const mesh = bucket[0];
        const welded = weldGeometryLossless(mesh.geometry, 1e-6);
        if (welded !== mesh.geometry) {
          mesh.geometry.dispose();
          mesh.geometry = welded;
        }
        continue;
      }

      const bakedGeos = [];
      for (const mesh of bucket) {
        const cloned = mesh.geometry.clone();
        if (!isIdentityMatrix(mesh.matrix)) {
          cloned.applyMatrix4(mesh.matrix);
        }
        bakedGeos.push(cloned);
      }

      const mergedGeo = mergeBakedGeometries(bakedGeos);
      for (const g of bakedGeos) g.dispose();

      const sample = bucket[0];
      const mergedMesh = new THREE.Mesh(mergedGeo, sample.material);
      mergedMesh.castShadow = sample.castShadow;
      mergedMesh.receiveShadow = sample.receiveShadow;

      for (const oldMesh of bucket) {
        parent.remove(oldMesh);
        oldMesh.geometry.dispose();
      }
      parent.add(mergedMesh);
    }
  }
}

/**
 * Export a Three.js Object3D hierarchy to a binary .glb file in Node.js.
 * Applies strictly lossless material deduplication, sibling mesh merging, and vertex welding.
 * @param {THREE.Object3D} rootObject
 * @param {string} outputPath
 */
export async function exportGLB(rootObject, outputPath) {
  ensureFileReaderPolyfill();
  optimizeHierarchyLossless(rootObject);
  rootObject.updateMatrixWorld(true);

  const exporter = new GLTFExporter();
  const arrayBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      rootObject,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('Expected binary ArrayBuffer from GLTFExporter'));
        }
      },
      (err) => reject(err),
      { binary: true }
    );
  });

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, Buffer.from(arrayBuffer));
}

/**
 * Verify a written .glb file's binary header, JSON node hierarchy, and Three.js bounding box.
 * @param {string} glbPath
 * @param {THREE.Object3D} rootObject
 * @param {Array<{ name: string, parent: string | null }>} requiredNodes
 */
export async function verifyGLB(glbPath, rootObject, requiredNodes) {
  const buf = await fs.readFile(glbPath);
  if (buf.byteLength < 20) {
    throw new Error(`GLB file too small: ${buf.byteLength} bytes`);
  }

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const totalLength = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) {
    throw new Error(`Invalid GLB magic: 0x${magic.toString(16)}`);
  }
  if (version !== 2) {
    throw new Error(`Unexpected glTF version: ${version}`);
  }
  if (totalLength !== buf.byteLength) {
    throw new Error(`GLB length mismatch: header=${totalLength}, file=${buf.byteLength}`);
  }

  const jsonChunkLen = buf.readUInt32LE(12);
  const jsonChunkType = buf.readUInt32LE(16);
  if (jsonChunkType !== 0x4e4f534a) {
    throw new Error(`Expected JSON chunk first, got 0x${jsonChunkType.toString(16)}`);
  }

  const jsonText = buf.subarray(20, 20 + jsonChunkLen).toString('utf8').trim();
  const json = JSON.parse(jsonText);
  const nodes = json.nodes || [];

  const parentByIndex = new Map();
  nodes.forEach((node, idx) => {
    for (const childIdx of node.children || []) {
      parentByIndex.set(childIdx, node.name || `#${idx}`);
    }
  });

  const nodeByName = new Map();
  nodes.forEach((node, idx) => {
    if (node.name) {
      nodeByName.set(node.name, { node, idx, parent: parentByIndex.get(idx) ?? null });
    }
  });

  for (const req of requiredNodes) {
    const found = nodeByName.get(req.name);
    if (!found) {
      throw new Error(`Missing required GLB node: ${req.name}`);
    }
    if (req.parent !== undefined && found.parent !== req.parent) {
      throw new Error(
        `Hierarchy mismatch for "${req.name}": expected parent "${req.parent}", got "${found.parent}"`
      );
    }
    const hasOwnMesh = found.node.mesh !== undefined;
    const hasChildMesh = (found.node.children || []).some((ci) => nodes[ci]?.mesh !== undefined);
    if (!hasOwnMesh && !hasChildMesh) {
      throw new Error(`Required node "${req.name}" has no mesh attached`);
    }
  }

  rootObject.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rootObject, true);
  const size = new THREE.Vector3();
  box.getSize(size);

  let triangles = 0;
  let meshCount = 0;
  rootObject.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      meshCount++;
      const idx = obj.geometry.getIndex();
      triangles += idx ? idx.count / 3 : obj.geometry.attributes.position.count / 3;
    }
  });

  console.log(`GLB verified: ${glbPath}`);
  console.log(`  File size : ${(buf.byteLength / 1024).toFixed(2)} KB`);
  console.log(`  Meshes    : ${meshCount}, Triangles: ${triangles}, Materials: ${(json.materials || []).length}`);
  console.log(
    `  Bounds    : min(${box.min.x.toFixed(4)}, ${box.min.y.toFixed(4)}, ${box.min.z.toFixed(4)}) -> max(${box.max.x.toFixed(4)}, ${box.max.y.toFixed(4)}, ${box.max.z.toFixed(4)})`
  );
  console.log(`  Size (WxHxL): ${size.x.toFixed(4)} x ${size.y.toFixed(4)} x ${size.z.toFixed(4)}`);
  console.log('  Node Hierarchy:');
  for (const req of requiredNodes) {
    const info = nodeByName.get(req.name);
    const t = info.node.translation || (info.node.matrix ? info.node.matrix.slice(12, 15) : [0, 0, 0]);
    console.log(
      `    - ${req.name} (parent: ${info.parent ?? 'SCENE'}) translation=[${t.map((n) => n.toFixed(4)).join(', ')}]`
    );
  }

  return { box, size, triangles, meshCount, byteLength: buf.byteLength };
}
