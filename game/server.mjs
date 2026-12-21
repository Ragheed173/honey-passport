// Booth game server: serves the page and keeps one shared, authoritative state
// (prize stock, leaderboard, win codes) so any number of devices can play together.
//
// State lives in memory (Node is single-threaded, so every update is atomic) and is
// written through to storage after each change: Postgres when DATABASE_URL is set,
// a JSON file for local runs. A restart reloads it, so the prize stock survives.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DEFAULT_STOCK = Number(process.env.DEFAULT_STOCK || 10);
const DEFAULT_GOAL = Number(process.env.DEFAULT_GOAL || 900);
const ADMIN_PIN = String(process.env.ADMIN_PIN || '');
const DURATION_MS = 45_000;
const MIN_PLAY_MS = 42_000; // a real round lasts 45 s; allow a little clock slack
const MAX_PLAY_MS = 10 * 60_000; // tokens expire after this
const MAX_SCORE = 4000; // far above what a perfect player reaches
const html = fs.readFileSync(path.join(here, 'index.html'));

// ---------- storage ----------
async function openStorage() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2, ssl: { rejectUnauthorized: false } });
    await pool.query('create table if not exists game_state (id int primary key, data jsonb not null, updated_at timestamptz not null default now())');
    return {
      kind: 'postgres',
      async load() { const r = await pool.query('select data from game_state where id = 1'); return r.rows[0]?.data ?? null; },
      async save(data) { await pool.query('insert into game_state (id, data) values (1, $1) on conflict (id) do update set data = excluded.data, updated_at = now()', [JSON.stringify(data)]); },
    };
  }
  const file = process.env.STATE_FILE || path.join(here, '.state.json');
  return {
    kind: 'file',
    async load() { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } },
    async save(data) { fs.writeFileSync(file, JSON.stringify(data)); },
  };
}

function freshState() {
  return { stock: DEFAULT_STOCK, goal: DEFAULT_GOAL, plays: 0, wins: [], scores: [], pending: {} };
}

const storage = await openStorage();
const state = { ...freshState(), ...((await storage.load()) || {}) };

let saving = false, dirty = false, waiters = [];
function persist() {
  return new Promise((resolve) => {
    waiters.push(resolve);
    dirty = true;
    if (saving) return;
    (async () => {
      saving = true;
      while (dirty) {
        dirty = false;
        const batch = waiters; waiters = [];
        try { await storage.save(state); } catch (e) { console.error('save failed:', e.message); }
        batch.forEach((r) => r());
      }
      saving = false;
    })();
  });
}

// ---------- helpers ----------
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 120_000)) hits.delete(k); }, 60_000).unref();

function pruneTokens() {
  const now = Date.now();
  for (const [k, v] of Object.entries(state.pending)) if (now - v.t > MAX_PLAY_MS) delete state.pending[k];
}
function cleanNick(v) {
  return String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
}
function board() {
  return [...state.scores].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 10).map((s) => ({ nick: s.nick, score: s.score }));
}
function livePlayers() {
  const now = Date.now();
  return Object.values(state.pending).filter((p) => now - p.t < DURATION_MS + 15_000).length;
}
function publicState() {
  return { stock: state.stock, goal: state.goal, live: livePlayers(), plays: state.plays, board: board() };
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function newWinCode() {
  const used = new Set(state.wins.map((w) => w.code));
  for (let i = 0; i < 50; i++) { const c = String(1000 + crypto.randomInt(9000)); if (!used.has(c)) return c; }
  return String(1000 + crypto.randomInt(9000));
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 4096) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const ip = clientIp(req);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    return res.end(html);
  }
  if (url.pathname === '/healthz') return send(res, 200, { ok: true, storage: storage.kind });
  if (req.method === 'GET' && url.pathname === '/api/state') {
    if (limited('state:' + ip, 240, 60_000)) return send(res, 429, { error: 'slow_down' });
    pruneTokens();
    return send(res, 200, publicState());
  }

  if (req.method === 'POST' && url.pathname === '/api/start') {
    if (limited('start:' + ip, 40, 60_000)) return send(res, 429, { error: 'slow_down' });
    const body = await readJson(req);
    pruneTokens();
    if (Object.keys(state.pending).length > 1500) return send(res, 503, { error: 'busy' });
    const token = crypto.randomBytes(16).toString('hex');
    state.pending[token] = { t: Date.now(), nick: cleanNick(body.nick) };
    persist();
    return send(res, 200, { token, durationMs: DURATION_MS, stock: state.stock, goal: state.goal });
  }

  if (req.method === 'POST' && url.pathname === '/api/finish') {
    if (limited('finish:' + ip, 60, 60_000)) return send(res, 429, { error: 'slow_down' });
    const body = await readJson(req);
    const play = state.pending[String(body.token)];
    const score = Number(body.score);
    if (!play) return send(res, 404, { error: 'unknown_token' });
    if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) return send(res, 400, { error: 'bad_score' });
    if (Date.now() - play.t < MIN_PLAY_MS) return send(res, 400, { error: 'too_fast' });
    delete state.pending[String(body.token)]; // one token, one result
    state.plays += 1;
    if (score > 0) state.scores.push({ nick: play.nick || 'لاعب', score, at: Date.now() });
    state.scores.sort((a, b) => b.score - a.score || a.at - b.at);
    state.scores.length = Math.min(state.scores.length, 100);
    let won = false, code = null;
    if (score >= state.goal && state.stock > 0) {
      state.stock -= 1; won = true; code = newWinCode();
      state.wins.push({ code, score, nick: play.nick || 'لاعب', at: Date.now(), redeemed: false });
    }
    await persist(); // never answer "you won" before the new stock is stored
    const rank = state.scores.findIndex((s) => s.score === score && s.nick === (play.nick || 'لاعب')) + 1;
    return send(res, 200, { won, code, stock: state.stock, goal: state.goal, rank: rank || null, board: board() });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin') {
    if (limited('admin:' + ip, 20, 60_000)) return send(res, 429, { error: 'slow_down' });
    const body = await readJson(req);
    if (!ADMIN_PIN || !safeEqual(body.pin ?? '', ADMIN_PIN)) return send(res, 403, { error: 'bad_pin' });
    const n = Number(body.value);
    switch (body.action) {
      case 'status': break;
      case 'stock': if (Number.isInteger(n) && n >= 0 && n <= 999) state.stock = n; break;
      case 'goal': if (Number.isInteger(n) && n >= 50 && n <= 3000) state.goal = n; break;
      case 'redeem': { const w = state.wins.find((x) => x.code === String(body.value)); if (w) w.redeemed = true; else return send(res, 404, { error: 'no_such_code' }); break; }
      case 'reset': state.stock = DEFAULT_STOCK; state.plays = 0; state.wins = []; state.scores = []; state.pending = {}; break;
      default: return send(res, 400, { error: 'bad_action' });
    }
    await persist();
    return send(res, 200, { ...publicState(), wins: state.wins.slice(-30).reverse() });
  }

  return send(res, 404, { error: 'not_found' });
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) send(res, e.message === 'too large' ? 413 : 400, { error: 'bad_request' });
    else res.end();
  });
}).listen(PORT, () => console.log(`booth game on :${PORT} (storage: ${storage.kind}, admin pin ${ADMIN_PIN ? 'set' : 'NOT set'})`));
