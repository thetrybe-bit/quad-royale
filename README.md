# Quad Royale

Real-time 3D micro-voxel campus arena strategy game built with **Three.js**, **TypeScript**, and an authoritative **20Hz Node.js + WebSocket** server.

## Architecture Highlights

- **Authoritative 20Hz Simulation (`server/gameEngine.ts`)**
  - Fixed-timestep 20Hz (`TICK_DT = 0.05s`) server authority for unit movement, targeting, combat, traps, and projectiles.
  - Bridge-constrained ground pathing across the center river (`18 × 32` arena grid), dormant King Tower activation rules, and lane Princess-before-King targeting priority.
  - True server-side trap stealth filtering — hidden traps are never leaked to the opponent's snapshot until revealed or swept.
  - Supports local Bot sandbox mode (with optional local Infinite Elixir toggle) as well as LAN 1v1 matchmaking and private room codes (`server/roomManager.ts`).
- **3D Micro-Voxel Campus & Articulated `.glb` Rigs (`client/scene3d/`)**
  - Instanced voxel campus environment (`campusMap.ts`, `voxelBatch.ts`) with twin arched bridges, track-and-field turf, and dynamic water animation.
  - Preloaded custom `.glb` assets (`public/models/`, `modelLoader.ts`) supporting 21 named joint pivots (`Body`, `Turret`, `Barrel`, `Head`, `Jaw`, `Arm_L/R`, `Leg_L/R`, `Leg_FL/FR/BL/BR`, `Tail`, `Rotor_FL/FR/BL/BR`, `Spikes`, `Ring_A/B`), continuous turret aiming, recoil, and team color remapping.
- **2D Overlay HUD & Tactile Card Deck UI (`client/main.ts`, `index.html`)**
  - Zero-DOM-thrash 4-card hand slot rendering, drag-and-drop 3D deployment preview, and interactive 3D Sandbox Orbit preview mode.

## Quick Start

```bash
npm install
npm run dev
```

Then open `http://localhost:3000` (or the LAN IP printed in the terminal to play 1v1 on the same Wi-Fi network).

## Development & Verification

```bash
npm run typecheck   # TypeScript strict check
npm test            # Server engine unit tests (node:test via tsx)
npm run build       # Production Vite client + esbuild server bundle
```

## Contributing (Card Design & 3D Modeling)

Co-developers contributing new 3D `.glb` models, card illustrations, or new card concepts should read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a Pull Request. Core gameplay engine files are locked by CI guardrails and require maintainer approval.
