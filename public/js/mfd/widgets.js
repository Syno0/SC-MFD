// Widgets du tableau de bord. Chaque type : { title, icon, paths[], size:[w,h], min:[w,h], create(el, opts) → {update(frame)} }
// `paths` = variables couvertes (sert à repérer les variables qui ne sont affichées nulle part).
import { smooth } from './motion.js';
import { T, LOCALE, PCT } from '../i18n.js';
import { icon } from './icons.js';
import {
  getPath, clamp, num, ratio, healthOf, setText, setLevel, setVar, setClass, describeValue, describePath, enumFr, fmtNumber, esc,
} from './format.js';
import { SCTelemetry } from '../sc-telemetry.js';
import { tile, gauge, iconBody, bind, ctx, na50 } from './ui.js';
import { VEHICLE_WIDGETS, parseSeat, prettyVehicle, seatVehicle, splitName } from './widgets-vehicle.js';
import { createFightLog, FIGHT_CATS } from './fightlog.js';
import { capByCat, createLogFilter, filterButton, openLogFilter } from './log-filter.js';
import { MAP_WIDGETS } from './widgets-map.js';
import { QT, fmtDur, fmtDist, placeName } from './quantum.js';

export { prettyVehicle };

/** 'ANVL_Hornet_F7C_Mk2_Seat_Pilot_902048880155' → 'Pilote' (préfixe du vaisseau et identifiant retirés) */
const SEAT_WORDS = { pilot: T('Pilot', 'Pilote'), copilot: T('Copilot', 'Copilote'), co: 'Co', gunner: T('Gunner', 'Artilleur'), turret: T('Turret', 'Tourelle'), engineer: T('Engineer', 'Ingénieur'),
  passenger: T('Passenger', 'Passager'), driver: T('Driver', 'Conducteur'), remote: T('Remote', 'À distance'), left: T('Left', 'gauche'), right: T('Right', 'droite'), front: T('Front', 'avant'), rear: T('Rear', 'arrière'),
  top: T('Upper', 'haut'), bottom: T('Lower', 'bas'), upper: T('Upper', 'haut'), lower: T('Lower', 'bas'), bed: T('Bed', 'Couchette'), station: 'Station', operator: T('Operator', 'Opérateur') };
export function prettySeat(raw = '') {
  const { post } = parseSeat(raw);
  let s = post ?? raw.replace(/_\d{6,}$/, '');
  const m = post ? null : /(?:^|_)Seat(?:Dashboard)?(?:_(.*))?$/i.exec(s);
  if (m) s = m[1] || T('Seat', 'Siège');
  return s.split('_').filter(Boolean).map((w) => SEAT_WORDS[w.toLowerCase()] ?? w).join(' ');
}

/** Fabrique de tuile simple : read(frame) → {p?, text, unit, level, sub} */
function simpleTile({ title, ic, kind, paths, size = [2, 4], min = [2, 3], tone, read }) {
  return {
    title, icon: ic, paths, size, min,
    create(el) {
      el.innerHTML = tile({ label: title, body: kind === 'icon' ? iconBody(ic) : gauge(ic, kind) });
      if (tone) el.dataset.tone = tone;
      const b = bind(el);
      return {
        update(frame) {
          const r = read(frame) ?? { text: '—', unit: '', level: 'off' };
          setText(b.v, r.text); setText(b.u, r.unit ?? ''); setText(b.s, r.sub ?? '');
          if (b.g && r.p != null) setVar(b.g, '--p', clamp(r.p, 0, 1).toFixed(4));
          if (b.g) setVar(b.g, '--cap', clamp(r.cap ?? 1, 0, 1).toFixed(4));
          setLevel(el, r.level ?? 'info');
        },
      };
    },
  };
}

const lvl = (p, warn, crit) => (p == null ? 'off' : p < crit ? 'crit' : p < warn ? 'warn' : 'ok');
/** Pourcentage comme le jeu l'affiche pour l'eau et la faim : décimales coupées (14,6 → 14), pas arrondies. */
const floorPct = (p) => Math.floor(p * 100 + 1e-6);
const pctRead = (path, warn, crit, toPct = (p) => Math.round(p * 100)) => (f) => {
  const p = ratio(getPath(f, path));
  if (p == null) return null;
  return { p, text: toPct(p), unit: '%', level: lvl(p, warn, crit) };
};

// ---------------------------------------------------------------- conditions (dérivées des variables)
export function computeConditions(f) {
  const a = f?.actor;
  if (!a) return [];
  const v = a.vitals ?? {}, e = a.environment ?? {};
  const out = [];
  const add = (id, name, level, ic, value) => out.push({ id, name, level, icon: ic, value });
  const hpv = healthOf(v.health), hp = hpv?.p ?? null, o2 = ratio(v.oxygen), food = ratio(v.hunger), water = ratio(v.thirst);
  const bt = num(v.body_temperature?.current), hr = num(v.heart_rate), rad = num(e.ambient_radiation_rate);
  const ext = num(e.external_temperature), g = num(v.gravity), tox = num(v.intoxication_level), pr = num(v.pressure);
  const pc = (p) => `${Math.round(p * 100)}${PCT}`;
  const cs = num(a.state?.crime_stat);
  if (cs) add('crime', cs >= 3 ? T('Wanted (CrimeStat)', 'Recherché (CrimeStat)') : 'CrimeStat', cs >= 3 ? 'crit' : 'warn', 'alert', T(`level ${cs}`, `niveau ${cs}`));
  if (hpv && hpv.cap < 0.995) add('hpcap', T('Max health limited (injury)', 'Santé max limitée (blessure)'), hpv.cap < 0.75 ? 'crit' : 'warn', 'health', `max ${pc(hpv.cap)}`);
  if (hp != null && hp < 0.75) add('hp', hp < 0.4 ? T('Severe damage', 'Blessure grave') : T('Injured', 'Blessé'), hp < 0.4 ? 'crit' : 'warn', 'health', pc(hp));
  if (water != null && water < 0.3) add('water', water < 0.1 ? T('Severe dehydration', 'Déshydratation sévère') : T('Thirsty', 'Soif'), water < 0.1 ? 'crit' : 'warn', 'drop', `${floorPct(water)}${PCT}`);
  if (food != null && food < 0.3) add('food', food < 0.1 ? T('Starvation', 'Famine') : T('Hungry', 'Faim'), food < 0.1 ? 'crit' : 'warn', 'food', `${floorPct(food)}${PCT}`);
  if (o2 != null && o2 < 0.3) add('o2', o2 < 0.1 ? T('Asphyxiation imminent', 'Asphyxie imminente') : T('Low oxygen', 'Oxygène bas'), o2 < 0.1 ? 'crit' : 'warn', 'o2', pc(o2));
  if (bt != null && bt > 0 && bt < 35) add('cold', T('Hypothermia', 'Hypothermie'), bt < 33 ? 'crit' : 'warn', 'thermo', `${fmtNumber(bt)} °C`);
  if (bt != null && bt > 38.5) add('hot', T('Hyperthermia', 'Hyperthermie'), bt > 40 ? 'crit' : 'warn', 'thermo', `${fmtNumber(bt)} °C`);
  if (hr != null && hr > 120) add('tachy', T('Tachycardia', 'Tachycardie'), hr > 150 ? 'crit' : 'warn', 'heart', `${Math.round(hr)} bpm`);
  if (hr != null && hr > 0 && hr < 40) add('brady', T('Bradycardia', 'Bradycardie'), 'warn', 'heart', `${Math.round(hr)} bpm`);
  if (tox != null && tox > 0) add('tox', tox > 50 ? 'Overdose' : T('Blood Drug Level', 'Intoxication'), tox > 50 ? 'crit' : 'warn', 'pill', `${tox}${PCT}`);
  if (rad != null && rad > 0.1) add('rad', T('Radiation exposure', 'Exposition aux radiations'), rad > 1 ? 'crit' : 'warn', 'radiation', `${fmtNumber(rad)} R/s`);
  if (e.breathable_atmosphere === false) add('air', T('Unbreathable atmosphere', 'Atmosphère irrespirable'), 'info', 'lungs', '');
  if (pr != null && pr < 0.01) add('vac', T('Vacuum', 'Vide'), 'info', 'pressure', '');
  if (ext != null && ext > -270 && ext < -30) add('xcold', T('Extreme cold', 'Froid extrême'), 'info', 'thermo', `${fmtNumber(ext)} °C`);
  if (ext != null && ext > 45) add('xhot', T('Extreme heat', 'Chaleur extrême'), 'info', 'thermo', `${fmtNumber(ext)} °C`);
  if (g != null && g > 2.5) add('hg', T('High gravity', 'Gravité élevée'), 'warn', 'gravity', `${g.toFixed(2)} G`);
  if (g != null && g < 0.05) add('zg', T('Zero-G', 'Apesanteur'), 'info', 'gravity', '');
  const order = { crit: 0, warn: 1, info: 2 };
  return out.sort((x, y) => order[x.level] - order[y.level]);
}

// ---------------------------------------------------------------- journal (alimenté en continu, même masqué)
/** Catégories des filtres = `kind` des événements de gamelog.js, plus celles tirées de la télémétrie. */
const JOURNAL_CATS = {
  char: [T('Character', 'Personnage'), T('spawn, death, seats, EVA', 'apparition, mort, postes, EVA')],
  health: [T('Health & conditions', 'Santé et conditions'), T('thirst, oxygen, atmosphere, treatment…', 'soif, oxygène, atmosphère, soins…')],
  injury: [T('Injuries', 'Blessures'), T('limb injured, treatment tier', 'zone touchée, niveau de soins')],
  combat: [T('Combat', 'Combat'), T('your kills, your death, attackers', 'tes victimes, ta mort, tireurs')],
  ships: [T('Other ships destroyed', 'Autres vaisseaux détruits'), T('destroyed or disabled nearby', 'détruits ou neutralisés à proximité')],
  contract: [T('Contracts', 'Contrats'), T('contracts, objectives, blueprints', 'contrats, objectifs, plans')],
  travel: [T('Travel', 'Déplacements'), T('quantum, hangar, tram, private property', 'quantum, hangar, tram, propriété privée')],
  ship: [T('Ship', 'Vaisseau'), T('boarding, piloting, insurance', 'embarquement, pilotage, assurance')],
  money: [T('Purchases & loot', 'Achats et butin'), T('shops, transactions, items, refinery', 'boutiques, transactions, objets, raffinerie')],
  server: [T('Server', 'Serveur'), T('connection and disconnection', 'connexion et déconnexion')],
  other: [T('Other notifications', 'Autres notifications'), T('any other game message', 'tout autre message du jeu')],
};
const JOURNAL_MAX = 50; // événements gardés par catégorie
export const Journal = {
  items: [], version: 0, _prev: null, _nextId: 1, _subs: new Set(),
  /** t : date de l'événement (événements du Game.log) ; la liste reste triée du plus récent au plus ancien. */
  push(cat, text, level = 'info', ic = 'log', t = new Date()) {
    const item = { id: this._nextId++, t, cat: JOURNAL_CATS[cat] ? cat : 'other', text, level, icon: ic };
    const i = this.items.findIndex((x) => x.t <= t);
    if (i < 0) this.items.push(item); else this.items.splice(i, 0, item);
    this.items = capByCat(this.items, JOURNAL_MAX);
    this._changed();
  },
  dismiss(id) { this.items = this.items.filter((i) => i.id !== id); this._changed(); },
  clear() { this.items = []; this._changed(); },
  /** Prévient les widgets Journal (même sans frame de télémétrie, ex. événements du Game.log). */
  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); },
  _changed() { this.version++; for (const fn of this._subs) fn(); },
  feed(f) {
    const EV = {
      ACTOR_SPAWN: [T('Character spawned', 'Apparition du personnage'), 'info', 'person'], ACTOR_RESPAWN: [T('Respawned', 'Réapparition'), 'info', 'person'],
      ACTOR_DEAD: [T('Character died', 'Personnage mort'), 'crit', 'alert'], ACTOR_DOWNED: [T('Incapacitated — medical help needed', 'À terre — besoin de soins'), 'crit', 'alert'],
      ACTOR_ENTER_SEAT: [T('Entered a seat', 'Installé à un poste'), 'info', 'seat'], ACTOR_LEAVE_SEAT: [T('Left the seat', 'Poste quitté'), 'info', 'seat'],
    };
    for (const e of f?.events?.events ?? []) {
      const k = SCTelemetry.short(e.type);
      const d = EV[`ACTOR_${k}`] ?? EV[k];
      let text = d?.[0] ?? T(`Event: ${k}`, `Événement : ${k}`);
      if (k.endsWith('ENTER_SEAT') && f?.vehicle?.state?.name) text += ` — ${prettyVehicle(f.vehicle.state)}`;
      this.push(d ? 'char' : 'other', text, d?.[1] ?? 'info', d?.[2] ?? 'log');
    }
    const a = f?.actor;
    if (!a) return;
    const cur = {
      loco: a.state?.locomotion, air: a.environment?.breathable_atmosphere,
      // tachycardie : trop fréquente (course, combat) → visible dans « Conditions et effets », pas dans le Journal
      conds: new Map(computeConditions(f).filter((c) => c.level !== 'info' && c.id !== 'tachy').map((c) => [c.id, c])),
    };
    const p = this._prev;
    if (p) {
      if (cur.loco !== p.loco && cur.loco === 'ACTOR_LOCOMOTION_STATE_EVA') this.push('char', T('EVA started', 'Sortie en EVA'), 'info', 'eva');
      if (cur.air !== p.air) this.push('health', cur.air ? T('Breathable atmosphere', 'Atmosphère respirable') : T('Unbreathable atmosphere', 'Atmosphère irrespirable'), cur.air ? 'ok' : 'warn', 'lungs');
      for (const [id, c] of cur.conds) {
        const was = p.conds.get(id);
        if (!was || (was.level !== 'crit' && c.level === 'crit')) this.push('health', `${c.name}${c.value ? ' (' + c.value + ')' : ''}`, c.level, c.icon);
      }
    }
    this._prev = cur;
  },
};


/** Journal de combat (widget `fightlog`), alimenté par app.js. */
export const FightLog = createFightLog({ weaponName: (n) => splitName(n).model });

const journalFilter = createLogFilter('journal', T('Event Log: what to show', 'Journal : quoi afficher'), JOURNAL_CATS);
const fightFilter = createLogFilter('fightlog', T('Combat Events: what to show', 'Journal de combat : quoi afficher'), FIGHT_CATS);

/** Tuile de journal : Effacer, engrenage des filtres, liste. `row(item)` → HTML d'une ligne ; `empty` : texte si rien à montrer. */
function logTile(el, { log, filter, title, listClass = '', row, empty }) {
  el.innerHTML = `<div class="tile list-tile"><div class="tile-label"><span>${title}</span>
    <span class="log-btns"><button class="mini-btn" type="button" data-clear>${T('Clear', 'Effacer')}</button>${filterButton()}</span></div><ul class="list ${listClass}" data-l></ul></div>`;
  const ul = el.querySelector('[data-l]'), cog = el.querySelector('[data-filter]');
  let ver = null;
  el.querySelector('[data-clear]').addEventListener('click', () => log.clear());
  cog.addEventListener('click', () => openLogFilter(filter));
  const render = () => {
    const v = `${log.version}|${filter.version}`;
    if (v === ver) return;
    ver = v;
    cog.classList.toggle('on', filter.active);
    const items = log.items.filter((i) => filter.shows(i.cat)).slice(0, 80);
    ul.innerHTML = items.map(row).join('')
      || `<li class="empty">${log.items.length ? T('Recent events are hidden by your filters', 'Événements récents masqués par tes filtres') : empty}</li>`;
  };
  el.classList.add('no-stale');
  const offs = [log.subscribe(render), filter.subscribe(render)];
  render();
  return { update: render, destroy() { for (const off of offs) off(); } };
}

// ---------------------------------------------------------------- silhouette
// Squelette « radiographie » du jeu : public/img/skeleton.png (os + contour) et skeleton-fill.png (corps plein), images à
// canal alpha utilisées comme masques CSS → la couleur suit --c. Coordonnées : 325×730, celles de l'image (÷ 2).
// Zones de blessure (vue de face : le côté gauche du personnage est à droite de l'écran) : `clip` = découpe du squelette.
const INJ_ZONES = {
  head: { clip: '110,0 215,0 215,92 110,92', tag: [232, 45] },
  torso: { clip: '92,92 228,92 228,112 217,180 220,230 250,335 205,345 160,372 115,345 70,335 100,230 103,180 92,112', tag: [160, 262] },
  left_arm: { clip: '228,96 217,180 220,230 250,340 250,405 325,405 325,96', tag: [292, 170] },
  right_arm: { clip: '92,96 103,180 100,230 70,340 70,405 0,405 0,96', tag: [28, 170] },
  left_leg: { clip: '250,335 205,345 160,372 160,730 325,730 325,500 262,405', tag: [292, 520] },
  right_leg: { clip: '70,335 115,345 160,372 160,730 0,730 0,500 58,405', tag: [28, 520] },
};
const INJ_FR = { 'tête': 'head', torse: 'torso', 'bras gauche': 'left_arm', 'bras droit': 'right_arm', 'jambe gauche': 'left_leg', 'jambe droite': 'right_leg' };
/** Soin requis selon le niveau (Tier) de la blessure. */
const TREAT = { 3: T('MedPen or med bed · ', 'MédiPen ou lit médical · '), 2: T('Tier 2 or 1 med bed · ', 'Lit médical niveau 2 ou 1 · '), 1: T('Tier 1 med bed (hospital) · ', 'Lit médical niveau 1 (hôpital) · ') };
const injKey = (i) => i.key ?? INJ_FR[i.part] ?? null;
/** Niveau de soins : 1 = le plus grave (hôpital), 3 = léger (médi-stylo). */
const injLevel = (i) => (i.tier <= 1 ? 'crit' : i.tier === 2 ? 'high' : 'warn');
const HEART = 'M110 129 C104 124 99 120.5 99 116 C99 112.8 101.4 110.5 104.4 110.5 C106.8 110.5 108.8 112 110 114 C111.2 112 113.2 110.5 115.6 110.5 C118.6 110.5 121 112.8 121 116 C121 120.5 116 124 110 129 Z';

function bodySvg() {
  const pct = (clip) => clip.split(' ').map((p) => { const [x, y] = p.split(','); return `${(x / 3.25).toFixed(2)}% ${(y / 7.3).toFixed(2)}%`; }).join(',');
  const zones = Object.entries(INJ_ZONES);
  // os éteints, puis os allumés jusqu'au niveau de santé, puis zones blessées, puis cœur et repères
  return `<div class="body-fig">
    <div class="bones dim"></div>
    <div class="body-level"><div class="bones fill"></div><div class="bones"></div><div class="bones hi"></div></div>
    ${zones.map(([k, z]) => `<div class="body-inj" data-part="${k}" style="clip-path:polygon(${pct(z.clip)})"><div class="bones fill"></div><div class="bones"></div></div>`).join('')}
    <svg class="body-svg" viewBox="0 0 325 730">
      <g transform="translate(174 180) scale(1.25) translate(-110 -120)">
        <path class="body-halo" d="${HEART}"/><path class="body-ripple" d="${HEART}"/><path class="body-heart" d="${HEART}"/>
      </g>
      ${zones.map(([k, z]) => `<text class="body-tag" data-part="${k}" x="${z.tag[0]}" y="${z.tag[1]}" dominant-baseline="middle" text-anchor="middle"></text>`).join('')}
    </svg></div>`;
}

// ---------------------------------------------------------------- widgets alimentés par Game.log (sc.session)
const hhmmOf = (iso) => (iso ? new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '—');
function since(iso) {
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
/** Widget mis à jour par les messages `session` du pont (même sans frame de télémétrie). setup(el) → render(session). */
function fromSession({ title, icon: ic, paths = [], size, min, html, setup, tick = false, qt = false, frames = false }) {
  return {
    title, icon: ic, paths, size, min,
    create(el) {
      el.classList.add('no-stale');
      el.innerHTML = html;
      const render = setup(el);
      const run = () => render(ctx.sc?.session);
      const offSession = ctx.sc?.on('session', run), offQt = qt ? QT.subscribe(run) : null;
      let lastF = 0;
      const offFrame = frames ? ctx.sc?.on('frame', () => { const n = Date.now(); if (n - lastF > 1000) { lastF = n; run(); } }) : null;
      const off = () => { offSession?.(); offQt?.(); offFrame?.(); };
      const timer = tick ? setInterval(run, typeof tick === 'number' ? tick : 15000) : null;
      run();
      return { update() {}, destroy() { off?.(); clearInterval(timer); } };
    },
  };
}

// ---------------------------------------------------------------- types de widgets
export const WIDGETS = {
  ...VEHICLE_WIDGETS,
  ...MAP_WIDGETS,
  health: simpleTile({
    title: T('Health', 'Santé'), ic: 'health', kind: 'ring', tone: 'health', paths: ['actor.vitals.health'],
    read: (f) => {
      const h = healthOf(getPath(f, 'actor.vitals.health'));
      if (!h) return null;
      const capped = h.cap < 0.995;
      return { p: h.p, cap: h.cap, text: Math.round(h.p * 100), unit: '%', sub: capped ? `Max ${Math.round(h.cap * 100)}${PCT}` : '',
        level: capped && lvl(h.p, 0.75, 0.4) === 'ok' ? 'warn' : lvl(h.p, 0.75, 0.4) };
    },
  }),
  oxygen: simpleTile({ title: T('Oxygen', 'Oxygène'), ic: 'o2', kind: 'ring', paths: ['actor.vitals.oxygen'], read: pctRead('actor.vitals.oxygen', 0.3, 0.15) }),
  hydration: simpleTile({ title: T('Hydration', 'Hydratation'), ic: 'drop', kind: 'ring', paths: ['actor.vitals.thirst'], read: pctRead('actor.vitals.thirst', 0.3, 0.1, floorPct) }),
  nutrition: simpleTile({ title: 'Nutrition', ic: 'food', kind: 'ring', paths: ['actor.vitals.hunger'], read: pctRead('actor.vitals.hunger', 0.3, 0.1, floorPct) }),
  intox: simpleTile({
    title: T('Blood Drug Level', 'Intoxication'), ic: 'pill', kind: 'ring', tone: 'tox', paths: ['actor.vitals.intoxication_level'],
    read: (f) => {
      const v = num(getPath(f, 'actor.vitals.intoxication_level'));
      if (v == null) return null;
      return { p: v / 100, text: v, unit: '%', level: v > 50 ? 'crit' : v > 0 ? 'warn' : 'ok', sub: v > 0 ? T('In bloodstream', 'Taux sanguin') : '' };
    },
  }),
  gravity: simpleTile({
    title: T('Gravity', 'Gravité'), ic: 'gravity', kind: 'icon', paths: ['actor.vitals.gravity'],
    read: (f) => {
      const g = num(getPath(f, 'actor.vitals.gravity'));
      if (g == null) return null;
      return { text: g.toFixed(2), unit: 'G', level: g > 3 ? 'crit' : g > 2 ? 'warn' : 'info', sub: g < 0.05 ? T('Zero-G', 'Apesanteur') : '' };
    },
  }),
  pressure: simpleTile({
    title: T('Pressure', 'Pression'), ic: 'pressure', kind: 'spectrum', tone: 'bipolar', paths: ['actor.vitals.pressure'],
    read: (f) => {
      const p = num(getPath(f, 'actor.vitals.pressure'));
      if (p == null) return null;
      const off = Math.abs(p - 1);
      return { p: p / 2, text: Math.round(p * 1013.25), unit: 'hPa', level: p < 0.2 ? 'crit' : off > 0.5 ? 'warn' : 'ok', sub: p < 0.01 ? T('Vacuum', 'Vide') : '' };
    },
  }),
  exttemp: simpleTile({
    title: T('Ext Temp', 'Temp. ext.'), ic: 'thermo', kind: 'spectrum', tone: 'temp', paths: ['actor.environment.external_temperature'],
    read: (f) => {
      const t = num(getPath(f, 'actor.environment.external_temperature'));
      if (t == null) return null;
      if (t <= -270) return { p: 0, text: '—', unit: '', level: 'info', sub: T('Vacuum', 'Vide spatial') };
      return { p: (t + 100) / 200, text: Math.round(t), unit: '°C', level: t < -60 || t > 70 ? 'crit' : t < -30 || t > 45 ? 'warn' : 'ok' };
    },
  }),
  radiation: simpleTile({
    title: 'Radiation', ic: 'radiation', kind: 'spectrum', tone: 'rad', paths: ['actor.environment.ambient_radiation_rate'],
    read: (f) => {
      const r = num(getPath(f, 'actor.environment.ambient_radiation_rate'));
      if (r == null) return null;
      return { p: Math.sqrt(clamp(r, 0, 10) / 10), text: r === 0 ? '0' : fmtNumber(r), unit: 'R/s', level: r > 1 ? 'crit' : r > 0.1 ? 'warn' : 'ok' };
    },
  }),
  atmosphere: simpleTile({
    title: T('Atmosphere', 'Atmosphère'), ic: 'lungs', kind: 'icon', tone: 'status', paths: ['actor.environment.breathable_atmosphere'],
    read: (f) => {
      const b = getPath(f, 'actor.environment.breathable_atmosphere');
      if (b == null) return null;
      return b ? { text: T('Breathable', 'Respirable'), unit: '', level: 'ok' } : { text: T('Unbreathable', 'Irrespirable'), unit: '', level: 'crit', sub: T('Helmet required', 'Casque requis') };
    },
  }),

  heart: {
    title: T('Heart Rate', 'Pouls'), icon: 'heart', paths: ['actor.vitals.heart_rate'], size: [2, 4], min: [2, 3],
    create(el) {
      el.innerHTML = tile({
        label: T('Heart Rate', 'Pouls'),
        body: `<svg class="ecg" viewBox="0 0 100 40" preserveAspectRatio="none">
          <path class="ecg-base" d="M0 22H32L36 14L40 28L45 3L50 37L55 22H62L66 17L71 22H100"/>
          <path class="ecg-trace" pathLength="100" d="M0 22H32L36 14L40 28L45 3L50 37L55 22H62L66 17L71 22H100"/></svg>`,
      });
      const b = bind(el), svg = el.querySelector('.ecg');
      let shown = 0;
      return {
        update(f) {
          const hr = num(getPath(f, 'actor.vitals.heart_rate'));
          setText(b.v, hr == null ? '—' : Math.round(hr)); setText(b.u, 'bpm');
          setLevel(el, hr == null || hr <= 0 ? 'off' : hr > 150 ? 'crit' : hr > 120 || hr < 40 ? 'warn' : 'ok');
          if (hr && Math.abs(hr - shown) >= 3) { shown = hr; svg.style.setProperty('--beat', `${(60 / hr).toFixed(2)}s`); }
          setClass(svg, 'flat', !hr);
        },
      };
    },
  },

  bodytemp: {
    title: T('Body Temp', 'Temp. corps'), icon: 'thermo', paths: ['actor.vitals.body_temperature'], size: [2, 4], min: [2, 3],
    create(el) {
      const lo = 30, hi = 42, pos = (t) => clamp((t - lo) / (hi - lo), 0, 1) * 100;
      el.innerHTML = tile({
        label: T('Body Temp', 'Temp. corps'),
        body: `<div class="thermo-wrap"><div class="thermo-person">${icon('person')}</div>
          <div class="thermo"><div class="thermo-tube"><div class="thermo-band" style="bottom:${pos(35.5)}%;height:${pos(37.5) - pos(35.5)}%"></div>
          <div class="thermo-fill"></div></div><div class="thermo-bulb"></div></div></div>`,
      });
      const b = bind(el), fill = el.querySelector('.thermo-fill');
      return {
        update(f) {
          const t = num(getPath(f, 'actor.vitals.body_temperature.current'));
          setText(b.v, t == null ? '—' : fmtNumber(Math.round(t * 10) / 10)); setText(b.u, '°C');
          setText(b.s, t == null ? '' : t < 35 ? T('Hypothermia', 'Hypothermie') : t > 38.5 ? T('Hyperthermia', 'Hyperthermie') : '');
          if (t != null) smooth(fill, 'height', pos(t), '%', 1);
          setLevel(el, t == null ? 'off' : t < 33 || t > 40 ? 'crit' : t < 35 ? 'cold' : t > 38.5 ? 'warn' : 'ok');
        },
      };
    },
  },

  locomotion: {
    title: T('Movement', 'Déplacement'), icon: 'walk', paths: ['actor.state.locomotion'], size: [2, 4], min: [2, 3],
    create(el) {
      el.innerHTML = tile({ label: T('Movement', 'Déplacement'), body: `<div class="big-icon" data-i>${icon('walk')}</div>` });
      const b = bind(el), ic = el.querySelector('[data-i]');
      let last;
      return {
        update(f) {
          const s = SCTelemetry.short(getPath(f, 'actor.state.locomotion'));
          if (s !== last) { last = s; ic.innerHTML = icon({ EVA: 'eva', SEATED: 'seat' }[s] ?? 'walk'); }
          setText(b.v, s ? enumFr(s) : '—');
          setLevel(el, !s ? 'off' : s === 'EVA' ? 'warn' : 'info');
        },
      };
    },
  },

  crew: {
    title: T('Crew Role', 'Poste'), icon: 'role', paths: ['actor.state.crew_role', 'actor.state.seat_name', 'actor.state.operator_mode'], size: [4, 2], min: [2, 2],
    create(el) {
      el.innerHTML = `<div class="tile tile-row"><div class="row-icon">${icon('role')}</div>
        <div class="row-text"><div class="tile-label">${T('Crew Role', 'Poste')}</div><div class="tile-value"><b data-v>—</b></div><div class="tile-sub" data-s></div></div></div>`;
      const b = bind(el);
      return {
        update(f) {
          const role = SCTelemetry.short(getPath(f, 'actor.state.crew_role'));
          const seat = getPath(f, 'actor.state.seat_name');
          const veh = prettyVehicle(f?.vehicle?.state), known = role && role !== 'UNSPECIFIED', post = parseSeat(seat).post;
          setText(b.v, known ? enumFr(role) : post ? prettySeat(seat) : seat ? T('On board', 'À bord') : T('None', 'Aucun'));
          const om = SCTelemetry.short(getPath(f, 'actor.state.operator_mode'));
          // rôle vide = valeurs provisoires du jeu à l'installation (mode MINING dans n'importe quel vaisseau) : mode ignoré
          const mode = known && om && !['UNSPECIFIED', 'INACTIVE'].includes(om) ? T(`${enumFr(om)} mode`, `Mode ${enumFr(om).toLowerCase()}`) : null;
          setText(b.s, [seat ? prettySeat(seat) : null, veh, mode].filter(Boolean).join(' · '));
          b.s.title = seat ?? '';
          setLevel(el, seat ? 'info' : 'off');
        },
      };
    },
  },

  uec: {
    title: T('aUEC Balance', 'Solde aUEC'), icon: 'coin', paths: ['actor.state.uec_balance'], size: [3, 2], min: [2, 2],
    create(el) {
      el.innerHTML = `<div class="tile tile-row">
        <div class="row-icon">${icon('coin')}</div>
        <div class="row-text"><div class="tile-label">${T('Balance', 'Solde')}</div><div class="tile-value"><b data-v>—</b><small>aUEC</small></div></div></div>`;
      const v = el.querySelector('[data-v]');
      return {
        update(f) {
          const n = getPath(f, 'actor.state.uec_balance');
          setText(v, n == null ? '—' : Number(n).toLocaleString(LOCALE));
          setLevel(el, n == null ? 'off' : 'info');
        },
      };
    },
  },

  body: {
    title: T('Biometric Silhouette', 'Silhouette biométrique'), icon: 'person', paths: [], size: [4, 12], min: [3, 6],
    create(el) {
      el.innerHTML = `<div class="tile body-tile"><div class="tile-label">${T('Biometrics', 'Biométrie')}</div>
        <div class="body-stage">${bodySvg()}<div class="body-scan"></div><div class="body-inj-list" data-inj hidden></div></div>
        <div class="body-foot"><div><small>${T('Health', 'Santé')}</small><b data-hp>—</b></div><div><small>${T('Heart', 'Pouls')}</small><b data-hr>—</b></div><div><small>${T('Temp', 'Temp.')}</small><b data-bt>—</b></div></div></div>`;
      const stage = el.querySelector('.body-stage');
      const level = el.querySelector('.body-level');
      const hpEl = el.querySelector('[data-hp]'), hrEl = el.querySelector('[data-hr]'), btEl = el.querySelector('[data-bt]');
      const injList = el.querySelector('[data-inj]');
      let lastHp = null, shownHr = 0, injLv = null, injSig = null, hpLv = 'off';
      const renderInj = () => {
        const inj = (ctx.sc?.session?.injuries ?? []).filter((i) => injKey(i) && INJ_ZONES[injKey(i)]);
        const sig = JSON.stringify(inj.map((i) => [injKey(i), i.tier]));
        if (sig === injSig) return;
        injSig = sig;
        for (const g of el.querySelectorAll('.body-inj, .body-tag')) {
          const i = inj.find((x) => injKey(x) === g.dataset.part);
          if (i) g.dataset.level = injLevel(i); else delete g.dataset.level;
          if (g.matches('.body-tag')) g.textContent = i ? `T${i.tier}` : '';
        }
        injList.innerHTML = inj.map((i) => `<span data-level="${injLevel(i)}">${esc(i.part.charAt(0).toUpperCase() + i.part.slice(1))} · T${i.tier}</span>`).join('');
        injList.hidden = !inj.length;
        injLv = inj.some((i) => i.tier <= 1) ? 'crit' : inj.length ? 'warn' : null;
        applyLevel();
      };
      const RANK = { off: 0, ok: 1, info: 1, warn: 2, crit: 3 };
      const applyLevel = () => setLevel(el, injLv && RANK[injLv] > (RANK[hpLv] ?? 0) ? injLv : hpLv);
      const off = ctx.sc?.on('session', renderInj);
      renderInj();
      return {
        destroy() { off?.(); },
        update(f) {
          const hv = healthOf(getPath(f, 'actor.vitals.health')), hp = hv?.p ?? null;
          const hr = num(getPath(f, 'actor.vitals.heart_rate'));
          const bt = num(getPath(f, 'actor.vitals.body_temperature.current'));
          setText(hpEl, hp == null ? '—' : `${Math.round(hp * 100)}${PCT}${hv.cap < 0.995 ? ` / ${Math.round(hv.cap * 100)}` : ''}`);
          setText(hrEl, hr == null ? '—' : `${Math.round(hr)} bpm`);
          setText(btEl, bt == null ? '—' : `${fmtNumber(Math.round(bt * 10) / 10)} °C`);
          setVar(level, 'clip-path', `inset(${((1 - clamp(hp ?? 0, 0, 1)) * 100).toFixed(1)}% 0 0 0)`);
          hpLv = lvl(hp, 0.75, 0.4);
          setClass(stage, 'hp-crit', hpLv === 'crit');
          applyLevel();
          if (hr && Math.abs(hr - shownHr) >= 1.5) {
            shownHr = hr;
            stage.style.setProperty('--beat', `${(60 / hr).toFixed(2)}s`);
            stage.style.setProperty('--amp', clamp((hr - 60) / 90, 0, 1).toFixed(2)); // effort : battement plus ample et plus lumineux
          }
          setClass(stage, 'no-pulse', !hr);
          if (hp != null && lastHp != null && hp < lastHp - 0.005) {
            stage.classList.remove('hit'); void stage.offsetWidth; stage.classList.add('hit');
          }
          if (hp != null) lastHp = hp;
        },
      };
    },
  },

  conditions: {
    title: T('Conditions and Effects', 'Conditions et effets'), icon: 'alert', paths: [], size: [6, 6], min: [3, 3],
    create(el) {
      el.innerHTML = `<div class="tile list-tile"><div class="tile-label">${T('Conditions and Effects', 'Conditions et effets')}</div><ul class="list" data-l></ul></div>`;
      const ul = el.querySelector('[data-l]');
      let sig = null;
      return {
        update(f) {
          const c = computeConditions(f);
          if (!el.closest('.grid')?.querySelector('[data-uid="injuries"]')) {
            for (const i of ctx.sc?.session?.injuries ?? []) {
              c.push({ id: `inj-${i.part}`, name: T(`Injury · ${i.part.charAt(0).toUpperCase() + i.part.slice(1)}`, `Blessure · ${i.part.charAt(0).toUpperCase() + i.part.slice(1)}`),
                level: i.tier <= 1 ? 'crit' : 'warn', icon: 'health', value: T(`Tier ${i.tier}`, `Niveau ${i.tier}`) });
            }
          }
          const s = c.map((x) => `${x.id}:${x.level}:${x.value}`).join('|') + (f?.actor ? '' : '!');
          if (s === sig) return;
          sig = s;
          ul.innerHTML = !f?.actor ? T('<li class="empty">Waiting for data…</li>', '<li class="empty">En attente des données…</li>')
            : c.length ? c.map((x) => `<li class="item" data-level="${x.level}"><span class="item-icon">${icon(x.icon)}</span>
              <span class="item-text">${x.name}</span><span class="item-val">${x.value}</span></li>`).join('')
              : T('<li class="empty ok">No conditions — status nominal</li>', '<li class="empty ok">Aucune condition — état nominal</li>');
        },
      };
    },
  },

  journal: {
    title: T('Event Log', 'Journal'), icon: 'log', paths: ['events'], size: [6, 6], min: [3, 3],
    create(el) {
      const hhmm = (d) => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const inst = logTile(el, {
        log: Journal, filter: journalFilter, title: T('Event Log', 'Journal'), empty: T('No notifications', 'Aucune notification'),
        row: (i) => `<li class="item" data-level="${i.level}">
          <span class="item-icon">${icon(i.icon)}</span><span class="item-text">${esc(i.text)}<small>${hhmm(i.t)}</small></span>
          <button class="x-btn" type="button" data-dismiss="${i.id}" aria-label="${T('Dismiss', 'Retirer')}">${icon('close')}</button></li>`,
      });
      el.querySelector('[data-l]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-dismiss]');
        if (b) Journal.dismiss(Number(b.dataset.dismiss));
      });
      return inst;
    },
  },

  // ---- journal réservé au combat (fightlog.js), alimenté en continu même masqué
  fightlog: {
    title: T('Combat Events', 'Journal de combat'), icon: 'crosshair', paths: [], size: [7, 6], min: [4, 3],
    create: (el) => logTile(el, {
      log: FightLog, filter: fightFilter, title: T('Combat Events', 'Journal de combat'), listClass: 'fight-list', empty: T('No combat events', 'Aucun événement de combat'),
      row: (i) => `<li class="item" data-level="${i.level}"><span class="item-icon">${icon(i.icon)}</span>
        <span class="item-text">${esc(i.text)}${i.key === 'hit' && i.n > 1 ? ` × ${i.n}` : ''}</span><time>${new Date(i.t).toLocaleTimeString(LOCALE)}</time></li>`,
    }),
  },

  // ---- session de jeu : lue dans Game.log par le pont (pas dans la télémétrie), donc mise à jour même sans frame
  session: {
    title: T('Session / Server', 'Session / Serveur'), icon: 'radar', paths: ['game.state', 'game.menu_open', 'game.game_mode', 'actor.state.player_name', 'actor.state.location.hierarchy'], size: [6, 6], min: [4, 4],
    create(el) {
      el.classList.add('no-stale');
      const ROWS = [['state', T('State', 'État')], ['location', T('Location', 'Lieu')], ['ship', T('Vehicle', 'Véhicule')], ['shard', 'Shard'], ['region', T('Region', 'Région')], ['server', T('Server (DGS)', 'Serveur (DGS)')],
        ['perf', T('Performance', 'Performances')], ['since', T('Connected for', 'Connecté depuis')], ['build', 'Build'], ['telemetry', T('Telemetry', 'Télémétrie')]];
      el.innerHTML = `<div class="tile session-tile"><div class="tile-label">Session <span data-player></span> <span class="chip" data-branch>—</span></div>
        ${ROWS.map(([k, label]) => `<div class="kv" data-k="${k}"><span>${label}</span><b>—</b></div>`).join('')}</div>`;
      const cell = Object.fromEntries(ROWS.map(([k]) => [k, el.querySelector(`[data-k="${k}"] b`)]));
      const chip = el.querySelector('[data-branch]'), player = el.querySelector('[data-player]');
      const MODES = { SC_Default: T('Persistent Universe', 'univers persistant'), SC_Frontend: T('menu', 'menu') };
      const modeFr = (m) => (!m ? null : MODES[m] ?? (/^EA_/.test(m) ? 'Arena Commander' : m.replace(/^SC_/, '').replace(/_/g, ' ')));
      const dur = (ms) => {
        const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
        return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min ${String(s % 60).padStart(2, '0')} s`;
      };
      const put = (k, text, level) => { setText(cell[k], text ?? '—'); setLevel(cell[k].parentElement, level ?? 'info'); };
      const render = () => {
        // La télémétrie prime ; Game.log ne sert que pour ce qu'elle ne donne pas, ou si elle ne répond pas.
        const s = ctx.sc?.session ?? {}, live = !!ctx.sc?.connected && Date.now() - lastFrameAt < 2500;
        setText(chip, s.branch ?? '—');
        if (!s.file && !live) {
          for (const k of Object.keys(cell)) put(k, '—', 'off');
          put('state', s.enabled === false ? T('Game.log reading disabled', 'Lecture de Game.log désactivée') : T('Game.log not found', 'Game.log introuvable'), 'off');
          return setLevel(el, 'off');
        }
        const idle = !live && s.logUpdatedAt && Date.now() - Date.parse(s.logUpdatedAt) > 5 * 60e3;
        const f = (live && ctx.sc.frame) || {}, gs = SCTelemetry.short(f.game?.state), mode = modeFr(f.game?.game_mode);
        setText(player, f.actor?.state?.player_name ?? '');
        const dbg = f.game?.debug;
        put('perf', dbg ? [T(`${Math.round(dbg.fps)} fps`, `${Math.round(dbg.fps)} i/s`), dbg.server?.fps ? T(`server ${Math.round(dbg.server.fps)} fps`, `serveur ${Math.round(dbg.server.fps)} i/s`) : null,
          dbg.network?.ping_ms != null ? `ping ${Math.round(dbg.network.ping_ms)} ms` : null].filter(Boolean).join(' · ') : f.header ? T('"Game Telemetry Debug Info" is off in game', 'Option « Debug Info » désactivée dans le jeu') : T('Available in 5.0', 'Disponible en 5.0'),
        dbg ? (dbg.server?.fps < 10 || dbg.network?.ping_ms > 150 ? 'warn' : 'info') : 'off');
        const srv = s.server;
        if (idle) put('state', T('Game closed?', 'Jeu fermé ?'), 'off');
        else if (gs === 'LOADING' || (s.loading && !['FRONT_END', 'IN_GAME'].includes(gs))) put('state', T('Loading / changing server…', 'Chargement / changement de serveur…'), 'warn');
        else if (gs === 'FRONT_END') put('state', T('Main Menu', 'Menu principal'), 'info');
        else if (gs === 'IN_GAME') put('state', `${T('In Game', 'En jeu')}${mode ? ' (' + mode + ')' : ''}${f.game.menu_open ? T(' · menu open', ' · menu ouvert') : ''}`, 'ok');
        else if (s.phase === 'pu') put('state', T('In Game (Persistent Universe)', 'En jeu (univers persistant)'), 'ok');
        else if (s.phase === 'disconnected') put('state', `${T('Disconnected', 'Déconnecté')}${s.disconnect?.reason ? ' — ' + s.disconnect.reason : ''}`, 'warn');
        else put('state', T('Menu / loading', 'Menu / chargement'), 'info');
        const hier = (f.actor?.state?.location?.hierarchy ?? []).map((h) => h.display_name).filter(Boolean);
        const loc = hier.length ? { name: hier.at(-1), area: hier.length > 1 ? hier.at(-2) : null } : s.location;
        put('location', loc ? `${loc.name}${loc.area ? ' · ' + loc.area : ''}${s.transit ? T(' · in tram / elevator', ' · en tram / ascenseur') : ''}` : s.transit ? T('In tram / elevator', 'En tram / ascenseur') : null,
          loc || s.transit ? 'info' : 'off');
        if (hier.length) cell.location.parentElement.title = hier.join(' › ');
        // télémétrie : véhicule, sinon siège occupé ; repli Game.log : à bord (canal du vaisseau), aux commandes / dernier piloté
        const tv = prettyVehicle(f.vehicle?.state) || seatVehicle(f.actor?.state?.seat_name, ctx.sc?.session)?.name;
        const sh = tv ? T(`On board: ${tv}`, `À bord : ${tv}`) : s.aboard ? T(`On board: ${s.aboard.name}`, `À bord : ${s.aboard.name}`) : s.ship ? `${s.ship.piloting ? T('Piloting: ', 'Aux commandes : ') : T('Last piloted: ', 'Dernier piloté : ')}${s.ship.name}` : null;
        put('ship', sh, tv || s.aboard || s.ship?.piloting ? 'info' : 'off');
        const shardNo = srv?.shard?.split('_').pop();
        put('shard', srv ? T(`${srv.region ?? '?'} · no. ${shardNo}`, `${srv.region ?? '?'} · n° ${shardNo}`) : null, srv ? 'info' : 'off');
        if (srv) cell.shard.parentElement.title = srv.shard;
        put('region', srv?.regionName ?? srv?.region, srv ? 'info' : 'off');
        put('server', srv ? `${srv.address}:${srv.port}` : null, srv ? 'info' : 'off');
        put('since', srv?.joinedAt && s.phase === 'pu' && !idle ? dur(Date.now() - Date.parse(srv.joinedAt)) : null,
          s.phase === 'pu' ? 'info' : 'off');
        put('build', s.version ? `${s.version}${s.changelist ? ` (CL ${s.changelist})` : ''}` : null);
        put('telemetry', live || s.telemetryService === 'on' ? T('Service active (port 2942)', 'Service actif (port 2942)') : s.telemetryService === 'off' ? T('Not started by this build', 'Non démarrée par ce build') : T('Unknown', 'Inconnu'),
          live || s.telemetryService === 'on' ? 'ok' : s.telemetryService === 'off' ? 'crit' : 'off');
        setLevel(el, idle ? 'off' : 'info');
      };
      let lastFrameAt = 0;
      const off = ctx.sc?.on('session', render), offFrame = ctx.sc?.on('frame', () => { lastFrameAt = Date.now(); });
      const timer = setInterval(render, 1000);
      render();
      return { update() {}, destroy() { off?.(); offFrame?.(); clearInterval(timer); } };
    },
  },

  // ---- zone : armistice, espace surveillé, juridiction (notifications du HUD lues dans Game.log)
  zone: fromSession({
    title: 'Zone', icon: 'shield', paths: ['actor.state.location.jurisdiction', 'actor.state.location.armistice_zone'], size: [6, 3], min: [3, 2], frames: true,
    html: `<div class="tile lamp-tile"><div class="tile-label">Zone</div><div class="lamps" style="--lcols:3">
      ${['Armistice', T('Monitored Space', 'Espace surveillé'), T('Jurisdiction', 'Juridiction')].map((l, n) => `<div class="lamp-cell" data-n="${n}"><i class="led"></i><b>${l}</b><small>—</small></div>`).join('')}
      </div></div>`,
    setup(el) {
      const cells = [...el.querySelectorAll('.lamp-cell')].map((c) => ({ c, s: c.querySelector('small') }));
      const JUR = { UEE: 'UEE', "People's Alliance": T("People's Alliance", 'Alliance du Peuple'), Ungoverned: T('Ungoverned', 'Sans juridiction') };
      const put = (n, text, level) => { setText(cells[n].s, text); setLevel(cells[n].c, level); };
      return (s) => {
        const tl = ctx.sc?.frame?.header ? ctx.sc.frame.actor?.state?.location : null; // 5.0 : donnée du jeu, prioritaire
        const z = { ...(s?.zone ?? {}), ...(tl ? { armistice: !!tl.armistice_zone, ...(tl.jurisdiction?.display_name ? { jurisdiction: tl.jurisdiction.display_name } : {}) } : {}) };
        put(0, z.armistice == null ? '—' : z.armistice ? T('Combat forbidden', 'Combat interdit') : T('Outside', 'Hors zone'), z.armistice == null ? 'off' : z.armistice ? 'ok' : 'warn');
        put(1, z.monitored == null ? '—' : z.monitored ? T('Monitored', 'Surveillé') : T('Unmonitored', 'Non surveillé'), z.monitored == null ? 'off' : z.monitored ? 'ok' : 'warn');
        put(2, z.private ? T('Private Property', 'Propriété privée') : z.jurisdiction ? JUR[z.jurisdiction] ?? z.jurisdiction : '—',
          z.private ? 'warn' : !z.jurisdiction ? 'off' : z.jurisdiction === 'Ungoverned' ? 'warn' : 'info');
      };
    },
  }),

  // ---- contrat en cours (notifications + journal de mission du Game.log)
  contract: fromSession({
    title: T('Contract', 'Contrat'), icon: 'data', paths: ['actor.state.tracked_contract'], size: [6, 4], min: [4, 3], tick: true, frames: true,
    html: `<div class="tile info-tile"><div class="tile-label">${T('Contract', 'Contrat')} <span class="chip" data-st>—</span></div>
      <div class="info-main" data-t>—</div><div class="info-sub" data-o></div><div class="info-foot" data-f></div></div>`,
    setup(el) {
      const [st, t, o, f] = ['st', 't', 'o', 'f'].map((k) => el.querySelector(`[data-${k}]`));
      const STATES = { active: [T('Active', 'En cours'), 'info'], complete: [T('Complete', 'Terminé'), 'ok'], failed: [T('Failed', 'Échoué'), 'crit'], abandoned: [T('Withdrawn', 'Abandonné'), 'warn'],
        expired: [T('Expired', 'Expiré'), 'warn'] };
      return (s) => {
        const ms = s?.missions, td = ctx.sc?.frame?.actor?.state?.tracked_contract?.details;
        // 5.0 : contrat suivi fourni par le jeu (titre, donneur, objectif, progression, échéance)
        const c = td?.title ? {
          state: 'active', title: td.title, giver: td.giver_name || null, objective: td.current_objective?.text || null,
          progress: td.objectives_total ? { done: td.objectives_completed, total: td.objectives_total } : null,
          endsAt: td.ends_at_unix_ms || null, acceptedAt: s?.contract?.title === td.title ? s.contract.acceptedAt : null,
        } : s?.contract;
        const tally = ms && (ms.completed || ms.failed)
          ? T(`Session: ${ms.completed} completed${ms.failed ? ` · ${ms.failed} failed` : ''}`,
            `Session : ${ms.completed} réussie${ms.completed > 1 ? 's' : ''}${ms.failed ? ` · ${ms.failed} ratée${ms.failed > 1 ? 's' : ''}` : ''}`) : null;
        if (!c) {
          setText(st, '—'); setLevel(st, 'off'); setText(t, T('No contract', 'Aucun contrat')); setText(o, ''); setText(f, tally ?? '');
          return setLevel(el, 'off');
        }
        const [label, level] = STATES[c.state] ?? [c.state, 'info'];
        setText(st, label); setLevel(st, level);
        setText(t, `${c.title ?? T('Title not provided by the game', 'Titre non fourni par le jeu')}${c.giver ? ' — ' + c.giver : ''}`);
        const prog = c.state === 'active' && c.progress?.total ? `[${c.progress.done}/${c.progress.total}] ` : '';
        setText(o, c.objective ? T(`${prog}Objective: ${c.objective}`, `${prog}Objectif : ${c.objective}`) : prog ? T(`Objectives: ${c.progress.done}/${c.progress.total}`, `Objectifs : ${c.progress.done}/${c.progress.total}`) : '');
        const left = c.endsAt ? (c.endsAt - Date.now()) / 1000 : null;
        setText(f, [c.state === 'active' && c.acceptedAt ? T(`Accepted at ${hhmmOf(c.acceptedAt)} · ${since(c.acceptedAt)} ago`, `Accepté à ${hhmmOf(c.acceptedAt)} · depuis ${since(c.acceptedAt)}`)
          : c.endedAt ? T(`${label} at ${hhmmOf(c.endedAt)}`, `${label} à ${hhmmOf(c.endedAt)}`) : null,
        left != null && c.state === 'active' ? (left > 0 ? T(`expires in ${fmtDur(left)}`, `expire dans ${fmtDur(left)}`) : T('time expired', 'délai dépassé')) : null, tally].filter(Boolean).join(' · '));
        setLevel(el, level);
      };
    },
  }),

  // ---- navigation quantique : 5.0 vehicle.state.quantum_travel (état, destination, spool, calibration, ETA, distance),
  //      complété par Game.log (départ, carburant estimé, heure d'arrivée) ; sans télémétrie 5.0 : Game.log seul
  nav: fromSession({
    title: T('Quantum Navigation', 'Navigation quantique'), icon: 'radar', paths: ['vehicle.state.quantum_travel'], size: [6, 4], min: [4, 3], qt: true, frames: true,
    html: `<div class="tile info-tile"><div class="tile-label">${T('Quantum Navigation', 'Navigation quantique')} <span class="chip" data-st>—</span></div>
      <div class="info-main" data-t>—</div><div class="info-sub" data-o></div><div class="info-foot" data-f></div></div>`,
    setup(el) {
      const [st, t, o, f] = ['st', 't', 'o', 'f'].map((k) => el.querySelector(`[data-${k}]`));
      const pct = (v) => `${Math.round(clamp(v ?? 0, 0, 1) * 100)}${PCT}`;
      const LV = { OFF: 'off', IDLE: 'ok', ALIGNING: 'warn', TRAVELING: 'warn', COOLDOWN: 'info' };
      return (s) => {
        const fr = ctx.sc?.frame, n = s?.nav;
        const q = fr?.header ? fr.vehicle?.state?.quantum_travel : null;
        const qs = q ? SCTelemetry.short(q.state) : null;
        const qfuel = fr?.vehicle?.state?.flight?.instruments?.quantum_fuel;
        // la destination disparaît des frames une fois arrivé (IDLE) : on garde celle du dernier saut
        const dest = q?.destination?.display_name || (QT.active ? QT.label : null) || placeName(n?.label, fr, s) || QT.label;
        setText(st, qs && qs !== 'UNSPECIFIED' ? enumFr(qs) : QT.active ? T('Traveling', 'En saut') : '—');
        setLevel(st, QT.active ? 'warn' : LV[qs] ?? 'off');
        setText(t, dest ?? T('No destination', 'Aucune destination'));
        t.title = q?.destination?.id ?? n?.destination ?? '';
        const arrived = n?.arrivedAt && (!n.at || n.arrivedAt >= n.at);
        if (QT.active) { // en saut : ETA du jeu (5.0) sinon estimation (quantum.js)
          const sec = (Date.now() - QT.startAt) / 1000;
          setText(o, [QT.remaining != null ? T(`${fmtDist(QT.remaining)} remaining`, `${fmtDist(QT.remaining)} restants`) : null,
            QT.speed >= 0.01 * 299792458 ? `${(QT.speed / 299792458).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} c` : null,
            n?.start ? T(`from ${n.start}`, `depuis ${n.start}`) : null].filter(Boolean).join(' · '));
          setText(f, QT.eta ? `${T('Arrival in', 'Arrivée dans')} ${QT.etaSource === T('game data', 'donnée du jeu') ? '' : '≈ '}${fmtDur(QT.eta - sec)}` : T(`Traveling for ${fmtDur(sec)}`, `En saut depuis ${fmtDur(sec)}`));
          return setLevel(el, 'warn');
        }
        if (qs === 'ALIGNING') {
          setText(o, `Spool ${pct(q.spool_ratio)} · Calibration ${pct(q.calibration_ratio)}`);
        } else {
          const calc = n?.requested && n.requested !== n.destination ? T(`Calculated route: ${n.requestedLabel ?? n.requested}`, `Itinéraire calculé : ${n.requestedLabel ?? n.requested}`) : null;
          const spool = q && q.spool_ratio > 0 && q.spool_ratio < 1 ? `Spool ${pct(q.spool_ratio)}` : null;
          setText(o, [spool, n?.start ? T(`From: ${n.start}`, `Départ : ${n.start}`) : null, calc].filter(Boolean).join(' · '));
        }
        setText(f, [typeof qfuel === 'number' ? T(`Quantum fuel ${pct(qfuel)}`, `Carburant quantique ${pct(qfuel)}`) : null,
          n?.fuel != null ? T(`estimated need ${Math.round(n.fuel).toLocaleString(LOCALE)}`, `besoin estimé ${Math.round(n.fuel).toLocaleString(LOCALE)}`) : null,
          arrived ? T(`arrived at ${hhmmOf(n.arrivedAt)}`, `arrivé à ${hhmmOf(n.arrivedAt)}`) : n?.at ? T(`set at ${hhmmOf(n.at)}`, `choisie à ${hhmmOf(n.at)}`) : null].filter(Boolean).join(' · '));
        setLevel(el, qs === 'ALIGNING' ? 'warn' : qs === 'OFF' ? 'off' : q || n ? (arrived ? 'ok' : 'info') : 'off');
      };
    },
  }),

  // ---- bilan de combat de la session (Game.log) : vaisseaux détruits, personnages tués, morts, dernier tireur
  combatlog: fromSession({
    title: T('Combat Log', 'Bilan de combat'), icon: 'crosshair', size: [6, 4], min: [4, 3], tick: 2000,
    html: `<div class="tile info-tile"><div class="tile-label">${T('Combat Log', 'Bilan de combat')} <span class="chip" data-st>Session</span></div>
      <div class="stat3 two">${[['ships', T('Ships destroyed', 'Vaisseaux détruits')], ['deaths', T('Deaths', 'Morts')]]
        .map(([k, l]) => `<div data-k="${k}"><b>0</b><small>${l}</small></div>`).join('')}</div>
      <div class="info-sub" data-last></div><div class="info-foot" data-att></div></div>`,
    setup(el) {
      const num3 = Object.fromEntries(['ships', 'deaths'].map((k) => [k, el.querySelector(`[data-k="${k}"]`)]));
      const st = el.querySelector('[data-st]'), last = el.querySelector('[data-last]'), att = el.querySelector('[data-att]');
      return (s) => {
        const c = s?.combat;
        if (!c) { setText(last, T('Waiting for Game.log', 'En attente du Game.log')); setText(att, ''); return setLevel(el, 'off'); }
        const put = (k, v, level) => { setText(num3[k].querySelector('b'), String(v)); setLevel(num3[k], level); };
        put('ships', c.shipKills ?? 0, c.shipKills ? 'ok' : 'off');
        put('deaths', c.deaths ?? 0, c.deaths ? 'crit' : 'off');
        const k = c.lastKill, d = c.lastDeath;
        const lastK = k ? `${T('Last kill: ', 'Dernière victime : ')}${k.victim}${k.ship ? ' · ' + k.ship : ''}${k.weapon ? ' · ' + k.weapon : ''} (${hhmmOf(k.at)})` : '';
        const lastD = d ? `${T('Last death: ', 'Dernière mort : ')}${d.cause ?? T('unknown cause', 'cause inconnue')}${d.killer ? T(' · by ', ' · par ') + d.killer : ''} (${hhmmOf(d.at)})` : '';
        setText(last, [lastK, lastD].filter(Boolean).join('\n') || T('No combat recorded', 'Aucun combat enregistré'));
        const a = c.attacker, hot = a && Date.now() - Date.parse(a.at) < 20e3;
        setText(att, a ? `${hot ? T('Under fire: ', 'Sous le feu : ') : T('Last attacker: ', 'Dernier tireur : ')}${a.name}${a.target ? ' → ' + a.target : ''} · ${a.hits} ${T('hit', 'impact')}${a.hits > 1 ? 's' : ''} · ${hhmmOf(a.at)}` : '');
        setLevel(att, hot ? 'crit' : 'off');
        setText(st, hot ? T('Under fire', 'Sous le feu') : 'Session'); setLevel(st, hot ? 'crit' : 'off');
        setLevel(el, hot ? 'crit' : c.shipKills || c.kills || c.deaths ? 'info' : 'off');
      };
    },
  }),

  // ---- temps de jeu (jeu ouvert), gardé par le pont dans playtime.json
  playtime: fromSession({
    title: T('Play Time', 'Temps de jeu'), icon: 'clock', size: [5, 2], min: [4, 2],
    html: `<div class="tile tile-row"><div class="row-icon">${icon('clock')}</div>
      <div class="row-text"><div class="tile-label">${T('Play Time', 'Temps de jeu')}</div><div class="tile-value"><b data-v>—</b></div><div class="tile-sub" data-s></div></div></div>`,
    setup(el) {
      const v = el.querySelector('[data-v]'), sub = el.querySelector('[data-s]');
      const dur = (ms) => { const m = Math.floor(ms / 60e3), h = Math.floor(m / 60); return h ? `${h.toLocaleString(LOCALE)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
      return (s) => {
        const p = s?.playtime;
        setText(v, p ? dur(p.total) : '—');
        setText(sub, p ? T(`Today ${dur(p.today)} · 7 days ${dur(p.week)}`, `Aujourd'hui ${dur(p.today)} · 7 jours ${dur(p.week)}`) : '');
        if (p?.since) el.title = T(`${p.count} sessions since `, `${p.count} parties depuis le `) + new Date(p.since).toLocaleDateString(LOCALE);
        setLevel(el, p ? 'info' : 'off');
      };
    },
  }),

  // ---- achats en boutique (Game.log)
  purchases: fromSession({
    title: T('Purchases', 'Achats'), icon: 'coin', size: [6, 5], min: [4, 3],
    html: `<div class="tile list-tile"><div class="tile-label">${T('Purchases', 'Achats')} <span class="chip" data-t>—</span></div><ul class="list" data-l></ul></div>`,
    setup(el) {
      const ul = el.querySelector('[data-l]'), total = el.querySelector('[data-t]');
      let sig = null;
      return (s) => {
        const p = s?.purchases ?? { total: 0, count: 0, last: [] };
        setText(total, p.count ? `${p.count} · ${Math.round(p.total).toLocaleString(LOCALE)} aUEC` : '—');
        const k = `${p.count}:${p.total}`;
        if (k === sig) return;
        sig = k;
        ul.innerHTML = p.last.length ? p.last.map((b) => `<li class="item" data-level="info"><span class="item-icon">${icon('coin')}</span>
            <span class="item-text">${b.qty > 1 ? b.qty + ' × ' : ''}${esc(b.item)}<small>${esc(b.shop)} · ${hhmmOf(b.at)}</small></span>
            <span class="item-val">${Math.round(b.price).toLocaleString(LOCALE)}</span></li>`).join('')
          : T('<li class="empty">No purchases this session</li>', '<li class="empty">Aucun achat pendant cette session</li>');
        setLevel(el, p.count ? 'info' : 'off');
      };
    },
  }),

  // ---- CrimeStat (5.0 : actor.state.crime_stat)
  crimestat: {
    title: 'CrimeStat', icon: 'alert', paths: ['actor.state.crime_stat'], size: [4, 3], min: [2, 2],
    create(el) {
      el.innerHTML = `<div class="tile crime-tile"><div class="tile-label">CrimeStat</div>
        <div class="crime-stars">${'<i></i>'.repeat(5)}</div><div class="tile-value"><b data-v>—</b></div><div class="tile-sub" data-s></div></div>`;
      const b = bind(el), stars = [...el.querySelectorAll('.crime-stars i')];
      return {
        update(f) {
          const cs = num(getPath(f, 'actor.state.crime_stat'));
          stars.forEach((s, i) => s.classList.toggle('on', cs != null && i < cs));
          if (cs == null) { setText(b.v, '—'); setText(b.s, f?.actor ? na50(f) : ''); return setLevel(el, 'off'); }
          setText(b.v, cs ? `${T('Level', 'Niveau')} ${cs}` : T('None', 'Aucun'));
          setText(b.s, !cs ? T('Not wanted', 'Pas d’avis de recherche') : cs >= 3 ? T('Wanted: security forces will attack', 'Recherché : les forces de l’ordre attaquent') : T('Offense: avoid security scans', 'Délit : évitez les contrôles'));
          setLevel(el, !cs ? 'ok' : cs >= 3 ? 'crit' : 'warn');
        },
      };
    },
  },

  // ---- performances (5.0 : game.debug) : FPS client et serveur, réseau, mémoire vidéo
  perf: {
    title: T('Performance', 'Performances'), icon: 'spark', paths: ['game.debug'], size: [6, 5], min: [4, 3],
    create(el) {
      const ROWS = [['fps', T('Game FPS', 'FPS du jeu')], ['ft', 'Frame · CPU · GPU'], ['vram', T('VRAM', 'Mémoire vidéo')], ['ping', T('Ping · loss', 'Ping · perte')],
        ['net', T('Bandwidth ↓ · ↑', 'Débit ↓ · ↑')], ['srv', T('Server FPS', 'FPS du serveur')], ['hitch', T('Server: min / max frame', 'Serveur : frame mini / maxi')]];
      el.innerHTML = `<div class="tile session-tile"><div class="tile-label">${T('Performance', 'Performances')} <span class="chip" data-shard>—</span></div>
        ${ROWS.map(([k, l]) => `<div class="kv" data-k="${k}"><span>${l}</span><b>—</b></div>`).join('')}</div>`;
      const cell = Object.fromEntries(ROWS.map(([k]) => [k, el.querySelector(`[data-k="${k}"] b`)]));
      const chip = el.querySelector('[data-shard]');
      const put = (k, t, lv = 'info') => { setText(cell[k], t ?? '—'); setLevel(cell[k].parentElement, lv); };
      const r = (v, d = 0) => (typeof v === 'number' ? v.toLocaleString(LOCALE, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');
      const kbit = (v) => (typeof v === 'number' ? `${r(v / 1000)} kbit/s` : '—');
      return {
        update(f) {
          const d = f?.game?.debug;
          if (!d) {
            for (const k of Object.keys(cell)) put(k, '—', 'off');
            put('fps', f?.header ? T('Turn on "Game Telemetry Debug Info" in game options', 'Activer « Debug Info » (options du jeu)') : T('Available in 5.0', 'Disponible en 5.0'), 'off'); setText(chip, '—');
            return setLevel(el, 'off');
          }
          setText(chip, d.shard_name || '—');
          put('fps', T(`${r(d.fps)} fps`, `${r(d.fps)} i/s`), d.fps < 30 ? 'warn' : 'ok');
          put('ft', `${r(d.frame_time_ms, 1)} · ${r(d.main_thread_ms, 1)} · ${d.gpu_ms != null ? r(d.gpu_ms, 1) : '—'} ms`);
          put('vram', d.vram ? T(`${r(d.vram.used_mb / 1024, 1)} / ${r(d.vram.budget_mb / 1024, 1)} GB`, `${r(d.vram.used_mb / 1024, 1)} / ${r(d.vram.budget_mb / 1024, 1)} Go`) : '—',
            d.vram && d.vram.used_mb > d.vram.budget_mb * 0.95 ? 'warn' : 'info');
          const n = d.network;
          put('ping', n ? `${r(n.ping_ms)} ms · ${r(n.packet_loss_percent, 1)}${PCT}` : '—', n && (n.ping_ms > 150 || n.packet_loss_percent > 2) ? 'warn' : 'info');
          put('net', n ? `${kbit(n.bits_per_second_in)} · ${kbit(n.bits_per_second_out)}` : '—');
          const sv = d.server;
          put('srv', sv ? `${r(sv.fps)} ${T('fps', 'i/s')}${sv.hitch_count ? ` · ${sv.hitch_count} ${T('hitch', 'saccade')}${sv.hitch_count > 1 ? T('es', 's') : ''}` : ''}` : '—',
            sv ? (sv.fps < 10 ? 'crit' : sv.fps < 20 ? 'warn' : 'ok') : 'off');
          put('hitch', sv ? `${r(sv.min_frame_time_ms)} / ${r(sv.max_frame_time_ms)} ms` : '—');
          setLevel(el, sv && sv.fps < 10 ? 'warn' : 'info');
        },
      };
    },
  },

  // ---- équipement porté (Game.log : AttachmentReceived / rangements) : arme en main, armes, armure, consommables
  gear: fromSession({
    title: T('Equipment', 'Équipement'), icon: 'bullets', size: [6, 6], min: [4, 3], tick: 10000,
    html: `<div class="tile list-tile gear-tile"><div class="tile-label">${T('Equipment', 'Équipement')}</div>
      <div class="gear-hand" data-h></div><div class="gear-count" data-c></div><ul class="list" data-l></ul></div>`,
    setup(el) {
      const [hand, count, ul] = ['h', 'c', 'l'].map((k) => el.querySelector(`[data-${k}]`));
      let sig = null;
      return (s) => {
        const g = s?.gear ?? {};
        const at = (k) => g[k];
        const like = (re) => Object.entries(g).filter(([k]) => re.test(k)).map(([, v]) => v);
        // un consommable gardé en main disparaît sans trace dans le log (bu, mangé…) : on l'oublie après 2 min
        const held = [at('weapon_attach_hand_right'), at('weapon_attach_hand_left')].filter((h) => h
          && !(/drink|food|burrito|bar_|can_|bottle|consumable|gren/i.test(h.cls) && Date.now() - Date.parse(h.at) > 120e3));
        const med = like(/^medPen_attach/).length, gren = like(/^grenade_attach/).length, mags = like(/^magazine_attach_\d/).length;
        const rows = [
          [T('Back', 'Dos'), like(/^wep_stocked/)], [T('Sidearm', 'Arme de poing'), [at('wep_sidearm')]], [T('Tools', 'Outils'), like(/^utility_attach/)],
          [T('Helmet', 'Casque'), [at('Armor_Helmet')]], [T('Torso', 'Torse'), [at('Armor_Torso')]], [T('Arms', 'Bras'), [at('Armor_Arms')]], [T('Legs', 'Jambes'), [at('Armor_Legs')]],
          [T('Undersuit', 'Sous-combinaison'), [at('Armor_Undersuit')]], [T('Backpack', 'Sac à dos'), [at('backpack')]],
        ].map(([l, v]) => [l, v.filter(Boolean)]).filter(([, v]) => v.length);
        const k = JSON.stringify([held.map((h) => h.id), med, gren, mags, rows.map(([l, v]) => [l, v.map((x) => x.id)])]);
        if (k === sig) return;
        sig = k;
        hand.innerHTML = held.length ? `${icon('crosshair')}<span><small>${T('In hand', 'En main')}</small>${held.map((h) => esc(h.name)).join(' + ')}</span>`
          : `${icon('crosshair')}<span><small>${T('In hand', 'En main')}</small>${T('Hands free', 'Mains libres')}</span>`;
        setClass(hand, 'empty', !held.length);
        count.innerHTML = [[T('MedPens', 'MédiPen'), med, med ? 'ok' : 'warn'], ['Grenades', gren, 'info'], [T('Magazines', 'Chargeurs'), mags, mags ? 'info' : 'warn']]
          .map(([l, n, lv]) => `<span data-level="${lv}"><b>${n}</b>${l}</span>`).join('');
        ul.innerHTML = rows.length ? rows.map(([l, v]) => `<li class="item kv-item"><span class="item-text"><small>${l}</small>${v.map((x) => esc(x.name)).join(' · ')}</span></li>`).join('')
          : T('<li class="empty">Equipment unknown (read from Game.log when equipped)</li>', '<li class="empty">Équipement inconnu (lu dans Game.log à l’équipement)</li>');
        setLevel(el, Object.keys(g).length ? (med ? 'info' : 'warn') : 'off');
      };
    },
  }),

  // ---- groupe (Game.log) : membres suivis par les marqueurs de groupe, activité (calibrage quantique…)
  party: fromSession({
    title: T('Party', 'Groupe'), icon: 'role', size: [6, 4], min: [3, 3], tick: 30000,
    html: `<div class="tile list-tile"><div class="tile-label">${T('Party', 'Groupe')} <span class="chip" data-n>—</span></div><ul class="list" data-l></ul></div>`,
    setup(el) {
      const n = el.querySelector('[data-n]'), ul = el.querySelector('[data-l]');
      let sig = null;
      return (s) => {
        const p = s?.party ?? { ids: [], names: {}, activity: [] };
        const size = p.ids.length ? new Set([...p.ids, ...(s?.playerId ? [s.playerId] : [])]).size : 0;
        const names = Object.entries(p.names).filter(([id]) => p.ids.includes(id)).map(([, v]) => v);
        const act = p.activity.filter((a) => Date.now() - Date.parse(a.at) < 30 * 60e3);
        const k = JSON.stringify([size, names, act.map((a) => [a.name, a.what, a.at]), Math.floor(Date.now() / 60e3)]);
        if (k === sig) return;
        sig = k;
        setText(n, size ? T(`${size} member${size > 1 ? 's' : ''}`, `${size} membre${size > 1 ? 's' : ''}`) : T('Solo', 'Seul'));
        setLevel(n, size ? 'info' : 'off');
        const items = [
          ...act.map((a) => `<li class="item" data-level="${a.done ? 'ok' : 'info'}"><span class="item-icon">${icon('radar')}</span>
            <span class="item-text">${esc(a.name)}<small>${esc(a.what)}</small></span><span class="item-val">${hhmmOf(a.at)}</span></li>`),
          ...(names.length ? [`<li class="item"><span class="item-icon">${icon('person')}</span><span class="item-text">${names.map(esc).join(', ')}<small>${T('identified members', 'membres identifiés')}</small></span></li>`] : []),
        ];
        ul.innerHTML = items.length ? items.join('') : `<li class="empty">${size ? T('No recent member activity', 'Aucune activité récente des membres') : T('No party detected', 'Pas de groupe détecté')}</li>`;
        setLevel(el, size ? 'info' : 'off');
      };
    },
  }),

  // ---- blessures signalées et respiration (Game.log) : effacées à la mort ou une fois soignées (server/injuries.js)
  injuries: fromSession({
    title: T('Injuries', 'Blessures'), icon: 'health', size: [6, 4], min: [3, 3],
    html: `<div class="tile list-tile"><div class="tile-label">${T('Injuries', 'Blessures')}</div><ul class="list" data-l></ul></div>`,
    setup(el) {
      const ul = el.querySelector('[data-l]');
      let sig = null;
      return (s) => {
        const b = s?.breathing ?? {}, inj = s?.injuries ?? [];
        const items = [
          ...(b.suffocating ? [['crit', 'lungs', T('Asphyxiation', 'Suffocation'), T('Oxygen!', 'Oxygène !')]] : []),
          ...(b.depressurized ? [['crit', 'pressure', T('Depressurization', 'Dépressurisation'), T('Helmet!', 'Casque !')]] : []),
          ...inj.map((i) => [i.tier <= 1 ? 'crit' : 'warn', 'health',
            `${esc(i.part.charAt(0).toUpperCase() + i.part.slice(1))}${i.severity ? T(` · ${esc(i.severity)} injury`, ` · blessure ${esc(i.severity)}`) : ''}<small>${TREAT[i.tier] ?? ''}${T('reported at', 'signalée à')} ${hhmmOf(i.at)}</small>`,
            T(`Tier ${i.tier}`, `Niveau ${i.tier}`)]),
        ];
        const k = JSON.stringify(items);
        if (k === sig) return;
        sig = k;
        ul.innerHTML = items.length ? items.map(([lv, ic, text, val]) => `<li class="item" data-level="${lv}"><span class="item-icon">${icon(ic)}</span>
            <span class="item-text">${text}</span><span class="item-val">${val}</span></li>`).join('')
          : T('<li class="empty ok">No Injury Detected</li>', '<li class="empty ok">Aucune blessure signalée</li>');
        setLevel(el, items.some((i) => i[0] === 'crit') ? 'crit' : items.length ? 'warn' : 'ok');
      };
    },
  }),

  // ---- tuile générique : n'importe quelle variable (opts.path)
  var: {
    title: 'Variable', icon: 'data', paths: [], size: [2, 3], min: [2, 2], generic: true,
    create(el, opts) {
      const { title, context } = describePath(opts.path);
      let kind = null, b = null;
      const build = (k) => {
        kind = k;
        const body = k === 'ratio' ? gauge('data') : k === 'lamp' ? '<div class="lamp"></div>' : '';
        el.innerHTML = `<div class="tile var-tile" data-kind="${k}"><div class="tile-label">${title}<small>${context}</small></div>
          ${body ? `<div class="tile-body">${body}</div>` : ''}
          <div class="tile-value"><b data-v>—</b><small data-u></small></div><div class="tile-sub" data-s></div></div>`;
        b = bind(el);
        if (b.g) b.g.querySelector('.gauge-icon').innerHTML = '';
      };
      return {
        update(f) {
          const d = describeValue(opts.path, getPath(f, opts.path));
          const k = d.kind === 'none' ? (kind ?? 'number') : d.kind;
          if (k !== kind) build(k);
          setText(b.v, d.text); setText(b.u, d.unit); setText(b.s, d.sub ?? '');
          if (b.g) setVar(b.g, '--p', (d.p ?? 0).toFixed(4));
          setLevel(el, d.level);
        },
      };
    },
  },
};
