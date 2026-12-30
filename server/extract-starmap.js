// Outil de développement : lit la carte (positions exactes) dans Data.p4k du jeu installé → public/data/starmap.json.
//   npm run starmap [-- <dossier LIVE ou PTU>]   (jeu fermé)
// À relancer à chaque nouvelle build du jeu. Lecture seule. Nécessite ~400 Mo de disque temporaire.
//   systèmes : objectcontainers/pu/system/<nom>/<nom>system.socpak, puis les conteneurs qu'ils placent (planètes, stations…)
//   fiches   : Game2.dcb, StarMapObject ; leur nom (« Nyx_Levski ») = `location.hierarchy[].id` et `quantum_travel.destination.id` de la télémétrie
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { P4k, DataForge, unzip, cryXml } from './p4k.js';

const GAME = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'G:/Games/RSI/StarCitizen/LIVE';
const OUT = path.join(import.meta.dirname, '../public/data/starmap.json');
const SYSTEMS = [['stanton', 'Stanton'], ['pyro', 'Pyro'], ['nyx', 'Nyx']];
const NONE = '00000000-0000-0000-0000-000000000000';
const MAX_CONTAINER = 64 << 20; // au-delà : villes entières, sans intérêt pour la carte

// Le 2026-12-30, des essais lancés pendant une partie ont épuisé la mémoire de Windows et fait planter le jeu.
if (process.platform === 'win32') {
  const free = Number(execFileSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory'], { encoding: 'utf8' })) / 1048576;
  if (free < 8) { console.error(`Only ${free.toFixed(1)} GB of memory can still be allocated: close the game first.`); process.exit(1); }
}

const p4k = new P4k(path.join(GAME, 'Data.p4k'), (n) => (n.startsWith('data/objectcontainers/pu/') && n.endsWith('.socpak')) || n === 'data/game2.dcb' || n === 'data/localization/english/global.ini');
const tmp = path.join(os.tmpdir(), `sc-mfd-${process.pid}.dcb`);
const records = new Map();
try {
  await p4k.extract('data/game2.dcb', tmp);
  const db = new DataForge(tmp), types = {};
  for (const r of db.records) if (db.structs[r.struct].name === 'StarMapObjectType') types[r.id] = db.read(r).name;
  for (const r of db.records) {
    if (db.structs[r.struct].name !== 'StarMapObject') continue;
    const o = db.read(r, 1);
    records.set(r.id, { id: r.name.replace(/^StarMapObject\./, ''), key: o.name, type: types[o.type] ?? '', parent: o.parent, hidden: o.hideInStarmap, icon: o.navIcon, size: o.size, rings: o.asteroidRings });
  }
  db.close();
} finally { fs.rmSync(tmp, { force: true }); }

const names = new Map(), wanted = new Set([...records.values()].map((r) => r.key.replace(/^@/, '').toLowerCase()));
for (const line of p4k.get('data/localization/english/global.ini').toString('utf8').split(/\r?\n/)) {
  const eq = line.indexOf('='), key = line.slice(0, eq).replace(/,P$/, '').replace(/^\ufeff/, '').toLowerCase();
  if (eq > 0 && wanted.has(key)) names.set(key, line.slice(eq + 1).trim());
}

// ---------------------------------------------------------------- repères : position (m) + rotation (quaternion w, x, y, z)
const rotate = ([w, x, y, z], [a, b, c]) => {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
};
const times = ([a, b, c, d], [e, f, g, h]) => [a * e - b * f - c * g - d * h, a * f + b * e + c * h - d * g, a * g - b * h + c * e + d * f, a * h + b * g - c * f + d * e];
const vec = (s, fallback) => (s ? s.split(',').map(Number) : fallback);
const find = (n, tag) => n.children.find((c) => c.tag === tag);
const byAttr = (n, name, out = []) => { if (n.attrs[name]) out.push(n.attrs[name]); for (const c of n.children) byAttr(c, name, out); return out; };

function* entities(container) {
  const name = `data/${container.replaceAll('\\', '/').toLowerCase().replace(/^data\//, '')}`, // chemins écrits avec ou sans « Data/ »
    e = p4k.entries.get(name);
  if (!e || e.size > MAX_CONTAINER) return;
  for (const [file, read] of unzip(p4k.get(name))) {
    if (!file.endsWith('.entxml')) continue;
    const x = cryXml(read());
    if (!x) continue;
    const params = find(x, 'PropertiesDataCore'), oc = params && find(params, 'EntityComponentObjectContainer');
    yield { name: x.attrs.Name, pos: vec(x.attrs.Pos, [0, 0, 0]), rot: vec(x.attrs.Rotate, [1, 0, 0, 0]), records: byAttr(x, 'starmapRecord').filter((g) => g !== NONE), container: oc?.attrs.objectContainer };
  }
}

const systems = [];
for (const [code, name] of SYSTEMS) {
  const list = [], seen = new Set();
  const visit = (container, at, rot, depth) => {
    const key = `${container.toLowerCase()}@${at.map(Math.round)}`;
    if (seen.has(key)) return;
    seen.add(key);
    for (const e of entities(container)) {
      const d = rotate(rot, e.pos), pos = [at[0] + d[0], at[1] + d[1], at[2] + d[2]];
      const recs = e.records.map((g) => records.get(g)).filter(Boolean);
      for (const r of recs) list.push({ r, pos, entity: e.name });
      if (e.container && depth < 3) visit(e.container, pos, times(rot, e.rot), depth + 1);
    }
  };
  visit(`objectcontainers/pu/system/${code}/${code}system.socpak`, [0, 0, 0], [1, 0, 0, 0], 0);
  systems.push({ code, name, list });
}
p4k.close();

// lieux visibles sur la carte du jeu mais introuvables : à relire à chaque build (certains n'existent pas en jeu : Nyx II, Ellis…)
{
  const placed = new Set(systems.flatMap((s) => s.list.map((e) => e.r)));
  const missing = [...records.values()].filter((r) => !placed.has(r) && !r.hidden && /Station|LandingZone|Moon|Planet/.test(`${r.icon}${r.type}`));
  console.log('not placed:', missing.map((r) => r.id).join(', '));
}
if (process.argv.includes('--dump')) {
  for (const s of systems) {
    const n = new Map(); for (const e of s.list) (n.get(e.r) ?? n.set(e.r, []).get(e.r)).push(e);
    console.log('==', s.name, s.list.length, 'placed,', n.size, 'records');
    for (const [r, l] of n) console.log([r.type, r.hidden ? 'h' : 'v', r.icon, r.id, names.get(r.key.slice(1).toLowerCase()), l.length, r.size, l[0].pos.map((v) => Math.round(v / 1000)).join(' '), records.get(r.parent)?.id].join('|'));
  }
}
// ---------------------------------------------------------------- fichier livré avec l'appli
// Catégorie d'affichage ; null = fiche sans intérêt sur une carte (cliniques, salles, modèles génériques placés des dizaines de fois).
function category(r, count) {
  if (!r.label || /CLINIC|^Hospital_|RewardRoom|Analytics/i.test(r.id) || (count > 1 && r.hidden)) return null;
  if (r.type === 'Star' || r.type === 'Planet' || r.type === 'Moon') return r.type.toLowerCase();
  if (/^RR_JP_/.test(r.id)) return 'gate';
  if (r.icon === 'LandingZone') return 'city';
  if (r.type === 'JumpPoint') return 'jump';
  if (r.type === 'LagrangePoint') return 'lagrange';
  if (r.icon === 'Station') return 'station';
  if (/comm\d+$/.test(r.id)) return 'comm';
  if (r.type.startsWith('Asteroid') || /^AsteroidCluster/.test(r.id)) return 'asteroid';
  if (/^TheCollector|^TransitPoint/.test(r.id)) return 'station';
  return r.type.startsWith('Outpost') ? 'outpost' : 'poi';
}
const round = (v) => Math.round(v / 10) / 100; // m → km, au décamètre
/** Ceintures (km) : anneau de la fiche de l'étoile (halo d'Aaron), sinon cercle sur lequel les segments sont placés (Nyx, inner = outer). */
function belts(list) {
  const star = list.find((e) => e.r.type === 'Star')?.r, out = (star?.rings ?? []).map((g) => ({ name: star.id === 'StantonStar' ? 'Aaron Halo' : '', inner: round(g.innerRadius), outer: round(g.outerRadius) }));
  for (const [re, name] of [[/Glaciem$/, 'Glaciem Ring'], [/Keeger$/, 'Keeger Belt']]) {
    const d = list.filter((e) => re.test(e.r.id)).map((e) => Math.hypot(e.pos[0], e.pos[1])).sort((a, b) => a - b);
    if (d.length > 5) out.push({ name, inner: round(d[Math.floor(d.length * 0.05)]), outer: round(d[Math.floor(d.length * 0.95)]) });
  }
  return out;
}
const { Version: version = null } = JSON.parse(fs.readFileSync(path.join(GAME, 'build_manifest.id'), 'utf8')).Data ?? {};
const out = { build: version, unit: 'km', systems: [] };
for (const s of systems) {
  const placed = new Map();
  for (const e of s.list) (placed.get(e.r) ?? placed.set(e.r, []).get(e.r)).push(e);
  const kept = new Map();
  for (const [r, l] of placed) {
    r.label = (names.get(r.key.replace(/^@/, '').toLowerCase()) ?? '').replace(/<[^>]*>/g, '').trim();
    const cat = category(r, l.length);
    if (cat) kept.set(r, { r, cat, pos: l[0].pos });
  }
  const objects = [...kept.values()].map(({ r, cat, pos }) => {
    // parent affiché : premier ancêtre placé (planète, lune, station…)
    let p = records.get(r.parent);
    while (p && !kept.has(p)) p = records.get(p.parent);
    const o = { id: r.id, name: r.label, cat, parent: p?.id ?? null, pos: pos.map(round) };
    if (cat === 'star' || cat === 'planet' || cat === 'moon') o.r = round(r.size);
    if (cat !== 'star' && r.rings?.length) o.ring = [round(r.rings[0].innerRadius), round(r.rings[0].outerRadius)];
    if (r.hidden) o.hidden = true;
    return o;
  });
  out.systems.push({ code: s.code, name: s.name, belts: belts(s.list), objects });
  const count = {}; for (const o of objects) count[o.cat + (o.hidden ? ' (hidden)' : '')] = (count[o.cat + (o.hidden ? ' (hidden)' : '')] ?? 0) + 1;
  console.log(s.name, objects.length, JSON.stringify(count), JSON.stringify(out.systems.at(-1).belts));
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
// une ligne par lieu : les différences entre deux versions du jeu se lisent dans git
fs.writeFileSync(OUT, `{"build":${JSON.stringify(out.build)},"unit":"km","systems":[\n${out.systems.map((s) => `{"code":"${s.code}","name":"${s.name}","belts":${JSON.stringify(s.belts)},"objects":[\n${s.objects.map((o) => JSON.stringify(o)).join(',\n')}\n]}`).join(',\n')}\n]}\n`);
JSON.parse(fs.readFileSync(OUT, 'utf8'));
console.log(`${OUT}: ${Math.round(fs.statSync(OUT).size / 1024)} KB, build ${out.build}`);
console.log('peak memory MB:', Math.round(process.resourceUsage().maxRSS / 1024));
