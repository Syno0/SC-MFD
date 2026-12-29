// Journal de combat (widget `fightlog`, onglet Combat). La télémétrie ne donne pas l'état de chaque composant, mais :
//   - l'état de chaque système (voyants : normal / éteint / alerte mineure / majeure) et les systèmes alimentés ;
//   - l'alimentation de chaque arme, la coque, les faces de bouclier, les contre-mesures, impact et missile.
// On note les changements ; les baisses rapprochées sont regroupées sur une ligne (« Coque 100 → 87 % »).
// Game.log ajoute les vaisseaux détruits, morts, victimes, tireurs et blessures (événements `LOG_KINDS` de gamelog.js).
import { T, PCT } from '../i18n.js';
import { SCTelemetry } from '../sc-telemetry.js';
import { capByCat } from './log-filter.js';
import { createShieldWatch, shieldsLive } from './shield-watch.js';

const STABLE_MS = 800;  // un état doit tenir ce temps avant d'être noté (voyants qui clignotent)
const MERGE_MS = 6000;  // même sujet dans ce délai : la ligne est complétée au lieu d'en ajouter une
const MAX = 60;         // lignes gardées par catégorie

/** Catégories des filtres. `combat`, `ships`, `injury` = `kind` des événements de gamelog.js. */
export const FIGHT_CATS = {
  combat: [T('Kills & deaths', 'Victimes et morts'), T('your kills, your death, your ship, attackers', 'tes victimes, ta mort, ton vaisseau, tireurs')],
  ships: [T('Other ships destroyed', 'Autres vaisseaux détruits'), T('destroyed or disabled nearby', 'détruits ou neutralisés à proximité')],
  hit: [T('Hits', 'Impacts'), T('your ship is hit', 'ton vaisseau est touché')],
  missile: [T('Missiles', 'Missiles'), T('missile inbound', 'missile en approche')],
  hull: [T('Hull', 'Coque'), T('hull damage', 'dégâts à la coque')],
  shield: [T('Shields', 'Boucliers'), T('damage, faces down or restored', 'dégâts, faces à zéro ou de retour')],
  gun: [T('Weapons', 'Armes'), T('on, off or lost', 'alimentées, coupées ou perdues')],
  sys: [T('Systems', 'Systèmes'), T('offline, faulty or restored', 'hors service, en panne ou rétablis')],
  cms: [T('Countermeasures', 'Contre-mesures'), T('decoys and noise launched', 'leurres et bruiteurs lancés')],
  injury: [T('Injuries', 'Blessures'), T('injuries of your character', 'blessures du personnage')],
};

const LOG_KINDS = new Set(['combat', 'ships', 'injury']); // événements du Game.log repris ici

const SYSTEMS = {
  pwr: T('Power', 'Énergie'), wpn: T('Weapons', 'Armes'), thr: T('Thrusters', 'Propulseurs'), shld: T('Shields', 'Boucliers'), cool: T('Coolers', 'Refroidissement'),
  qdrv: T('Quantum Drive', 'Moteur quantique'), radr: 'Radar', life: T('Life Support', 'Survie'), grav: T('Gravity Generator', 'Générateur de gravité'),
};
const STATES = { // état → [titre, niveau, icône]
  off: [T('Offline', 'Hors service'), 'warn', 'alert'], minor: [T('Minor fault', 'Alerte mineure'), 'warn', 'alert'],
  major: [T('Major fault', 'Panne majeure'), 'crit', 'alert'], ok: [T('Nominal', 'Rétabli'), 'ok', 'check'],
};
const FACES = { 2: [T('Front', 'Avant'), T('Back', 'Arrière')], 4: [T('Front', 'Avant'), T('Back', 'Arrière'), T('Left', 'Gauche'), T('Right', 'Droite')] };
const CMS = { DECOY: T('Decoy launched', 'Leurre lancé'), NOISE: T('Noise launched', 'Bruiteur lancé') };

const stateOf = (v) => {
  const s = SCTelemetry.short(v) ?? '';
  return /^MAJOR/.test(s) ? 'major' : /^MINOR/.test(s) ? 'minor' : s === 'OFF' ? 'off' : s === 'NOMINAL' ? 'ok' : null;
};
const frac = (v) => (typeof v === 'number' ? (v > 1 ? v / 100 : v) : null);
const pct = (v) => `${Math.round(v * 100)}${PCT}`;

/** weaponName : nom d'arme du jeu → nom lisible. */
export function createFightLog({ weaponName = (n) => n } = {}) {
  let items = [], version = 0, nextId = 1, prev = null;
  let shields = createShieldWatch();
  let stable = new Map(); // sujet → {value (noté), cand, since}
  const subs = new Set();
  const changed = () => { version++; for (const fn of subs) fn(); };

  /** key : sujet ; une ligne du même sujet encore récente est remplacée (compteur ou valeur mis à jour). */
  function push(cat, text, level, icon, now, key = null, extra = null) {
    const old = key && items.find((i) => i.key === key && now - i.t < MERGE_MS);
    const it = { id: old?.id ?? nextId++, t: now, cat, text, level, icon, key, n: (old?.n ?? 0) + 1, ...extra };
    items = capByCat([it, ...items.filter((i) => i !== old)].sort((a, b) => b.t - a.t), MAX);
    changed();
  }
  /** Baisse d'une valeur : « Coque 100 % → 87 % » depuis le début de la rafale. */
  function drop(key, label, from, to, level, icon, now) {
    const old = items.find((i) => i.key === key && now - i.t < MERGE_MS);
    const start = old?.from ?? from;
    push(key, `${label} ${pct(start)} → ${pct(to)}`, level, icon, now, key, { from: start });
  }
  /** Nouvel état confirmé, ou null. Le premier état vu sert de référence, sans être noté. */
  function settle(key, value, now) {
    if (value == null) return null;
    const s = stable.get(key);
    if (!s) { stable.set(key, { value, cand: value, since: now }); return null; }
    if (s.cand !== value) { s.cand = value; s.since = now; }
    if (s.value === value || now - s.since < STABLE_MS) return null;
    s.value = value;
    return value;
  }

  function feed(f, now = Date.now()) {
    const v = f?.vehicle?.state, ws = f?.weapons?.weapons ?? [];
    const id = v || ws.length ? `${v?.class_name ?? ''}|${v?.name ?? ''}` : null;
    if (!prev || prev.id !== id) { stable = new Map(); shields = createShieldWatch(); prev = null; } // autre véhicule : nouvelle référence
    if (id == null) return;
    const a = v?.annunciators ?? {}, pw = v?.power ?? {};
    const shieldsOn = shieldsLive(v), nav = SCTelemetry.short(v?.master_mode?.mode) === 'NAVIGATION', sh = shields.feed(v, now);
    const cur = {
      id, hull: frac(v?.health),
      hit: ['minor', 'major'].includes(stateOf(a.hit)), misl: ['minor', 'major'].includes(stateOf(a.misl)),
      cms: Object.fromEntries((f.weapons?.countermeasures ?? []).map((c) => [SCTelemetry.short(c.type), c.amount])),
    };
    // systèmes : changements du même instant groupés par état (vaisseau coupé = une seule ligne)
    // voyant armes en alerte mineure = état courant en jeu (allumé au repos, ou à chaque tir) : pas un événement
    const by = {};
    const sys = { ...a, wpn: stateOf(a.wpn) === 'minor' ? 'ANNUNCIATOR_STATE_NOMINAL' : a.wpn,
      // coupés par le jeu selon le mode de vol : boucliers en NAV, moteur quantique en SCM
      shld: nav ? 'ANNUNCIATOR_STATE_NOMINAL' : a.shld, qdrv: stateOf(a.qdrv) === 'off' ? null : a.qdrv, life: pw.life_support, grav: pw.gravity_generators };
    for (const k of Object.keys(SYSTEMS)) {
      const st = settle(`sys:${k}`, typeof sys[k] === 'boolean' ? (sys[k] ? 'ok' : 'off') : stateOf(sys[k]), now);
      if (st) (by[st] ??= []).push(SYSTEMS[k]);
    }
    for (const [st, names] of Object.entries(by)) push('sys', `${STATES[st][0]}${T(': ', ' : ')}${names.join(', ')}`, STATES[st][1], STATES[st][2], now);
    // armes : alimentation, arme disparue de la liste
    const guns = { on: [], off: [], lost: [] };
    const listed = new Map(ws.map((w) => [w.name, w]));
    for (const w of ws) settle(`gun:${w.name}`, w.is_powered ? 'on' : 'off', now) && guns[w.is_powered ? 'on' : 'off'].push(weaponName(w.name));
    if (ws.length) for (const k of stable.keys()) {
      const name = k.startsWith('gun:') ? k.slice(4) : null;
      if (name && !listed.has(name) && settle(k, 'lost', now)) guns.lost.push(weaponName(name));
    }
    const list = (g) => (g.length > 1 && g.length === ws.length ? T('all weapons', 'toutes les armes') : g.join(', '));
    if (guns.lost.length) push('gun', T(`Weapon lost: ${guns.lost.join(', ')}`, `Arme perdue : ${guns.lost.join(', ')}`), 'crit', 'bullets', now);
    if (guns.off.length) push('gun', T(`Weapon off: ${list(guns.off)}`, `Arme coupée : ${list(guns.off)}`), 'warn', 'bullets', now);
    if (guns.on.length) push('gun', T(`Weapon on: ${list(guns.on)}`, `Arme alimentée : ${list(guns.on)}`), 'ok', 'bullets', now);
    // faces de bouclier : tombée (< 2 %), puis revenue (> 50 %)
    const faces = nav ? (v.shields?.faces ?? []).map(() => 1) : shieldsOn ? v.shields.faces ?? [] : [];
    faces.forEach((x, i) => {
      const was = stable.get(`face:${i}`)?.value;
      const st = settle(`face:${i}`, x < 0.02 ? 'down' : x > 0.5 ? 'up' : was ?? 'up', now);
      const name = FACES[faces.length]?.[i];
      if (st) push('shield', `${name ? T(`${name} shield`, `Bouclier ${name.toLowerCase()}`) : T('Shields', 'Boucliers')} ${st === 'down' ? T('down', 'à zéro') : T('restored', 'de retour')}`, st === 'down' ? 'crit' : 'ok', 'shield', now);
    });

    const p = prev;
    prev = cur;
    if (!p) return;
    if (cur.misl && !p.misl) push('missile', T('Missile Inbound', 'Missile en approche'), 'crit', 'alert', now, 'misl');
    if (cur.hit && !p.hit) push('hit', T('Hit taken', 'Impact reçu'), 'warn', 'crosshair', now, 'hit');
    if (cur.hull != null && p.hull != null && cur.hull < p.hull - 0.001) drop('hull', T('Hull', 'Coque'), p.hull, cur.hull, cur.hull < 0.3 ? 'crit' : 'warn', 'ship', now);
    if (sh) drop('shield', T('Shields', 'Boucliers'), sh.from, sh.to, sh.to < 0.25 ? 'crit' : 'info', 'shield', now);
    for (const [k, n] of Object.entries(cur.cms)) {
      if (n < p.cms[k]) push('cms', T(`${CMS[k] ?? k} · ${n} left`, `${CMS[k] ?? k} · reste ${n}`), 'info', 'decoy', now, `cm:${k}`);
    }
  }

  // événements de combat du Game.log : au premier message, les 15 dernières minutes ; numéros repartis de 1 = log relu
  let lastId = null, lastFile = null;
  function session(s, now = Date.now()) {
    const evs = s?.events ?? [], fresh = lastId == null || s?.file !== lastFile || (evs.at(-1)?.id ?? 0) < lastId;
    for (const e of evs) {
      if (LOG_KINDS.has(e.kind) && (fresh ? now - Date.parse(e.at) < 15 * 60e3 : e.id > lastId)) push(e.kind, e.text, e.level, e.icon, Date.parse(e.at));
    }
    lastId = evs.at(-1)?.id ?? 0;
    lastFile = s?.file ?? null;
  }

  return {
    feed, session,
    get items() { return items; },
    get version() { return version; },
    clear() { items = []; changed(); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}
