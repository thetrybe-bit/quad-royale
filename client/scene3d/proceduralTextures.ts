import * as THREE from 'three';

export interface TexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for procedural texture');
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.anisotropy = 4;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export function cloneWithRepeat(
  tex: THREE.CanvasTexture,
  rx: number,
  ry: number,
  ox = 0,
  oy = 0
): THREE.CanvasTexture {
  const cloned = tex.clone();
  cloned.repeat.set(rx, ry);
  cloned.offset.set(ox, oy);
  cloned.needsUpdate = true;
  return cloned;
}

let grassCache: TexturePair | null = null;
let lobbyStudioBackdropCache: THREE.CanvasTexture | null = null;

/**
 * Cached 45-degree royal-blue Clash Royale studio backdrop texture for the Lobby 3D diorama showcase.
 */
export function getLobbyStudioBackdropTexture(): THREE.CanvasTexture {
  if (lobbyStudioBackdropCache) return lobbyStudioBackdropCache;
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for studio backdrop');

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#2A7EE8');
  bg.addColorStop(0.46, '#1857BE');
  bg.addColorStop(1, '#0D3478');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle 45-degree royal diamond pattern matching QuadUI tokens
  const s = 32;
  ctx.fillStyle = 'rgba(130, 196, 255, 0.16)';
  for (let py = -s; py <= h + s; py += s * 2) {
    for (let px = -s; px <= w + s; px += s * 2) {
      ctx.beginPath();
      ctx.moveTo(px + s, py - s);
      ctx.lineTo(px + s * 2, py);
      ctx.lineTo(px + s, py + s);
      ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Sunlit sky halo & center arena spotlight behind the floating island
  const spot = ctx.createRadialGradient(w * 0.5, h * 0.41, 20, w * 0.5, h * 0.41, w * 0.72);
  spot.addColorStop(0, 'rgba(116, 202, 255, 0.42)');
  spot.addColorStop(0.55, 'rgba(64, 152, 245, 0.16)');
  spot.addColorStop(1, 'rgba(13, 52, 120, 0)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, w, h);

  // Soft perimeter studio vignette
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.34, w * 0.5, h * 0.48, h * 0.62);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(5, 16, 44, 0.72)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  lobbyStudioBackdropCache = finalizeTexture(
    canvas,
    true,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping
  );
  return lobbyStudioBackdropCache;
}

export function getGrassTextures(): TexturePair {
  if (grassCache) return grassCache;
  const size = 512;
  const half = size / 2;
  const rng = makeRng(10247);
  const [cCol, ctxCol] = createCanvas(size);
  const [cBump, ctxBump] = createCanvas(size);

  // Seamless 2x2 grid square tile (each quadrant = 1x1 arena tile)
  for (let qy = 0; qy < 2; qy++) {
    for (let qx = 0; qx < 2; qx++) {
      const light = (qx + qy) % 2 === 0;
      ctxCol.fillStyle = light ? '#67a344' : '#5b943a';
      ctxCol.fillRect(qx * half, qy * half, half, half);

      ctxBump.fillStyle = light ? '#8c8c8c' : '#808080';
      ctxBump.fillRect(qx * half, qy * half, half, half);
    }
  }

  // Soft painterly mowed-lawn seam blend so quadrant transitions feel organic
  for (let i = 0; i < 60; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 28 + rng() * 48;
    const warm = rng() > 0.45;
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        const g = ctxCol.createRadialGradient(x + dx, y + dy, 2, x + dx, y + dy, r);
        g.addColorStop(0, warm ? 'rgba(130, 186, 78, 0.12)' : 'rgba(66, 118, 42, 0.11)');
        g.addColorStop(1, 'rgba(100, 150, 60, 0)');
        ctxCol.fillStyle = g;
        ctxCol.beginPath();
        ctxCol.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        ctxCol.fill();
      }
    }
  }

  // Painterly grass blade clusters (wrapped seamlessly across edges)
  for (let i = 0; i < 2400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 4 + rng() * 7;
    const lean = (rng() - 0.5) * 3.5;
    const w = 1.1 + rng() * 1.3;
    const toneRoll = rng();
    const color =
      toneRoll < 0.28
        ? 'rgba(54, 102, 34, 0.36)'
        : toneRoll < 0.72
          ? 'rgba(124, 182, 74, 0.34)'
          : 'rgba(154, 206, 94, 0.28)';
    const bumpCol = toneRoll < 0.35 ? 'rgba(92, 92, 92, 0.35)' : 'rgba(182, 182, 182, 0.35)';

    for (const dx of [-size, 0, size]) {
      if (x + dx < -12 || x + dx > size + 12) continue;
      for (const dy of [-size, 0, size]) {
        if (y + dy < -12 || y + dy > size + 12) continue;
        ctxCol.strokeStyle = color;
        ctxCol.lineWidth = w;
        ctxCol.lineCap = 'round';
        ctxCol.beginPath();
        ctxCol.moveTo(x + dx, y + dy);
        ctxCol.lineTo(x + dx + lean, y + dy - len);
        ctxCol.stroke();

        ctxBump.strokeStyle = bumpCol;
        ctxBump.lineWidth = w;
        ctxBump.lineCap = 'round';
        ctxBump.beginPath();
        ctxBump.moveTo(x + dx, y + dy);
        ctxBump.lineTo(x + dx + lean, y + dy - len);
        ctxBump.stroke();
      }
    }
  }

  // Tiny warm soil/clover flecks for organic earthiness
  for (let i = 0; i < 180; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 1 + rng() * 1.6;
    ctxCol.fillStyle = rng() > 0.3 ? 'rgba(90, 74, 48, 0.16)' : 'rgba(232, 224, 146, 0.2)';
    ctxCol.beginPath();
    ctxCol.arc(x, y, r, 0, Math.PI * 2);
    ctxCol.fill();
  }

  grassCache = {
    map: finalizeTexture(cCol, true),
    bumpMap: finalizeTexture(cBump, false)
  };
  return grassCache;
}

let cobbleCache: TexturePair | null = null;
export function getCobbleTextures(): TexturePair {
  if (cobbleCache) return cobbleCache;
  const size = 512;
  const rng = makeRng(30917);
  const [cCol, ctxCol] = createCanvas(size);
  const [cBump, ctxBump] = createCanvas(size);

  // Recessed warm mortar base
  ctxCol.fillStyle = '#978d79';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#383838';
  ctxBump.fillRect(0, 0, size, size);

  const rows = 4;
  const cols = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  const stones = ['#ece4d0', '#e5dcc6', '#ded3bc', '#f0e9d7', '#d8cdb5'];

  for (let row = 0; row < rows; row++) {
    const rowShift = row % 2 === 1 ? cellW * 0.5 : 0;
    for (let col = -1; col <= cols; col++) {
      const gap = 8;
      const sx = col * cellW + rowShift + gap * 0.5;
      const sy = row * cellH + gap * 0.5;
      const sw = cellW - gap;
      const sh = cellH - gap;
      const tone = stones[Math.floor(rng() * stones.length)];
      const rad = 12;

      for (const ox of [-size, 0, size]) {
        const bx = sx + ox;
        if (bx + sw < -4 || bx > size + 4) continue;

        // Ambient stone edge shadow
        ctxCol.fillStyle = 'rgba(62, 54, 42, 0.34)';
        ctxCol.beginPath();
        ctxCol.roundRect(bx + 2, sy + 3, sw, sh, rad);
        ctxCol.fill();

        // Main travertine flagstone face
        ctxCol.fillStyle = tone;
        ctxCol.beginPath();
        ctxCol.roundRect(bx, sy, sw, sh, rad);
        ctxCol.fill();

        // Top-left warm sunlit bevel
        ctxCol.strokeStyle = 'rgba(255, 252, 244, 0.52)';
        ctxCol.lineWidth = 2.5;
        ctxCol.beginPath();
        ctxCol.moveTo(bx + rad, sy + 2);
        ctxCol.lineTo(bx + sw - rad, sy + 2);
        ctxCol.moveTo(bx + 2, sy + rad);
        ctxCol.lineTo(bx + 2, sy + sh - rad);
        ctxCol.stroke();

        // Bottom-right shade edge
        ctxCol.strokeStyle = 'rgba(116, 104, 86, 0.38)';
        ctxCol.lineWidth = 2.5;
        ctxCol.beginPath();
        ctxCol.moveTo(bx + rad, sy + sh - 2);
        ctxCol.lineTo(bx + sw - rad, sy + sh - 2);
        ctxCol.stroke();

        // Subtle stone speckle
        for (let k = 0; k < 14; k++) {
          ctxCol.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(105,94,76,0.12)';
          ctxCol.fillRect(bx + 8 + rng() * (sw - 16), sy + 8 + rng() * (sh - 16), 3, 2);
        }

        // Occasional hairline crack
        if (rng() > 0.62) {
          const cx0 = bx + 16 + rng() * (sw - 32);
          const cy0 = sy + 14 + rng() * (sh - 28);
          ctxCol.strokeStyle = 'rgba(104, 93, 76, 0.28)';
          ctxCol.lineWidth = 1.3;
          ctxCol.beginPath();
          ctxCol.moveTo(cx0, cy0);
          ctxCol.lineTo(cx0 + (rng() - 0.5) * 26, cy0 + (rng() - 0.5) * 20);
          ctxCol.stroke();
        }

        // Raised flagstone height in bump map
        const bVal = 178 + Math.floor(rng() * 34);
        ctxBump.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        ctxBump.beginPath();
        ctxBump.roundRect(bx + 1, sy + 1, sw - 2, sh - 2, rad);
        ctxBump.fill();
      }
    }
  }

  cobbleCache = {
    map: finalizeTexture(cCol, true),
    bumpMap: finalizeTexture(cBump, false)
  };
  return cobbleCache;
}

let woodBridgeCache: TexturePair | null = null;
export function getWoodBridgeTextures(): TexturePair {
  if (woodBridgeCache) return woodBridgeCache;
  const size = 512;
  const rng = makeRng(44921);
  const [cCol, ctxCol] = createCanvas(size);
  const [cBump, ctxBump] = createCanvas(size);

  ctxCol.fillStyle = '#9c5827';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#686868';
  ctxBump.fillRect(0, 0, size, size);

  const plankCount = 8;
  const plankH = size / plankCount;
  const woodColors = ['#b46a34', '#a55d29', '#be743c', '#9d5524'];

  for (let p = 0; p < plankCount; p++) {
    const py = p * plankH;
    const baseCol = woodColors[p % woodColors.length];
    ctxCol.fillStyle = baseCol;
    ctxCol.fillRect(0, py + 3, size, plankH - 6);

    const bShade = 152 + ((p * 17) % 36);
    ctxBump.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
    ctxBump.fillRect(0, py + 3, size, plankH - 6);

    // Sunlit center tread wear
    const wearGrad = ctxCol.createLinearGradient(0, py, size, py);
    wearGrad.addColorStop(0, 'rgba(72, 38, 16, 0.16)');
    wearGrad.addColorStop(0.5, 'rgba(232, 178, 114, 0.18)');
    wearGrad.addColorStop(1, 'rgba(72, 38, 16, 0.16)');
    ctxCol.fillStyle = wearGrad;
    ctxCol.fillRect(0, py + 3, size, plankH - 6);

    // Painterly wood grain fibers along plank length
    for (let g = 0; g < 18; g++) {
      const gy = py + 7 + rng() * (plankH - 14);
      ctxCol.strokeStyle = rng() > 0.4 ? 'rgba(84, 42, 16, 0.25)' : 'rgba(232, 172, 108, 0.16)';
      ctxCol.lineWidth = 1.2 + rng() * 1.4;
      ctxCol.beginPath();
      ctxCol.moveTo(0, gy);
      ctxCol.bezierCurveTo(
        size * 0.3,
        gy + (rng() - 0.5) * 6,
        size * 0.7,
        gy + (rng() - 0.5) * 6,
        size,
        gy
      );
      ctxCol.stroke();

      ctxBump.strokeStyle = 'rgba(98, 98, 98, 0.35)';
      ctxBump.lineWidth = 1.4;
      ctxBump.beginPath();
      ctxBump.moveTo(0, gy);
      ctxBump.lineTo(size, gy);
      ctxBump.stroke();
    }

    // Iron rivets near edges
    for (const rx of [28, size - 28]) {
      ctxCol.fillStyle = '#334155';
      ctxCol.beginPath();
      ctxCol.arc(rx, py + plankH * 0.5, 4.5, 0, Math.PI * 2);
      ctxCol.fill();
    }

    // Dark plank seam shadow & top bevel
    ctxCol.fillStyle = 'rgba(48, 22, 8, 0.65)';
    ctxCol.fillRect(0, py, size, 3);
    ctxCol.fillStyle = 'rgba(246, 198, 138, 0.28)';
    ctxCol.fillRect(0, py + 3, size, 2);
  }

  woodBridgeCache = {
    map: finalizeTexture(cCol, true),
    bumpMap: finalizeTexture(cBump, false)
  };
  return woodBridgeCache;
}

let waterCache: TexturePair | null = null;
export function getWaterTextures(): TexturePair {
  if (waterCache) return waterCache;
  const size = 512;
  const rng = makeRng(77123);
  const [cCol, ctxCol] = createCanvas(size);
  const [cBump, ctxBump] = createCanvas(size);

  // Depth-graded alpine river: bright turquoise shallows at top/bottom banks, rich deep teal core
  const depthGrad = ctxCol.createLinearGradient(0, 0, 0, size);
  depthGrad.addColorStop(0, '#5ad0de');
  depthGrad.addColorStop(0.16, '#32b6c9');
  depthGrad.addColorStop(0.5, '#197f9a');
  depthGrad.addColorStop(0.84, '#32b6c9');
  depthGrad.addColorStop(1, '#5ad0de');
  ctxCol.fillStyle = depthGrad;
  ctxCol.fillRect(0, 0, size, size);

  ctxBump.fillStyle = '#808080';
  ctxBump.fillRect(0, 0, size, size);

  // Seamless flowing caustic bands & painterly current streaks
  for (let i = 0; i < 65; i++) {
    const x = rng() * size;
    const y = 32 + rng() * (size - 64);
    const len = 36 + rng() * 90;
    const light = rng() > 0.35;
    const col = light ? 'rgba(218, 250, 255, 0.24)' : 'rgba(14, 88, 114, 0.24)';
    const bCol = light ? 'rgba(215, 215, 215, 0.35)' : 'rgba(65, 65, 65, 0.32)';

    for (const ox of [-size, 0, size]) {
      ctxCol.strokeStyle = col;
      ctxCol.lineWidth = 2 + rng() * 3.5;
      ctxCol.lineCap = 'round';
      ctxCol.beginPath();
      ctxCol.moveTo(x + ox, y);
      ctxCol.quadraticCurveTo(x + ox + len * 0.5, y + (rng() - 0.5) * 14, x + ox + len, y);
      ctxCol.stroke();

      ctxBump.strokeStyle = bCol;
      ctxBump.lineWidth = 3;
      ctxBump.lineCap = 'round';
      ctxBump.beginPath();
      ctxBump.moveTo(x + ox, y);
      ctxBump.quadraticCurveTo(x + ox + len * 0.5, y + (rng() - 0.5) * 10, x + ox + len, y);
      ctxBump.stroke();
    }
  }

  // Soft sunlit foam edge along banks
  for (const bankY of [14, size - 14]) {
    const foam = ctxCol.createLinearGradient(0, bankY - 12, 0, bankY + 12);
    foam.addColorStop(0, 'rgba(224, 248, 252, 0)');
    foam.addColorStop(0.5, 'rgba(224, 248, 252, 0.26)');
    foam.addColorStop(1, 'rgba(224, 248, 252, 0)');
    ctxCol.fillStyle = foam;
    ctxCol.fillRect(0, bankY - 12, size, 24);
  }

  waterCache = {
    map: finalizeTexture(cCol, true, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping),
    bumpMap: finalizeTexture(cBump, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping)
  };
  return waterCache;
}

let trackCache: TexturePair | null = null;
export function getTrackTextures(): TexturePair {
  if (trackCache) return trackCache;
  const size = 256;
  const rng = makeRng(88211);
  const [cCol, ctxCol] = createCanvas(size);
  const [cBump, ctxBump] = createCanvas(size);

  ctxCol.fillStyle = '#bd5b3d';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#808080';
  ctxBump.fillRect(0, 0, size, size);

  // Subtle matte EPDM rubber granule texture
  for (let i = 0; i < 3600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const bright = rng() > 0.52;
    ctxCol.fillStyle = bright ? 'rgba(224, 134, 102, 0.24)' : 'rgba(128, 52, 32, 0.25)';
    ctxCol.fillRect(x, y, 2, 2);

    ctxBump.fillStyle = bright ? 'rgba(175, 175, 175, 0.45)' : 'rgba(90, 90, 90, 0.45)';
    ctxBump.fillRect(x, y, 2, 2);
  }

  trackCache = {
    map: finalizeTexture(cCol, true),
    bumpMap: finalizeTexture(cBump, false)
  };
  return trackCache;
}

let matteBumpCache: THREE.CanvasTexture | null = null;
export function getMatteNoiseBumpTexture(): THREE.CanvasTexture {
  if (matteBumpCache) return matteBumpCache;
  const size = 256;
  const rng = makeRng(55319);
  const [cBump, ctxBump] = createCanvas(size);

  ctxBump.fillStyle = '#808080';
  ctxBump.fillRect(0, 0, size, size);

  for (let i = 0; i < 2400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const v = 104 + Math.floor(rng() * 52);
    ctxBump.fillStyle = `rgb(${v},${v},${v})`;
    ctxBump.fillRect(x, y, 2.2, 2.2);
  }

  matteBumpCache = finalizeTexture(cBump, false);
  matteBumpCache.repeat.set(2, 2);
  return matteBumpCache;
}

let contactShadowCache: THREE.CanvasTexture | null = null;
export function getContactShadowTexture(): THREE.CanvasTexture {
  if (contactShadowCache) return contactShadowCache;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  const mid = size / 2;

  const grad = ctx.createRadialGradient(mid, mid, size * 0.08, mid, mid, mid);
  grad.addColorStop(0, 'rgba(10, 20, 16, 0.62)');
  grad.addColorStop(0.5, 'rgba(12, 22, 18, 0.34)');
  grad.addColorStop(0.82, 'rgba(14, 24, 20, 0.1)');
  grad.addColorStop(1, 'rgba(14, 24, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  contactShadowCache = finalizeTexture(
    canvas,
    true,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping
  );
  return contactShadowCache;
}

const shadowGeoCache = new Map<string, THREE.PlaneGeometry>();
const shadowMatCache = new Map<string, THREE.MeshBasicMaterial>();
export function createContactShadow(
  radiusX: number,
  radiusZ: number,
  opacity = 0.55,
  y = 0.055
): THREE.Mesh {
  const key = `${radiusX.toFixed(2)}_${radiusZ.toFixed(2)}`;
  let geo = shadowGeoCache.get(key);
  if (!geo) {
    geo = new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2);
    geo.rotateX(-Math.PI / 2);
    shadowGeoCache.set(key, geo);
  }
  const matKey = opacity.toFixed(2);
  let mat = shadowMatCache.get(matKey);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity,
      depthWrite: false
    });
    shadowMatCache.set(matKey, mat);
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

export function disposeProceduralTextureCaches(): void {
  const disposePair = (pair: TexturePair | null): null => {
    if (pair) {
      pair.map.dispose();
      pair.bumpMap.dispose();
    }
    return null;
  };
  grassCache = disposePair(grassCache);
  cobbleCache = disposePair(cobbleCache);
  woodBridgeCache = disposePair(woodBridgeCache);
  waterCache = disposePair(waterCache);
  trackCache = disposePair(trackCache);

  if (matteBumpCache) {
    matteBumpCache.dispose();
    matteBumpCache = null;
  }
  if (contactShadowCache) {
    contactShadowCache.dispose();
    contactShadowCache = null;
  }
  if (lobbyStudioBackdropCache) {
    lobbyStudioBackdropCache.dispose();
    lobbyStudioBackdropCache = null;
  }
  for (const geo of shadowGeoCache.values()) {
    geo.dispose();
  }
  for (const mat of shadowMatCache.values()) {
    mat.dispose();
  }
  shadowGeoCache.clear();
  shadowMatCache.clear();
}
