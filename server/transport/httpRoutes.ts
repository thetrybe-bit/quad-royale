import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARENA_NAME } from '../../shared/constants.js';
import type { AppConfig, StructuredLogger } from '../config.js';
import type { ReplayStore } from '../session/replayStore.js';
import type { RoomManager } from '../session/roomManager.js';

export function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

export function resolveClientDistDir(): string | null {
  const cwdDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(path.join(cwdDist, 'index.html'))) {
    return cwdDist;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const relDist = path.resolve(here, '../client');
  if (fs.existsSync(path.join(relDist, 'index.html'))) {
    return relDist;
  }
  const relRootDist = path.resolve(here, '../../dist/client');
  if (fs.existsSync(path.join(relRootDist, 'index.html'))) {
    return relRootDist;
  }
  return null;
}

const AUDIO_FILE_EXT_RE = /\.(mp3|wav|ogg|webm|m4a)$/i;

function scanAudioDirUrls(dir: string, out: Set<string>, relPrefix = ''): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const nextRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      scanAudioDirUrls(full, out, nextRel);
    } else if (entry.isFile() && AUDIO_FILE_EXT_RE.test(entry.name)) {
      out.add(`/audio/${nextRel}`);
    }
  }
}

export function isOriginAllowed(
  originHeader: string | undefined,
  allowedOrigins: readonly string[]
): boolean {
  if (allowedOrigins.length === 0) return true;
  // Native Win C++ / macOS Swift clients do not send a browser Origin header
  if (!originHeader || originHeader.trim().length === 0) return true;
  const normalized = originHeader.trim().toLowerCase();
  return allowedOrigins.some((entry) => entry.trim().toLowerCase() === normalized);
}

export function createOriginCorsMiddleware(
  allowedOrigins: readonly string[],
  logger: StructuredLogger
): express.RequestHandler {
  return (req, res, next) => {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (!originHeader) {
      next();
      return;
    }
    if (!isOriginAllowed(originHeader, allowedOrigins)) {
      logger.warn('http.origin_rejected', { origin: originHeader, path: req.path });
      res.status(403).json({ error: 'forbidden_origin' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

export interface HttpRoutesDeps {
  app: express.Express;
  server: http.Server;
  config: AppConfig;
  logger: StructuredLogger;
  roomManager: Pick<RoomManager, 'getMetrics' | 'getStats'>;
  replayStore: Pick<ReplayStore, 'list' | 'get'>;
  startedAtMs: number;
  isShuttingDown: () => boolean;
  getLanUrls: () => string[];
}

export function registerHttpRoutes(deps: HttpRoutesDeps): void {
  const {
    app,
    server,
    config,
    logger,
    roomManager,
    replayStore,
    startedAtMs,
    isShuttingDown,
    getLanUrls
  } = deps;

  const corsMiddleware = createOriginCorsMiddleware(config.server.allowedOrigins, logger);
  app.use(['/healthz', '/api'], corsMiddleware);

  const publicAudioDir = path.resolve(process.cwd(), 'public/audio');
  const distDir = resolveClientDistDir();
  const audioUrlSet = new Set<string>();
  scanAudioDirUrls(publicAudioDir, audioUrlSet);
  if (distDir) {
    scanAudioDirUrls(path.join(distDir, 'audio'), audioUrlSet);
  }
  const availableAudioFiles = Array.from(audioUrlSet).sort();

  app.get('/healthz', (_req, res) => {
    const metrics = roomManager.getMetrics();
    const shuttingDown = isShuttingDown();
    const status = shuttingDown ? 503 : 200;
    res.status(status).json({
      ok: !shuttingDown,
      shuttingDown,
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
      ...metrics
    });
  });

  app.get('/api/info', (_req, res) => {
    const stats = roomManager.getStats();
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : config.server.port;
    res.json({
      port: actualPort,
      arenaName: ARENA_NAME,
      lanUrls: getLanUrls(),
      activeRooms: stats.activeRooms,
      onlinePlayers: stats.onlinePlayers,
      botDefaultDifficulty: config.bot.defaultDifficulty,
      protocol: {
        deltaSync: config.protocol.deltaSync,
        keyframeIntervalTicks: config.protocol.keyframeIntervalTicks,
        omitStaticFields: config.protocol.omitStaticFields,
        oneShotVfx: config.protocol.oneShotVfx
      },
      audioFiles: availableAudioFiles
    });
  });

  if (config.replay.enabled && config.replay.exposeApi) {
    app.get('/api/replays', (_req, res) => {
      res.json({ replays: replayStore.list() });
    });

    app.get('/api/replays/:id', (req, res) => {
      const replay = replayStore.get(req.params.id);
      if (!replay) {
        res.status(404).json({ error: 'replay_not_found' });
        return;
      }
      res.json(replay);
    });
  }

  if (fs.existsSync(publicAudioDir)) {
    app.use('/audio', express.static(publicAudioDir, { etag: false, maxAge: 0 }));
  }

  if (distDir) {
    const distAudioDir = path.join(distDir, 'audio');
    if (fs.existsSync(distAudioDir)) {
      app.use(
        '/audio',
        express.static(distAudioDir, { maxAge: config.server.staticCacheMaxAgeSec * 1000 })
      );
    }
  }

  app.use('/audio', (_req, res) => {
    res.status(404).end();
  });

  if (distDir) {
    const assetsDir = path.join(distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, {
          maxAge: config.server.immutableAssetsMaxAgeSec * 1000,
          immutable: true
        })
      );
    }

    const modelsDir = path.join(distDir, 'models');
    if (fs.existsSync(modelsDir)) {
      app.use(
        '/models',
        express.static(modelsDir, { maxAge: config.server.staticCacheMaxAgeSec * 1000 })
      );
    }

    const artDir = path.join(distDir, 'art');
    if (fs.existsSync(artDir)) {
      app.use(
        '/art',
        express.static(artDir, { maxAge: config.server.staticCacheMaxAgeSec * 1000 })
      );
    }

    app.use(express.static(distDir));
    // Missing static assets or unknown API endpoints must return genuine 404, never SPA 200 HTML
    app.use(['/models', '/art', '/assets', '/api'], (_req, res) => {
      res.status(404).end();
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.use(['/models', '/art', '/assets', '/api'], (_req, res) => {
      res.status(404).end();
    });
    app.get('/', (_req, res) => {
      res
        .status(200)
        .send('<h3>前端尚未构建，请运行 npm run build 或 npm run dev</h3>');
    });
  }
}
