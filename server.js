'use strict';
/*
 * NISU AI - License server + Admin Panel (no dependencies, only Node.js 18+).
 *
 *   node server.js
 *
 * - POST /api/license/verify   <- what the app calls (PremiumGate.kt). Always answers HTTP 200 with JSON {valid, message, ...}.
 * - /                          <- the admin panel (admin.html), protected by the admin password.
 * - /api/admin/*               <- the admin API used by admin.html (Bearer token from /api/admin/login).
 *
 * Settings (environment variables):
 *   PORT=3000            HOST=0.0.0.0
 *   ADMIN_PASSWORD=...   first-run admin password (if missing, a random one is printed once). Change it later inside the panel.
 *   DATA_DIR=./data      where licenses.json is kept (put it on a persistent disk when you host it)
 *   TRUST_PROXY=1        use X-Forwarded-For for the client IP (set it behind Cloudflare / Render / nginx)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'licenses.json');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DAY = 86400000;
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0 O 1 I
const DEFAULT_CONTACT = 'Contact the admin (Anwar) to buy a Premium Key.';

// ------------------------------------------------------------------------------------------------ storage
let db = { settings: { contact_info: DEFAULT_CONTACT, admin: null }, keys: {}, log: [] };

function loadDb() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    db.settings = Object.assign({ contact_info: DEFAULT_CONTACT, admin: null }, raw.settings || {});
    db.keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : {};
    db.log = Array.isArray(raw.log) ? raw.log : [];
  } catch (e) {
    if (e.code !== 'ENOENT') { console.error('Could not read ' + DATA_FILE + ': ' + e.message); process.exit(1); }
  }
}
function saveNow() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);
}
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; try { saveNow(); } catch (e) { console.error('save failed', e.message); } }, 1500);
}
function flushAndExit() { try { saveNow(); } catch (_) { /* ignore */ } process.exit(0); }
process.on('SIGINT', flushAndExit);
process.on('SIGTERM', flushAndExit);

function addLog(entry) {
  db.log.unshift(Object.assign({ t: Date.now() }, entry));
  if (db.log.length > 300) db.log.length = 300;
}

// ------------------------------------------------------------------------------------------------ admin password
function hashPassword(pw, salt) { return crypto.scryptSync(String(pw), salt, 32).toString('hex'); }
function setAdminPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  db.settings.admin = { salt, hash: hashPassword(pw, salt) };
}
function checkAdminPassword(pw) {
  const a = db.settings.admin;
  if (!a || typeof pw !== 'string' || pw.length > 200) return false;
  const given = Buffer.from(hashPassword(pw, a.salt), 'hex');
  const real = Buffer.from(a.hash, 'hex');
  return given.length === real.length && crypto.timingSafeEqual(given, real);
}
function ensureAdminPassword() {
  if (db.settings.admin) return;
  let pw = process.env.ADMIN_PASSWORD;
  let printed = false;
  if (!pw) { pw = Array.from({ length: 12 }, () => KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)]).join(''); printed = true; }
  setAdminPassword(pw);
  saveNow();
  if (printed) console.log('\n  First run: your admin password is  ' + pw + '\n  (change it inside the panel, Settings tab)\n');
}

// ------------------------------------------------------------------------------------------------ sessions and rate limits
const sessions = new Map(); // token -> expires
const SESSION_MS = 12 * 3600 * 1000;
function newSession() {
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, Date.now() + SESSION_MS);
  return t;
}
function sessionOk(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!m) return false;
  const exp = sessions.get(m[1]);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(m[1]); return false; }
  return true;
}
setInterval(() => { const n = Date.now(); for (const [t, e] of sessions) if (e < n) sessions.delete(t); }, 600000).unref();

const buckets = new Map();
function allow(name, ip, max, windowMs) {
  const k = name + '|' + ip;
  const n = Date.now();
  let b = buckets.get(k);
  if (!b || b.reset < n) { b = { count: 0, reset: n + windowMs }; buckets.set(k, b); }
  b.count++;
  return b.count <= max;
}
setInterval(() => { const n = Date.now(); for (const [k, b] of buckets) if (b.reset < n) buckets.delete(k); }, 300000).unref();

function clientIp(req) {
  if (TRUST_PROXY) {
    const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (x) return x.slice(0, 64);
  }
  return String(req.socket.remoteAddress || 'unknown').slice(0, 64);
}

// ------------------------------------------------------------------------------------------------ licenses
function genKey() {
  for (let tries = 0; tries < 50; tries++) {
    const part = () => Array.from({ length: 4 }, () => KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)]).join('');
    const k = 'NISU-' + part() + '-' + part() + '-' + part();
    if (!db.keys[k]) return k;
  }
  throw new Error('Could not generate a unique key');
}
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const intIn = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : null; };

function publicKey(r) {
  return {
    key: r.key, plan_name: r.plan_name, duration_days: r.duration_days, device_limit: r.device_limit, note: r.note,
    disabled: !!r.disabled, created_at: r.created_at, activated_at: r.activated_at, expires_at: r.expires_at,
    last_seen: r.last_seen, devices: r.devices
  };
}

function verifyLicense(body, ip) {
  const now = Date.now();
  const base = { valid: false, server_time: now, contact_info: db.settings.contact_info || '' };
  const key = clean(body.key, 60).toUpperCase();
  const devId = clean(body.device_id, 64);
  if (!/^[A-Z0-9-]{4,60}$/.test(key) || !devId) return Object.assign(base, { message: 'Invalid Premium Key.' });
  const r = db.keys[key];
  if (!r) {
    addLog({ ev: 'bad_key', key: key.slice(0, 24), ip });
    scheduleSave();
    return Object.assign(base, { message: 'Invalid Premium Key. Check the key or contact the admin.' });
  }
  if (r.disabled) { addLog({ ev: 'disabled', key, dev: devId, ip }); scheduleSave(); return Object.assign(base, { message: 'This Premium Key has been disabled by the admin.' }); }
  if (r.expires_at > 0 && now > r.expires_at) { addLog({ ev: 'expired', key, dev: devId, ip }); scheduleSave(); return Object.assign(base, { message: 'This Premium Key has expired.' }); }

  let d = r.devices.find((x) => x.id === devId);
  if (!d) {
    if (r.devices.length >= r.device_limit) {
      addLog({ ev: 'device_limit', key, dev: devId, ip });
      scheduleSave();
      return Object.assign(base, { message: 'Device limit reached (' + r.devices.length + '/' + r.device_limit + '). Ask the admin to reset the devices of this key.' });
    }
    d = { id: devId, name: clean(body.device_name, 60), android: clean(body.android_version, 20), app: clean(body.app_version, 20), first_seen: now, last_seen: now };
    r.devices.push(d);
    addLog({ ev: 'activated', key, dev: devId, name: d.name, ip });
  }
  if (!r.activated_at) {
    r.activated_at = now;
    if (r.duration_days > 0) r.expires_at = now + r.duration_days * DAY;
  }
  const keepAlive = now - d.last_seen > 3600000;
  d.last_seen = now;
  d.name = clean(body.device_name, 60) || d.name;
  d.android = clean(body.android_version, 20) || d.android;
  d.app = clean(body.app_version, 20) || d.app;
  r.last_seen = now;
  if (keepAlive) addLog({ ev: 'seen', key, dev: devId, name: d.name, ip });
  scheduleSave();
  return {
    valid: true, message: 'Premium Key activated!', plan_name: r.plan_name, note: r.note || '',
    device_limit: r.device_limit, devices_used: r.devices.length, expires_at: r.expires_at > 0 ? r.expires_at : 0,
    server_time: now, contact_info: db.settings.contact_info || ''
  };
}

// ------------------------------------------------------------------------------------------------ HTTP helpers
function send(res, status, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  }, extra || {}));
  res.end(body);
}
function fail(status, message) { return Object.assign(new Error(message), { status }); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 100 * 1024) { reject(fail(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const j = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(j && typeof j === 'object' ? j : {}); }
      catch (_) { reject(fail(400, 'Bad JSON')); }
    });
    req.on('error', reject);
  });
}

// ------------------------------------------------------------------------------------------------ admin API
async function adminApi(req, res, url, ip) {
  const method = req.method;
  const p = url.pathname;

  if (p === '/api/admin/login' && method === 'POST') {
    if (!allow('login', ip, 8, 15 * 60 * 1000)) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    const b = await readBody(req);
    if (!checkAdminPassword(b.password)) { addLog({ ev: 'admin_login_fail', ip }); scheduleSave(); return send(res, 401, { error: 'Wrong password.' }); }
    addLog({ ev: 'admin_login', ip }); scheduleSave();
    return send(res, 200, { token: newSession(), expires_in: SESSION_MS });
  }

  if (!sessionOk(req)) return send(res, 401, { error: 'Not signed in.' });

  if (p === '/api/admin/overview' && method === 'GET') {
    const now = Date.now();
    let active = 0, fresh = 0, expired = 0, disabled = 0, devices = 0;
    for (const r of Object.values(db.keys)) {
      devices += r.devices.length;
      if (r.disabled) disabled++;
      else if (r.expires_at > 0 && now > r.expires_at) expired++;
      else if (r.devices.length) active++;
      else fresh++;
    }
    return send(res, 200, { total: Object.keys(db.keys).length, active, unused: fresh, expired, disabled, devices, contact_info: db.settings.contact_info, server_time: now });
  }

  if (p === '/api/admin/keys' && method === 'GET') {
    const list = Object.values(db.keys).sort((a, b) => b.created_at - a.created_at).map(publicKey);
    return send(res, 200, { keys: list, server_time: Date.now() });
  }

  if (p === '/api/admin/keys' && method === 'POST') {
    const b = await readBody(req);
    const count = intIn(b.count, 1, 200); const days = intIn(b.duration_days, 0, 36500); const lim = intIn(b.device_limit, 1, 1000);
    if (count === null || days === null || lim === null) return send(res, 400, { error: 'count 1-200, duration_days 0-36500 (0 = lifetime), device_limit 1-1000.' });
    const plan = clean(b.plan_name, 40) || 'VIP Premium'; const note = clean(b.note, 200);
    const made = [];
    for (let i = 0; i < count; i++) {
      const k = genKey();
      db.keys[k] = { key: k, plan_name: plan, duration_days: days, device_limit: lim, note, disabled: false, created_at: Date.now(), activated_at: null, expires_at: days === 0 ? 0 : null, last_seen: null, devices: [] };
      made.push(k);
    }
    addLog({ ev: 'admin_create', n: count, plan }); saveNow();
    return send(res, 200, { created: made });
  }

  if (p === '/api/admin/log' && method === 'GET') return send(res, 200, { log: db.log.slice(0, 150) });
  if (p === '/api/admin/log' && method === 'DELETE') { db.log = []; saveNow(); return send(res, 200, { ok: true }); }

  if (p === '/api/admin/settings' && method === 'PUT') {
    const b = await readBody(req);
    db.settings.contact_info = clean(b.contact_info, 300) || DEFAULT_CONTACT;
    saveNow();
    return send(res, 200, { ok: true, contact_info: db.settings.contact_info });
  }

  if (p === '/api/admin/password' && method === 'POST') {
    const b = await readBody(req);
    if (!checkAdminPassword(b.current)) return send(res, 403, { error: 'Current password is wrong.' });
    if (typeof b.next !== 'string' || b.next.length < 8 || b.next.length > 100) return send(res, 400, { error: 'The new password needs 8 to 100 characters.' });
    setAdminPassword(b.next); sessions.clear(); saveNow();
    return send(res, 200, { ok: true, signed_out: true });
  }

  const m = /^\/api\/admin\/keys\/([A-Za-z0-9-]{4,60})(?:\/(reset-devices|devices\/([A-Za-z0-9_-]{1,64})))?$/.exec(p);
  if (m) {
    const key = m[1].toUpperCase();
    const r = db.keys[key];
    if (!r) return send(res, 404, { error: 'Key not found.' });

    if (m[2] === 'reset-devices' && method === 'POST') { r.devices = []; addLog({ ev: 'admin_reset', key }); saveNow(); return send(res, 200, { ok: true }); }
    if (m[3] && method === 'DELETE') { r.devices = r.devices.filter((d) => d.id !== m[3]); saveNow(); return send(res, 200, { ok: true }); }
    if (!m[2] && method === 'DELETE') { delete db.keys[key]; addLog({ ev: 'admin_delete', key }); saveNow(); return send(res, 200, { ok: true }); }

    if (!m[2] && method === 'PATCH') {
      const b = await readBody(req);
      if ('disabled' in b) r.disabled = !!b.disabled;
      if ('plan_name' in b) r.plan_name = clean(b.plan_name, 40) || 'VIP Premium';
      if ('note' in b) r.note = clean(b.note, 200);
      if ('device_limit' in b) { const n = intIn(b.device_limit, 1, 1000); if (n === null) return send(res, 400, { error: 'device_limit 1-1000.' }); r.device_limit = n; }
      if ('extend_days' in b) {
        const n = intIn(b.extend_days, 1, 36500);
        if (n === null) return send(res, 400, { error: 'extend_days 1-36500.' });
        if (r.expires_at === 0) return send(res, 400, { error: 'This is a lifetime key; nothing to extend.' });
        if (r.expires_at === null) r.duration_days += n;               // not used yet: the clock has not started
        else r.expires_at = Math.max(r.expires_at, Date.now()) + n * DAY;
      }
      if (b.make_lifetime === true) { r.duration_days = 0; r.expires_at = 0; }
      addLog({ ev: 'admin_edit', key }); saveNow();
      return send(res, 200, { key: publicKey(r) });
    }
  }
  return send(res, 404, { error: 'Unknown admin API.' });
}

// ------------------------------------------------------------------------------------------------ server
const server = http.createServer(async (req, res) => {
  try {
    const ip = clientIp(req);
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/healthz') return send(res, 200, { ok: true });

    if (p === '/api/license/verify') {
      if (req.method !== 'POST') return send(res, 405, { valid: false, message: 'POST only.' });
      if (!allow('verify', ip, 300, 60000)) return send(res, 429, { valid: false, message: 'Too many requests. Wait a minute.' });
      const body = await readBody(req);
      return send(res, 200, verifyLicense(body, ip));
    }

    if (p.startsWith('/api/admin/')) return await adminApi(req, res, url, ip);

    if ((p === '/' || p === '/admin' || p === '/admin.html') && (req.method === 'GET' || req.method === 'HEAD')) {
      const html = fs.readFileSync(path.join(__dirname, 'admin.html'));
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      });
      return res.end(html);
    }
    return send(res, 404, { error: 'Not found.' });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Server error.' : e.message, valid: false, message: status === 500 ? 'Server error.' : e.message });
  }
});

loadDb();
ensureAdminPassword();
server.listen(PORT, HOST, () => {
  console.log('NISU AI license server is running.');
  console.log('  Admin panel : http://127.0.0.1:' + PORT + '/');
  console.log('  App URL     : the address of this server (no /api/... at the end)');
  console.log('  Data file   : ' + DATA_FILE);
});
