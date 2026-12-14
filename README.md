# Quad Royale

Real-time 3D micro-voxel campus arena strategy game built with **Three.js**, **TypeScript**, an authoritative **20Hz Node.js + WebSocket** server, and **zero-dependency native 3D clients** for Windows (C++20 / D3D11) and macOS (Swift 5.9 / Metal SceneKit).

## Architecture Highlights

- **Authoritative 20Hz Simulation (`server/gameEngine.ts`, `server/roomManager.ts`)**
  - Fixed-timestep 20Hz (`TICK_DT = 0.05s`) accumulator scheduler with catch-up protection, bridge-constrained ground pathing across the center river (`18 × 32` arena grid), dormant King Tower activation rules, and lane Princess-before-King targeting priority.
  - True server-side trap stealth filtering — hidden traps are never leaked to the opponent's snapshot until revealed or swept.
  - Delta-sync protocol (`STATE_DELTA` + periodic keyframes), multi-difficulty Bot AI (`easy` / `normal` / `hard`), LAN 1v1 matchmaking, private 4-digit room codes, and deterministic match replay recording (`GET /api/replays`, `GET /api/replays/:id`).
- **3D Micro-Voxel Campus & Articulated `.glb` Rigs (`client/scene3d/`)**
  - Instanced voxel campus environment (`campusMap.ts`, `voxelBatch.ts`) with twin arched bridges, terrain elevation conforming (`0.21~0.38` bridge curve), track-and-field turf, and dynamic water animation.
  - Losslessly welded & merged `.glb` assets (`public/models/`, `modelLoader.ts`) supporting 21 named joint pivots (`Body`, `Turret`, `Barrel`, `Head`, `Jaw`, `Arm_L/R`, `Leg_L/R`, `Leg_FL/FR/BL/BR`, `Tail`, `Rotor_FL/FR/BL/BR`, `Spikes`, `Ring_A/B`), shared per-team materials, instanced particle/ring batching, and continuous turret aiming.
- **Web HUD, Graphics Settings, Offline Font & 3D Replay (`client/main.ts`, `index.html`)**
  - Zero-DOM-thrash 4-card hand slot rendering with elixir charge curtains, drag-and-drop / click-to-deploy 3D preview, desktop shortcuts (`1–4`, `Esc`, `M`), and a bundled local SIL OFL `ZCOOL KuaiLe` font (`public/fonts/zcool-kuaile.woff2`) with zero external network dependencies.
  - **Player-Controlled Graphics Settings**: `ultra` / `high` (default, 100% lossless) / `medium` / `low` / `custom` presets controlling shadow map quality (`2048²` / `1024²` / `off`), DPR cap (`2×` / `1.5×` / `1×`), antialiasing, glass blur (`backdrop-filter`), and particle density.
  - **Match Log & 3D Replay**: Browse recent matches from the lobby and replay any recorded match in full interactive 3D with play/pause, `1×/2×/4×` playback speed, and blue/red camera perspective toggle.

## Quick Start

```bash
npm install
npm run dev
```

Then open `http://localhost:3000` (or the LAN IP printed in the terminal to play 1v1 on the same Wi-Fi network).

## Unified Configuration (`config.json`)

The authoritative server reads [`config.json`](./config.json) from the repository root (or a custom file via `--config <path>`):

- `server`: listen `host`/`port`, `trustProxy`, `hideLanUrls`, `allowedOrigins`, static asset cache lifetimes, graceful shutdown timeout.
- `websocket` & `rateLimit`: payload cap (`64 KB`), total & per-IP connection limits, 30s heartbeat, backpressure thresholds, optional compression, and sliding-window message/room-join rate limits.
- `rooms` & `protocol`: max rooms, 20Hz scheduler interval & catch-up cap, reconnect grace period (`45s`), delta-sync (`deltaSync`, `keyframeIntervalTicks`, `omitStaticFields`, `oneShotVfx`).
- `bot`, `replay`, `logging`: default Bot difficulty, in-memory/on-disk replay storage & `/api/replays` toggle, and structured JSON log level.

## Development, Model Studio & Verification

```bash
npm run typecheck     # TypeScript strict check
npm test              # Server engine, security & replay unit tests (node:test via tsx)
npm run build         # Production Vite client (with three-vendor split) + esbuild server bundle
npm run dev:client    # Vite HMR dev server (proxies /ws and /api to localhost:3000)
npm run dev:watch     # Auto-reloading Node server (tsx watch)
npm run studio        # Local 3D Model Studio (http://127.0.0.1:5180/tools/model-studio/preview.html & card_studio.html)
npm run models:build  # Rebuild and losslessly optimize all 14 .glb models in public/models/
```

## Zero-Dependency Native 3D Clients

Both desktop clients connect directly to the same authoritative Node.js WebSocket server (`127.0.0.1:3000` by default) and load the shared `public/models/*.glb`, `public/art/`, and `public/audio/` assets with **zero third-party libraries** (no Electron, no WebView).

### Windows (C++20 + Direct3D 11 + Direct2D/DirectWrite + WinHTTP)

Requires Visual Studio 2022/2026 with the Desktop C++ workload (see [`native/windows/README.md`](./native/windows/README.md)):

```powershell
# Build Release binary into native/windows/build/QuadRoyale.exe and run smoke self-test
powershell -ExecutionPolicy Bypass -File native/windows/build.ps1 -Config Release -SmokeTest

# Run (auto-detects public/ assets; optionally pass --server host:port or --assets <dir>)
.\native\windows\build\QuadRoyale.exe --server 127.0.0.1:3000
```

### macOS (Swift 5.9 + AppKit + SceneKit/Metal + AVFoundation)

Requires macOS 13+ and Xcode 15+ / Swift 5.9+ (see [`native/macos/README.md`](./native/macos/README.md)):

```bash
cd native/macos
swift run QuadRoyaleMac --server 127.0.0.1:3000

# Or build a self-contained QuadRoyale.app bundle
chmod +x build_app.sh && ./build_app.sh && open QuadRoyale.app
```

## Contributing (Card Design & 3D Modeling)

Co-developers contributing new 3D `.glb` models, card illustrations, or new card concepts should read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a Pull Request. Core gameplay engine files are locked by CI guardrails (`.github/workflows/pr-guard.yml`, `.github/workflows/native-clients.yml`) and require maintainer approval.
