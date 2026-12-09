import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ARENA_NAME } from '../shared/constants.js';
import { RoomManager } from './roomManager.js';

const PORT = Number(process.env.PORT ?? 3000);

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
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .send('<h3>前端尚未构建，请运行 npm run build 或 npm run dev</h3>');
  });
}

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  roomManager.addClient(ws);
  ws.on('message', (data) => {
    roomManager.handleMessage(ws, data.toString());
  });
  ws.on('close', () => {
    roomManager.removeClient(ws);
  });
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
