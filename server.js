// =====================================================================
//  OCTOSPIKE – Tableau de score en direct (réseau local, sans internet)
//  Lancement : double-clic sur DEMARRER-Windows.bat ou DEMARRER-Mac.command
//  (ou dans un terminal : node server.js)
//  Aucune dépendance à installer : seulement Node.js.
// =====================================================================
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const QRCode = require('./lib/QRCode');
const QRErrorCorrectLevel = require('./lib/QRCode/QRErrorCorrectLevel');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'scores.json');
const BACKUP_FILE = path.join(DATA_DIR, 'scores.sauvegarde.json');
const TERRAINS = ['1', '2', '3'];

// ---------------------------------------------------------------------
//  État + sauvegarde
// ---------------------------------------------------------------------
function randomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function emptyMatch() {
  return {
    phase: '', teamA: '', teamB: '', next: '', color: 'cyan',
    pointsA: 0, pointsB: 0, sets: [], rev: 0,
  };
}

function freshState() {
  const s = {
    screen: { columns: 3, slots: ['1', '2', '3'], showSetsWon: true, publishedAt: null },
    matches: {}, codes: {}, teamsUsed: [],
  };
  for (const t of TERRAINS) { s.matches[t] = emptyMatch(); s.codes[t] = randomCode(); }
  return s;
}

function sanitizeState(s) {
  const base = freshState();
  if (!s || typeof s !== 'object') return base;
  const out = base;
  if (s.screen) {
    const c = Number(s.screen.columns);
    out.screen.columns = [1, 2, 3].includes(c) ? c : 3;
    if (Array.isArray(s.screen.slots)) out.screen.slots = s.screen.slots.map(String).filter(x => TERRAINS.includes(x)).slice(0, 3);
    while (out.screen.slots.length < 3) out.screen.slots.push(TERRAINS[out.screen.slots.length]);
    out.screen.showSetsWon = s.screen.showSetsWon !== false;
    out.screen.publishedAt = s.screen.publishedAt || null;
  }
  for (const t of TERRAINS) {
    const m = (s.matches && s.matches[t]) || {};
    const e = emptyMatch();
    for (const k of ['phase', 'teamA', 'teamB', 'next', 'color']) if (typeof m[k] === 'string') e[k] = m[k];
    e.pointsA = toInt(m.pointsA); e.pointsB = toInt(m.pointsB);
    e.sets = Array.isArray(m.sets) ? m.sets.map(x => [toInt(x[0]), toInt(x[1])]) : [];
    e.rev = toInt(m.rev);
    out.matches[t] = e;
    if (s.codes && /^\d{3,8}$/.test(String(s.codes[t]))) out.codes[t] = String(s.codes[t]);
  }
  if (Array.isArray(s.teamsUsed)) out.teamsUsed = s.teamsUsed.filter(x => typeof x === 'string').slice(0, 100);
  return out;
}

function toInt(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 0;
}

function loadState() {
  for (const f of [DATA_FILE, BACKUP_FILE]) {
    try {
      if (fs.existsSync(f)) {
        const st = sanitizeState(JSON.parse(fs.readFileSync(f, 'utf8')));
        if (f === BACKUP_FILE) console.log('  (Scores récupérés depuis la copie de secours)');
        return st;
      }
    } catch (e) {
      console.log('  Attention : fichier ' + path.basename(f) + ' illisible, on essaie la copie de secours.');
    }
  }
  return freshState();
}

let state;
fs.mkdirSync(DATA_DIR, { recursive: true });
state = loadState();

function save() {
  const json = JSON.stringify(state, null, 2);
  const tmp = DATA_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) {
    try { fs.writeFileSync(DATA_FILE, json); } catch (e2) { console.error('ERREUR de sauvegarde :', e2.message); }
  }
}
save();
// Copie de secours toutes les 30 secondes
setInterval(() => {
  try { fs.writeFileSync(BACKUP_FILE, JSON.stringify(state, null, 2)); } catch (e) { /* ignore */ }
}, 30000);

// ---------------------------------------------------------------------
//  Diffusion en direct (Server-Sent Events)
// ---------------------------------------------------------------------
const clients = new Set(); // { res, admin }

function publicState() {
  return { screen: state.screen, matches: state.matches, teamsUsed: state.teamsUsed };
}
function adminState() {
  return Object.assign(publicState(), { codes: state.codes, addresses: lanAddresses(), port: PORT });
}
function send(c) {
  const payload = JSON.stringify(c.admin ? adminState() : publicState());
  c.res.write('event: state\ndata: ' + payload + '\n\n');
}
function broadcast() {
  for (const c of clients) { try { send(c); } catch (e) { /* ignore */ } }
}
setInterval(() => {
  for (const c of clients) { try { c.res.write('event: ping\ndata: ' + Date.now() + '\n\n'); } catch (e) { /* ignore */ } }
}, 10000);

function changed() { save(); broadcast(); }

// ---------------------------------------------------------------------
//  Utilitaires HTTP
// ---------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.json': 'application/json',
};

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (ch) => { data += ch; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}

function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function lanAddresses() {
  const list = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const i of ifs[name] || []) {
      if (i.family !== 'IPv4' && i.family !== 4) continue;
      if (i.internal || i.address.startsWith('169.254.')) continue;
      list.push({ ip: i.address, name });
    }
  }
  const score = (ip) => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
  list.sort((a, b) => score(a.ip) - score(b.ip));
  return list;
}

function qrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), q = 4, size = n + q * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += 'M' + (c + q) + ' ' + (r + q) + 'h1v1h-1z';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges">' +
    '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}

function cleanText(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 40); }

// ---------------------------------------------------------------------
//  Actions
// ---------------------------------------------------------------------
function refAction(t, body) {
  const m = state.matches[t];
  const team = body.team === 'B' ? 'B' : 'A';
  const key = 'points' + team;
  switch (body.type) {
    case 'plus': m[key] = Math.min(m[key] + 1, 999); break;
    case 'minus': m[key] = Math.max(m[key] - 1, 0); break;
    case 'endSet':
      if (m.pointsA === m.pointsB) return { error: 'Égalité : impossible de terminer le set.' };
      m.sets.push([m.pointsA, m.pointsB]); m.pointsA = 0; m.pointsB = 0; break;
    case 'reset': m.pointsA = 0; m.pointsB = 0; m.sets = []; break;
    default: return { error: 'Action inconnue' };
  }
  m.rev++;
  return { ok: true };
}

// ---------------------------------------------------------------------
//  Routeur
// ---------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  // --- Pages ---
  if (p === '/' || p === '/ecran') return serveFile(res, path.join(PUBLIC_DIR, 'ecran.html'));
  if (p === '/arbitre') return serveFile(res, path.join(PUBLIC_DIR, 'arbitre.html'));
  if (p === '/admin' || p === '/organisateur' || p === '/admin/qr') {
    if (!isLocal(req)) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<h1 style="font-family:sans-serif">Page réservée à l\'ordinateur organisateur.</h1>');
    }
    return serveFile(res, path.join(PUBLIC_DIR, p === '/admin/qr' ? 'qr.html' : 'admin.html'));
  }

  // --- Flux en direct ---
  if (p === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1500\n\n');
    const c = { res, admin: url.searchParams.get('admin') === '1' && isLocal(req) };
    clients.add(c);
    send(c);
    req.on('close', () => clients.delete(c));
    return;
  }

  if (p === '/qr.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(qrSvg(cleanText(url.searchParams.get('text'), 300)));
  }

  // --- API arbitre ---
  let mm = p.match(/^\/api\/arbitre\/([1-3])\/(login|action)$/);
  if (mm && req.method === 'POST') {
    const t = mm[1];
    const body = await readBody(req);
    if (String(body.code || '') !== state.codes[t]) return json(res, 403, { error: 'Code incorrect' });
    if (mm[2] === 'login') return json(res, 200, { ok: true, match: state.matches[t] });
    const r = refAction(t, body);
    if (r.error) return json(res, 400, r);
    changed();
    return json(res, 200, { ok: true, match: state.matches[t] });
  }

  // --- API organisateur (ordinateur local uniquement) ---
  if (p.startsWith('/api/admin/')) {
    if (!isLocal(req)) return json(res, 403, { error: 'Réservé à l\'ordinateur organisateur' });
    if (req.method !== 'POST') return json(res, 405, { error: 'POST attendu' });
    const body = await readBody(req);

    if (p === '/api/admin/publish') {
      const sc = body.screen || {};
      const cols = [1, 2, 3].includes(Number(sc.columns)) ? Number(sc.columns) : 3;
      const slots = (Array.isArray(sc.slots) ? sc.slots : []).map(String).filter(x => TERRAINS.includes(x)).slice(0, 3);
      while (slots.length < 3) slots.push(TERRAINS.find(x => !slots.includes(x)) || '1');
      state.screen = { columns: cols, slots, showSetsWon: sc.showSetsWon !== false, publishedAt: new Date().toISOString() };
      const ms = body.matches || {};
      for (const t of Object.keys(ms)) {
        if (!TERRAINS.includes(t)) continue;
        const src = ms[t], m = state.matches[t];
        m.phase = cleanText(src.phase, 40);
        m.teamA = cleanText(src.teamA, 40);
        m.teamB = cleanText(src.teamB, 40);
        m.next = cleanText(src.next, 40);
        m.color = cleanText(src.color, 20) || 'cyan';
        if (src.resetScores) { m.pointsA = 0; m.pointsB = 0; m.sets = []; }
        m.rev++;
        for (const n of [m.teamA, m.teamB]) if (n && !state.teamsUsed.includes(n)) state.teamsUsed.push(n);
      }
      changed();
      return json(res, 200, { ok: true });
    }

    if (p === '/api/admin/score') {
      const t = String(body.terrain);
      if (!TERRAINS.includes(t)) return json(res, 400, { error: 'Terrain inconnu' });
      const m = state.matches[t];
      m.pointsA = toInt(body.pointsA); m.pointsB = toInt(body.pointsB);
      m.sets = (Array.isArray(body.sets) ? body.sets : []).slice(0, 9).map(x => [toInt(x[0]), toInt(x[1])]);
      m.rev++;
      changed();
      return json(res, 200, { ok: true });
    }

    if (p === '/api/admin/code') {
      const t = String(body.terrain), code = String(body.code || '').trim();
      if (!TERRAINS.includes(t)) return json(res, 400, { error: 'Terrain inconnu' });
      if (!/^\d{3,8}$/.test(code)) return json(res, 400, { error: 'Le code doit contenir 3 à 8 chiffres.' });
      state.codes[t] = code;
      changed();
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Inconnu' });
  }

  // --- Fichiers statiques (images, polices…) ---
  const safe = path.normalize(decodeURIComponent(p)).replace(/^([/\\])+/, '');
  const file = path.join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  serveFile(res, file);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('\n  Le tableau de score semble DÉJÀ lancé (le port ' + PORT + ' est occupé).');
    console.log('  Fermez l\'autre fenêtre noire du tableau de score, puis relancez.\n');
  } else console.error(e);
  process.exitCode = 1;
});

server.listen(PORT, '0.0.0.0', () => {
  const addrs = lanAddresses();
  const line = '='.repeat(64);
  console.log('\n' + line);
  console.log('   OCTOSPIKE – Tableau de score en direct : DÉMARRÉ');
  console.log(line);
  console.log('   Organisateur (sur CET ordinateur) : http://localhost:' + PORT + '/admin');
  console.log('   Grand écran  (sur CET ordinateur) : http://localhost:' + PORT + '/ecran');
  if (addrs.length) {
    console.log('\n   Pour les téléphones des arbitres (même Wi-Fi) :');
    for (const a of addrs) console.log('     http://' + a.ip + ':' + PORT + '/arbitre?m=1   (' + a.name + ')');
  } else {
    console.log('\n   ⚠ Aucun réseau détecté : connectez l\'ordinateur au Wi-Fi puis relancez.');
  }
  console.log('\n   Codes arbitres : Terrain 1 = ' + state.codes['1'] + ' | Terrain 2 = ' + state.codes['2'] + ' | Terrain 3 = ' + state.codes['3']);
  console.log('\n   NE FERMEZ PAS cette fenêtre pendant le tournoi.');
  console.log('   Pour arrêter : fermez cette fenêtre (les scores restent sauvegardés).');
  console.log(line + '\n');
});
