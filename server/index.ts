import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebSocketServer } from 'ws';
import { ARENA_NAME } from '../shared/constants.js';
import {
  createLogger,
  loadConfig,
  resolveConfigPathFromArgv,
  type AppConfig,
  type StructuredLogger
} from './config.js';
import { ReplayStore } from './session/replayStore.js';
import { RoomManager } from './session/roomManager.js';
import {
  getLanAddresses,
  isOriginAllowed,
  registerHttpRoutes
} from './transport/httpRoutes.js';
import { createWsGateway, resolveClientIp } from './transport/wsGateway.js';

export { isOriginAllowed, resolveClientIp };

export interface GameServerHandle {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  replayStore: ReplayStore;
  config: AppConfig;
  logger: StructuredLogger;
  start(): Promise<{ port: number; host: string; lanUrls: string[] }>;
  shutdown(signal?: string): Promise<void>;
}

export function createGameServer(config: AppConfig, logger?: StructuredLogger): GameServerHandle {
  const log = logger ?? createLogger(config.logging);
  const app = express();
  const server = http.createServer(app);
  const replayStore = new ReplayStore(config.replay);
  const roomManager = new RoomManager({ config, logger: log, replayStore });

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

  refreshLanUrls(config.server.port);

  registerHttpRoutes({
    app,
    server,
    config,
    logger: log,
    roomManager,
    replayStore,
    startedAtMs,
    isShuttingDown: () => shuttingDown,
    getLanUrls: () => cachedLanUrls
  });

  const wsGateway = createWsGateway({
    server,
    config,
    logger: log,
    roomManager,
    isShuttingDown: () => shuttingDown
  });

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (signal = 'manual'): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    log.info('server.shutting_down', { signal });

    shutdownPromise = new Promise<void>((resolve) => {
      roomManager.notifyShutdownAndDispose();

      const forceTimer = setTimeout(() => {
        wsGateway.terminateAll();
        resolve();
      }, config.server.shutdownGraceMs);
      forceTimer.unref?.();

      wsGateway.close(() => {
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

  return {
    app,
    server,
    wss: wsGateway.wss,
    roomManager,
    replayStore,
    config,
    logger: log,
    start,
    shutdown
  };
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
