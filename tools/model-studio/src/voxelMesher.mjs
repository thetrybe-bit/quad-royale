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

/**
 * Export a Three.js Object3D hierarchy to a binary .glb file in Node.js.
 * @param {THREE.Object3D} rootObject
 * @param {string} outputPath
 */
export async function exportGLB(rootObject, outputPath) {
  ensureFileReaderPolyfill();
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
