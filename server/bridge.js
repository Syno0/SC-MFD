// SC MFD bridge: Star Citizen gRPC telemetry  →  WebSocket + HTTP for the web pages.
//
// Browsers cannot speak native gRPC, so this process connects to the game (127.0.0.1:2942 by default),
// rebroadcasts every frame as JSON over WebSocket (/ws), exposes the triggerable actions over HTTP and
// WebSocket, and serves the pages in /public.
//
//   node server/bridge.js                 real game on 127.0.0.1:2942
//   node server/bridge.js --mock          built-in fake game (no Star Citizen needed)
//   node server/bridge.js --list-actions  print the game's triggerable actions and exit
//
// Options (flag / environment variable):
//   --game host:port   SC_GAME_ADDR    game gRPC address            (default 127.0.0.1:2942)
//   --port n           MFD_PORT        HTTP/WebSocket port          (default 8742)
//   --host addr        MFD_HOST        bind address; 0.0.0.0 to open the pages to tablets/phones on the LAN
//   --no-trigger       MFD_NO_TRIGGER=1  refuse every action trigger (read-only)
//   --game-dir path    SC_GAME_DIR     dossier StarCitizen (contient LIVE\, PTU\…) pour lire Game.log
//   --no-gamelog       ne pas lire Game.log
//   --no-update-check  ne pas demander à GitHub si une nouvelle version existe
//   --mock-passphrase p  avec --mock : le faux jeu exige cette phrase (test de l'authentification 5.0)
//   --mock-jump        avec --mock : passages de jump point à la chaîne
//   --real-gamelog     avec --mock : lire le vrai Game.log au lieu de la fausse session de démonstration
//   --passphrase p     SC_TELEMETRY_PASSPHRASE  phrase secrète de la télémétrie (5.0) ; sinon USER.cfg, profil du jeu, saisie MFD
//   --public           MFD_PUBLIC=1  démo en ligne : force --mock, refuse redémarrage et phrase secrète, limite les visiteurs
//   --wait-port        attendre que le port se libère (utilisé quand le pont se relance lui-même)
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import { WebSocketServer } from 'ws';
import { GameTelemetryService, getSchema } from './proto.js';
import { startMockGame, startMockSession } from './mock-game.js';
import { startGameLogWatcher } from './gamelog.js';
import { createPlaytime } from './playtime.js';
import { createInjuryTracker } from './injuries.js';
import { startUpdateCheck, VERSION } from './update.js';
import { createPassphraseSource } from './passphrase.js';
import { createHoloStore, HOLO_DIR } from './holo.js';
import { T, langOf, localize } from './i18n.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');
const THREE_DIR = process.env.MFD_THREE_DIR || path.join(here, '..', 'node_modules', 'three');

// ---- config -----------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, env, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : process.env[env] ?? def;
};
const PUBLIC = flag('public') || process.env.MFD_PUBLIC === '1';
const cfg = {
  mock: flag('mock') || PUBLIC,
  public: PUBLIC,
  listActions: flag('list-actions'),
  game: opt('game', 'SC_GAME_ADDR', '127.0.0.1:2942'),
  port: Number(opt('port', 'MFD_PORT', 8742)),
  host: opt('host', 'MFD_HOST', '127.0.0.1'),
  triggerEnabled: !(flag('no-trigger') || process.env.MFD_NO_TRIGGER === '1'),
  gameDir: opt('game-dir', 'SC_GAME_DIR', null),
  gamelog: !flag('no-gamelog'),
  waitPort: flag('wait-port'),
  updateCheck: !(flag('no-update-check') || process.env.MFD_NO_UPDATE_CHECK === '1'),
  passphrase: opt('passphrase', 'SC_TELEMETRY_PASSPHRASE', null),
};
// Dossier StarCitizen : l'option, sinon les emplacements d'installation courants sur chaque disque (résultat gardé 1 min).
const COMMON_DIRS = ['Program Files\\Roberts Space Industries', 'Roberts Space Industries', 'RSI', 'Games\\Roberts Space Industries', 'Games\\RSI', 'Games', 'Jeux\\Roberts Space Industries', 'Jeux\\RSI', 'Jeux', '.'];
let foundDirs = null, foundAt = 0;
function GAME_DIRS() {
  if (cfg.gameDir) return [cfg.gameDir];
  if (!foundDirs || Date.now() - foundAt > 60e3) {
    foundDirs = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].filter((d) => fs.existsSync(`${d}:\\`))
      .flatMap((d) => COMMON_DIRS.map((c) => path.join(`${d}:\\`, c, 'StarCitizen'))).filter((d) => fs.existsSync(d));
    foundAt = Date.now();
  }
  return foundDirs;
}
// Démo en ligne : visiteurs inconnus, donc des bornes sur ce qu'ils peuvent consommer.
const PUBLIC_MAX_CLIENTS = 60, PUBLIC_MAX_MSG_PER_S = 20;
const PUBLIC_HOLO = 'DRAK_Cutlass_Black'; // le vaisseau du faux jeu ; tout le catalogue ferait 1,4 Go sur le disque

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a.map((x) => (typeof x === 'string' ? localize(x) : x))); // console en anglais

// ---- gRPC client --------------------------------------------------------------------------------
let client;
const state = {
  link: 'disconnected', // disconnected | connecting | connected (stream open) | streaming (frames flowing)
  lastError: null,
  lastFrame: null,
  lastFrameAt: 0,
  frames: 0,
  fps: 0,
  actions: null, // [{action_name, category, holdable}] once listed
  actionsError: null,
  startedAt: Date.now(),
  auth: 'none', // none (aucune phrase) | sent (envoyée, pas encore confirmée) | ok | rejected
};

// ---- phrase secrète (5.0) : envoyée en `authorization: Bearer …` sur chaque appel --------------------
let passphrase = null; // créé dans main()
function authMetadata(p) {
  const m = new grpc.Metadata();
  if (p) m.set('authorization', `Bearer ${p.value}`);
  return m;
}
const isAuthError = (err) => err?.code === grpc.status.UNAUTHENTICATED || err?.code === grpc.status.PERMISSION_DENIED;
function authOk(used) {
  if (!used) return;
  passphrase.accept(used);
  if (state.auth !== 'ok') { state.auth = 'ok'; broadcast({ type: 'status', ...statusPayload() }); }
}

function makeClient() {
  client = new GameTelemetryService(cfg.game, grpc.credentials.createInsecure(), {
    'grpc.keepalive_time_ms': 10000,
    'grpc.max_receive_message_length': 16 * 1024 * 1024,
  });
}

function setLink(link, error = null) {
  if (state.link === link && state.lastError === error) return;
  state.link = link;
  state.lastError = error;
  log(`[grpc] ${link}${error ? ` — ${error}` : ''}`);
  broadcast({ type: 'status', ...statusPayload() });
}

let reconnectTimer = null;
function scheduleReconnect(ms = 2000) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(openStream, ms);
}

function openStream() {
  const p = passphrase?.pick();
  if (!p) state.auth = 'none';
  else if (state.auth === 'none') state.auth = 'sent';
  setLink('connecting', state.lastError);
  const call = client.TelemetryStream({}, authMetadata(p));
  call.on('metadata', () => {
    if (state.link === 'connecting') setLink('connected');
    if (!state.actions) refreshActions().catch(() => {});
  });
  let lastSeq = null;
  call.on('data', (frame) => {
    // Doc officielle : `sequence` augmente de 1 par frame ; une valeur répétée = la même frame renvoyée.
    const seq = frame?.header?.sequence != null ? String(frame.header.sequence) : null;
    if (seq != null && seq === lastSeq) return;
    lastSeq = seq;
    stripPre50Defaults(frame);
    keepContractDetails(frame);
    injuries?.frame(frame, gamelog?.get()?.branch);
    state.lastFrame = frame;
    state.lastFrameAt = Date.now();
    state.frames++;
    if (state.auth !== 'ok') authOk(p);
    if (state.link !== 'streaming') setLink('streaming');
    broadcast({ type: 'frame', t: state.lastFrameAt, data: frame });
  });
  // grpc-js emits 'end' after 'error' too: only the first one describes what happened.
  let finished = false;
  call.on('error', (err) => {
    if (finished) return;
    finished = true;
    // Rafale de phrases fausses : le jeu refuse tout (même la bonne) pendant ~1 s. Ce n'est pas un refus de la phrase.
    if (err.code === grpc.status.RESOURCE_EXHAUSTED) {
      setLink('disconnected', T('too many passphrases rejected in a row: the game blocks calls for one second', 'trop de phrases secrètes refusées d\'affilée : le jeu bloque les appels une seconde'));
      return scheduleReconnect(1500);
    }
    if (isAuthError(err)) {
      const tried = p;
      const more = passphrase?.reject(p);
      state.auth = tried ? 'rejected' : 'none';
      setLink('disconnected', tried
        ? T(`passphrase rejected by the game (${tried.source})${more ? T(' — trying the next one', ' — essai de la suivante') : T(': copy it again from the game options and paste it into the MFD', ' : recopie-la depuis le menu du jeu et colle-la dans le MFD')}`, `phrase secrète refusée par le jeu (${tried.source})${more ? T(' — trying the next one', ' — essai de la suivante') : T(': copy it again from the game options and paste it into the MFD', ' : recopie-la depuis le menu du jeu et colle-la dans le MFD')}`)
        : T('the game requires a passphrase: copy it from the game options (Game Telemetry Passphrase) and paste it into the MFD', 'le jeu exige une phrase secrète : copie-la depuis le menu du jeu (Game Telemetry Passphrase) et colle-la dans le MFD'));
      return scheduleReconnect(more ? 400 : 5000);
    }
    // UNAVAILABLE : soit rien n'écoute (grpc-js : ECONNREFUSED / « No connection established »), soit, d'après la doc
    // officielle, le jeu répond mais n'a pas encore de phrase secrète.
    const noListener = /ECONNREFUSED|No connection established|connect|DNS|refused/i.test(err.details || err.message || '');
    const msg = err.code !== grpc.status.UNAVAILABLE ? `${grpc.status[err.code] ?? err.code}: ${err.details || err.message}`
      : noListener ? `nothing listens on ${cfg.game}: game not running, or Game Telemetry is off in the game options`
      : T('the game has no passphrase yet: open Options > Comms, FOIP… > Game Telemetry Passphrase (or Regenerate)', 'le jeu n\'a pas encore de phrase secrète : ouvre Options > Comms, FOIP… > Game Telemetry Passphrase (ou Regenerate)');
    setLink('disconnected', msg);
    scheduleReconnect();
  });
  call.on('end', () => {
    if (finished) return;
    finished = true;
    setLink('disconnected', 'the game ended the stream');
    scheduleReconnect();
  });
}

// Frame-rate meter + "connected but silent" detection (frames only flow once spawned in-game).
let framesAtLastTick = 0;
setInterval(() => {
  state.fps = state.frames - framesAtLastTick;
  framesAtLastTick = state.frames;
  if (state.link === 'streaming' && Date.now() - state.lastFrameAt > 2000) setLink('connected');
  broadcast({ type: 'stats', fps: state.fps, frames: state.frames });
}, 1000);

const unary = (method, req, timeoutMs = 5000) => new Promise((resolve, reject) => {
  const used = passphrase ? passphrase.current ?? passphrase.pick() : null;
  client[method](req, authMetadata(used), { deadline: Date.now() + timeoutMs }, (err, res) => {
    if (err) {
      if (isAuthError(err) && used) { state.auth = 'rejected'; broadcast({ type: 'status', ...statusPayload() }); }
      return reject(err);
    }
    authOk(used);
    resolve(res);
  });
});

async function refreshActions() {
  try {
    const res = await unary('ListTriggerableActions', {});
    state.actions = res.actions;
    state.actionsError = null;
    log(`[grpc] ${res.actions.length} triggerable actions`);
  } catch (err) {
    state.actionsError = err.code === grpc.status.UNIMPLEMENTED
      ? 'ListTriggerableActions not implemented by this game build (4.10 is read-only)'
      : isAuthError(err) ? T('passphrase missing or rejected by the game', 'phrase secrète manquante ou refusée par le jeu')
      : `${grpc.status[err.code] ?? err.code}: ${err.details || err.message}`;
    log(`[grpc] list actions failed — ${state.actionsError}`);
  }
  broadcast({ type: 'actions', actions: state.actions, error: state.actionsError });
  return state.actions;
}

async function triggerAction(actionName, holdMs) {
  if (!cfg.triggerEnabled) return { status: 'BRIDGE_TRIGGER_DISABLED', message: 'bridge started with --no-trigger' };
  if (typeof actionName !== 'string' || !actionName) return { status: 'BRIDGE_BAD_REQUEST', message: 'action name required' };
  const req = { action_name: actionName };
  if (holdMs != null) {
    const n = Number(holdMs);
    if (!Number.isInteger(n) || n < 0) return { status: 'BRIDGE_BAD_REQUEST', message: 'hold_ms must be a non-negative integer' };
    req.hold_ms = Math.min(n, 10000); // le jeu borne à 10 s (doc officielle)
  }
  try {
    const res = await unary('TriggerGameAction', req);
    log(`[action] ${actionName}${req.hold_ms != null ? ` (hold ${req.hold_ms} ms)` : ''} → ${res.status}${res.message ? ` ${res.message}` : ''}`);
    return res;
  } catch (err) {
    const res = { status: 'BRIDGE_GRPC_ERROR', message: `${grpc.status[err.code] ?? err.code}: ${err.details || err.message}` };
    log(`[action] ${actionName} → ${res.message}`);
    return res;
  }
}

function statusPayload() {
  return {
    link: state.link,
    error: state.lastError,
    game: cfg.game,
    mock: cfg.mock,
    public: cfg.public,
    version: VERSION,
    latest: state.latest ?? null, // {version, url} : dernière version publiée sur GitHub
    triggerEnabled: cfg.triggerEnabled,
    lastFrameAt: state.lastFrameAt || null,
    frames: state.frames,
    fps: state.fps,
    pid: process.pid, owned: process.env.MFD_OWNED === '1', // lancé par l'appli installée : elle l'arrête en quittant
    auth: { state: state.auth, source: passphrase?.current?.source ?? null, saved: !!passphrase?.hasSaved },
  };
}

// Phrase collée dans une page. Elle n'est jamais renvoyée aux pages (seulement l'état et la source).
function setPassphrase(p) {
  if (cfg.public) return { ok: false, error: T('disabled in the online demo', 'désactivé dans la démo en ligne') };
  if (!passphrase) return { ok: false, error: T('bridge not ready yet', 'pont pas encore prêt') };
  const error = passphrase.save(p);
  if (error) return { ok: false, error };
  state.auth = 'none';
  if (state.link === 'streaming') refreshActions().catch(() => {});
  else scheduleReconnect(50);
  broadcast({ type: 'status', ...statusPayload() });
  return { ok: true };
}

// ---- Game.log : session (build, shard, serveur) ------------------------------------------------
let gamelog = null, playtime = null, injuries = null;
const sessionPayload = () => {
  const s = gamelog?.get() ?? { file: null };
  return { enabled: !!gamelog, ...s, ...(playtime ? { playtime: playtime.get(s.gameStartedAt) } : {}),
    ...(injuries ? { injuries: injuries.visible(s.injuries, s.branch) } : {}) };
};

function startGameLog() {
  if (cfg.mock && !flag('real-gamelog')) {
    gamelog = startMockSession({ onChange: () => broadcast({ type: 'session', data: sessionPayload() }) });
    return log('[gamelog] simulated session (--mock)');
  }
  const dirs = GAME_DIRS();
  const send = () => broadcast({ type: 'session', data: sessionPayload() });
  playtime = createPlaytime({ dirs, log, onChange: send });
  injuries = createInjuryTracker({ log, onChange: send, onDeath: (at) => gamelog?.died(at) });
  gamelog = startGameLogWatcher({
    dirs, log,
    onChange: (s) => { playtime.touch(s?.gameStartedAt, s?.logUpdatedAt); send(); },
  });
}

// ---- redémarrage : relance une copie détachée du pont (mêmes options) puis quitte -------------------
let restarting = false;
function restartBridge(reason = 'requested by the page') {
  if (restarting || cfg.public) return;
  restarting = true;
  log(`[bridge] restarting (${reason})`);
  const args = [...process.argv.slice(1).filter((a) => a !== '--wait-port'), '--wait-port'];
  const child = spawn(process.execPath, args, { cwd: process.cwd(), detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  broadcast({ type: 'restarting' });
  setTimeout(() => process.exit(0), 150);
}

// ---- HTTP ---------------------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.wasm': 'application/wasm',
};

const holo = createHoloStore({ log });

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(localize(JSON.stringify(body), res.lang));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// `defaults: true` remplit les champs non envoyés. Une build 4.10 ne connaît pas les champs 5.0 : sans `header` (envoyé à
// chaque frame en 5.0), crime_stat = 0 et player_name = "" seraient de fausses valeurs → on les retire.
// Doc officielle : `tracked_contract.details` n'est envoyé qu'une fois par `revision` (première frame de la révision
// ou peu après) ; ensuite il est absent et il faut garder le dernier reçu. On le réinjecte pour que toutes les pages le voient.
let contractCache = null; // {revision, details}
function keepContractDetails(frame) {
  const tc = frame?.actor?.state?.tracked_contract;
  if (!tc) return;
  if (tc.details) contractCache = { revision: tc.revision, details: tc.details };
  else if (contractCache && contractCache.revision === tc.revision) tc.details = contractCache.details;
}

function stripPre50Defaults(frame) {
  if (frame?.header) return;
  const st = frame?.actor?.state;
  if (st) { delete st.crime_stat; delete st.player_name; }
  // champs simples en 4.10 mais `optional` en 5.0 : 0 n'est pas envoyé → on remet la valeur par défaut 4.10
  const vs = frame?.vehicle?.state, ins = vs?.flight?.instruments;
  if (ins) { ins.quantum_fuel ??= 0; ins.altitude ??= 0; }
  if (vs) vs.health ??= 0;
}

// Un site web ouvert dans le navigateur peut viser localhost : sans contrôle il lirait la télémétrie et déclencherait des
// actions. On n'accepte que nos propres pages (Origin = Host) et un Host local : localhost, une IP, ou un nom de machine du
// réseau (sans point ou en .local) — un nom de domaine qui pointerait vers 127.0.0.1 (« DNS rebinding ») est refusé.
// Pas d'Origin = programme local (appli, curl) ou simple lecture de page.
// Démo en ligne : servie sous un nom de domaine et en HTTPS par Traefik, avec des données fictives : rien à protéger ici.
function trusted(req) {
  if (cfg.public) return true;
  const host = req.headers.host ?? '';
  let name;
  try { name = new URL(`http://${host}`).hostname; } catch { return false; }
  if (!(/^\d+\.\d+\.\d+\.\d+$/.test(name) || name.startsWith('[') || !name.includes('.') || name.endsWith('.local'))) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate') return false;
  return !req.headers.origin || req.headers.origin === `http://${host}`;
}

const server = http.createServer(async (req, res) => {
  res.lang = langOf(req.url); // ?lang=fr, sinon anglais
  if (!trusted(req)) return sendJson(res, 403, { error: 'origin refused' });
  try {
    const url = new URL(req.url, 'http://x'); // dans le try : une URL invalide (`//`) arrêterait sinon le pont
    // démo en ligne : arrivée directe dans le MFD, sans le menu (explorer.html reste accessible)
    if (cfg.public && (url.pathname === '/' || url.pathname === '/index.html')) { res.writeHead(302, { Location: `/mfd.html${url.search}`, 'Cache-Control': 'no-cache' }); return res.end(); }
    if (url.pathname === '/api/status') return sendJson(res, 200, statusPayload());
    if (url.pathname === '/api/frame') return sendJson(res, 200, { t: state.lastFrameAt || null, data: state.lastFrame });
    if (url.pathname === '/api/restart' && req.method === 'POST') { if (cfg.public) return sendJson(res, 403, { error: T('disabled in the online demo', 'désactivé dans la démo en ligne') }); sendJson(res, 200, { ok: true }); return restartBridge('HTTP'); }
    if (url.pathname === '/api/passphrase' && req.method === 'POST') return sendJson(res, 200, setPassphrase((await readBody(req)).passphrase));
    if (url.pathname === '/api/session') return sendJson(res, 200, sessionPayload());
    if (url.pathname === '/api/schema') return sendJson(res, 200, getSchema());
    if (url.pathname === '/api/actions' && req.method === 'GET') {
      if ((url.searchParams.has('refresh') && !cfg.public) || !state.actions) await refreshActions();
      return sendJson(res, 200, { actions: state.actions, error: state.actionsError, triggerEnabled: cfg.triggerEnabled });
    }
    if (url.pathname === '/api/actions/trigger' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, await triggerAction(body.action ?? body.action_name, body.hold_ms));
    }
    if (url.pathname === '/api/holo' && cfg.public && url.searchParams.get('cls') !== PUBLIC_HOLO) return sendJson(res, 200, { ok: false, error: T('not available in the online demo', 'indisponible dans la démo en ligne') });
    if (url.pathname === '/api/holo') return sendJson(res, 200, await holo.get(url.searchParams.get('cls')).catch((e) => ({ ok: false, error: e.message })));
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });

    // static files
    // /holo/ = modèles 3D en cache (nom versionné → cache définitif) ; /vendor/three/ = three.js installé par npm
    const [root, rel, fixed] = url.pathname.startsWith('/holo/') ? [HOLO_DIR, url.pathname.slice(6), true]
      : /^\/vendor\/three\/(build|examples\/jsm)\//.test(url.pathname) ? [THREE_DIR, url.pathname.slice(13), false] : [PUBLIC_DIR, url.pathname, false];
    let file = path.normalize(path.join(root, decodeURIComponent(rel)));
    if (file !== root && !file.startsWith(root.replace(/[\\/]$/, '') + path.sep)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': fixed ? 'public, max-age=31536000, immutable' : 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    sendJson(res, 500, { error: String(err.message || err) });
  }
});

// ---- WebSocket ----------------------------------------------------------------------------------
// server → page: hello, status, stats, frame, actions, trigger_result
// page → server: { type: 'trigger', id?, action, hold_ms? }  |  { type: 'list_actions' }  |  { type: 'restart' }
//                | { type: 'set_passphrase', id?, passphrase } → passphrase_result {ok, error}
// (server → page aussi : session = infos de Game.log)
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024, verifyClient: ({ req }) => trusted(req) });
wss.on('error', () => {}); // les erreurs d'écoute sont gérées par listen()

function broadcast(msg) {
  if (!wss?.clients.size) return; // aucune page ouverte : rien à sérialiser
  const text = JSON.stringify(msg), by = {}; // une version par langue connectée
  for (const ws of wss.clients) if (ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(by[ws.lang] ??= localize(text, ws.lang));
}

wss.on('connection', (ws, req) => {
  ws.on('error', () => {}); // trame invalide ou trop grosse : ws ferme la connexion ; sans écouteur, le pont s'arrêterait
  if (cfg.public && wss.clients.size > PUBLIC_MAX_CLIENTS) return ws.close(1013, 'demo full');
  ws.lang = langOf(req.url);
  const send = (msg) => ws.send(localize(JSON.stringify(msg), ws.lang));
  log(`[ws] page connected from ${req.socket.remoteAddress} (${wss.clients.size} open)`);
  send({ type: 'hello', ...statusPayload() });
  if (state.actions || state.actionsError) send({ type: 'actions', actions: state.actions, error: state.actionsError });
  if (state.lastFrame) send({ type: 'frame', t: state.lastFrameAt, data: state.lastFrame });
  send({ type: 'session', data: sessionPayload() });
  let second = 0, count = 0;
  ws.on('message', async (raw) => {
    if (cfg.public) {
      const s = Math.floor(Date.now() / 1000);
      if (s !== second) { second = s; count = 0; }
      if (++count > PUBLIC_MAX_MSG_PER_S) return;
    }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return; // `null` est un JSON valide
    if (msg.type === 'trigger') {
      const result = await triggerAction(msg.action, msg.hold_ms);
      send({ type: 'trigger_result', id: msg.id ?? null, action: msg.action, ...result });
    } else if (msg.type === 'list_actions') {
      if (!cfg.public) await refreshActions(); // rediffusé à toutes les pages
    } else if (msg.type === 'set_passphrase') {
      send({ type: 'passphrase_result', id: msg.id ?? null, ...setPassphrase(msg.passphrase) });
    } else if (msg.type === 'restart') {
      restartBridge();
    }
  });
});

// ---- start --------------------------------------------------------------------------------------
/** Un pont MFD répond-il déjà sur ce port ? → son statut, sinon null (port libre ou pris par un autre programme). */
async function runningBridge() {
  const host = cfg.host === '0.0.0.0' ? '127.0.0.1' : cfg.host;
  try {
    const s = await (await fetch(`http://${host}:${cfg.port}/api/status`, { signal: AbortSignal.timeout(1500) })).json();
    return typeof s.link === 'string' && typeof s.mock === 'boolean' ? s : null;
  } catch { return null; }
}

async function main() {
  if (!cfg.waitPort && !cfg.listActions) {
    const other = await runningBridge();
    if (other) {
      const shown = cfg.host === '0.0.0.0' ? 'localhost' : cfg.host.replace('127.0.0.1', 'localhost');
      console.log(`\nThe bridge is already running${other.mock ? ' (mock mode, fake game)' : ''}. Open this address:\n\n    http://${shown}:${cfg.port}/mfd.html\n`);
      if (argv.length) console.log('The options of this command are ignored: stop the running bridge first to apply them.\n');
      process.exit(0); // des minuteurs globaux garderaient sinon le programme en vie
    }
  }
  if (cfg.mock) {
    let mock;
    for (let i = 0; !mock; i++) {
      try { mock = await startMockGame(2943, { log, passphrase: opt('mock-passphrase', 'MOCK_PASSPHRASE', null), jump: flag('mock-jump') }); } catch (err) {
        if (!cfg.waitPort || i >= 50) throw err;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    const { port } = mock;
    cfg.game = `127.0.0.1:${port}`;
  }
  passphrase = createPassphraseSource({
    explicit: cfg.passphrase,
    dirs: () => (cfg.mock && !flag('real-gamelog') ? [] : GAME_DIRS()),
    branchDir: () => (gamelog?.get()?.file ? path.dirname(gamelog.get().file) : null),
    log,
  });
  makeClient();

  if (cfg.listActions) {
    const actions = await refreshActions();
    if (!actions) process.exit(1);
    const byCat = Map.groupBy(actions, (a) => a.category);
    for (const [cat, list] of [...byCat].sort()) {
      console.log(`\n${cat} (${list.length})`);
      for (const a of list.sort((x, y) => x.action_name.localeCompare(y.action_name))) {
        console.log(`  ${a.action_name}${a.holdable ? '  [holdable]' : ''}`);
      }
    }
    console.log(`\n${actions.length} actions`);
    process.exit(0);
  }

  listen();
  openStream();
  if (cfg.gamelog) startGameLog();
  if (cfg.updateCheck && !cfg.mock) {
    startUpdateCheck({ log, onLatest: (l) => { state.latest = l; broadcast({ type: 'status', ...statusPayload() }); } });
  }
}

// Au redémarrage, l'ancien pont libère le port quelques instants après : on réessaie (10 s max).
function listen(attempt = 0) {
  const onError = (err) => {
    if (err.code === 'EADDRINUSE' && cfg.waitPort && attempt < 50) return setTimeout(() => listen(attempt + 1), 200);
    console.error(err.code === 'EADDRINUSE'
      ? `\nPort ${cfg.port} is already used by another program. Choose another one, for example: npm start -- --port ${cfg.port + 1}\n` : `[http] ${err.message}`);
    process.exit(1);
  };
  server.once('error', onError);
  server.listen(cfg.port, cfg.host, () => {
    server.off('error', onError);
    const shown = cfg.host === '0.0.0.0' ? 'localhost' : cfg.host;
    log(`[http] pages on http://${shown}:${cfg.port}/  (explorer: /explorer.html)`);
    if (cfg.host === '0.0.0.0') log('[http] open to the LAN: anyone on your network can read telemetry and trigger actions');
    log(`[grpc] game at ${cfg.game}${cfg.mock ? ' (mock)' : ''}; triggers ${cfg.triggerEnabled ? 'enabled' : 'disabled'}`);
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
