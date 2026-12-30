// Saut quantique : effet « hyperespace » sur les bords de l'écran + bandeau avec le temps restant estimé.
//
// 5.0 : vehicle.state.quantum_travel donne l'état (ALIGNING / TRAVELING / COOLDOWN…), la destination, l'ETA et la distance
// restante → utilisé en priorité. Sans ce bloc (4.10), ni la télémétrie ni Game.log ne disent qu'un saut est en cours. On en déduit :
//   - début : vitesse du vaisseau > 20 km/s (impossible hors quantique : SCM/NAV restent sous ~1,5 km/s) ;
//   - fin   : vitesse retombée sous 5 km/s, confirmée par « Quantum Drive Arrived » dans Game.log (nav.arrivedAt) ;
//   - durée : apprise à chaque saut confirmé (localStorage `mfd.qt.history`) par vaisseau, départ, destination et carburant
//     estimé (Game.log « fuel estimate ») → même trajet : médiane des durées ; sinon même vaisseau : durée ≈ T0 + k × carburant.
// Réglage de l'effet visuel : `localStorage mfd.qtfx` ('0' = désactivé), menu Système. Le bandeau reste affiché.

import { T, LOCALE, PCT } from '../i18n.js';
import { addJob, wake, onPotato, potato, smooth } from './motion.js';
import { setText, esc } from './format.js';
import { createTunnel } from './jump-tunnel.js';
import { createJumpWatch, jumpMix, JUMP_COLOR, JUMP_S } from './jump-watch.js';

const ENTER = 20000, LEAVE = 5000;   // m/s
const C = 299792458;
const T0 = 8;                        // s : accélération / décélération, indépendantes de la distance
const HIST = 'mfd.qt.history', FX = 'mfd.qtfx';

const subs = new Set();
/** État partagé (lu par le widget Navigation). */
export const QT = {
  active: false, startAt: 0, eta: null, etaSource: null, label: null, speed: 0, distance: 0,
  remaining: null,      // m restants (5.0)
  aligning: null,       // {spool, calib} pendant l'alignement (5.0)
  tunnel: null,         // passage d'un jump point : {from, to (codes de système), p (avancement estimé 0–1)}
  view: null,           // ce qu'affichent le bandeau et la tuile (alignement, saut, 6 s après l'arrivée), voir qtPanel()
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
};
const emit = () => { for (const fn of subs) fn(QT); };

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** Bandeau déplaçable (n'importe où dessus) et redimensionnable (les 4 coins, le coin opposé reste fixe).
 *  Position en fraction de la place libre (0 = bord gauche / haut, 1 = droite / bas), taille en rem (elle suit donc la taille de la fenêtre) :
 *  toujours entier à l'écran. La présentation s'adapte à la forme en CSS (@container qt). */
const POS = 'mfd.qtpos', MIN = [14, 5];
function movable(el) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), num = Number.isFinite;
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  let pos = {}, from = null;
  const show = () => {
    if (num(pos.x)) { el.classList.add('placed'); el.style.setProperty('--bx', pos.x); el.style.setProperty('--by', pos.y); }
    if (num(pos.w)) { el.style.setProperty('--bw', `${pos.w}rem`); el.style.setProperty('--bh', `${pos.h}rem`); }
  };
  try {
    const p = JSON.parse(localStorage.getItem(POS)) ?? {};
    if (num(p.x) && num(p.y)) Object.assign(pos, { x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) });
    if (num(p.w) && num(p.h)) Object.assign(pos, { w: Math.max(MIN[0], p.w), h: Math.max(MIN[1], p.h) });
    show();
  } catch { /* illisible : position et taille d'origine */ }
  /** Rectangle voulu, en pixels → position et taille enregistrables. */
  const set = (l, t, w, h) => {
    const free = [innerWidth - w, innerHeight - h];
    pos.x = free[0] > 1 ? clamp(l / free[0], 0, 1) : 0;
    pos.y = free[1] > 1 ? clamp(t / free[1], 0, 1) : 0;
    show();
  };
  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button) return;
    const { left, top, right, bottom } = el.getBoundingClientRect();
    from = { x: e.clientX, y: e.clientY, left, top, right, bottom, corner: e.target.closest('[data-corner]')?.dataset.corner ?? null, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y, c = from.corner;
    if (!from.moved && Math.hypot(dx, dy) < 8) return; // simple appui : ne bouge pas
    from.moved = true;
    el.classList.add('drag');
    if (!c) return set(from.left + dx, from.top + dy, from.right - from.left, from.bottom - from.top);
    const u = rem(), west = c.includes('w'), north = c.includes('n');
    const w = clamp(from.right - from.left + (west ? -dx : dx), MIN[0] * u, west ? from.right : innerWidth - from.left);
    const h = clamp(from.bottom - from.top + (north ? -dy : dy), MIN[1] * u, north ? from.bottom : innerHeight - from.top);
    pos.w = w / u; pos.h = h / u;
    set(west ? from.right - w : from.left, north ? from.bottom - h : from.top, w, h);
  });
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => {
    if (from?.moved) localStorage.setItem(POS, JSON.stringify(pos));
    from = null;
    el.classList.remove('drag');
  });
}
const loadHist = () => { try { return JSON.parse(localStorage.getItem(HIST) ?? '[]'); } catch { return []; } };

/** Durée estimée (s) du saut : {eta, source} ou null. */
function estimate({ ship, start, dest, fuel }) {
  const h = loadHist();
  const same = h.filter((r) => r.dest === dest && r.start === start && (!ship || r.ship === ship));
  if (same.length) return { eta: median(same.map((r) => r.dur)), source: T(`${same.length} identical jump${same.length > 1 ? 's' : ''}`, `${same.length} saut${same.length > 1 ? 's' : ''} identique${same.length > 1 ? 's' : ''}`) };
  if (fuel > 0) {
    const mine = h.filter((r) => r.ship === ship && r.fuel > 0 && r.dur > T0);
    if (mine.length) {
      const k = median(mine.map((r) => (r.dur - T0) / r.fuel));
      return { eta: T0 + k * fuel, source: T(`based on ${mine.length} jump${mine.length > 1 ? 's' : ''} with this ship`, `d'après ${mine.length} saut${mine.length > 1 ? 's' : ''} de ce vaisseau`) };
    }
  }
  const route = h.filter((r) => r.dest === dest && r.start === start);
  if (route.length) return { eta: median(route.map((r) => r.dur)), source: T('same route, other ship', 'même trajet, autre vaisseau') };
  return null;
}

export const fmtDur = (s) => {
  s = Math.max(0, Math.round(s));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
/** Destination lisible : Game.log donne parfois un identifiant numérique (marqueur de mission sans nom). */
export function placeName(label, frame, session = null) {
  if (!label || !/^\d+$/.test(String(label))) return label ?? null;
  const obj = frame?.actor?.state?.tracked_contract?.details?.current_objective?.text || session?.contract?.objective;
  return obj ? T(`Objective: ${obj}`, `Objectif : ${obj}`) : T('Unnamed marker', 'Marqueur sans nom');
}

export const fmtDist = (m) => (m >= 1e9 ? `${(m / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} Gm`
  : m >= 1e6 ? `${(m / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 0 })} Mm` : `${Math.round(m / 1e3)} km`);

/** Présentation commune au bandeau et à la tuile « Navigation quantique » : panel(vue) l'affiche.
 *  vue = { phase: align | travel | done | idle, state, dest, title, value, p (avancement 0–1), stats: [[libellé, valeur]] } */
export const QT_BODY = `<div class="qt-body">
      <div class="qt-state"><i></i><span data-state></span></div>
      <b class="qt-dest" data-dest></b>
      <div class="qt-eta"><small data-etal></small><b data-eta>—</b></div>
      <div class="qt-track"><i></i></div>
      <div class="qt-stats" data-stats></div>
    </div>`;
export function qtPanel(root) {
  const [state, dest, title, value, stats] = ['state', 'dest', 'etal', 'eta', 'stats'].map((k) => root.querySelector(`[data-${k}]`)), bar = root.querySelector('.qt-track i');
  let was = '';
  return (v) => {
    root.classList.toggle('align', v.phase === 'align');
    root.classList.toggle('done', v.phase === 'done');
    if (v.color) root.style.setProperty('--q', v.color); else root.style.removeProperty('--q'); // jump point : couleur du système
    root.classList.toggle('idle', v.phase === 'idle');
    setText(state, v.state); setText(dest, v.dest); setText(title, v.title); setText(value, v.value);
    smooth(bar, 'width', v.p * 100, '%', 1);
    const html = v.stats.map(([k, x]) => `<div><small>${esc(k)}</small><b>${esc(x)}</b></div>`).join('');
    if (html !== was) { was = html; stats.innerHTML = html; }
  };
}

/** link() → {from, to} (codes de système) du jump point le plus proche, ou null (carte). */
export function createQuantumFx(sc, { link = () => null } = {}) {
  // ---- éléments : bords (traînées d'étoiles sur canvas + halo) et bandeau
  const fx = document.createElement('div');
  fx.className = 'qt-fx';
  fx.setAttribute('aria-hidden', 'true');
  fx.innerHTML = '<canvas class="qt-tunnel"></canvas><canvas class="qt-stars"></canvas><div class="qt-glow"></div>';
  const banner = document.createElement('div');
  banner.className = 'qt-banner';
  banner.innerHTML = `${QT_BODY}${['nw', 'ne', 'sw', 'se'].map((c) => `<span class="qt-corner" data-corner="${c}"></span>`).join('')}`;
  document.body.append(fx, banner);
  movable(banner);
  const paint = qtPanel(banner);
  const canvas = fx.querySelector('.qt-stars'), g = canvas.getContext('2d');
  let enabled = localStorage.getItem(FX) !== '0';

  // ---- traînées d'étoiles : partent du centre, accélèrent vers les bords (le centre est masqué en CSS)
  let stars = [], raf = false, tunnelOn = false, w = 0, h = 0; // raf : traînées en cours
  const spawn = (s = {}) => Object.assign(s, { a: Math.random() * Math.PI * 2, r: 0.15 + Math.random() * 0.4, v: 0.25 + Math.random() * 0.6, hue: 195 + Math.random() * 70 });
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    w = canvas.width = Math.round(innerWidth * dpr); h = canvas.height = Math.round(innerHeight * dpr);
  }
  function draw(t, dt) {
    if (!raf || document.hidden) return raf;
    const cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy);
    g.clearRect(0, 0, w, h);
    g.lineCap = 'round';
    let color = null;
    if (tunnelOn) {
      const now = Date.now(), k = jumpK(now), pair = jumpColors();
      drawTunnel((now - (watch.state?.startAt ?? now)) / 1000, k, pair);
      color = k < 0.5 ? pair[0] : pair[1];
    }
    for (const s of stars) {
      const r0 = s.r;
      s.v *= 1 + dt * 1.6; s.r += s.v * dt * (0.4 + s.r);
      if (s.r > 1.15) { spawn(s); continue; }
      const x0 = cx + Math.cos(s.a) * r0 * R * 0.95, y0 = cy + Math.sin(s.a) * r0 * R * 0.95;
      const x1 = cx + Math.cos(s.a) * s.r * R, y1 = cy + Math.sin(s.a) * s.r * R;
      g.globalAlpha = Math.min(1, s.r * 1.2);
      g.strokeStyle = color ? (s.hue > 212 ? color : '#fff') : `hsl(${s.hue}, 100%, ${70 + s.r * 20}%)`;
      g.lineWidth = (0.8 + s.r * 2.6) * (w / 1600);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    g.globalAlpha = 1;
    return true;
  }
  const drawTunnel = createTunnel(fx.querySelector('.qt-tunnel'));
  const jumpColors = () => { const t = QT.tunnel ?? jumped, a = JUMP_COLOR[t?.from] ?? JUMP_COLOR[t?.to] ?? JUMP_COLOR.stanton; return [a, JUMP_COLOR[t?.to] ?? a]; };
  const jumpK = (now) => (QT.tunnel ? jumpMix((now - watch.state.startAt) / 1000, QT.tunnel.to ? QT.tunnel.known : null) : 1);
  addJob(draw);
  function startFx(tunnel = false) {
    if (!enabled || raf || potato()) return;
    tunnelOn = tunnel;
    fx.classList.toggle('tunnel', tunnel);
    resize();
    stars = Array.from({ length: 140 }, () => { const s = spawn(); s.r = Math.random(); return s; });
    fx.classList.remove('arrive'); fx.classList.add('on');
    raf = true;
    wake();
  }
  function stopFx(arrived) {
    raf = false;
    fx.classList.remove('on');
    if (arrived && enabled && !potato()) { fx.classList.remove('arrive'); void fx.offsetWidth; fx.classList.add('arrive'); } // éclair d'arrivée
    setTimeout(() => { if (!raf) g.clearRect(0, 0, w, h); }, 900);
  }
  addEventListener('resize', () => { if (raf) resize(); });

  // ---- détection
  let above = 0, below = 0, lastT = 0, trip = null, endAt = 0, lastArrived = null, remPrev = null;
  let session = null, lastFrame = null;
  const tripInfo = () => {
    const n = session?.nav;
    return {
      ship: lastFrame?.vehicle?.state?.class_name || session?.ship?.cls || null, start: n?.start ?? null, dest: n?.destination ?? null,
      label: placeName(n?.label, lastFrame, session), fuel: n?.fuel ?? null,
    };
  };

  function begin(now) {
    trip = { ...tripInfo(), startAt: now };
    remPrev = null;
    const e = trip.dest ? estimate(trip) : null;
    Object.assign(QT, { active: true, startAt: now, eta: e?.eta ?? null, etaSource: e?.source ?? null, label: trip.label ?? QT.label, distance: 0, remaining: null });
    startFx();
    render(now);
    emit();
  }
  function finish(now) {
    endAt = now;
    QT.active = false;
    stopFx(true);
    render(now);
    emit();
    setTimeout(() => { if (!QT.active) { render(Date.now()); emit(); } }, 6050);
  }
  /** Saut confirmé par Game.log : on mémorise sa durée. */
  function record(t) {
    if (!t?.dest || !t.endAt) return;
    const dur = (t.endAt - t.startAt) / 1000;
    if (dur < 3 || dur > 3 * 3600) return;
    const h = [...loadHist(), { ship: t.ship, start: t.start, dest: t.dest, fuel: t.fuel, dur: Math.round(dur * 10) / 10, at: new Date(t.startAt).toISOString() }];
    localStorage.setItem(HIST, JSON.stringify(h.slice(-200)));
  }

  // ---- jump point : tunnel aux couleurs des systèmes, même bandeau et même tuile que le quantum
  const watch = createJumpWatch();
  let jumped = null; // passage terminé, affiché 6 s
  const sysName = (code) => (code ? code[0].toUpperCase() + code.slice(1) : '?');
  function feedJump(f, now) {
    const was = watch.state, what = watch.feed(f, now);
    if (!what) return;
    if (what === 'start') {
      const l = link(), s = watch.state;
      QT.tunnel = { from: s.from, to: l?.from === s.from ? l.to : null, known: 0, p: 0 };
      jumped = null;
      startFx(true);
    } else if (what === 'system') {
      if (QT.tunnel.to !== was.to) QT.tunnel.known = (now - was.startAt) / 1000;
      QT.tunnel.to = was.to;
    }
    else {
      const t = QT.tunnel, s = (now - was.startAt) / 1000, done = what === 'end' && !!was.to;
      if (done) {
        jumped = { ...t, s, until: now + 6000 };
        setTimeout(() => { if (!QT.active && !QT.tunnel) { render(Date.now()); emit(); } }, 6050);
      }
      QT.tunnel = null;
      stopFx(done);
    }
    render(now); emit();
  }
  function tunnelView(now) {
    const t = QT.tunnel ?? jumped, dest = `${sysName(t.from)} → ${sysName(t.to)}`;
    if (!QT.tunnel) return { phase: 'done', state: T('Jump complete', 'Passage terminé'), dest, title: T('Travel time', 'Durée du trajet'), value: fmtDur(t.s), p: 1, stats: [], color: JUMP_COLOR[t.to] };
    const s = watch.state, el = (now - s.startAt) / 1000, pc = (v) => `${Math.round(v * 100)}${PCT}`;
    t.p = Math.min(0.99, el / JUMP_S);
    const [a, b] = jumpColors(), left = JUMP_S - el;
    return { phase: 'tunnel', state: T('Jump Point', 'Jump point'), dest, p: t.p, color: `color-mix(in oklab, ${b} ${Math.round(jumpK(now) * 100)}%, ${a})`,
      title: left > 0 ? T('Exit in', 'Sortie dans') : T('Exiting now', 'Sortie imminente'), value: fmtDur(Math.max(0, left)),
      stats: s.left == null ? [] : [[T('Quantum fuel', 'Carb. quantique'), pc(s.left)], ...(s.fuel > s.left ? [[T('Used', 'Consommé'), pc(s.fuel - s.left)]] : [])] };
  }

  function feed(f) {
    lastFrame = f;
    const now = Date.now();
    feedJump(f, now);
    const v = f?.vehicle?.state?.flight?.instruments?.speed;
    const q = f?.vehicle?.state?.quantum_travel;
    if (q && q.state) return feedQt(q, v, now);
    if (typeof v !== 'number') { if (QT.active && now - lastT > 5000) finish(now); return; }
    const dt = lastT ? Math.min(1, (now - lastT) / 1000) : 0;
    lastT = now;
    QT.speed = v;
    if (!QT.active) {
      above = v > ENTER ? above + 1 : 0;
      if (above >= 3) begin(now);
      return;
    }
    QT.distance += v * dt;
    below = v < LEAVE ? below + dt : 0;
    if (below >= 1) { trip.endAt = now - 1000; finish(now); }
  }

  /** 5.0 : état fourni par le jeu. */
  function feedQt(q, v, now) {
    const st = String(q.state).replace(/^QUANTUM_TRAVEL_STATE_/, '');
    const dt = lastT ? Math.min(1, (now - lastT) / 1000) : 0;
    lastT = now;
    if (typeof v === 'number' && (v > 0 || st !== 'TRAVELING')) QT.speed = v;
    if (st === 'TRAVELING') {
      if (!QT.active) { QT.aligning = null; begin(now); }
      QT.distance += (QT.speed || 0) * dt;
      const el = (now - QT.startAt) / 1000;
      if (typeof q.eta_seconds === 'number') { QT.eta = el + q.eta_seconds; QT.etaSource = T('game data', 'donnée du jeu'); }
      const rem = typeof q.remaining_distance_m === 'number' ? q.remaining_distance_m : null;
      // PTU 5.0 : flight.instruments.speed vaut 0 pendant le saut → vitesse tirée de la baisse de la distance restante (lissée)
      if (!(v > 0) && rem != null && remPrev && rem < remPrev.d && now > remPrev.t) {
        const vs = (remPrev.d - rem) / ((now - remPrev.t) / 1000);
        QT.speed = QT.speed > 0 ? QT.speed * 0.8 + vs * 0.2 : vs;
      }
      if (rem != null && (!remPrev || rem !== remPrev.d)) remPrev = { d: rem, t: now };
      QT.remaining = rem;
      if (q.destination?.display_name) QT.label = q.destination.display_name;
      return;
    }
    if (QT.active) { trip.endAt = now; finish(now); }
    const al = st === 'ALIGNING' ? { spool: q.spool_ratio ?? 0, calib: q.calibration_ratio ?? 0 } : null;
    if (!!al !== !!QT.aligning || (al && (al.calib !== QT.aligning.calib || al.spool !== QT.aligning.spool))) {
      QT.aligning = al;
      if (al && q.destination?.display_name) QT.label = q.destination.display_name;
      render(now);
      emit();
    }
  }

  function onSession(s) {
    session = s;
    const arr = s?.nav?.arrivedAt ?? null;
    if (arr && arr !== lastArrived) {
      const t = Date.parse(arr);
      // arrivée annoncée pendant le saut ou juste après la chute de vitesse : saut confirmé
      if (trip && t >= trip.startAt - 2000 && (QT.active || t - endAt < 15000)) {
        if (!trip.endAt) trip.endAt = Math.min(Date.now(), t);
        record(trip);
        if (QT.active) finish(Date.now());
        trip = null;
      }
    }
    lastArrived = arr;
    if (QT.active && !QT.label && s?.nav?.label) { QT.label = placeName(s.nav.label, lastFrame, s); render(Date.now()); }
  }

  function render(now) {
    if (QT.tunnel || (jumped && now < jumped.until && !QT.active && !QT.aligning)) {
      banner.classList.add('on');
      QT.view = tunnelView(now);
      return paint(QT.view);
    }
    const on = QT.active || !!QT.aligning || !!(endAt && now - endAt < 6000);
    banner.classList.toggle('on', on);
    if (!on) { QT.view = null; return; }
    const aligning = QT.aligning && !QT.active, el = (now - QT.startAt) / 1000, fromGame = QT.etaSource === T('game data', 'donnée du jeu');
    const pc = (v) => `${Math.round(v * 100)}${PCT}`;
    let title, value, p; // chiffre principal et avancement 0–1
    const stats = []; // [libellé, valeur]
    if (aligning) {
      title = 'Calibration'; value = pc(QT.aligning.calib); p = QT.aligning.calib;
      stats.push(['Spool', pc(QT.aligning.spool)]);
    } else if (!QT.active) {
      title = T('Travel time', 'Durée du trajet'); value = fmtDur((endAt - QT.startAt) / 1000); p = 1;
    } else if (QT.eta) {
      const left = QT.eta - el;
      title = left > 0 ? (fromGame ? T('Arrival in', 'Arrivée dans') : T('Arrival in ≈', 'Arrivée dans ≈')) : T('Arriving now', 'Arrivée imminente');
      value = fmtDur(Math.max(0, left)); p = Math.min(1, el / QT.eta);
    } else { title = T('Traveling for', 'En saut depuis'); value = fmtDur(el); p = 0; }
    if (QT.active) {
      if (QT.speed >= 0.01 * C) stats.push([T('Speed', 'Vitesse'), `${(QT.speed / C).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} c`]);
      if (QT.remaining != null) stats.push([T('Remaining', 'Restant'), fmtDist(QT.remaining)]);
      else if (QT.distance > 1e6) stats.push([T('Traveled', 'Parcouru'), fmtDist(QT.distance)]);
      if (!QT.eta) stats.push([T('Duration', 'Durée'), T('learned from this jump', 'apprise à la fin du saut')]);
      else if (fromGame) stats.push([T('Progress', 'Trajet'), pc(p)]);
      else stats.push([T('Estimate', 'Estimation'), QT.etaSource]);
    }
    QT.view = {
      phase: aligning ? 'align' : QT.active ? 'travel' : 'done', dest: QT.label ?? T('Unknown destination', 'Destination inconnue'), title, value, p, stats,
      state: aligning ? T('Preparing Quantum Travel', 'Préparation du saut') : QT.active ? T('Quantum Travel', 'Saut quantique') : T('Quantum arrival', 'Arrivée quantique'),
    };
    paint(QT.view);
  }
  setInterval(() => { if (QT.active || QT.tunnel) { render(Date.now()); emit(); } }, 500);

  onPotato((on) => { if (on) stopFx(false); else if (QT.active || QT.tunnel) startFx(!!QT.tunnel); });

  sc.on('frame', feed);
  sc.on('session', onSession);
  if (sc.session) onSession(sc.session);
  return {
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on;
      localStorage.setItem(FX, on ? '1' : '0');
      if (!on) stopFx(false);
      else if (QT.active || QT.tunnel) startFx(!!QT.tunnel);
    },
  };
}
