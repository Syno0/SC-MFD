// Position du joueur sur la carte. Le jeu ne donne AUCUNE coordonnée : seulement le nom du lieu (`actor.state.location.hierarchy`) et,
// en saut, la destination et la distance restante (`quantum_travel`). Les coordonnées viennent de `data/starmap.json`
// (server/extract-starmap.js), dont les identifiants sont ceux de la télémétrie.
//   travel  en saut : point sur la droite départ → destination, à la distance restante de l'arrivée (exact à la ligne près)
//   place   lieu connu (station, ville, avant-poste…)      body  près d'un astre, endroit exact inconnu
//   last    dans l'espace, dernier lieu connu               system  système seul       none  rien
// On n'invente jamais un point : sans départ fiable, la position en saut reste vide.

const LAST = 'mfd.map.last', TRIPS = 'mfd.map.trips', MAX_TRIPS = 30;
const BODY = new Set(['star', 'planet', 'moon']);
export const isBody = (o) => BODY.has(o?.cat);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** starmap.json → { systems: [{code, name, belts, objects, star}], byId: Map(id → objet, avec `sys`) } */
export function indexMap(data) {
  const byId = new Map();
  for (const s of data.systems) {
    for (const o of s.objects) { o.sys = s.code; byId.set(o.id, o); }
    s.star = s.objects.find((o) => o.cat === 'star');
  }
  return { ...data, byId, system: (code) => data.systems.find((s) => s.code === code) };
}
let loading = null;
export const loadMap = () => (loading ??= fetch('data/starmap.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(indexMap)
  .catch((e) => { loading = null; throw e; }));

const systemOf = (id = '') => /^(stanton|pyro|nyx)/i.exec(id)?.[1].toLowerCase() ?? null;
const read = (store, key) => { try { return JSON.parse(store?.getItem(key) ?? 'null'); } catch { return null; } };

export function createLocator(map, store = globalThis.localStorage) {
  const subs = new Set();
  const P = { kind: 'none', system: null, obj: null, pos: null, names: [], altitude: null, trip: null, at: 0, since: null };
  let last = read(store, LAST), trips = read(store, TRIPS), session = null, key = null, seen = false; // seen : au moins une frame hors saut
  if (!Array.isArray(trips)) trips = [];
  if (last && !(Array.isArray(last.pos) && last.pos.every(Number.isFinite) && map.system(last.system))) last = null;
  const emit = () => { for (const fn of subs) fn(P); };
  const remember = (system, obj, pos, now) => {
    if (last && last.system === system && last.id === (obj?.id ?? null) && dist(last.pos, pos) < 1) return;
    last = { system, id: obj?.id ?? null, pos, at: now };
    store?.setItem(LAST, JSON.stringify(last));
  };

  /** Lieu le plus précis de la hiérarchie qui est sur la carte (une salle d'une station → la station). */
  function resolve(h) {
    for (let i = h.length - 1; i >= 0; i--) { const o = map.byId.get(h[i].id); if (o && o.cat !== 'star') return o; }
    return null;
  }
  const byName = (system, name) => (name ? map.system(system)?.objects.find((o) => o.name === name && o.cat !== 'star') ?? null : null);

  function startTrip(q, system, now) {
    const to = map.byId.get(q.destination?.id) ?? null, first = q.remaining_distance_m / 1000;
    const t = { system, to, toName: q.destination?.display_name || to?.name || null, from: null, fromPos: null, fromName: null, first, total: first, left: first, startAt: now, whole: seen };
    findStart(t, now);
    return t;
  }
  /** Départ du saut ; relancé quand Game.log en dit plus (la session arrive souvent après la première frame). */
  function findStart(t, now) {
    const { to, system, first } = t, nav = session?.nav;
    const recent = nav?.at && !nav.arrivedAt && now - Date.parse(nav.at) < 30 * 60e3; // arrivedAt : trajet précédent, déjà terminé
    // départ : lieu annoncé par le jeu (Game.log), sinon là où on était
    const start = recent ? byName(system, nav.start) : null;
    const options = [start && { obj: start, pos: start.pos }, last?.system === system && { obj: map.byId.get(last.id) ?? null, pos: last.pos }].filter(Boolean);
    // il doit être à la bonne distance de l'arrivée, sinon ce n'est pas de là qu'on est parti
    const fits = (o) => Math.abs(dist(o.pos, to.pos) - first) < Math.max(first * 0.1, 2000);
    // MFD ouvert en plein saut : une partie du trajet est déjà faite, seul le départ annoncé par le jeu fait foi
    const from = !to ? null : t.whole ? options.find(fits) ?? null : start && first <= dist(start.pos, to.pos) * 1.1 ? options[0] : null;
    t.from = from?.obj ?? null; t.fromPos = from?.pos ?? null;
    t.fromName = from?.obj?.name ?? (recent ? nav.start : null);
    t.total = from && !t.whole ? Math.max(first, dist(from.pos, to.pos)) : first;
  }
  function endTrip(t, now) {
    const arrived = t.left < Math.max(t.total * 0.03, 2000);
    if (arrived && t.to) remember(t.system, t.to, t.to.pos, now);
    else if (P.pos) remember(t.system, null, P.pos, now);
    trips.push({ system: t.system, from: t.fromName, to: t.toName, km: Math.round(t.total), s: Math.round((now - t.startAt) / 1000), at: t.startAt, arrived });
    trips = trips.slice(-MAX_TRIPS);
    store?.setItem(TRIPS, JSON.stringify(trips));
  }

  function feed(f, now = Date.now()) {
    const loc = f?.actor?.state?.location, h = loc?.hierarchy ?? [], q = f?.vehicle?.state?.quantum_travel;
    const travel = /TRAVELING$/.test(q?.state ?? '') && q.remaining_distance_m > 0;
    const system = systemOf(h[0]?.id) ?? map.byId.get(q?.destination?.id)?.sys ?? (h.length || !P.system ? null : P.system);
    if (system !== P.system) { if (P.system && system) P.since = now; P.system = system; key = null; }
    const alt = f?.vehicle?.state?.flight?.instruments?.altitude;
    P.altitude = typeof alt === 'number' && Math.abs(alt) < 1e9 ? alt : null; // 3,4e38 = pas de mesure
    if (travel) {
      const t = (P.trip ??= startTrip(q, system, now));
      const left = q.remaining_distance_m / 1000;
      if (P.kind === 'travel' && left === t.left) return;
      t.left = left;
      const D = t.fromPos ? dist(t.fromPos, t.to.pos) : 0, k = D ? Math.min(1, left / D) : 0;
      Object.assign(P, { kind: 'travel', obj: null, names: h, at: now, pos: D ? t.to.pos.map((v, i) => v + (t.fromPos[i] - v) * k) : null });
      key = null;
      return emit();
    }
    seen ||= h.length > 0;
    if (P.trip) { endTrip(P.trip, now); P.trip = null; key = null; }
    const k = h.map((x) => x.id).join('/') + (last?.at ?? '');
    if (k === key) return;
    const obj = resolve(h);
    if (obj) {
      Object.assign(P, { kind: isBody(obj) ? 'body' : 'place', obj, pos: obj.pos });
      remember(obj.sys, obj, obj.pos, now);
    } else if (last && last.system === system) Object.assign(P, { kind: 'last', obj: map.byId.get(last.id) ?? null, pos: last.pos });
    else Object.assign(P, { kind: system ? 'system' : 'none', obj: null, pos: null });
    P.names = h; P.at = now;
    key = h.map((x) => x.id).join('/') + (last?.at ?? '');
    emit();
  }
  return {
    P, feed,
    get trips() { return trips; },
    get last() { return last; },
    setSession(s) { session = s; if (P.trip && !P.trip.fromPos) findStart(P.trip, Date.now()); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    /** Repères de mission (Game.log) valables dans le système affiché : le log ne dit pas de quel système il s'agit → le système actuel. */
    markers() { return P.system ? (session?.markers ?? []).filter((m) => (!P.since || Date.parse(m.at) >= P.since - 60e3)
      && !/^(completed|withdrawn|failed)$/.test(session.objectives?.[m.missionId]?.[m.id] ?? '')) : []; },
  };
}
