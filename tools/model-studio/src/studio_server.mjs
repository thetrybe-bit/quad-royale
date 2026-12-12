import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const ART_DIR = path.join(ROOT_DIR, 'public', 'art');

const STUDIO_HOST = '127.0.0.1';
const STUDIO_PORT = 5180;

const ALLOWED_HOSTS = new Set([
  `127.0.0.1:${STUDIO_PORT}`,
  `localhost:${STUDIO_PORT}`
]);

const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${STUDIO_PORT}`,
  `http://localhost:${STUDIO_PORT}`
]);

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
  'cards/buyi_kennel.png',
  'sprites/weak_wild_dog.png',
  'sprites/buyi_wild_dog.png',
  'sprites/tower_princess_blue.png',
  'sprites/tower_king_blue.png',
  'arena-campus.png'
]);

const MAX_BODY_BYTES = 15 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.pause();
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        fail(new HttpError(413, `Payload exceeds ${MAX_BODY_BYTES} bytes limit`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Malformed JSON body'));
      }
    });
    req.on('error', (err) => fail(err));
  });
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function studioSavePlugin() {
  return {
    name: 'quad-royale-studio-save',
    configureServer(server) {
      server.middlewares.use('/__studio/save', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const host = String(req.headers.host || '').toLowerCase();
          if (!ALLOWED_HOSTS.has(host)) {
            sendJson(res, 403, { ok: false, error: 'Host not allowed' });
            return;
          }
          const origin = req.headers.origin;
          if (origin !== undefined && !ALLOWED_ORIGINS.has(String(origin).toLowerCase())) {
            sendJson(res, 403, { ok: false, error: 'Cross-origin request blocked' });
            return;
          }
          const fetchSite = req.headers['sec-fetch-site'];
          if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
            sendJson(res, 403, { ok: false, error: 'Cross-site request blocked' });
            return;
          }
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          if (!contentType.startsWith('application/json')) {
            sendJson(res, 415, { ok: false, error: 'Expected Content-Type: application/json' });
            return;
          }
          const contentLength = Number(req.headers['content-length']);
          if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
            sendJson(res, 413, { ok: false, error: `Payload exceeds ${MAX_BODY_BYTES} bytes limit` });
            return;
          }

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
          const status = err instanceof HttpError ? err.status : 500;
          if (status === 413) {
            res.setHeader('Connection', 'close');
          }
          sendJson(res, status, { ok: false, error: err?.message || 'Save failed' });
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
      host: STUDIO_HOST,
      port: STUDIO_PORT,
      strictPort: true
    }
  });
  await server.listen();
  console.log(`Studio Server ready on http://${STUDIO_HOST}:${STUDIO_PORT}/`);
  console.log(`Model Preview: http://${STUDIO_HOST}:${STUDIO_PORT}/tools/model-studio/preview.html`);
  console.log(`Photo Booth: http://${STUDIO_HOST}:${STUDIO_PORT}/tools/model-studio/card_studio.html`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
