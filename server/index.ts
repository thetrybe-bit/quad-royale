import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { ARENA_NAME } from '../shared/constants.js';
import { RoomManager } from './roomManager.js';

const PORT = Number(process.env.PORT ?? 3000);
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_TOTAL_WS_CLIENTS = 200;
const MAX_WS_CLIENTS_PER_IP = 16;
const WS_HEARTBEAT_INTERVAL_MS = 30_000;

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

const app = express();
const server = http.createServer(app);
const roomManager = new RoomManager();

app.get('/api/info', (_req, res) => {
  const ips = getLanAddresses();
  const lanUrls = ips.map((ip) => `http://${ip}:${PORT}`);
  const stats = roomManager.getStats();
  res.json({
    port: PORT,
    arenaName: ARENA_NAME,
    lanUrls,
    activeRooms: stats.activeRooms,
    onlinePlayers: stats.onlinePlayers
  });
});

const publicAudioDir = path.resolve(process.cwd(), 'public/audio');
if (fs.existsSync(publicAudioDir)) {
  app.use('/audio', express.static(publicAudioDir, { etag: false, maxAge: 0 }));
}

const distDir = resolveClientDistDir();
if (distDir) {
  const distAudioDir = path.join(distDir, 'audio');
  if (fs.existsSync(distAudioDir)) {
    app.use('/audio', express.static(distAudioDir));
  }
}

app.use('/audio', (_req, res) => {
  res.status(404).end();
});

if (distDir) {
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

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: MAX_WS_PAYLOAD_BYTES
});

const ipConnections = new Map<string, number>();
const aliveClients = new WeakMap<WebSocket, boolean>();

wss.on('error', (err) => {
  console.error('[ws-server] error:', err);
});

wss.on('connection', (ws, req) => {
  const ip = req.socket.remoteAddress ?? 'unknown';
  const ipCount = ipConnections.get(ip) ?? 0;

  if (wss.clients.size > MAX_TOTAL_WS_CLIENTS || ipCount >= MAX_WS_CLIENTS_PER_IP) {
    try {
      ws.close(1013, 'server_busy');
    } catch {
      ws.terminate();
    }
    return;
  }

  ipConnections.set(ip, ipCount + 1);
  aliveClients.set(ws, true);
  roomManager.addClient(ws);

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
      console.error('[ws] unhandled message error:', err);
    }
  });

  ws.on('error', (err) => {
    console.warn('[ws] client socket error:', err.message);
    cleanup();
  });

  ws.on('close', () => {
    cleanup();
  });
});

// 30s Ping/Pong heartbeat to evict half-open TCP connections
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
}, WS_HEARTBEAT_INTERVAL_MS);
heartbeatTimer.unref?.();

wss.on('close', () => {
  clearInterval(heartbeatTimer);
});

server.listen(PORT, '0.0.0.0', () => {
  const lanUrls = getLanAddresses().map((ip) => `http://${ip}:${PORT}`);
  console.log(`\n🏫 ${ARENA_NAME} 服务端已启动！`);
  console.log(`   本机访问: http://localhost:${PORT}`);
  if (lanUrls.length > 0) {
    for (const url of lanUrls) {
      console.log(`   局域网联机: ${url}`);
    }
  } else {
    console.log('   未检测到局域网 IPv4 地址（仅限本机访问）');
  }
  console.log('');
});
