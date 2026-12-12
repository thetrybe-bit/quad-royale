import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { ARENA_NAME } from '../shared/constants.js';
import {
  createLogger,
  loadConfig,
  resolveConfigPathFromArgv,
  type AppConfig,
  type StructuredLogger
} from './config.js';
import { RoomManager } from './roomManager.js';

function getLanAddresses(): string[] {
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

function resolveClientDistDir(): string | null {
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

function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

export function resolveClientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim().length > 0) {
      return normalizeIp(cfIp);
    }
    const xff = req.headers['x-forwarded-for'];
    const xffStr = Array.isArray(xff) ? xff[0] : xff;
    if (typeof xffStr === 'string' && xffStr.trim().length > 0) {
      const firstHop = xffStr.split(',')[0]?.trim();
      if (firstHop) return normalizeIp(firstHop);
    }
  }
  return normalizeIp(req.socket.remoteAddress ?? 'unknown');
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

export interface GameServerHandle {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  config: AppConfig;
  logger: StructuredLogger;
  start(): Promise<{ port: number; host: string; lanUrls: string[] }>;
  shutdown(signal?: string): Promise<void>;
}

export function createGameServer(config: AppConfig, logger?: StructuredLogger): GameServerHandle {
  const log = logger ?? createLogger(config.logging);
  const app = express();
  const server = http.createServer(app);
  const roomManager = new RoomManager({ config, logger: log });

  const startedAtMs = Date.now();
  let shuttingDown = false;
  let cachedLanUrls: string[] = [];

  const refreshLanUrls = (boundPort: number): string[] => {
    if (config.server.hideLanUrls) {
      cachedLanUrls = [];
    } else {
      cachedLanUrls = getLanAddresses().map((ip) => `http://${ip}:${boundPort}`);
    }
    return cachedLanUrls;
  };

  // Pre-populate cached LAN URLs at construction for configured port
  refreshLanUrls(config.server.port);

  app.get('/healthz', (_req, res) => {
    const metrics = roomManager.getMetrics();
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
      lanUrls: cachedLanUrls,
      activeRooms: stats.activeRooms,
      onlinePlayers: stats.onlinePlayers,
      botDefaultDifficulty: config.bot.defaultDifficulty,
      protocol: {
        deltaSync: config.protocol.deltaSync,
        keyframeIntervalTicks: config.protocol.keyframeIntervalTicks,
        omitStaticFields: config.protocol.omitStaticFields,
        oneShotVfx: config.protocol.oneShotVfx
      }
    });
  });

  if (config.replay.enabled && config.replay.exposeApi) {
    app.get('/api/replays', (_req, res) => {
      res.json({ replays: roomManager.replayStore.list() });
    });

    app.get('/api/replays/:id', (req, res) => {
      const replay = roomManager.replayStore.get(req.params.id);
      if (!replay) {
        res.status(404).json({ error: 'replay_not_found' });
        return;
      }
      res.json(replay);
    });
  }

  const publicAudioDir = path.resolve(process.cwd(), 'public/audio');
  if (fs.existsSync(publicAudioDir)) {
    app.use('/audio', express.static(publicAudioDir, { etag: false, maxAge: 0 }));
  }

  const distDir = resolveClientDistDir();
  if (distDir) {
    const distAudioDir = path.join(distDir, 'audio');
    if (fs.existsSync(distAudioDir)) {
      app.use('/audio', express.static(distAudioDir, { maxAge: config.server.staticCacheMaxAgeSec * 1000 }));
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

  const compCfg = config.websocket.compression;
  const perMessageDeflate = compCfg.enabled
    ? {
        threshold: compCfg.thresholdBytes,
        zlibDeflateOptions: { level: compCfg.level },
        serverNoContextTakeover: true,
        clientNoContextTakeover: true
      }
    : false;

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: config.websocket.maxPayloadBytes,
    perMessageDeflate,
    verifyClient: (info, cb) => {
      if (shuttingDown) {
        cb(false, 503, 'Service Unavailable');
        return;
      }
      if (!isOriginAllowed(info.origin, config.server.allowedOrigins)) {
        log.warn('ws.origin_rejected', { origin: info.origin });
        cb(false, 403, 'Forbidden Origin');
        return;
      }
      cb(true);
    }
  });

  const ipConnections = new Map<string, number>();
  const aliveClients = new WeakMap<WebSocket, boolean>();

  wss.on('error', (err) => {
    log.error('ws.server_error', { message: err.message });
  });

  wss.on('connection', (ws, req) => {
    const ip = resolveClientIp(req, config.server.trustProxy);
    const ipCount = ipConnections.get(ip) ?? 0;

    if (
      shuttingDown ||
      wss.clients.size > config.websocket.maxTotalClients ||
      ipCount >= config.websocket.maxClientsPerIp
    ) {
      log.warn('ws.connection_rejected', {
        ip,
        ipCount,
        totalClients: wss.clients.size,
        shuttingDown
      });
      try {
        ws.close(1013, 'server_busy');
      } catch {
        ws.terminate();
      }
      return;
    }

    ipConnections.set(ip, ipCount + 1);
    aliveClients.set(ws, true);
    roomManager.addClient(ws, ip);

    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      roomManager.removeClient(ws);
      const cur = ipConnections.get(ip) ?? 1;
      if (cur <= 1) {
        ipConnections.delete(ip);
      } else {
        ipConnections.set(ip, cur - 1);
      }
    };

    ws.on('pong', () => {
      aliveClients.set(ws, true);
    });

    ws.on('message', (data) => {
      try {
        roomManager.handleMessage(ws, data.toString());
      } catch (err) {
        log.error('ws.message_unhandled_error', {
          ip,
          message: err instanceof Error ? err.message : String(err)
        });
      }
    });

    ws.on('error', (err) => {
      log.warn('ws.client_error', { ip, message: err.message });
      cleanup();
    });

    ws.on('close', () => {
      cleanup();
    });
  });

  // Heartbeat Ping/Pong to evict half-open TCP connections
  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (aliveClients.get(ws) === false) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      aliveClients.set(ws, false);
      try {
        ws.ping();
      } catch {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
    }
  }, config.websocket.heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  wss.on('close', () => {
    clearInterval(heartbeatTimer);
  });

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (signal = 'manual'): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    log.info('server.shutting_down', { signal });

    shutdownPromise = new Promise<void>((resolve) => {
      clearInterval(heartbeatTimer);
      roomManager.notifyShutdownAndDispose();

      const forceTimer = setTimeout(() => {
        for (const ws of wss.clients) {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
        }
        resolve();
      }, config.server.shutdownGraceMs);
      forceTimer.unref?.();

      wss.close(() => {
        server.close(() => {
          clearTimeout(forceTimer);
          log.info('server.stopped', { signal });
          resolve();
        });
      });
    });

    return shutdownPromise;
  };

  const start = (): Promise<{ port: number; host: string; lanUrls: string[] }> =>
    new Promise((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        server.off('error', onError);
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : config.server.port;
        const lanUrls = refreshLanUrls(actualPort);
        resolve({ port: actualPort, host: config.server.host, lanUrls });
      };
      server.once('error', onError);
      server.once('listening', onListen);
      server.listen(config.server.port, config.server.host);
    });

  return { app, server, wss, roomManager, config, logger: log, start, shutdown };
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const explicitConfigPath = resolveConfigPathFromArgv(process.argv.slice(2));
  const { config, configPath } = loadConfig(explicitConfigPath);
  const logger = createLogger(config.logging);
  const handle = createGameServer(config, logger);

  process.on('unhandledRejection', (reason) => {
    logger.error('process.unhandled_rejection', {
      reason: reason instanceof Error ? reason.message : String(reason)
    });
  });

  process.on('uncaughtException', (err) => {
    logger.error('process.uncaught_exception', {
      message: err.message,
      stack: err.stack
    });
  });

  const handleSignal = (sig: NodeJS.Signals) => {
    void handle.shutdown(sig).finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));

  void handle
    .start()
    .then(({ port, host, lanUrls }) => {
      logger.info('server.started', {
        host,
        port,
        configPath: configPath ?? 'defaults',
        deltaSync: config.protocol.deltaSync,
        omitStaticFields: config.protocol.omitStaticFields,
        oneShotVfx: config.protocol.oneShotVfx,
        compression: config.websocket.compression.enabled
      });
      console.log(`\n🏫 ${ARENA_NAME} 服务端已启动！`);
      console.log(`   本机访问: http://localhost:${port}`);
      if (lanUrls.length > 0) {
        for (const url of lanUrls) {
          console.log(`   局域网联机: ${url}`);
        }
      } else if (config.server.hideLanUrls) {
        console.log('   局域网地址已按 config.json (hideLanUrls=true) 隐藏');
      } else {
        console.log('   未检测到局域网 IPv4 地址（仅限本机访问）');
      }
      console.log('');
    })
    .catch((err) => {
      logger.error('server.start_failed', {
        message: err instanceof Error ? err.message : String(err)
      });
      process.exit(1);
    });
}
