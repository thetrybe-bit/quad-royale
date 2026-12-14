import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AppConfig, StructuredLogger } from '../config.js';
import type { RoomManager } from '../session/roomManager.js';
import { isOriginAllowed } from './httpRoutes.js';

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

function pruneWindow(timestamps: number[], now: number, windowMs: number): void {
  const cutoff = now - windowMs;
  while (timestamps.length > 0 && timestamps[0] < cutoff) {
    timestamps.shift();
  }
}

export interface WsGatewayDeps {
  server: http.Server;
  config: AppConfig;
  logger: StructuredLogger;
  roomManager: Pick<RoomManager, 'addClient' | 'removeClient' | 'handleMessage'>;
  isShuttingDown: () => boolean;
}

export interface WsGatewayHandle {
  wss: WebSocketServer;
  close(cb: () => void): void;
  terminateAll(): void;
}

export function createWsGateway(deps: WsGatewayDeps): WsGatewayHandle {
  const { server, config, logger, roomManager, isShuttingDown } = deps;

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
      if (isShuttingDown()) {
        cb(false, 503, 'Service Unavailable');
        return;
      }
      if (!isOriginAllowed(info.origin, config.server.allowedOrigins)) {
        logger.warn('ws.origin_rejected', { origin: info.origin });
        cb(false, 403, 'Forbidden Origin');
        return;
      }
      cb(true);
    }
  });

  const ipConnections = new Map<string, number>();
  const ipMessageWindows = new Map<string, number[]>();
  const aliveClients = new WeakMap<WebSocket, boolean>();

  wss.on('error', (err) => {
    logger.error('ws.server_error', { message: err.message });
  });

  wss.on('connection', (ws, req) => {
    const ip = resolveClientIp(req, config.server.trustProxy);
    const ipCount = ipConnections.get(ip) ?? 0;

    if (
      isShuttingDown() ||
      wss.clients.size > config.websocket.maxTotalClients ||
      ipCount >= config.websocket.maxClientsPerIp
    ) {
      logger.warn('ws.connection_rejected', {
        ip,
        ipCount,
        totalClients: wss.clients.size,
        shuttingDown: isShuttingDown()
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
      if (ip !== 'unknown') {
        const now = performance.now();
        let win = ipMessageWindows.get(ip);
        if (!win) {
          win = [];
          ipMessageWindows.set(ip, win);
        }
        pruneWindow(win, now, config.rateLimit.ipMsgWindowMs);
        if (win.length >= config.rateLimit.ipMsgMaxPerWindow) {
          if (win.length === config.rateLimit.ipMsgMaxPerWindow) {
            win.push(now);
            logger.warn('rate_limit.ws_ip', { ip });
            if (ws.readyState === 1) {
              try {
                ws.send(JSON.stringify({ type: 'ERROR', message: '请求过于频繁，请稍候再试' }));
              } catch {
                // ignore
              }
            }
          }
          return;
        }
        win.push(now);
      }

      try {
        roomManager.handleMessage(ws, data.toString());
      } catch (err) {
        logger.error('ws.message_unhandled_error', {
          ip,
          message: err instanceof Error ? err.message : String(err)
        });
      }
    });

    ws.on('error', (err) => {
      logger.warn('ws.client_error', { ip, message: err.message });
      cleanup();
    });

    ws.on('close', () => {
      cleanup();
    });
  });

  // Heartbeat Ping/Pong to evict half-open TCP connections & prune stale IP rate windows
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

    const now = performance.now();
    for (const [ip, win] of ipMessageWindows.entries()) {
      pruneWindow(win, now, config.rateLimit.ipMsgWindowMs);
      if (win.length === 0) ipMessageWindows.delete(ip);
    }
  }, config.websocket.heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  wss.on('close', () => {
    clearInterval(heartbeatTimer);
    ipMessageWindows.clear();
  });

  const terminateAll = (): void => {
    clearInterval(heartbeatTimer);
    for (const ws of wss.clients) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
  };

  const close = (cb: () => void): void => {
    clearInterval(heartbeatTimer);
    wss.close(() => cb());
  };

  return { wss, close, terminateAll };
}
