import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const ART_DIR = path.join(ROOT_DIR, 'public', 'art');

const ALLOWED_TARGETS = new Set([
  'cards/wild_dog.png',
  'cards/disco_zombie.png',
  'cards/hidden_spikes.png',
  'cards/roller_charger.png',
  'cards/club_drone.png',
  'cards/pe_juggernaut.png',
  'cards/archery_senior.png',
  'cards/emp_pulse.png',
  'cards/campus_tesla.png',
  'sprites/weak_wild_dog.png',
  'sprites/tower_princess_blue.png',
  'sprites/tower_king_blue.png',
  'arena-campus.png'
]);

const MAX_BODY_BYTES = 15 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function studioSavePlugin() {
  return {
    name: 'campus-royale-studio-save',
    configureServer(server) {
      server.middlewares.use('/__studio/save', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const body = await readJsonBody(req);
          const target = typeof body?.target === 'string' ? body.target : '';
          if (!ALLOWED_TARGETS.has(target)) {
            sendJson(res, 403, { ok: false, error: `Target not allowlisted: ${target}` });
            return;
          }
          const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
          const prefix = 'data:image/png;base64,';
          if (!dataUrl.startsWith(prefix)) {
            sendJson(res, 400, { ok: false, error: 'Expected base64 PNG dataUrl' });
            return;
          }
          const buf = Buffer.from(dataUrl.slice(prefix.length), 'base64');
          if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
            sendJson(res, 400, { ok: false, error: 'Invalid PNG signature' });
            return;
          }
          const outPath = path.resolve(ART_DIR, target);
          if (!outPath.startsWith(ART_DIR + path.sep)) {
            sendJson(res, 403, { ok: false, error: 'Path traversal blocked' });
            return;
          }
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, buf);
          sendJson(res, 200, { ok: true, target, bytes: buf.length });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message || 'Save failed' });
        }
      });
    }
  };
}

async function main() {
  const server = await createServer({
    root: ROOT_DIR,
    plugins: [studioSavePlugin()],
    server: {
      host: '127.0.0.1',
      port: 5180,
      strictPort: true
    }
  });
  await server.listen();
  console.log('Studio Server ready on http://127.0.0.1:5180/');
  console.log('Model Preview: http://127.0.0.1:5180/tools/model-studio/preview.html');
  console.log('Photo Booth: http://127.0.0.1:5180/tools/model-studio/card_studio.html');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
