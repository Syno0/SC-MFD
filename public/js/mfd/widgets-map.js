// Onglet Carte : carte 3D (`starmap`), position (`mappos`), derniers sauts (`trips`).
import { T, LOCALE } from '../i18n.js';
import { icon } from './icons.js';
import { setText, setLevel, esc } from './format.js';
import { ctx } from './ui.js';
import { loadMap, createLocator, dist, isBody } from './starmap-pos.js';
import { createMapView, bodyOf, planetOf, LINKS } from './starmap-view.js';
import { fmtDur } from './quantum.js';
import { potato } from './motion.js';

const CAT = { star: T('Star', 'Étoile'), planet: T('Planet', 'Planète'), moon: T('Moon', 'Lune'), station: 'Station', gate: T('Gateway', 'Portail'), city: T('Landing Zone', 'Zone d\'atterrissage'),
  outpost: T('Outpost', 'Avant-poste'), asteroid: T('Asteroids', 'Astéroïdes'), lagrange: T('Lagrange Point', 'Point de Lagrange'), comm: T('Comm Array', 'Relais de communication'),
  jump: T('Jump Point', 'Point de saut'), poi: T('Point of Interest', 'Point d\'intérêt'), mission: T('Contract objective', 'Objectif de contrat') };
/** Le jeu donne des km : 12 850 km, 4,3 M km */
const km = (v) => (v >= 1e6 ? `${(v / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: v >= 1e7 ? 1 : 2 })} ${T('M km', 'M km')}` : `${Math.round(v).toLocaleString(LOCALE)} km`);

// ---------------------------------------------------------------- position, suivie dès le démarrage et sur tous les onglets
let ready = null;
/** → { map, loc } ; un seul pour toute la page. */
export const mapData = () => (ready ??= loadMap().then((map) => {
  const loc = createLocator(map), sc = ctx.sc;
  if (sc) {
    sc.on('frame', (f) => loc.feed(f));
    sc.on('session', (s) => loc.setSession(s));
    loc.setSession(sc.session);
    if (sc.frame) loc.feed(sc.frame);
  }
  return { map, loc };
}).catch((e) => { ready = null; throw e; }));

const KIND = { travel: T('Quantum Travel', 'Saut quantique'), place: T('Here', 'Ici'), body: T('Nearby', 'À proximité'), last: T('Last known', 'Dernier connu'), system: T('System only', 'Système seul'), none: '—' };
const LV = { travel: 'warn', place: 'ok', body: 'info', last: 'off', system: 'off', none: 'off' };

/** Nom de la dernière position connue : le lieu, sinon « Près de … » (saut interrompu : point sans nom). */
function lastName(map, P) {
  if (P.obj) return P.obj.name;
  let best = null, d = 3e6; // km : proche à l'échelle d'un système
  if (P.pos) for (const o of map.system(P.system).objects) { const x = o.name && !o.hidden && o.cat !== 'asteroid' ? dist(o.pos, P.pos) : Infinity; if (x < d) { d = x; best = o; } }
  return best ? T(`Near ${best.name}`, `Près de ${best.name}`) : null;
}

const starmap = {
  title: T('Star Map', 'Carte stellaire'), icon: 'map', paths: ['actor.state.location'], size: [12, 10], min: [7, 6],
  create(el) {
    el.classList.add('no-stale');
    el.innerHTML = `<div class="tile smap-tile"><div class="smap-stage"></div>
      <div class="smap-top"><div class="smap-crumbs"></div><div class="smap-tools">
        <button type="button" data-show="outpost">${CAT.outpost}s</button><button type="button" data-show="asteroid">${CAT.asteroid}</button>
        <button type="button" data-follow>${icon('locate')}<span>${T('Follow me', 'Me suivre')}</span></button></div></div>
      <div class="smap-zoom"><button type="button" data-zoom=".7" aria-label="${T('Zoom in', 'Zoomer')}">${icon('plus')}</button><button type="button" data-zoom="1.43" aria-label="${T('Zoom out', 'Dézoomer')}">${icon('minus')}</button></div>
      <div class="smap-card" hidden><small></small><b></b><span></span><button type="button"></button></div>
      <div class="smap-msg">${T('Loading the map…', 'Chargement de la carte…')}</div></div>`;
    const $ = (s) => el.querySelector(s), card = $('.smap-card'), msg = $('.smap-msg');
    let view = null, data = null, off = null, offSession = null, dead = false, follow = localStorage.getItem('mfd.map.follow') !== '0', picked = null, enter = null, arrivals = 0;
    let shown = { outpost: true, asteroid: true };
    try { shown = { ...shown, ...JSON.parse(localStorage.getItem('mfd.map.shown') ?? '{}') }; } catch { /* défaut */ }

    /** Niveau qui montre le mieux la position actuelle. */
    const homeLevel = () => {
      const P = data.loc.P, { map } = data, t = P.trip;
      // saut entre deux lieux de la même planète (lunes comprises) : vue de cette planète
      const local = P.kind === 'travel' && t.from && t.to && planetOf(map, t.from) === planetOf(map, t.to) ? planetOf(map, t.to) : null;
      const body = P.kind === 'travel' ? local : P.obj ? bodyOf(map, P.obj) : null;
      return !P.system || P.tunnel ? { mode: 'galaxy' } : body ? { mode: 'body', code: P.system, id: body.id } : { mode: 'system', code: P.system };
    };
    const setFollow = (on) => {
      if (follow !== on) localStorage.setItem('mfd.map.follow', on ? '1' : '0');
      follow = on;
      view?.setTrack(on);
      $('[data-follow]').classList.toggle('active', on);
      if (on) { view?.refocus(); sync(); }
    };
    function sync() {
      if (!view) return;
      const { loc } = data, P = loc.P;
      // entrée en jeu : la carte revient sur le joueur, même si « Me suivre » était coupé
      if (loc.arrivals !== arrivals) { arrivals = loc.arrivals; view.select(null); picked = null; return setFollow(true); }
      if (follow || !view.level) view.setLevel(homeLevel());
      view.setMarkers(loc.markers().map((m) => ({ id: m.id, name: m.title ?? CAT.mission, cat: 'mission', pos: m.pos, system: P.system, sys: P.system })));
      const label = P.kind === 'last' ? [lastName(data.map, P), T('Last known position', 'Dernière position connue')].filter(Boolean).join('\n') : P.kind === 'body' ? T('You are near', 'Vous êtes près de') + ` ${P.obj.name}` : T('You', 'Vous');
      view.setPlayer(P.system ? { pos: P.pos, system: P.system, label: P.tunnel ? T('You', 'Vous') : label, kind: P.tunnel ? 'travel' : P.kind, tunnel: P.tunnel } : null, P.kind === 'travel' ? P.trip : null, follow && !picked);
      showCard();
    }
    function crumbs(l) {
      const { map } = data, list = [[T('Systems', 'Systèmes'), { mode: 'galaxy' }]];
      if (l.code) list.push([map.system(l.code).name, { mode: 'system', code: l.code }]);
      if (l.mode === 'body') {
        const b = map.byId.get(l.id), up = map.byId.get(b.parent);
        if (up && up.cat !== 'star') list.push([up.name, { mode: 'body', code: l.code, id: up.id }]);
        list.push([b.name, l]);
      }
      const box = $('.smap-crumbs');
      box.replaceChildren(...list.map(([name, to], i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = name; b.classList.toggle('active', i === list.length - 1);
        b.addEventListener('click', () => { setFollow(false); if (!view.setLevel(to)) view.center(); });
        return b;
      }));
    }
    function showCard() {
      card.hidden = !picked;
      if (!picked) return;
      const { map, loc } = data, P = loc.P, body = picked.parent ? bodyOf(map, map.byId.get(picked.parent)) : null;
      const near = picked.cat === 'mission' ? closest(picked) : null;
      setText(card.querySelector('small'), [CAT[picked.cat], near ? T(`near ${near.name}`, `près de ${near.name}`) : body?.name].filter(Boolean).join(' · '));
      setText(card.querySelector('b'), picked.name);
      const d = P.pos && P.system === picked.sys ? dist(P.pos, picked.pos) : null;
      setText(card.querySelector('span'), isBody(picked) && picked.cat !== 'star' && !(d > 0) ? T(`Radius ${km(picked.r)}`, `Rayon ${km(picked.r)}`)
        : d == null ? '' : d < 1 ? T('You are here', 'Vous êtes ici') : `${P.kind === 'last' ? T('From last known position', 'Depuis la dernière position') : 'Distance'} ${km(d)}`);
      const btn = card.querySelector('button'), gate = LINKS.find((l) => l.includes(picked.id));
      const to = enter ?? (gate ? { mode: 'system', code: gate[1] === picked.id ? gate[2] : gate[0] } : null);
      btn.hidden = !to;
      btn.textContent = gate && !enter ? T(`Go to ${map.system(to.code).name}`, `Voir ${map.system(to.code).name}`) : T('Explore', 'Explorer');
      btn.onclick = () => { setFollow(false); view.setLevel(to); };
    }
    const closest = (m) => {
      let best = null, d = 1e5; // au-delà de 100 000 km, ce n'est plus « près de »
      for (const o of data.map.system(m.sys).objects) { const x = o.name && !o.hidden ? dist(o.pos, m.pos) : Infinity; if (x < d) { d = x; best = o; } }
      return best;
    };

    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !view) return;
      if ('follow' in b.dataset) { picked = null; view.select(null); setFollow(!follow); }
      else if (b.dataset.zoom) view.zoom(Number(b.dataset.zoom));
      else if (b.dataset.show) { shown[b.dataset.show] = !shown[b.dataset.show]; localStorage.setItem('mfd.map.shown', JSON.stringify(shown)); chips(); view.setShown({ ...shown }); }
    });
    const chips = () => { for (const b of el.querySelectorAll('[data-show]')) b.classList.toggle('active', shown[b.dataset.show]); };
    chips();
    $('[data-follow]').classList.toggle('active', follow);

    const open = () => mapData().then((d) => {
      if (dead) return;
      data = d; msg.hidden = true;
      view = createMapView($('.smap-stage'), d.map, {
        onLevel: crumbs,
        onSelect: (o, to) => { if (o && follow && view?.level && o.id !== d.loc.P.obj?.id) setFollow(false); picked = o; enter = to; showCard(); },
        onError: () => { msg.hidden = false; msg.textContent = T('3D view unavailable on this device', 'Vue 3D indisponible sur cet appareil'); },
      });
      view.setShown({ ...shown });
      // en saut, le jeu envoie 20 positions par seconde pour un point qui avance de quelques pixels : 5 par seconde suffisent (1 en potato)
      let drawn = 0, shownTrip = null;
      off = d.loc.subscribe((P) => {
        const n = Date.now();
        if (P.kind === 'travel' && P.trip === shownTrip && d.loc.arrivals === arrivals && n - drawn < (potato() ? 1000 : 200)) return;
        drawn = n; shownTrip = P.trip;
        sync();
      });
      offSession = ctx.sc?.on('session', sync);
      sync();
    }).catch((e) => { console.error('[map]', e); msg.textContent = T('Map unavailable', 'Carte indisponible'); });
    open();
    return { update() {}, destroy() { dead = true; off?.(); offSession?.(); view?.destroy(); } };
  },
};

/** Tuile de texte mise à jour par la position. */
const fromMap = ({ title, ic, size, min, html, render }) => ({
  title, icon: ic, paths: ['actor.state.location'], size, min,
  create(el) {
    el.classList.add('no-stale');
    el.innerHTML = html;
    let off = null, last = 0, dead = false;
    mapData().then(({ map, loc }) => {
      if (dead) return;
      const run = () => render(el, loc, map);
      // en saut la position change 20 fois par seconde : 4 affichages par seconde suffisent
      off = loc.subscribe((P) => { const n = Date.now(); if (P.kind !== 'travel' || n - last > 250) { last = n; run(); } });
      run();
    }).catch(() => {});
    return { update() {}, destroy() { dead = true; off?.(); } };
  },
});

const mappos = fromMap({
  title: 'Position', ic: 'locate', size: [6, 4], min: [4, 3],
  html: `<div class="tile info-tile"><div class="tile-label">Position <span class="chip" data-k>—</span></div>
    <div class="info-main" data-t>—</div><div class="info-sub" data-o></div><div class="info-foot" data-f></div></div>`,
  render(el, loc, map) {
    const P = loc.P, $ = (k) => el.querySelector(`[data-${k}]`), t = P.trip;
    setText($('k'), KIND[P.kind]); setLevel($('k'), LV[P.kind]); setLevel(el, P.kind === 'none' ? 'off' : 'info');
    const system = P.system ? map.system(P.system).name : null;
    if (P.kind === 'travel') {
      setText($('t'), `${t.fromName ?? '?'} → ${t.toName ?? '?'}`);
      setText($('o'), T(`${km(t.left)} of ${km(t.total)} left`, `${km(t.left)} restants sur ${km(t.total)}`));
      setText($('f'), P.pos ? T(`${system} system`, `Système ${system}`) + (t.approx ? T(' · approximate departure', ' · départ approximatif') : '') : T('Departure unknown: position not shown', 'Départ inconnu : position non affichée'));
      return;
    }
    const names = P.names.map((n) => n.display_name).filter(Boolean);
    setText($('t'), (P.kind === 'last' ? lastName(map, P) : P.obj?.name) ?? names.at(-1) ?? T('Unknown', 'Inconnue'));
    setText($('o'), P.kind === 'last' ? T('The game gives no exact position in open space', 'Le jeu ne donne pas de position exacte dans l\'espace')
      : names.length > 1 ? names.slice(0, -1).join(' › ') : system ? T(`${system} system`, `Système ${system}`) : '');
    const jur = ctx.sc?.frame?.actor?.state?.location?.jurisdiction?.display_name;
    setText($('f'), [P.altitude != null ? `Altitude ${P.altitude >= 1e4 ? km(P.altitude / 1e3) : `${Math.round(P.altitude).toLocaleString(LOCALE)} m`}` : null, jur].filter(Boolean).join(' · '));
  },
});

const trips = fromMap({
  title: T('Quantum Jumps', 'Sauts quantiques'), ic: 'quantum', size: [6, 4], min: [4, 3],
  html: `<div class="tile info-tile"><div class="tile-label">${T('Quantum Jumps', 'Sauts quantiques')} <span class="chip" data-n></span></div><div class="trip-list" data-l></div></div>`,
  render(el, loc) {
    const list = loc.trips.slice(-12).reverse();
    setText(el.querySelector('[data-n]'), list.length ? km(loc.trips.reduce((a, t) => a + t.km, 0)) : '—');
    const html = list.map((t) => `<div${t.arrived ? '' : ' class="cut"'}><b>${esc(t.from ?? '?')} → ${esc(t.to ?? '?')}</b><small>${km(t.km)} · ${fmtDur(t.s)}${t.arrived ? '' : ` · ${T('interrupted', 'interrompu')}`}</small></div>`).join('')
      || `<p>${T('Your jumps will be listed here.', 'Vos sauts s\'afficheront ici.')}</p>`;
    const box = el.querySelector('[data-l]');
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  },
});

export const MAP_WIDGETS = { starmap, mappos, trips };
