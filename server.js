'use strict';
// Tornado town helper server. It serves the page and passes messages between the players of a room.
// The messages are encrypted in the players' browsers. The server sees only a room number made from
// the invite code, never the code itself, so it cannot read them. Nothing is saved.
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8, MAX_ROOMS = 50, MAX_SOCKETS = 300;
const KEEP = 1000 * (process.env.KEEP_SECONDS || 60);      // how long a lost player's place is kept
const RATE = 60, BURST = 180, MAX_MESSAGE = 16384;         // messages per second, short bursts, bytes

const page = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const small = zlib.gzipSync(page, { level: 9 }), tag = '"' + crypto.createHash('sha256').update(page).digest('hex').slice(0, 20) + '"';

const server = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (q.method !== 'GET' && q.method !== 'HEAD') { r.writeHead(405); return r.end(); }
  if (u === '/health') { r.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*', 'cache-control': 'no-store' }); return r.end('ok'); }
  if (u !== '/' && u !== '/index.html') { r.writeHead(404, { 'content-type': 'text/plain' }); return r.end('Not found'); }
  const h = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag: tag, vary: 'accept-encoding', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' };
  if (q.headers['if-none-match'] === tag) { r.writeHead(304, h); return r.end(); }
  const gz = /\bgzip\b/.test(q.headers['accept-encoding'] || ''), body = gz ? small : page;
  if (gz) h['content-encoding'] = 'gzip';
  h['content-length'] = body.length;
  r.writeHead(200, h);
  r.end(q.method === 'HEAD' ? undefined : body);
});

const rooms = new Map();                                   // room number -> { host, m: Map(id -> { tok, ws, timer }) }
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE, perMessageDeflate: false });
const text = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const all = (R, o, but) => { for (const [id, p] of R.m) if (id !== but) text(p.ws, o); };

function end(name, R) {
  if (rooms.get(name) !== R) return;
  rooms.delete(name);
  for (const p of R.m.values()) { clearTimeout(p.timer); if (p.ws) { text(p.ws, { end: 1 }); p.ws.close(1000); } }
}
function remove(name, R, id) {
  const p = R.m.get(id);
  if (!p) return;
  clearTimeout(p.timer);
  if (id === R.host) return end(name, R);
  R.m.delete(id);
  all(R, { out: id });
}
function join(ws, d) {
  const name = d.room, tok = d.tok;
  if (typeof name !== 'string' || !/^[0-9a-f]{32}$/.test(name) || typeof tok !== 'string' || !/^[0-9a-f]{32}$/.test(tok)) return ws.close(1008);
  const no = e => { text(ws, { err: e }); ws.close(1000); };
  let R = rooms.get(name), id = 0;
  if (!R) {
    if (!d.make) return no('none');
    if (rooms.size >= MAX_ROOMS) return no('busy');
    R = { host: 1, m: new Map() };
    rooms.set(name, R);
    id = 1;
  } else {
    for (const [i, p] of R.m) if (p.tok === tok) id = i;   // someone coming back gets the same place
    if (!id) {
      if (d.make) return no('taken');
      for (id = 2; R.m.has(id);) id++;
      if (id > MAX_PLAYERS) return no('full');
    }
  }
  const old = R.m.get(id);
  if (old) { clearTimeout(old.timer); if (old.ws) { old.ws.me = null; old.ws.terminate(); } }
  R.m.set(id, { tok, ws, timer: null });
  ws.me = { name, R, id };
  text(ws, { you: id, host: R.host, ids: [...R.m].filter(([i, p]) => i !== id && p.ws).map(([i]) => i) });
  all(R, { in: id }, id);
}

wss.on('connection', ws => {
  if (wss.clients.size > MAX_SOCKETS) return ws.close(1013);
  ws.live = true; ws.left = BURST; ws.last = Date.now(); ws.me = null;
  const late = setTimeout(() => { if (!ws.me) ws.terminate(); }, 10000);
  ws.on('pong', () => { ws.live = true; });
  ws.on('error', () => {});
  ws.on('message', (data, binary) => {
    const now = Date.now();
    ws.left = Math.min(BURST, ws.left + (now - ws.last) / 1000 * RATE); ws.last = now;
    if (--ws.left < 0) return ws.close(1008, 'too many messages');
    if (!ws.me) {
      if (binary) return ws.close(1008);
      let d; try { d = JSON.parse(data); } catch { return ws.close(1008); }
      if (!d || typeof d !== 'object') return ws.close(1008);
      return join(ws, d);
    }
    const { name, R, id } = ws.me;
    if (!binary) { if (String(data) === 'bye') { ws.me = null; remove(name, R, id); ws.close(1000); } return; }
    // first byte: who it is for (0 = everyone). It is replaced by who it is from.
    const to = data[0]; data[0] = id;
    for (const [i, p] of R.m) if (i !== id && (!to || to === i) && p.ws && p.ws.readyState === 1) {
      if (p.ws.bufferedAmount > 262144) p.ws.terminate(); else p.ws.send(data, { binary: true });
    }
  });
  ws.on('close', () => {
    clearTimeout(late);
    if (!ws.me) return;
    const { name, R, id } = ws.me, p = R.m.get(id);
    if (!p || p.ws !== ws) return;
    p.ws = null;
    all(R, { off: id });
    p.timer = setTimeout(() => remove(name, R, id), KEEP);
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.live) { ws.terminate(); continue; } ws.live = false; ws.ping(); } }, 25000).unref();

server.listen(PORT, '0.0.0.0', () => console.log('Tornado town is listening on port ' + PORT));
process.on('SIGTERM', () => { for (const ws of wss.clients) ws.close(1012); server.close(); setTimeout(() => process.exit(0), 1000).unref(); });
