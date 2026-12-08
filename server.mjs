// Local test server: serves /public and runs the same room logic with an in-memory store.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { handle } from '../lib/rooms.mjs';

const mem = new Map(); let n = 0;
const store = {
  async getWithMetadata(k) { const v = mem.get(k); return v ? { data: JSON.parse(v.s), etag: v.e } : null; },
  async setJSON(k, d, o = {}) {
    const v = mem.get(k);
    if (o.onlyIfNew && v) return { modified: false };
    if (o.onlyIfMatch && (!v || v.e !== o.onlyIfMatch)) return { modified: false };
    const e = 'e' + (++n); mem.set(k, { s: JSON.stringify(d), e }); return { modified: true, etag: e };
  },
};
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml' };
const root = new URL('../public/', import.meta.url).pathname;
http.createServer(async (req, res) => {
  if (req.url.startsWith('/api')) {
    const body = await new Promise(r => { let s = ''; req.on('data', c => s += c); req.on('end', () => r(s)); });
    const out = await handle(new Request('http://x/api', { method: req.method, body: req.method === 'POST' ? body : undefined }), store);
    res.writeHead(out.status, Object.fromEntries(out.headers)); return res.end(await out.text());
  }
  const p = normalize(join(root, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]));
  if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
  try { const f = await readFile(p); res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(f); }
  catch { res.writeHead(404); res.end('not found'); }
}).listen(process.env.PORT || 8888, () => console.log('Sunduk: http://localhost:' + (process.env.PORT || 8888)));
