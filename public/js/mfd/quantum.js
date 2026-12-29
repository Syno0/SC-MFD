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
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
};
const emit = () => { for (const fn of subs) fn(QT); };

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** Bandeau déplaçable au doigt. Position gardée en fraction de la place libre (0 = bord gauche / haut, 1 = droite / bas) : toujours entier à
 *  l'écran, quelle que soit la taille de la fenêtre ou du bandeau. */
const POS = 'mfd.qtpos';
function movable(el) {
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const place = ({ x, y }) => { el.classList.add('placed'); el.style.setProperty('--bx', x); el.style.setProperty('--by', y); };
  let pos = null, from = null;
  try { const p = JSON.parse(localStorage.getItem(POS)); if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) place(pos = { x: clamp01(p.x), y: clamp01(p.y) }); } catch { /* illisible : position d'origine */ }
  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button) return;
    const r = el.getBoundingClientRect();
    from = { dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!from || (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8)) return; // simple appui : ne bouge pas
    from.moved = true;
    el.classList.add('drag');
    place(pos = { x: clamp01((e.clientX - from.dx) / Math.max(1, innerWidth - el.offsetWidth)), y: clamp01((e.clientY - from.dy) / Math.max(1, innerHeight - el.offsetHeight)) });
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

export function createQuantumFx(sc) {
  // ---- éléments : bords (traînées d'étoiles sur canvas + halo) et bandeau
  const fx = document.createElement('div');
  fx.className = 'qt-fx';
  fx.setAttribute('aria-hidden', 'true');
  fx.innerHTML = '<canvas></canvas><div class="qt-glow"></div>';
  const banner = document.createElement('div');
  banner.className = 'qt-banner';
  banner.innerHTML = `<div class="qt-title">${T('Quantum Travel', 'Saut quantique')}<b data-dest></b></div>
    <div class="qt-eta"><small data-etal>${T('Arrival in', 'Arrivée dans')}</small><b data-eta>—</b></div>
    <div class="qt-bar"><i></i></div><div class="qt-meta" data-meta></div>`;
  document.body.append(fx, banner);
  movable(banner);
  const $ = (s) => banner.querySelector(s);
  const canvas = fx.querySelector('canvas'), g = canvas.getContext('2d');
  let enabled = localStorage.getItem(FX) !== '0';

  // ---- traînées d'étoiles : partent du centre, accélèrent vers les bords (le centre est masqué en CSS)
  let stars = [], raf = false, w = 0, h = 0; // raf : traînées en cours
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
    for (const s of stars) {
      const r0 = s.r;
      s.v *= 1 + dt * 1.6; s.r += s.v * dt * (0.4 + s.r);
      if (s.r > 1.15) { spawn(s); continue; }
      const x0 = cx + Math.cos(s.a) * r0 * R * 0.95, y0 = cy + Math.sin(s.a) * r0 * R * 0.95;
      const x1 = cx + Math.cos(s.a) * s.r * R, y1 = cy + Math.sin(s.a) * s.r * R;
      g.strokeStyle = `hsla(${s.hue}, 100%, ${70 + s.r * 20}%, ${Math.min(1, s.r * 1.2)})`;
      g.lineWidth = (0.8 + s.r * 2.6) * (w / 1600);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    return true;
  }
  addJob(draw);
  function startFx() {
    if (!enabled || raf || potato()) return;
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
    setTimeout(() => { if (!QT.active) banner.classList.remove('on', 'done'); }, 6000);
  }
  /** Saut confirmé par Game.log : on mémorise sa durée. */
  function record(t) {
    if (!t?.dest || !t.endAt) return;
    const dur = (t.endAt - t.startAt) / 1000;
    if (dur < 3 || dur > 3 * 3600) return;
    const h = [...loadHist(), { ship: t.ship, start: t.start, dest: t.dest, fuel: t.fuel, dur: Math.round(dur * 10) / 10, at: new Date(t.startAt).toISOString() }];
    localStorage.setItem(HIST, JSON.stringify(h.slice(-200)));
  }

  function feed(f) {
    lastFrame = f;
    const now = Date.now();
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
    banner.classList.toggle('on', QT.active || !!QT.aligning || (endAt && now - endAt < 6000));
    banner.classList.toggle('done', !QT.active && !QT.aligning && !!endAt);
    banner.classList.toggle('align', !!QT.aligning && !QT.active);
    $('.qt-title').firstChild.textContent = QT.aligning && !QT.active ? T('Preparing Quantum Travel', 'Préparation du saut') : T('Quantum Travel', 'Saut quantique');
    $('[data-dest]').textContent = QT.label ? `→ ${QT.label}` : '';
    const el = (now - QT.startAt) / 1000;
    const bar = $('.qt-bar i');
    if (QT.aligning && !QT.active) {
      $('[data-etal]').textContent = 'Calibration';
      $('[data-eta]').textContent = `${Math.round(QT.aligning.calib * 100)}${PCT}`;
      smooth(bar, 'width', QT.aligning.calib * 100, '%', 1);
      $('[data-meta]').textContent = `Spool ${Math.round(QT.aligning.spool * 100)}${PCT}`;
      return;
    }
    if (!QT.active) {
      $('[data-etal]').textContent = T('Arrived', 'Arrivé');
      $('[data-eta]').textContent = fmtDur((endAt - QT.startAt) / 1000);
      smooth(bar, 'width', 100, '%', 1);
    } else if (QT.eta) {
      const left = QT.eta - el;
      $('[data-etal]').textContent = left > 0 ? (QT.etaSource === T('game data', 'donnée du jeu') ? T('Arrival in', 'Arrivée dans') : T('Arrival in ≈', 'Arrivée dans ≈')) : T('Arriving now', 'Arrivée imminente');
      $('[data-eta]').textContent = fmtDur(Math.max(0, left));
      smooth(bar, 'width', Math.min(100, (el / QT.eta) * 100), '%', 1);
    } else {
      $('[data-etal]').textContent = T('Traveling for', 'En saut depuis');
      $('[data-eta]').textContent = fmtDur(el);
      smooth(bar, 'width', 0, '%', 1);
    }
    $('[data-meta]').textContent = [
      QT.speed >= 0.01 * C ? `${(QT.speed / C).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} c` : null,
      QT.remaining != null ? T(`${fmtDist(QT.remaining)} remaining`, `${fmtDist(QT.remaining)} restants`) : QT.distance > 1e6 ? T(`${fmtDist(QT.distance)} traveled`, `${fmtDist(QT.distance)} parcourus`) : null,
      QT.active ? (QT.eta ? QT.etaSource : T('duration will be learned from this jump', 'durée apprise à la fin de ce saut')) : null,
    ].filter(Boolean).join(' · ');
  }
  setInterval(() => { if (QT.active) { render(Date.now()); emit(); } }, 500);

  onPotato((on) => { if (on) stopFx(false); else if (QT.active) startFx(); });

  sc.on('frame', feed);
  sc.on('session', onSession);
  if (sc.session) onSession(sc.session);
  return {
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on;
      localStorage.setItem(FX, on ? '1' : '0');
      if (!on) stopFx(false);
      else if (QT.active) startFx();
    },
  };
}
