import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '..');

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Strip `//` and `/* ... * /` comments while preserving string literals (`'...'`, `"..."`, `` `...` ``)
 * so URLs like `https://` in literals stay intact and JSDoc/comments never trigger false positives.
 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const c = src[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += src[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n) {
        if (src[i] === '*' && i + 1 < n && src[i + 1] === '/') {
          i += 2;
          break;
        }
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function collectModuleSpecifiers(code: string): string[] {
  const specs: string[] = [];
  const staticRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/g;
  const sideEffectRe = /^\s*import\s+['"]([^'"]+)['"]/gm;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const re of [staticRe, sideEffectRe, dynamicRe]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      specs.push(m[1]);
    }
  }
  return specs;
}

test('server/config.ts has zero process.env reads and zero transport/client imports', () => {
  const cfgPath = resolve(REPO_ROOT, 'server/config.ts');
  const code = stripComments(readFileSync(cfgPath, 'utf8'));
  assert.equal(/\bprocess\.env\b/.test(code), false, 'Found process.env in server/config.ts');
  for (const spec of collectModuleSpecifiers(code)) {
    assert.equal(spec === 'express' || spec.startsWith('express/'), false, `Banned express import: ${spec}`);
    assert.equal(spec === 'ws' || spec.startsWith('ws/'), false, `Banned ws import: ${spec}`);
    assert.equal(spec === 'node:http' || spec === 'http', false, `Banned node:http import: ${spec}`);
    assert.equal(spec.includes('client/'), false, `Banned client/ import: ${spec}`);
  }
});

test('server/domain/*.ts is strictly pure domain logic (zero express, ws, node:*, client/, session, transport)', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'server/domain'), ['.ts']);
  assert.ok(files.length >= 2, 'Expected server/domain/{gameEngine,botAI}.ts');
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const spec of collectModuleSpecifiers(code)) {
      assert.equal(spec === 'express' || spec.startsWith('express/'), false, `${file}: banned ${spec}`);
      assert.equal(spec === 'ws' || spec.startsWith('ws/'), false, `${file}: banned ${spec}`);
      assert.equal(spec.startsWith('node:'), false, `${file}: banned node:* import ${spec}`);
      assert.equal(spec.includes('client/'), false, `${file}: banned client/ import ${spec}`);
      assert.equal(spec.includes('/session/') || spec.includes('../session'), false, `${file}: banned session import ${spec}`);
      assert.equal(spec.includes('/transport/') || spec.includes('../transport'), false, `${file}: banned transport import ${spec}`);
    }
  }
});

test('server/session/*.ts is isolated from express, ws, client/, and transport/', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'server/session'), ['.ts']);
  assert.ok(files.length >= 2, 'Expected server/session/{roomManager,replayStore}.ts');
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const spec of collectModuleSpecifiers(code)) {
      assert.equal(spec === 'express' || spec.startsWith('express/'), false, `${file}: banned ${spec}`);
      assert.equal(spec === 'ws' || spec.startsWith('ws/'), false, `${file}: banned ${spec}`);
      assert.equal(spec.includes('client/'), false, `${file}: banned client/ import ${spec}`);
      assert.equal(spec.includes('/transport/') || spec.includes('../transport'), false, `${file}: banned transport import ${spec}`);
    }
  }
});

test('server/transport separates HTTP routes and WS gateway without client/ imports', () => {
  const httpCode = stripComments(readFileSync(resolve(REPO_ROOT, 'server/transport/httpRoutes.ts'), 'utf8'));
  for (const spec of collectModuleSpecifiers(httpCode)) {
    assert.equal(spec === 'ws' || spec.startsWith('ws/'), false, `httpRoutes.ts: banned ${spec}`);
    assert.equal(spec.includes('client/'), false, `httpRoutes.ts: banned ${spec}`);
  }
  const wsCode = stripComments(readFileSync(resolve(REPO_ROOT, 'server/transport/wsGateway.ts'), 'utf8'));
  for (const spec of collectModuleSpecifiers(wsCode)) {
    assert.equal(spec === 'express' || spec.startsWith('express/'), false, `wsGateway.ts: banned ${spec}`);
    assert.equal(spec.includes('client/'), false, `wsGateway.ts: banned ${spec}`);
  }
});

test('shared/ui/**/*.ts stays strictly isomorphic (zero node:, client/, server/, three imports)', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'shared/ui'), ['.ts']);
  assert.ok(files.length >= 4);
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const spec of collectModuleSpecifiers(code)) {
      assert.equal(spec.startsWith('node:'), false, `${file}: banned node:* ${spec}`);
      assert.equal(spec.includes('client/'), false, `${file}: banned client/ ${spec}`);
      assert.equal(spec.includes('server/'), false, `${file}: banned server/ ${spec}`);
      assert.equal(spec === 'three' || spec.startsWith('three/'), false, `${file}: banned three ${spec}`);
    }
  }
});

test('client/backend/*.ts has zero Three.js, frontend, scene3d, or DOM/Canvas API coupling', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'client/backend'), ['.ts']);
  assert.ok(files.length >= 6, 'Expected decomposed client/backend modules');
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const spec of collectModuleSpecifiers(code)) {
      assert.equal(spec === 'three' || spec.startsWith('three/'), false, `${file}: banned three import ${spec}`);
      assert.equal(spec.includes('frontend/'), false, `${file}: banned frontend/ import ${spec}`);
      assert.equal(spec.includes('scene3d/'), false, `${file}: banned scene3d/ import ${spec}`);
    }
    for (const sym of [
      'document.getElementById',
      'querySelector',
      'HTMLCanvasElement',
      'CanvasRenderingContext2D',
      'WebGLRenderingContext'
    ]) {
      assert.equal(code.includes(sym), false, `${file}: banned DOM/Canvas symbol ${sym}`);
    }
  }
});

test('client/frontend/*.ts has zero raw WebSocket, localStorage, or sessionStorage calls', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'client/frontend'), ['.ts']);
  assert.ok(files.length >= 4, 'Expected decomposed client/frontend modules');
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    assert.equal(/\bWebSocket\b/.test(code), false, `${file}: banned WebSocket`);
    assert.equal(/\blocalStorage\b/.test(code), false, `${file}: banned localStorage`);
    assert.equal(/\bsessionStorage\b/.test(code), false, `${file}: banned sessionStorage`);
  }
});

test('client/scene3d/*.ts stays isolated from client/backend/, client/frontend/, and WebSocket', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'client/scene3d'), ['.ts']);
  assert.ok(files.length >= 5);
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const spec of collectModuleSpecifiers(code)) {
      assert.equal(spec.includes('backend/'), false, `${file}: banned backend/ import ${spec}`);
      assert.equal(spec.includes('frontend/'), false, `${file}: banned frontend/ import ${spec}`);
    }
    assert.equal(/\bWebSocket\b/.test(code), false, `${file}: banned WebSocket`);
  }
});

test('client/main.ts is a thin composition root (<= 100 lines)', () => {
  const lines = readFileSync(resolve(REPO_ROOT, 'client/main.ts'), 'utf8').split(/\r?\n/);
  assert.ok(lines.length <= 100, `client/main.ts expected <= 100 lines, got ${lines.length}`);
});

test('native/windows/src/backend/* has zero D3D11/D2D/DirectWrite/WIC/DXGI or frontend includes', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'native/windows/src/backend'), ['.h', '.hpp', '.cpp']);
  assert.ok(files.length >= 10);
  const bannedGraphicsHeaderRe = /[<"/\\](?:d3d11|d2d1|dwrite|wincodec|dxgi)\.h[">]/i;
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    const includeLines = code.match(/^\s*#\s*include\b.*$/gm) ?? [];
    for (const line of includeLines) {
      assert.equal(bannedGraphicsHeaderRe.test(line), false, `${file}: banned include ${line}`);
      assert.equal(/frontend[\\/]/i.test(line), false, `${file}: banned frontend include ${line}`);
    }
  }
});

test('native/windows/src/frontend/* has zero winhttp.h includes and zero WinHttp calls', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'native/windows/src/frontend'), ['.h', '.hpp', '.cpp']);
  assert.ok(files.length >= 8);
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    assert.equal(/#\s*include\s*[<"]winhttp\.h[>"]/i.test(code), false, `${file}: banned winhttp.h include`);
    assert.equal(/\bWinHttp\w*/.test(code), false, `${file}: banned WinHttp symbol`);
  }
});

test('native/macos Backend/*.swift has zero SceneKit, CoreGraphics, CoreText, QuartzCore, AppKit, or NSView/NSWindow coupling', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'native/macos/Sources/QuadRoyaleMac/Backend'), ['.swift']);
  assert.ok(files.length >= 6);
  const bannedImports = ['SceneKit', 'CoreGraphics', 'CoreText', 'QuartzCore', 'AppKit'];
  const bannedSymbols = ['NSView', 'NSWindow', 'CGFloat', 'NSColor', 'NSImage'];
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const mod of bannedImports) {
      assert.equal(new RegExp(`^\\s*import\\s+${mod}\\b`, 'm').test(code), false, `${file}: banned import ${mod}`);
    }
    for (const sym of bannedSymbols) {
      assert.equal(new RegExp(`\\b${sym}\\b`).test(code), false, `${file}: banned symbol ${sym}`);
    }
  }
});

test('native/macos Frontend/*.swift has zero URLSessionWebSocketTask, URLSession, or UserDefaults usage', () => {
  const files = collectFiles(resolve(REPO_ROOT, 'native/macos/Sources/QuadRoyaleMac/Frontend'), ['.swift']);
  assert.ok(files.length >= 9);
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    assert.equal(/\bURLSessionWebSocketTask\b/.test(code), false, `${file}: banned URLSessionWebSocketTask`);
    assert.equal(/\bURLSession\b/.test(code), false, `${file}: banned URLSession`);
    assert.equal(/\bUserDefaults\b/.test(code), false, `${file}: banned UserDefaults`);
  }
});

test('obsolete monolithic UI files are removed while required entry and generated files remain present', () => {
  const mustBeAbsent = [
    'native/macos/Sources/QuadRoyaleMac/LobbyViews.swift',
    'native/macos/Sources/QuadRoyaleMac/BattleHUDViews.swift',
    'client/ui_pipeline/quadUiCanvas.ts',
    'native/windows/src/app.cpp'
  ];
  for (const rel of mustBeAbsent) {
    assert.equal(existsSync(resolve(REPO_ROOT, rel)), false, `Dead file should be removed: ${rel}`);
  }

  const mustBePresent = [
    'native/macos/Package.swift',
    'native/macos/build_app.sh',
    'native/macos/Sources/QuadRoyaleMac/main.swift',
    'native/macos/Sources/QuadRoyaleMac/QuadUIGen.swift',
    'native/windows/src/quad_ui_gen.hpp'
  ];
  for (const rel of mustBePresent) {
    assert.equal(existsSync(resolve(REPO_ROOT, rel)), true, `Required file missing: ${rel}`);
  }
});
