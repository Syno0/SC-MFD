// MFD tactile : onglets, mode « Personnaliser », tiroir d'ajout, détection des nouvelles variables.
import { SCTelemetry } from '../sc-telemetry.js';
import { T, LOCALE, LANG, setLang, translatePage } from '../i18n.js';
import { PAGES } from './pages.js';
import { mapData } from './widgets-map.js';
import { LINKS } from './starmap-view.js';
import { dist } from './starmap-pos.js';
import { Dashboard, uidOf, readSaved } from './dashboard.js';
import { WIDGETS, Journal, FightLog, prettySeat } from './widgets.js';
import { createHoloView } from './holo-view.js';
import { isGround, seatVehicle, setIcon, vehicleIcon } from './widgets-vehicle.js';
import { icon } from './icons.js';
import { addJob, wake, potato, setPotato } from './motion.js';
import { flatten, describePath, describeValue, enumFr, setClass, setText } from './format.js';
import { ctx, triggerMatching } from './ui.js';
import { createFightWatch } from './fight.js';
import { createHealthWarning } from './health-warning.js';
import { createDamageFx } from './damage.js';
import { createQuantumFx, QT } from './quantum.js';
import { createContractPopup } from './contract-popup.js';
import { setupWindowMode } from './window-mode.js';

translatePage();
const $ = (s) => document.querySelector(s);
const sc = new SCTelemetry();
ctx.sc = sc;
let galaxy = null; // { map, loc } une fois la carte chargée
mapData().then((d) => (galaxy = d).loc.subscribe((P) => {
  if (P.trip?.guessed && P.trip.toName && QT.active) QT.label = P.trip.toName; // destination non nommée par le jeu, retrouvée par la distance
})).catch((e) => console.error('[map]', e)); // la position est suivie même si l'onglet Carte n'est pas affiché
ctx.toast = (...a) => toast(...a);
const state = {
  page: null, edit: false, drawer: false, lastFrame: 0,
  fresh: {}, vars: {}, // par onglet : nouvelles variables / inventaire courant
};

// ---------------------------------------------------------------- variables déjà vues
const seen = {};
for (const p of PAGES) {
  try { seen[p.id] = new Set(JSON.parse(localStorage.getItem(`mfd.seen.${p.id}`) ?? '[]')); } catch { seen[p.id] = new Set(); }
}
const saveSeen = (id) => localStorage.setItem(`mfd.seen.${id}`, JSON.stringify([...seen[id]]));

// ---------------------------------------------------------------- onglet fourre-tout
// Widgets absents de la disposition (sauvegardée, sinon par défaut) de tous les autres onglets, rangés du plus grand au plus petit
// à la première place libre (taille par défaut puis minimale). Ceux qui ne rentrent pas restent dans le tiroir d'ajout.
function fillCatchAll(cat) {
  const used = new Set();
  for (const p of PAGES) {
    if (p === cat) continue;
    for (const it of readSaved(p) ?? p.layout) used.add(uidOf(it));
  }
  cat.widgets = Object.keys(WIDGETS).filter((t) => t !== 'var');
  const area = (it) => (it.w ? it.w * it.h : WIDGETS[it.type].size[0] * WIDGETS[it.type].size[1]);
  const cands = [...cat.widgets.map((type) => ({ type })), ...(cat.extra ?? [])].filter((it) => !used.has(uidOf(it)))
    .sort((a, b) => area(b) - area(a));
  // trop de surface à la taille par défaut : on commence par une taille intermédiaire (entre défaut et minimum)
  const overfull = cands.reduce((s, it) => s + area(it), 0) > cat.cols * cat.rows;
  const mid = (d) => [Math.ceil((d.size[0] + d.min[0]) / 2), Math.ceil((d.size[1] + d.min[1]) / 2)];
  const placed = [];
  const free = (r) => r.x + r.w <= cat.cols && r.y + r.h <= cat.rows
    && !placed.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  for (const it of cands) {
    const def = WIDGETS[it.type];
    const sizes = it.w ? [[it.w, it.h], [2, 3], def.min] : overfull ? [mid(def), def.min] : [def.size, def.min];
    let spot = null;
    for (const [w, h] of sizes) {
      for (let y = 0; !spot && y + h <= cat.rows; y++) {
        for (let x = 0; x + w <= cat.cols; x++) if (free({ x, y, w, h })) { spot = { ...it, x, y, w, h }; break; }
      }
      if (spot) break;
    }
    if (spot) placed.push(spot);
  }
  cat.layout = placed;
}
for (const p of PAGES) if (p.catchAll) fillCatchAll(p);

// ---------------------------------------------------------------- construction
const tabs = $('#tabs'), main = $('#pages');
const dashboards = {};
for (const p of PAGES) {
  tabs.insertAdjacentHTML('beforeend', `<button class="tab${p.iconOnly ? ' icon-only' : ''}" type="button" data-page="${p.id}" title="${p.label}"><em class="tab-icon">${icon(p.icon)}</em><span>${p.label}</span><i class="badge" hidden></i></button>`);
  const sec = document.createElement('section');
  sec.className = 'page';
  sec.dataset.page = p.id;
  main.append(sec);
  dashboards[p.id] = new Dashboard(sec, p, { onChange: () => { discover(); if (state.drawer) renderDrawer(); } });
}
tabs.addEventListener('click', (e) => {
  const b = e.target.closest('[data-page]');
  if (b) showPage(b.dataset.page);
});

function showPage(id) {
  if (!dashboards[id]) id = PAGES[0].id;
  state.page = id;
  document.body.dataset.page = id;
  for (const b of tabs.children) b.classList.toggle('active', b.dataset.page === id);
  for (const s of main.children) s.hidden = s.dataset.page !== id;
  if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  localStorage.setItem('mfd.page', id);
  if (sc.frame) dashboards[id].update(sc.frame);
  dashboards[id].setEdit(state.edit);
  refreshNewButton();
  if (state.drawer) renderDrawer();
  renderVehicleWait();
}
window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));

// ---------------------------------------------------------------- télémétrie
sc.on('frame', (f) => {
  state.lastFrame = Date.now();
  Journal.feed(f);
  autoSwitch(f);
  fightWatch.feed(f);
  navSwitch(f);
  FightLog.feed(f);
  // perte du bloc véhicule = on quitte le poste (le perso peut encore être « assis » pendant qu'il se lève)
  if (f.vehicle) vwLostAt = 0;
  else if (vwHadVehicle) vwLostAt = Date.now();
  else if (vwLostAt && isSeated(f) === false && Date.now() - vwLostAt > 2500) vwLostAt = 0; // debout : sortie terminée
  vwHadVehicle = !!f.vehicle;
  const seat = f.actor?.state?.seat_name ?? '';
  if (f.vehicle || !isSeated(f)) vwSeatAt = 0;
  // rôle encore vide : le vaisseau se charge (valeurs provisoires du jeu), le délai avant le panneau `nodata` ne court pas
  else if (!vwSeatAt || seat !== vwSeat || (!knownState(f.actor.state.crew_role) && !isGround(f))) vwSeatAt = Date.now();
  vwSeat = seat;
  const vIcon = vehicleIcon(f, sc.session); // avion ou rover : onglet Pilotage et écran d'attente
  setIcon(tabIconEl, vIcon); setIcon(vwIconEl, vIcon);
  framePending = true; // les détections ci-dessus voient toutes les frames ; les tuiles suivent l'horloge de l'affichage
  wake();
  renderVehicleWait();
});
let framePending = false;
addJob(() => {
  if (framePending && !document.hidden) { framePending = false; dashboards[state.page]?.update(sc.frame); }
  return false;
});

// ---------------------------------------------------------------- attente du véhicule (onglets `needsVehicle`)
// Le bloc `vehicle` n'arrive qu'une fois installé au poste : entre-temps (animation pour s'asseoir), écran d'attente.
// Au départ du poste, le bloc disparaît d'abord : « Sortie du poste » (silhouette qui se lève) tant que le perso est
// encore assis, et au moins 2,5 s.
// Véhicule terrestre (constaté le 2026-12-27, Ursa) : le jeu n'envoie JAMAIS le bloc `vehicle`, seulement `weapons` et `actor`. Assis
// depuis NO_DATA_MS sans ce bloc → mode `nodata` : panneau de commandes (l'onglet Combat, lui, s'affiche s'il a ses armes).
const NO_DATA_MS = 4000, LEAVING_MAX_MS = 8000;
let vwHadVehicle = false, vwLostAt = 0, vwSeatAt = 0, vwSeat = '';
const VW_CMDS = [
  [T('Power', 'Alimentation'), 'battery', 'v_power_toggle'], [T('Flight Ready', 'Systèmes prêts'), 'check', 'v_flightready'], [T('Thrusters', 'Moteurs'), 'flame', 'v_power_toggle_thrusters'],
  [T('Weapons', 'Armes'), 'crosshair', 'v_power_toggle_weapons'], [T('Shields', 'Boucliers'), 'shield', 'v_power_toggle_shields'], [T('Headlights', 'Phares'), 'lamp', 'v_lights'],
  [T('Doors', 'Portes'), 'door', 'v_toggle_all_doors'], [T('Door Locks', 'Verrouillage'), 'lock', 'v_toggle_all_doorlocks'],
];
main.insertAdjacentHTML('beforeend', `<div id="vehicle-wait" hidden>
  <div class="vw-holo"></div>
  <div class="vw-anim"><i></i><i></i><i></i><span class="vw-sweep"></span><span class="vw-icon"></span></div>
  <svg class="vw-stand" viewBox="0 0 100 100" aria-hidden="true">
    <path class="vw-chair" d="M24 26 V64 H52 M30 64 V88 M48 64 V88"/>
    <path class="vw-body" d="M38 34 L36 60 L60 60 L60 86"/>
    <path class="vw-leg" d="M36 60 L60 60 L60 86"/>
    <path class="vw-arm" d="M38 37 L56 52"/>
    <circle class="vw-head" cx="40" cy="23" r="7"/>
    <path class="vw-floor" d="M10 89 H92"/>
  </svg>
  <b></b><small></small><div class="vw-dots"><i></i><i></i><i></i></div>
  <div class="vw-cmds">${VW_CMDS.map(([label, ic], n) => `<button class="btn" type="button" data-cmd="${n}">${icon(ic)}<span>${label}</span></button>`).join('')}</div></div>`);
const vwEl = $('#vehicle-wait'), vwIconEl = vwEl.querySelector('.vw-icon'), tabIconEl = tabs.querySelector('.tab[data-page="flight"] .tab-icon');
setIcon(vwIconEl, 'ship');
const vwHolo = createHoloView(vwEl.querySelector('.vw-holo')); // véhicule sans bloc `vehicle` : modèle 3D d'après le siège
vwEl.addEventListener('click', (e) => {
  const c = VW_CMDS[e.target.closest('[data-cmd]')?.dataset.cmd];
  if (c) triggerMatching(new RegExp(`^${c[2]}$`), c[0]);
});
const knownState = (v) => { const k = SCTelemetry.short(v); return !!k && !['UNSPECIFIED', 'INACTIVE'].includes(k); };
const VW_TEXT = {
  leaving: [T('Leaving seat', 'Sortie du poste en cours'), T('Closing the vehicle link…', 'Fermeture de la liaison avec le véhicule…')],
  seating: [T('Entering seat', 'Installation au poste'), T('Receiving vehicle data…', 'Réception des données du véhicule…')],
  idle: [T('Waiting for a vehicle', 'En attente d\'un véhicule'), T('Take a seat to activate this screen', 'Installe-toi à un poste pour activer cet écran')],
};
function renderVehicleWait() {
  const page = PAGES.find((p) => p.id === state.page), f = sc.frame;
  const now = Date.now(), seated = f ? isSeated(f) : null;
  const leaving = vwLostAt && now - vwLostAt < (seated ? LEAVING_MAX_MS : 2500);
  const noData = !leaving && seated && vwSeatAt && now - vwSeatAt > (isGround(f) ? 1000 : NO_DATA_MS); // rover reconnu : inutile d'attendre
  const show = !!(!(noData && page?.id === 'combat' && f.weapons?.weapons?.length) && page?.needsVehicle && f && !f.vehicle && !state.edit && sc.connected && Date.now() - state.lastFrame < 2500);
  if (show) {
    const mode = leaving ? 'leaving' : noData ? 'nodata' : seated ? 'seating' : 'idle';
    if (vwEl.dataset.mode !== mode) {
      vwEl.dataset.mode = mode;
      if (mode !== 'nodata') [vwEl.querySelector('b').textContent, vwEl.querySelector('small').textContent] = VW_TEXT[mode];
    }
    if (mode === 'nodata' || mode === 'seating') {
      const a = f.actor.state, role = SCTelemetry.short(a.crew_role), om = SCTelemetry.short(a.operator_mode), known = knownState(role);
      const veh = seatVehicle(a.seat_name, sc.session), title = vwEl.querySelector('b'), small = vwEl.querySelector('small'); // siège (télémétrie), variante du Game.log
      // rôle vide = valeurs provisoires du jeu à l'installation (mode MINING dans n'importe quel vaisseau) : poste lu dans le siège, mode ignoré
      const info = [known ? enumFr(role) : prettySeat(a.seat_name ?? ''), known && knownState(om) ? T(`${enumFr(om)} mode`, `Mode ${enumFr(om).toLowerCase()}`) : null].filter(Boolean).join(' · ');
      if (mode === 'seating') { // chargement : nom et poste seulement, pas de boutons
        setText(title, veh?.name ?? VW_TEXT.seating[0]);
        setText(small, veh ? `${info}\n${VW_TEXT.seating[1]}` : VW_TEXT.seating[1]);
      } else {
        setText(title, veh?.name ?? T('Vehicle', 'Véhicule'));
        setText(small, `${info}\n${T('The game sends no speed, power or status data for this vehicle.', 'Le jeu ne transmet ni vitesse, ni énergie, ni état pour ce véhicule.')}`);
        vwEl.classList.toggle('pilot', role === 'PILOT');
        vwHolo.set(veh?.cls ?? null, true);
      }
    }
  }
  if (vwEl.hidden === show) vwEl.hidden = !show;
  document.body.classList.toggle('vehicle-wait', show);
}

// ---------------------------------------------------------------- changement auto d'onglet assis / à pied
// Réglage `mfd.autoswitch` : { on, foot, seat } (onglets) ; { fightOn, fight } = onglet affiché quand un combat commence ;
// { navOn, nav } = onglet affiché quand on passe en mode NAV depuis l'onglet de combat ;
// { quantumOn } = onglet Carte au départ d'un saut quantique, puis Pilotage à la fin (si la Carte est encore affichée), quel que soit l'onglet affiché. On ne bascule qu'au changement d'état (s'asseoir /
// se lever), maintenu 0,6 s pour ignorer les transitions : on reste libre de changer d'onglet une fois assis.
const AS_DEFAULT = { on: true, foot: 'actor', seat: 'flight', fightOn: true, fight: 'combat', navOn: true, quantumOn: true, nav: 'flight' };
let asCfg = { ...AS_DEFAULT };
try { asCfg = { ...AS_DEFAULT, ...JSON.parse(localStorage.getItem('mfd.autoswitch') ?? '{}') }; } catch { /* défaut */ }
const asState = { applied: null, pending: null, since: 0 };
function isSeated(f) {
  const loc = f.actor?.state?.locomotion ?? '';
  if (/SEATED$/.test(loc)) return true;
  if (/ON_FOOT$|EVA$/.test(loc)) return false;
  return f.vehicle ? true : f.actor ? false : null; // locomotion non renseignée : présence du bloc véhicule
}
function autoSwitch(f) {
  const seated = isSeated(f);
  if (seated == null) return;
  if (seated !== asState.pending) { asState.pending = seated; asState.since = Date.now(); }
  if (seated === asState.applied || Date.now() - asState.since < 600) return;
  const first = asState.applied == null;
  asState.applied = seated;
  if (!asCfg.on || state.edit) return;
  const target = seated ? asCfg.seat : asCfg.foot, other = seated ? asCfg.foot : asCfg.seat;
  // À l'ouverture du MFD on ne corrige que si l'onglet affiché est celui de l'autre état.
  if (target === state.page || (first && state.page !== other)) return;
  showPage(target);
}
// Passage en mode NAV alors que l'onglet de combat est affiché → onglet de vol. Au changement de mode seulement.
let masterMode = null, qtState = null;
function navSwitch(f) {
  const qt = SCTelemetry.short(f.vehicle?.state?.quantum_travel?.state) || null, qtWas = qtState;
  qtState = qt;
  if (qtWas && qtWas !== qt && qt === 'TRAVELING' && asCfg.quantumOn && !state.edit) {
    if (state.page !== 'map') showPage('map');
    mapData().then(({ loc }) => loc.recenter()).catch(() => {}); // cadre la route, même si « Me suivre » était coupé
  } else if (qtWas === 'TRAVELING' && qt && qt !== qtWas && asCfg.quantumOn && !state.edit && state.page === 'map') showPage('flight'); // fin du saut ; un autre onglet choisi entre-temps est gardé
  const mode = SCTelemetry.short(f.vehicle?.state?.master_mode?.mode), was = masterMode;
  masterMode = mode || null;
  if (!was || was === mode || mode !== 'NAVIGATION') return;
  if (asCfg.navOn && !state.edit && state.page === asCfg.fight) showPage(asCfg.nav);
}
// Début d'un combat à bord (tir ou dégâts) : une seule bascule, on reste libre de changer d'onglet ensuite. Pas dans la
// démo en ligne, où le vaisseau simulé tire en permanence.
const fightWatch = createFightWatch(() => {
  if (asCfg.fightOn && !state.edit && !sc.status.public && state.page !== asCfg.fight) showPage(asCfg.fight);
});

const statusEl = $('#status');
function renderStatus() {
  const s = sc.status;
  let text, cls;
  if (!s.bridge) [text, cls] = [T('Bridge offline', 'Pont hors ligne'), 'bad'];
  else if (s.link === 'streaming') [text, cls] = [T('Game connected', 'Jeu connecté'), 'ok'];
  else if (s.link === 'connected') [text, cls] = [T('Waiting for game', 'En attente du jeu'), 'mid'];
  else [text, cls] = [T('Game not detected', 'Jeu non détecté'), 'bad'];
  statusEl.className = `status ${cls}`;
  statusEl.querySelector('span').textContent = text;
}
sc.on('status', renderStatus);
renderStatus();

// nouvelle version publiée (vérifiée par le pont, server/update.js) : le bouton ouvre la release GitHub dans le navigateur
const updateBtn = $('#update-btn');
// Paramètres : version du pont (qui sert la page) ; celle de l'appli de bureau, lue dans l'identifiant du navigateur, seulement si elle diffère
const appVersion = /\bsc-?mfd\/(\d+\.\d+\.\d+)/i.exec(navigator.userAgent)?.[1] ?? null;
function renderVersion(bridge) {
  const differs = bridge && appVersion && bridge !== appVersion, el = $('#version');
  setText(el, differs ? T(`App ${appVersion}\nBridge ${bridge}`, `Appli ${appVersion}\nPont ${bridge}`) : `Version ${bridge ?? appVersion ?? '—'}`);
  setClass(el, 'differs', differs);
}
let update = null; // dernière version publiée, si elle est plus récente que l'appli (dans un navigateur : que le pont)
const isNewer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;
sc.on('status', ({ latest, version }) => {
  const mine = appVersion ?? version;
  update = latest && mine && isNewer(latest.version, mine) ? latest : null;
  updateBtn.hidden = !update;
  renderVersion(version);
  if (update) updateBtn.title = T(`Version ${update.version} is available (installed: ${mine})`, `Version ${update.version} disponible (installée : ${mine})`);
});
updateBtn.addEventListener('click', () => {
  if (!update) return;
  if (window.mfdDesktop?.openRelease) window.mfdDesktop.openRelease(update.version);
  else window.open(update.url, '_blank', 'noopener');
  toast(T(`Version ${update.version}: release page opened in your browser`, `Version ${update.version} : page de la release ouverte dans le navigateur`));
});

// Événements du Game.log → Journal. Au premier message on ne reprend que les 15 dernières minutes ;
// si le log a été relu (jeu relancé, passage LIVE ↔ PTU), les numéros repartent de 1 → on repart de zéro.
let lastEventId = null, lastEventFile = null;
sc.on('session', (s) => {
  const evs = s?.events ?? [];
  if (lastEventId == null || s?.file !== lastEventFile || (evs.at(-1)?.id ?? 0) < lastEventId) {
    const recent = Date.now() - 15 * 60e3;
    for (const e of evs) if (Date.parse(e.at) >= recent) Journal.push(e.kind, e.text, e.level, e.icon, new Date(e.at));
  } else {
    for (const e of evs) if (e.id > lastEventId) Journal.push(e.kind, e.text, e.level, e.icon, new Date(e.at));
  }
  lastEventId = evs.at(-1)?.id ?? 0;
  lastEventFile = s?.file ?? null;
  FightLog.session(s);
});
setInterval(() => {
  const live = sc.connected && Date.now() - state.lastFrame < 2500;
  document.body.classList.toggle('stale', !live);
  if (!live) renderVehicleWait(); // plus de frames : on laisse la place au bandeau « En attente des données du jeu »
  setText($('#clock'), new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }));
}, 500);

// ---------------------------------------------------------------- détection des variables
const covered = (path, disp) => disp.some((d) => path === d || path.startsWith(`${d}.`));
/** Variables affichées : celles de l'onglet ; pour le fourre-tout, celles de tous les onglets (→ « affichées nulle part »). */
const dispOf = (id) => (PAGES.find((p) => p.id === id)?.catchAll
  ? Object.values(dashboards).flatMap((d) => d.displayedPaths()) : dashboards[id].displayedPaths());
let lastSig = '';
// « Nouvelle variable » = affichée sur AUCUN onglet. Badge sur l'onglet dont le périmètre (scope) la contient ; le fourre-tout ne
// signale que celles qui n'entrent dans le périmètre d'aucun autre onglet (game.*, quantum_travel…). Le tiroir, lui, garde
// le périmètre local : on peut toujours ajouter une variable déjà affichée ailleurs.
function discover() {
  if (!sc.frame) return;
  const allDisp = Object.values(dashboards).flatMap((d) => d.displayedPaths());
  const otherScopes = PAGES.filter((p) => !p.catchAll).flatMap((p) => p.scope);
  for (const p of PAGES) {
    const vars = flatten(sc.frame, p.scope);
    const fresh = [];
    let changed = false;
    for (const path of vars.keys()) {
      if (covered(path, allDisp)) {
        if (!seen[p.id].has(path)) { seen[p.id].add(path); changed = true; }
      } else if (!seen[p.id].has(path) && !(p.catchAll && covered(path, otherScopes))) fresh.push(path);
    }
    if (changed) saveSeen(p.id);
    state.vars[p.id] = vars;
    state.fresh[p.id] = fresh;
    // « .tab » obligatoire : <body> porte aussi data-page (onglet ouvert), un sélecteur plus court prendrait la première pastille
    const badge = tabs.querySelector(`.tab[data-page="${p.id}"] .badge`);
    if (badge.hidden === !!fresh.length) badge.hidden = !fresh.length;
    setText(badge, fresh.length);
  }
  refreshNewButton();
  const sig = PAGES.map((p) => `${p.id}:${state.fresh[p.id].length}:${state.vars[p.id].size}`).join('|');
  if (state.drawer && sig !== lastSig) renderDrawer();
  lastSig = sig;
}
setInterval(discover, 1000);

const newBtn = $('#new-vars');
function refreshNewButton() {
  const n = state.fresh[state.page]?.length ?? 0;
  newBtn.hidden = !n;
  newBtn.querySelector('span').textContent = String(n);
  newBtn.title = n > 1 ? T(`${n} new variables`, `${n} nouvelles variables`) : T('1 new variable', '1 nouvelle variable');
}
newBtn.addEventListener('click', () => { setEdit(true); openDrawer(); });

// ---------------------------------------------------------------- mode personnaliser
function setEdit(on) {
  state.edit = on;
  document.body.classList.toggle('editing', on);
  for (const d of Object.values(dashboards)) d.setEdit(on);
  if (!on) closeDrawer();
  renderVehicleWait();
}
$('#edit-btn').addEventListener('click', () => setEdit(!state.edit));
$('#done-btn').addEventListener('click', () => setEdit(false));
$('#add-btn').addEventListener('click', () => (state.drawer ? closeDrawer() : openDrawer()));

const resetBtn = $('#reset-btn');
let resetArmed = 0;
resetBtn.addEventListener('click', () => {
  if (Date.now() < resetArmed) {
    resetArmed = 0;
    resetBtn.classList.remove('armed');
    resetBtn.querySelector('span').textContent = T('Reset', 'Réinitialiser');
    dashboards[state.page].reset();
    toast(T('Default layout restored', 'Disposition par défaut restaurée'));
    return;
  }
  resetArmed = Date.now() + 3000;
  resetBtn.classList.add('armed');
  resetBtn.querySelector('span').textContent = T('Confirm?', 'Confirmer ?');
  setTimeout(() => {
    if (Date.now() >= resetArmed) { resetBtn.classList.remove('armed'); resetBtn.querySelector('span').textContent = T('Reset', 'Réinitialiser'); }
  }, 3100);
});

// ---------------------------------------------------------------- tiroir d'ajout
const drawer = $('#drawer'), drawerBody = $('#drawer-body');
function openDrawer() { state.drawer = true; drawer.classList.add('open'); renderDrawer(); }
function closeDrawer() { state.drawer = false; drawer.classList.remove('open'); }
$('#drawer-close').addEventListener('click', closeDrawer);

function varRow(path, value, { fresh } = {}) {
  const { title, context } = describePath(path);
  const d = describeValue(path, value);
  return `<div class="d-row${fresh ? ' fresh' : ''}">
    <div class="d-text"><b>${title}${fresh ? `<em>${T('New', 'Nouveau')}</em>` : ''}</b><small>${context ? context + ' · ' : ''}${path}</small></div>
    <span class="d-val" data-level="${d.level}">${d.text}${d.unit ? ' ' + d.unit : ''}</span>
    ${fresh ? `<button class="btn ghost-btn" type="button" data-ignore="${path}">${T('Ignore', 'Ignorer')}</button>` : ''}
    <button class="btn primary" type="button" data-add-var="${path}">${icon('plus')}<span>${T('Add', 'Ajouter')}</span></button></div>`;
}

function renderDrawer() {
  const id = state.page, dash = dashboards[id];
  const vars = state.vars[id] ?? new Map();
  const fresh = state.fresh[id] ?? [];
  const disp = dispOf(id);
  const hidden = dash.hiddenBuiltins();
  const others = [...vars.keys()].filter((p) => !covered(p, disp) && !fresh.includes(p));
  let html = '';
  if (fresh.length) {
    html += `<section><h3>${icon('spark')} ${T('New variables detected', 'Nouvelles variables détectées')} <button class="btn ghost-btn" type="button" data-ignore-all>${T('Ignore all', 'Tout ignorer')}</button></h3>
      ${fresh.map((p) => varRow(p, vars.get(p), { fresh: true })).join('')}</section>`;
  }
  html += `<section><h3>${T('Hidden elements', 'Éléments masqués')}</h3>${hidden.length ? hidden.map((t) => `<div class="d-row">
      <div class="d-icon">${icon(WIDGETS[t].icon)}</div><div class="d-text"><b>${WIDGETS[t].title}</b><small>${T('Built-in widget', 'Widget intégré')}</small></div>
      <button class="btn primary" type="button" data-add-widget="${t}">${icon('plus')}<span>${T('Add', 'Ajouter')}</span></button></div>`).join('')
    : T('<p class="d-empty">All built-in elements are shown.</p>', '<p class="d-empty">Tous les éléments intégrés sont affichés.</p>')}</section>`;
  html += `<section><h3>${T('Other available variables', 'Autres variables disponibles')} <small>${others.length}</small></h3>${!sc.frame ? T('<p class="d-empty">Waiting for game data…</p>', '<p class="d-empty">En attente des données du jeu…</p>')
    : others.length ? others.map((p) => varRow(p, vars.get(p))).join('') : T('<p class="d-empty">All variables for this tab are shown.</p>', '<p class="d-empty">Toutes les variables de cet onglet sont affichées.</p>')}</section>`;
  drawerBody.innerHTML = html;
}

drawerBody.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const dash = dashboards[state.page];
  if (t.dataset.addVar) {
    if (!dash.add('var', { path: t.dataset.addVar })) toast(T('No room left: move or hide an element', 'Plus de place : déplace ou masque un élément'), 'bad');
  } else if (t.dataset.addWidget) {
    if (!dash.add(t.dataset.addWidget)) toast(T('No room left: move or hide an element', 'Plus de place : déplace ou masque un élément'), 'bad');
  } else if (t.dataset.ignore) {
    seen[state.page].add(t.dataset.ignore); saveSeen(state.page);
  } else if ('ignoreAll' in t.dataset) {
    for (const p of state.fresh[state.page] ?? []) seen[state.page].add(p);
    saveSeen(state.page);
  } else return;
  discover();
  renderDrawer();
});

// ---------------------------------------------------------------- divers
function toast(text, cls = '') {
  const el = document.createElement('div');
  el.className = `toast ${cls}`;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}

$('#fs-btn').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => toast(T('Full screen refused by the browser', 'Plein écran refusé par le navigateur'), 'bad'));
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

for (const [sel, ic] of [['#edit-btn', 'edit'], ['#fs-btn', 'fullscreen'], ['#add-btn', 'plus'], ['#reset-btn', 'reset'], ['#restart-btn', 'cog'], ['#done-btn', 'check'], ['#drawer-close', 'close'], ['#screen-btn', 'screens'], ['#quit-btn', 'close'], ['#screen-close', 'close'], ['#new-vars', 'spark'], ['#update-btn', 'download']]) {
  $(sel).insertAdjacentHTML('afterbegin', icon(ic));
}

// application de bureau (fenêtre sans cadre ni focus) : ses commandes sont dans les Paramètres du mode Personnaliser
if (window.mfdDesktop) {
  $('#fs-btn').hidden = true;
  $('#quit-btn').hidden = false;
  $('#quit-btn').addEventListener('click', () => window.mfdDesktop.quit());
}

// choix de l'écran : plan des écrans détectés (positions réelles) + liste ; se met à jour si on branche / débranche un écran
const desktop = window.mfdDesktop;
const screenModal = $('#screen-modal');
function renderScreens(list) {
  const x0 = Math.min(...list.map((s) => s.bounds.x)), y0 = Math.min(...list.map((s) => s.bounds.y));
  const W = Math.max(...list.map((s) => s.bounds.x + s.bounds.width)) - x0, H = Math.max(...list.map((s) => s.bounds.y + s.bounds.height)) - y0;
  const k = Math.min(56 / W, 20 / H); // rem par pixel
  const map = $('#scr-map'), box = $('#scr-list');
  map.style.width = `${W * k}rem`;
  map.style.height = `${H * k}rem`;
  const button = (s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.screen = s.id;
    b.classList.toggle('active', s.current);
    return b;
  };
  map.replaceChildren(...list.map((s) => {
    const b = button(s);
    b.style.cssText = `left:${(s.bounds.x - x0) * k}rem;top:${(s.bounds.y - y0) * k}rem;width:${s.bounds.width * k}rem;height:${s.bounds.height * k}rem`;
    b.textContent = s.n;
    b.setAttribute('aria-label', T(`Display ${s.n}`, `Écran ${s.n}`));
    return b;
  }));
  box.replaceChildren(...list.map((s) => {
    const b = button(s), name = document.createElement('b'), info = document.createElement('small');
    name.textContent = T(`Display ${s.n}`, `Écran ${s.n}`);
    info.textContent = [s.label, `${s.width} × ${s.height}`, s.primary && T('primary', 'principal'), s.touch && T('touch', 'tactile'), s.current && T('MFD here', 'MFD ici')].filter(Boolean).join(' · ');
    b.append(name, info);
    return b;
  }));
  $('#scr-note').textContent = list.length > 1 ? T('Your choice is remembered next time.', 'Le choix est gardé au prochain lancement.') : T('Only one display detected. Plug in another one and it will appear here.', 'Un seul écran détecté. Branche-en un autre : il apparaîtra ici.');
}
async function openScreens() {
  renderScreens(await desktop.listDisplays());
  screenModal.hidden = false;
}
const closeScreens = () => { screenModal.hidden = true; };
if (desktop?.listDisplays) {
  $('#screen-btn').hidden = false;
  $('#screen-btn').addEventListener('click', openScreens);
  desktop.onDisplays((list) => { if (!screenModal.hidden) renderScreens(list); });
}
if (desktop?.windowState) setupWindowMode(desktop, $('#scr-opts'), $('.nav')); // absent des versions installées plus anciennes
$('#screen-close').addEventListener('click', closeScreens);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeScreens(); });
screenModal.addEventListener('click', async (e) => {
  if (e.target === screenModal) return closeScreens();
  const b = e.target.closest('[data-screen]');
  if (!b) return;
  closeScreens();
  if (b.classList.contains('active')) return;
  if (!(await desktop.chooseDisplay(Number(b.dataset.screen)))) toast(T('This display is no longer available', 'Cet écran n\'est plus disponible'), 'bad');
});

// ---------------------------------------------------------------- Paramètres (mode Personnaliser) : redémarrer le pont / l'appli
// page plein écran sous l'en-tête ; fermée par ✕, Échap, la sortie du mode Personnaliser ou un changement d'onglet
const restartMenu = $('#restart-menu');
for (const b of restartMenu.querySelectorAll('[data-desk-only]')) b.hidden = !window.mfdDesktop;
function openSettings(on) {
  restartMenu.hidden = !on;
  $('#restart-btn').classList.toggle('active', on);
  if (on) closeDrawer();
}
$('#restart-btn').addEventListener('click', () => openSettings(restartMenu.hidden));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !restartMenu.hidden) openSettings(false); });
tabs.addEventListener('click', () => openSettings(false));
$('#done-btn').addEventListener('click', () => openSettings(false));
$('#edit-btn').addEventListener('click', () => { if (!state.edit) openSettings(false); });
$('#add-btn').addEventListener('click', () => openSettings(false), true);
restartMenu.addEventListener('click', (e) => {
  const desk = e.target.closest('[data-desk]')?.dataset.desk;
  if (desk === 'screens') {
    openSettings(false);
    return desktop?.listDisplays ? openScreens() : desktop?.nextDisplay(); // appli pas encore redémarrée : ancien comportement
  }
  if (desk) { openSettings(false); return window.mfdDesktop?.[desk](); }
  const what = e.target.closest('[data-restart]')?.dataset.restart;
  if (!what) return;
  openSettings(false);
  if (what === 'bridge') {
    if (!sc.status.bridge) return toast(T('Bridge unreachable: restart it from the app or with npm start', 'Pont injoignable : relance-le depuis l\'appli ou avec npm start'), 'bad');
    sc.restartBridge();
    toast(T('Restarting the bridge…', 'Redémarrage du pont…'));
  } else {
    toast(what === 'both' ? T('Restarting the bridge and the app…', 'Redémarrage du pont et de l\'appli…') : T('Restarting the app…', 'Redémarrage de l\'appli…'));
    setTimeout(() => window.mfdDesktop?.restart(what === 'both'), 300);
  }
});
// réglage du changement auto d'onglet (dans le même menu)
const asBox = $('#autoswitch');
for (const row of asBox.querySelectorAll('[data-as]')) {
  row.innerHTML = PAGES.map((p) => `<button type="button" data-tab="${p.id}" title="${p.label}">${icon(p.icon)}<span>${p.label}</span></button>`).join('');
}
function renderAutoSwitch() {
  asBox.classList.toggle('off', !asCfg.on);
  asBox.querySelector('[data-as-toggle]').classList.toggle('on', asCfg.on);
  asBox.classList.toggle('fight-off', !asCfg.fightOn);
  asBox.classList.toggle('nav-off', !asCfg.navOn);
  asBox.querySelector('[data-quantum-toggle]').classList.toggle('on', asCfg.quantumOn);
  asBox.querySelector('[data-nav-toggle]').classList.toggle('on', asCfg.navOn);
  asBox.querySelector('[data-fight-toggle]').classList.toggle('on', asCfg.fightOn);
  for (const row of asBox.querySelectorAll('[data-as]')) {
    for (const b of row.children) b.classList.toggle('active', b.dataset.tab === asCfg[row.dataset.as]);
  }
}
asBox.addEventListener('click', (e) => {
  if (e.target.closest('[data-as-toggle]')) asCfg.on = !asCfg.on;
  else if (e.target.closest('[data-fight-toggle]')) asCfg.fightOn = !asCfg.fightOn;
  else if (e.target.closest('[data-nav-toggle]')) asCfg.navOn = !asCfg.navOn;
  else if (e.target.closest('[data-quantum-toggle]')) asCfg.quantumOn = !asCfg.quantumOn;
  else {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    const key = b.parentElement.dataset.as, other = { foot: 'seat', seat: 'foot' }[key];
    if (other && asCfg[other] === b.dataset.tab) asCfg[other] = asCfg[key]; // même onglet des deux côtés : on échange
    asCfg[key] = b.dataset.tab;
    toast(`${{ foot: T('On Foot', 'À pied'), seat: T('Seated', 'Assis'), fight: T('In combat', 'En combat'), nav: 'NAV' }[key]} → ${PAGES.find((p) => p.id === b.dataset.tab).label}`);
  }
  localStorage.setItem('mfd.autoswitch', JSON.stringify(asCfg));
  renderAutoSwitch();
});
renderAutoSwitch();

// contour rouge quand on prend des dégâts (corps ou vaisseau), réglable dans le même menu
const damageFx = createDamageFx(sc);
const dmgBtn = $('#damage-toggle');
dmgBtn.classList.toggle('on', damageFx.enabled);
dmgBtn.addEventListener('click', () => {
  damageFx.setEnabled(!damageFx.enabled);
  dmgBtn.classList.toggle('on', damageFx.enabled);
  toast(damageFx.enabled ? T('Damage outline on', 'Contour de dégâts activé') : T('Damage outline off', 'Contour de dégâts désactivé'));
});

// saut quantique : effet sur les bords + bandeau temps restant
const qtFx = createQuantumFx(sc, {
  link() { // portail le plus proche de la dernière position → système d'arrivée probable (confirmé par le jeu avant la sortie)
    const P = galaxy?.loc.P, here = P?.pos ?? galaxy?.loc.last?.pos;
    if (!P?.system || !here) return null;
    const list = LINKS.flatMap(([a, ga, b, gb]) => [[a, ga, b], [b, gb, a]]).filter(([a]) => a === P.system)
      .map(([from, gate, to]) => ({ from, to, d: dist(galaxy.map.byId.get(gate).pos, here) })).sort((x, y) => x.d - y.d);
    return list[0]?.d < 1e7 ? list[0] : null;
  },
});
QT.subscribe(() => galaxy?.loc.setTunnel(QT.tunnel));
const qtBtn = $('#qt-toggle');
qtBtn.classList.toggle('on', qtFx.enabled);
qtBtn.addEventListener('click', () => {
  qtFx.setEnabled(!qtFx.enabled);
  qtBtn.classList.toggle('on', qtFx.enabled);
  toast(qtFx.enabled ? T('Quantum travel effect on', 'Effet de saut quantique activé') : T('Quantum travel effect off', 'Effet de saut quantique désactivé'));
});

// mode potato : consommation CPU / GPU minimale (motion.js)
const potatoBtn = $('#potato-toggle');
potatoBtn.classList.toggle('on', potato());
potatoBtn.addEventListener('click', () => {
  setPotato(!potato());
  potatoBtn.classList.toggle('on', potato());
  toast(potato() ? T('Potato mode on', 'Mode potato activé') : T('Potato mode off', 'Mode potato désactivé'));
});

createHealthWarning(sc); // coque ou santé sous 50 % / 25 %
createContractPopup(sc); // popup verte « contrat terminé »

// langue de l'interface : changement → la page se recharge
for (const b of document.querySelectorAll('[data-lang]')) {
  b.classList.toggle('active', b.dataset.lang === LANG);
  b.addEventListener('click', () => { if (b.dataset.lang !== LANG) setLang(b.dataset.lang); });
}
window.mfdDesktop?.setLang?.(LANG); // menu de l'icône de la zone de notification

// phrase secrète de la télémétrie (5.0) : le jeu la copie dans le presse-papiers, on la lit sans clavier (fenêtre non activable)
const PP_STATE = {
  none: [T('No passphrase', 'Aucune phrase'), 'off'], sent: [T('Sent, waiting for the game', 'Envoyée, en attente du jeu'), 'warn'], ok: [T('Accepted by the game', 'Acceptée par le jeu'), 'ok'], rejected: [T('Rejected by the game', 'Refusée par le jeu'), 'crit'],
};
function renderPassphrase(s) {
  $('#passphrase').hidden = !!s.public; // démo en ligne : ni phrase secrète ni redémarrage
  const a = s.auth;
  const el = $('#pp-state');
  const [text, level] = !s.bridge ? [T('Bridge unreachable', 'Pont injoignable'), 'off'] : PP_STATE[a?.state] ?? PP_STATE.none;
  el.textContent = a?.source && a.state !== 'none' ? `${text} · ${a.source}` : text;
  el.dataset.level = level;
  $('#passphrase [data-pp="clear"]').hidden = !a?.saved;
}
sc.on('status', renderPassphrase);
renderPassphrase(sc.status);
async function readClipboard() {
  if (window.mfdDesktop?.readClipboard) return window.mfdDesktop.readClipboard();
  try { return await navigator.clipboard.readText(); } catch { return prompt(T('Paste the Game Telemetry Passphrase:', 'Colle la phrase secrète du jeu :')) ?? ''; }
}
$('#passphrase').addEventListener('click', async (e) => {
  const what = e.target.closest('[data-pp]')?.dataset.pp;
  if (!what) return;
  e.stopPropagation();
  let text = '';
  if (what === 'paste') {
    text = (await readClipboard())?.trim() ?? '';
    if (!text) return toast(T('Clipboard empty: copy the passphrase from the game options first', "Presse-papiers vide : copie d'abord la phrase dans le menu du jeu"), 'bad');
  }
  const r = await sc.setPassphrase(text);
  if (!r.ok) return toast(T(`Passphrase not saved: ${r.error}`, `Phrase non enregistrée : ${r.error}`), 'bad');
  toast(what === 'paste' ? T('Passphrase saved, connecting to the game…', 'Phrase enregistrée, connexion au jeu…') : T('Passphrase cleared', 'Phrase effacée'));
});

let wasRestarting = false;
sc.on('restarting', () => { wasRestarting = true; });
sc.on('status', (s) => { if (wasRestarting && s.bridge) { wasRestarting = false; toast(T('Bridge restarted', 'Pont redémarré')); } });

showPage(location.hash.slice(1) || localStorage.getItem('mfd.page') || PAGES[0].id);
const qs = new URLSearchParams(location.search);
if (qs.has('edit') || qs.has('settings')) setEdit(true);
if (qs.has('settings')) openSettings(true);
