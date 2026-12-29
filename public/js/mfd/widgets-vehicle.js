// Widgets véhicule : vol, systèmes, énergie, assistances, combat.
import { smoothBar } from './motion.js';
import { T, LOCALE, PCT } from '../i18n.js';
import { icon } from './icons.js';
import {
  getPath, num, ratio, clamp, setText, setLevel, setVar, setClass, fmtNumber, enumFr, NO_READING,
} from './format.js';
import { SCTelemetry } from '../sc-telemetry.js';
import { createHoloView } from './holo-view.js';
import { ctx, tile, gauge, bind, unavailable, lampGrid, triggerMatching, na50 } from './ui.js';

const S = 'vehicle.state';
const FL = `${S}.flight`;
const INS = `${FL}.instruments`;

// ---------------------------------------------------------------- noms
const MANUF = {
  AEGS: 'Aegis Dynamics', ANVL: 'Anvil Aerospace', ARGO: 'Argo Astronautics', BANU: 'Banu', CNOU: 'Consolidated Outland',
  CRUS: 'Crusader Industries', DRAK: 'Drake Interplanetary', ESPR: 'Esperia', GAMA: 'Gatac', GLSN: 'Gallenson', GRIN: 'Greycat Industrial',
  KRIG: 'Kruger Intergalactic', MISC: 'MISC', MRAI: 'Mirai', ORIG: 'Origin Jumpworks', RSI: 'Roberts Space Industries',
  TMBL: 'Tumbril', VNCL: 'Vanduul', XIAN: "Aopoa", XNAA: 'Aopoa', AOPOA: 'Aopoa',
  BEHR: 'Behring', KLWE: 'Klaus & Werner', AMRS: 'Amon & Reese', GATS: 'Gallenson Tactical', HRST: 'Hurston Dynamics',
  APAR: 'Apocalypse Arms', MXOX: 'MaxOx', KBAR: 'KnightBridge Arms', JOKR: 'Joker Engineering', PRAR: 'Preacher Armaments',
  TOAG: 'Talon', NOVP: 'Nova Pyrotechnica', VOLT: 'Kastak Arms',
};
const words = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();

/** 'BEHR_LaserCannon_S5_948783577828' → {manuf:'Behring', model:'Laser Cannon S5'} */
export function splitName(raw = '') {
  const clean = raw.replace(/_\d{6,}$/, '').replace(/_GS$/, ''); // _GS : suffixe interne (Constellation refaite)
  const [head, ...rest] = clean.split('_');
  if (MANUF[head] && rest.length) return { manuf: MANUF[head], model: words(rest.join('_')) };
  return { manuf: '', model: words(clean) };
}
export function prettyVehicle(st) {
  if (!st) return '';
  return splitName(st.class_name || st.name).model;
}

/** Classe du véhicule tirée du siège (« RSI_Ursa_Rover_SCItem_Seat_Pilot_123 », « RSI_Lynx_SCItem_SeatDashboard_Pilot » → « RSI_Lynx ») :
 *  seule trace d'un véhicule dont le jeu n'envoie pas le bloc `vehicle` (rover). null si le nom du siège ne la contient pas. */
const SEAT = /^([A-Z][A-Z0-9]{2,4}_\w+?)_(?:SCItem_)?Seat(?:Dashboard|Access)?(?:_(\w+))?$/;
const SEAT_POST = /^(.+?)_((?:co_?)?pilot|gunner|turret|engineer|passenger|driver|operator)((?:_\w+)?)$/i; // poste écrit avant « Seat »
/** Siège → { cls, post } : « RSI_Constellation_GS_Pilot_SCItem_SeatDashboard_123 » → RSI_Constellation_GS + Pilot. */
export function parseSeat(raw) {
  const m = SEAT.exec(String(raw ?? '').replace(/_\d{6,}$/, ''));
  if (!m) return { cls: null, post: null };
  const p = SEAT_POST.exec(m[1]);
  return { cls: p ? p[1] : m[1], post: m[2] || (p ? p[2] + p[3] : null) };
}
export const seatClass = (raw) => parseSeat(raw).cls;
// nom courant du constructeur, comme le jeu l'écrit devant celui du vaisseau (« Drake Vulture »)
const MAKER = { AEGS: 'Aegis', ANVL: 'Anvil', ARGO: 'Argo', BANU: 'Banu', CNOU: 'C.O.', CRUS: 'Crusader', DRAK: 'Drake', ESPR: 'Esperia', GAMA: 'Gatac', GLSN: 'Gallenson', GRIN: 'Greycat',
  KRIG: 'Kruger', MRAI: 'Mirai', ORIG: 'Origin', TMBL: 'Tumbril', VNCL: 'Vanduul', XIAN: 'Aopoa', XNAA: 'Aopoa' }; // MISC et RSI : inchangés
const flat = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const modelOf = (cls) => String(cls ?? '').replace(/_GS$/, '').split('_').slice(1).map(flat).filter(Boolean); // sans le constructeur
const within = (model, name) => model.length > 0 && model.every((w) => flat(name).includes(w));
const className = (cls) => { const [m, ...rest] = cls.replace(/_GS$/, '').split('_'); return `${MAKER[m] ?? m} ${words(rest.join('_'))}`; };
/** Véhicule occupé sans bloc `vehicle` → { cls, name }. Le siège ne donne parfois que la famille (« RSI_Constellation_GS ») : la variante vient
 *  du Game.log (canal de bord, dernier vaisseau piloté), seulement si elle correspond au siège. */
export function seatVehicle(raw, session = null) {
  const seat = seatClass(raw), ship = session?.ship?.cls ?? null;
  const aboard = /^@/.test(session?.aboard?.name ?? '@') ? null : session.aboard.name; // « @vehicle_Name… » : nom non traduit par le jeu
  if (!seat) return aboard ? { cls: null, name: aboard } : null;
  const model = modelOf(seat), sameMaker = ship?.split('_')[0] === seat.split('_')[0];
  if (sameMaker && within(model, modelOf(ship).join('')) && (!aboard || within(modelOf(ship), aboard))) return { cls: ship, name: className(ship) };
  if (!aboard || !within(model, aboard)) return { cls: seat, name: className(seat) };
  // « RSI Constellation Mk IV Andromeda » : génération retirée quand le jeu ne l'écrit pas dans ses noms internes
  const name = /_Mk/i.test(seat) ? aboard : aboard.replace(/\s+Mk\s+[IVX]+\b/i, '');
  // variante = mots du nom absents du siège, après le constructeur → classe probable, pour l'hologramme (sinon le pont prend le modèle de base)
  const parts = name.split(/\s+/), known = (w) => model.join('').includes(flat(w)), first = parts.findIndex(known);
  const extra = parts.slice(Math.max(first, 0)).filter((w) => !known(w)).map((w) => w.replace(/\W/g, ''));
  return { cls: [seat.replace(/_GS$/, ''), ...extra].join('_') + (/_GS$/.test(seat) ? '_GS' : ''), name };
}

// Véhicules à roues ou à pattes (catalogue myfleet.gg du 2026-12-27, noms internes vérifiés dans Game.log pour la plupart). Greycat et Tumbril ne
// font que ça. Exclus : motos antigrav (Nox, Dragonfly, X1, Pulse, HoverQuad) et Golem (vaisseau, classé « sol » par erreur sur le site).
const GROUND = /^(?:GRIN_|TMBL_|ANVL_(?:Auxilia|Ballista|Centurion|Spartan)|ARGO_(?:ATLS|CSV)|DRAK_Mule|MISC_(?:Pelican|Raptor)|ORIG_G12|RSI_(?:Ursa|Lynx))/i;
/** Véhicule terrestre ? Type donné par le jeu, sinon classe (véhicule, puis siège), sinon Game.log (`session.ship`, aux commandes). */
export function isGround(f, session = null) {
  const st = f?.vehicle?.state, type = String(st?.type ?? '');
  if (/_GROUND$/.test(type)) return true;
  if (/_(SPACESHIP|GRAVLEV|BOAT)$/.test(type)) return false;
  const cls = st?.class_name || seatClass(f?.actor?.state?.seat_name) || (session?.ship?.piloting ? session.ship.cls : null);
  return GROUND.test(cls ?? '');
}
export const vehicleIcon = (f, session) => (isGround(f, session) ? 'rover' : 'ship');
/** Remplace l'icône de `el` seulement quand elle change. */
export function setIcon(el, name) {
  if (!el || el.dataset.icon === name) return;
  el.dataset.icon = name;
  el.innerHTML = icon(name);
}

// 4.10 transmet `health` = 0 sans le remplir : on ne l'affiche que si un champ propre à la 5.0 est là.
const is50 = (f) => getPath(f, `${S}.shields`) != null || getPath(f, `${S}.master_mode`) != null;

// ---------------------------------------------------------------- identité
const vname = {
  title: T('Vehicle', 'Véhicule'), icon: 'ship', paths: [`${S}.name`, `${S}.class_name`, `${S}.manufacturer`, `${S}.type`], size: [8, 2], min: [4, 2],
  create(el) {
    el.innerHTML = `<div class="tile tile-row"><div class="row-icon">${icon('ship')}</div>
      <div class="row-text"><div class="tile-label" data-m>${T('Vehicle', 'Véhicule')}</div><div class="tile-value"><b data-v>—</b></div><div class="tile-sub" data-s></div></div></div>`;
    const v = el.querySelector('[data-v]'), m = el.querySelector('[data-m]'), s = el.querySelector('[data-s]'), ic = el.querySelector('.row-icon');
    return {
      update(f) {
        const st = f?.vehicle?.state, seat = st ? null : seatVehicle(f?.actor?.state?.seat_name, ctx.sc?.session)?.cls;
        setIcon(ic, vehicleIcon(f));
        if (seat) { // bloc `vehicle` absent (rover) : au moins le nom, tiré du siège
          const n = splitName(seat);
          setText(v, n.model); setText(m, n.manuf || T('Vehicle', 'Véhicule')); setText(s, isGround(f) ? T('Ground Vehicle', 'Terrestre') : ''); setLevel(el, 'info');
          return;
        }
        if (!st) { setText(v, T('No vehicle', 'Aucun véhicule')); setText(m, T('Vehicle', 'Véhicule')); setText(s, T('Take a seat', 'Installe-toi à un poste')); setLevel(el, 'off'); return; }
        const n = splitName(st.class_name || st.name);
        setText(v, n.model); setText(m, st.manufacturer || n.manuf || T('Vehicle', 'Véhicule'));
        const landed = getPath(f, `${FL}.state.is_landed`);
        setText(s, [enumFr(st.type), landed == null ? '' : landed ? T('Landed', 'Posé') : T('In flight', 'En vol')].filter(Boolean).join(' · '));
        setLevel(el, 'info');
      },
    };
  },
};

// ---------------------------------------------------------------- vol
const speed = {
  title: T('Speed', 'Vitesse'), icon: 'chevrons', paths: [`${INS}.speed`], size: [5, 6], min: [2, 3],
  create(el) {
    el.innerHTML = tile({ label: T('Speed', 'Vitesse'), body: gauge('') });
    const b = bind(el);
    b.g.classList.add('big-ring');
    let scale = 100;
    return {
      update(f) {
        const v = num(getPath(f, `${INS}.speed`));
        if (v == null) { setText(b.v, '—'); setLevel(el, 'off'); return; }
        const a = Math.abs(v);
        while (a > scale) scale *= a > scale * 2 ? 5 : 2;
        setText(b.v, a < 10 ? a.toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(a).toLocaleString(LOCALE)); setText(b.u, 'm/s');
        setText(b.s, T(`Scale 0–${scale.toLocaleString(LOCALE)}`, `Échelle 0–${scale.toLocaleString(LOCALE)}`));
        setVar(b.g, '--p', clamp(a / scale, 0, 1).toFixed(4));
        setLevel(el, 'info');
      },
    };
  },
};

function compassSvg() {
  let t = '';
  for (let d = 0; d < 360; d += 5) {
    const major = d % 30 === 0, len = d % 90 === 0 ? 9 : major ? 6 : 3;
    t += `<line x1="0" y1="-46" x2="0" y2="${-46 + len}" transform="rotate(${d})" class="${major ? 'maj' : ''}"/>`;
    if (major) {
      const lab = { 0: 'N', 90: 'E', 180: 'S', 270: T('W', 'O') }[d] ?? String(d / 10);
      t += `<text x="0" y="-29" transform="rotate(${d})" class="${d % 90 === 0 ? 'card' : ''}">${lab}</text>`;
    }
  }
  return `<svg class="compass" viewBox="-50 -50 100 100"><circle r="47" class="ring"/><g class="rose">${t}</g>
    <path class="lubber" d="M0 -49 L-4 -56 L4 -56 Z" transform="translate(0 6)"/><path class="plane" d="M0 -9 L6 7 L0 4 L-6 7 Z"/></svg>`;
}
const heading = {
  title: T('Heading', 'Cap'), icon: 'radar', paths: [`${INS}.heading`], size: [5, 6], min: [3, 4],
  create(el) {
    el.innerHTML = tile({ label: T('Heading', 'Cap'), body: compassSvg(), sub: false });
    const b = bind(el), rose = el.querySelector('.rose');
    return {
      update(f) {
        const h = num(getPath(f, `${INS}.heading`));
        if (h == null) { setText(b.v, '—'); setLevel(el, 'off'); return; }
        const d = ((Math.round(h) % 360) + 360) % 360;
        setText(b.v, `${String(d).padStart(3, '0')}°`);
        rose.setAttribute('transform', `rotate(${(-h).toFixed(1)})`);
        setLevel(el, 'info');
      },
    };
  },
};

const altitude = {
  title: 'Altitude', icon: 'gravity', paths: [`${INS}.altitude`, `${INS}.radar_altitude`, `${INS}.vertical_speed_indicator`], size: [5, 6], min: [3, 4],
  create(el) {
    el.innerHTML = `<div class="tile"><div class="tile-label">${T('Altitude', 'Altitude')}</div>
      <div class="alt-main"><b data-a>—</b><small data-au></small></div>
      <div class="kv"><span>${T('Ground (radar)', 'Sol (radar)')}</span><b data-r>—</b></div>
      <div class="kv"><span>${T('Vertical Speed', 'Vitesse verticale')}</span><b data-z>—</b></div></div>`;
    const a = el.querySelector('[data-a]'), au = el.querySelector('[data-au]'), r = el.querySelector('[data-r]'), z = el.querySelector('[data-z]');
    const m = (v) => (v == null || v === NO_READING || Math.abs(v) > 1e30 ? null : v);
    const fmtAlt = (v) => (Math.abs(v) >= 10000 ? [fmtNumber(Math.round(v / 100) / 10), 'km'] : [Math.round(v).toLocaleString(LOCALE), 'm']);
    return {
      update(f) {
        const alt = m(num(getPath(f, `${INS}.altitude`))), rad = m(num(getPath(f, `${INS}.radar_altitude`)));
        const vsi = num(getPath(f, `${INS}.vertical_speed_indicator`));
        if (alt == null) { setText(a, '—'); setText(au, T('no atmosphere', 'hors atmosphère')); } else { const [t, u] = fmtAlt(alt); setText(a, t); setText(au, u); }
        setText(r, rad == null ? T('out of range', 'hors portée') : fmtAlt(rad).join(' '));
        setText(z, vsi == null ? '—' : `${vsi > 0.5 ? '▲' : vsi < -0.5 ? '▼' : '•'} ${fmtNumber(Math.abs(vsi))} m/s`);
        setLevel(el, rad != null && rad < 30 && vsi != null && vsi < -10 ? 'warn' : alt == null ? 'off' : 'info');
      },
    };
  },
};

const gmeter = {
  title: T('G-Force', 'Accélération'), icon: 'gravity', paths: [`${INS}.g_meter`], size: [4, 4], min: [2, 3],
  create(el) {
    el.innerHTML = tile({ label: T('G-Force', 'Accélération'), body: gauge('gravity') });
    const b = bind(el);
    return {
      update(f) {
        const g = getPath(f, `${INS}.g_meter`);
        const cur = num(g?.current), max = num(g?.max);
        if (cur == null) { setText(b.v, '—'); setText(b.s, T('No reading', 'Pas de mesure')); setLevel(el, 'off'); return; }
        const p = max ? Math.abs(cur) / max : 0;
        setText(b.v, fmtNumber(Math.round(cur * 10) / 10)); setText(b.u, 'G'); setText(b.s, max ? T(`Limit ${fmtNumber(Math.round(max * 10) / 10)} G`, `Limite ${fmtNumber(Math.round(max * 10) / 10)} G`) : '');
        setVar(b.g, '--p', clamp(p, 0, 1).toFixed(4));
        setLevel(el, p > 0.85 ? 'crit' : p > 0.65 ? 'warn' : 'info');
      },
    };
  },
};

const bar = (cls = '') => `<div class="hbar ${cls}"><i></i></div>`;
const boost = {
  title: 'Boost', icon: 'flame', paths: [`${INS}.boost`], size: [6, 4], min: [3, 3],
  create(el) {
    el.innerHTML = `<div class="tile"><div class="tile-label">${T('Boost', 'Boost')} <span class="chip" data-st>—</span></div>
      <div class="alt-main"><b data-v>—</b><small>%</small></div>
      <div class="kv"><span>${T('Reserves', 'Réserve')}</span>${bar('res')}</div><div class="kv"><span>${T('Output', 'Puissance')}</span>${bar('out')}</div></div>`;
    const v = el.querySelector('[data-v]'), st = el.querySelector('[data-st]');
    const res = el.querySelector('.res i'), out = el.querySelector('.out i');
    return {
      update(f) {
        const bo = getPath(f, `${INS}.boost`);
        if (!bo) { setText(v, '—'); setText(st, '—'); setLevel(el, 'off'); return; }
        const r = clamp(num(bo.reserves) ?? 0, 0, 1), o = clamp(num(bo.output) ?? 0, 0, 1);
        setText(v, Math.round(r * 100));
        smoothBar(res, 'width', r); smoothBar(out, 'width', o);
        setText(st, bo.critical ? T('Critical', 'Critique') : bo.engaged ? T('Engaged', 'Engagé') : r < 0.999 ? T('Recharging', 'Recharge') : T('Ready', 'Prêt'));
        setLevel(el, bo.critical ? 'crit' : r < 0.2 ? 'warn' : 'info');
        setClass(el, 'engaged', bo.engaged);
      },
    };
  },
};

const fuel = {
  title: T('Fuel', 'Carburant'), icon: 'fuel', paths: [`${INS}.hydrogen_fuel`, `${INS}.quantum_fuel`], size: [5, 6], min: [3, 4],
  create(el) {
    const col = (k, lab) => `<div class="fcol" data-k="${k}"><div class="vbar"><i></i></div><b>—</b><span>${lab}</span></div>`;
    el.innerHTML = `<div class="tile"><div class="tile-label">${T('Fuel', 'Carburant')}</div><div class="fuel">${col('h', T('Hydrogen', 'Hydrogène'))}${col('q', T('Quantum', 'Quantique'))}</div></div>`;
    const cols = ['h', 'q'].map((k) => { const c = el.querySelector(`[data-k="${k}"]`); return { c, i: c.querySelector('i'), b: c.querySelector('b') }; });
    return {
      update(f) {
        [`${INS}.hydrogen_fuel`, `${INS}.quantum_fuel`].forEach((p, n) => {
          const v = num(getPath(f, p));
          const { c, i, b } = cols[n];
          setText(b, v == null ? '—' : `${Math.round(clamp(v, 0, 1) * 100)}${PCT}`);
          smoothBar(i, 'height', clamp(v ?? 0, 0, 1));
          setLevel(c, v == null ? 'off' : v < 0.1 ? 'crit' : v < 0.25 ? 'warn' : 'info');
        });
        setLevel(el, f?.vehicle ? 'info' : 'off');
      },
    };
  },
};

const deploy = (v) => {
  const s = SCTelemetry.short(v);
  return { text: enumFr(v), level: s === 'DEPLOYED' ? 'ok' : s === 'RETRACTED' ? 'info' : 'warn', flash: /ING$/.test(s) };
};
// toucher une case → action inverse de l'état affiché (actions séparées du jeu plutôt que la bascule ; bascule si l'état est inconnu)
const pressBy = (map, toggle) => (v) => map[SCTelemetry.short(v)] ?? toggle;
const GEAR_DOWN = ['v_deploy_landing_system', T('Deploy landing gear', 'Sortir le train')], GEAR_UP = ['v_retract_landing_system', T('Retract landing gear', 'Rentrer le train')];
const landing = lampGrid({
  title: T('Landing', 'Atterrissage'), icon: 'gear', row: true, size: [6, 2], min: [4, 2], hideMissing: true, empty: T('No data', 'Pas de données'),
  items: [
    { path: `${FL}.state.is_landed`, label: T('Landed', 'Posé'), map: (v) => (v ? { text: T('Yes', 'Oui'), level: 'ok' } : { text: T('In flight', 'En vol'), level: 'info' }) },
    { path: `${FL}.state.gear`, label: T('Gear', 'Train'), map: deploy,
      press: pressBy({ RETRACTED: GEAR_DOWN, RETRACTING: GEAR_DOWN, DEPLOYED: GEAR_UP, DEPLOYING: GEAR_UP }, ['v_toggle_landing_system', T('Landing gear', 'Train')]) },
    { path: `${FL}.state.vtol`, label: 'VTOL', map: deploy, press: () => ['v_vtol_toggle', 'VTOL'] },
    { path: `${FL}.state.transformation`, label: T('Transform', 'Transfo.'), map: deploy },
  ],
});

const mastermode = {
  title: T('Master Mode', 'Mode maître'), icon: 'crosshair', paths: [`${S}.master_mode`], size: [6, 2], min: [3, 2],
  create(el) {
    el.innerHTML = `<div class="tile tile-row"><div class="row-icon">${icon('crosshair')}</div>
      <div class="row-text"><div class="tile-label">${T('Master Mode', 'Mode maître')}</div><div class="tile-value"><b data-v>—</b></div><div class="tile-sub" data-s></div></div></div>`;
    const v = el.querySelector('[data-v]'), s = el.querySelector('[data-s]');
    return {
      update(f) {
        const mm = getPath(f, `${S}.master_mode`);
        if (!mm) { setText(v, '—'); setText(s, f?.vehicle ? na50(f, T('for this vehicle', 'pour ce véhicule')) : ''); setLevel(el, 'off'); return; }
        setText(v, enumFr(mm.mode)); setText(s, mm.spooled ? T('Spooled', 'Prêt') : T('Spooling…', 'Préparation…'));
        setLevel(el, mm.spooled ? 'info' : 'warn');
      },
    };
  },
};

// ---------------------------------------------------------------- systèmes
const hull = {
  title: T('Hull', 'Coque'), icon: 'ship', paths: [`${S}.health`], size: [4, 5], min: [2, 3],
  create(el) {
    el.innerHTML = tile({ label: T('Hull', 'Coque'), body: gauge('ship') });
    const b = bind(el);
    return {
      update(f) {
        setIcon(el.querySelector('.gauge-icon'), vehicleIcon(f));
        const h = num(getPath(f, `${S}.health`));
        if (h == null || !is50(f)) { setText(b.v, '—'); setText(b.u, ''); setText(b.s, f?.vehicle ? na50(f, T('for this vehicle', 'pour ce véhicule')) : ''); setLevel(el, 'off'); return; }
        setText(b.v, Math.round(h * 100)); setText(b.u, '%'); setText(b.s, '');
        setVar(b.g, '--p', clamp(h, 0, 1).toFixed(4));
        setLevel(el, h < 0.3 ? 'crit' : h < 0.6 ? 'warn' : 'ok');
      },
    };
  },
};

// ordre des faces : types.proto du SDK officiel (Front, Back, Left, Right) ; une seule face = bulle
const FACES = [T('Front', 'Avant'), T('Back', 'Arrière'), T('Left', 'Gauche'), T('Right', 'Droite')];
const shields = {
  title: T('Shields', 'Boucliers'), icon: 'shield', paths: [`${S}.shields`], size: [4, 7], min: [3, 4],
  create(el) {
    el.innerHTML = `<div class="tile"><div class="tile-label">${T('Shields', 'Boucliers')}</div><div class="tile-body">${gauge('shield')}</div>
      <div class="tile-value"><b data-v>—</b><small data-u></small></div><div class="faces" data-f></div><div class="tile-sub" data-s></div></div>`;
    const b = bind(el), faces = el.querySelector('[data-f]');
    let n = -1;
    return {
      update(f) {
        const sh = getPath(f, `${S}.shields`);
        if (!sh) { setText(b.v, '—'); setText(b.u, ''); setText(b.s, f?.vehicle ? na50(f, T('for this vehicle', 'pour ce véhicule')) : ''); if (n !== -1) { faces.innerHTML = ''; n = -1; } setLevel(el, 'off'); return; }
        const lv = clamp(num(sh.level) ?? 0, 0, 1);
        setText(b.v, Math.round(lv * 100)); setText(b.u, '%'); setText(b.s, '');
        setVar(b.g, '--p', lv.toFixed(4));
        const fs = sh.faces ?? [];
        if (fs.length !== n) { n = fs.length; faces.innerHTML = fs.map((_, i) => `<div class="face"><span>${n > 1 ? FACES[i] ?? i + 1 : ''}</span>${bar()}</div>`).join(''); }
        faces.querySelectorAll('.face i').forEach((i, k) => { const v = clamp(fs[k] ?? 0, 0, 1); smoothBar(i, 'width', v); setLevel(i.parentElement, v < 0.25 ? 'crit' : v < 0.5 ? 'warn' : 'info'); });
        setLevel(el, lv < 0.25 ? 'crit' : lv < 0.5 ? 'warn' : 'info');
      },
    };
  },
};

// bascules du jeu, pas l'action inverse de l'état affiché : `doors` est resté OPENED / UNLOCKED en vol sur un Andromeda (2026-12-29)
const doors = lampGrid({
  title: T('Doors', 'Portes'), icon: 'door', cols: 2, size: [4, 2], min: [3, 2], hideMissing: true, empty: T('No doors reported', 'Pas de portes signalées'),
  items: [
    { path: `${S}.doors.open_state`, label: T('Open State', 'Ouverture'), map: (v) => ({ text: enumFr(v), level: SCTelemetry.short(v) === 'OPENED' ? 'warn' : 'info' }),
      press: () => ['v_toggle_all_doors', T('Doors', 'Portes')] },
    { path: `${S}.doors.lock_state`, label: T('Lock', 'Verrou'), map: (v) => ({ text: enumFr(v), level: SCTelemetry.short(v) === 'LOCKED' ? 'ok' : 'warn' }),
      press: () => ['v_toggle_all_doorlocks', T('Door Locks', 'Verrouillage')] },
  ],
});

const ANN = { pwr: T('Power', 'Énergie'), wpn: T('Weapons', 'Armes'), thr: T('Thrusters', 'Propulseurs'), shld: T('Shields', 'Boucliers'), cool: T('Coolers', 'Refroidissement'), qdrv: 'Quantum', radr: 'Radar', prox: T('Proximity', 'Proximité'), hit: T('Hit', 'Impact'), misl: 'Missile' };
const annMap = (v) => {
  const s = SCTelemetry.short(v);
  const t = { NOMINAL: 'OK', OFF: T('Off', 'Éteint'), MINOR_ON: T('Minor', 'Mineur'), MINOR_FLASHING: T('Minor', 'Mineur'), MAJOR_ON: T('Major', 'Majeur'), MAJOR_FLASHING: T('Major', 'Majeur') }[s] ?? s;
  return { text: t, level: /^MAJOR/.test(s) ? 'crit' : /^MINOR/.test(s) ? 'warn' : s === 'NOMINAL' ? 'ok' : 'off', flash: /FLASHING$/.test(s) };
};
const annItems = (keys) => keys.map((k) => ({ path: `${S}.annunciators.${k}`, label: k.toUpperCase(), map: annMap }));
const annunciators = lampGrid({ title: T('Annunciators', 'Voyants'), icon: 'alert', cols: 5, size: [10, 4], min: [5, 3], items: annItems(Object.keys(ANN)) });
const combatalerts = lampGrid({ title: T('Combat Alerts', 'Alertes combat'), icon: 'alert', cols: 2, size: [5, 4], min: [3, 3], items: annItems(['wpn', 'shld', 'hit', 'misl']) });

/** Message principal du bandeau d'alerte (le plus grave d'abord). */
function alertBanner(f) {
  const a = getPath(f, `${S}.annunciators`);
  if (!a) return { text: f?.vehicle ? T('Annunciators unavailable', 'Voyants indisponibles') : T('No vehicle', 'Aucun véhicule'), level: 'off' };
  let best = null;
  for (const [k, v] of Object.entries(a)) {
    const s = SCTelemetry.short(v);
    const rank = /^MAJOR/.test(s) ? 2 : /^MINOR/.test(s) ? 1 : 0;
    if (rank && (!best || rank > best.rank)) best = { k, rank };
  }
  if (!best) return { text: T('Systems nominal', 'Systèmes nominaux'), level: 'ok' };
  const special = { hit: T('Hit detected', 'Impact détecté'), misl: T('Missile Inbound', 'Missile en approche'), prox: T('Proximity alert', 'Alerte de proximité') }[best.k];
  return { text: special ?? T(`${ANN[best.k]} ${best.rank === 2 ? 'failure' : 'warning'}`, `${best.rank === 2 ? 'Panne' : 'Alerte'} ${ANN[best.k].toLowerCase()}`), level: best.rank === 2 ? 'crit' : 'warn' };
}

// ---------------------------------------------------------------- énergie (inspiré du MFD de gestion d'énergie)
const POWER = [
  { key: 'weapons', label: T('Weapons', 'Armes'), icon: 'bullets', seg: 8, ann: 'wpn', re: /^v_power_toggle_weapons$/ },
  { key: 'engines', label: T('Thrusters', 'Moteurs'), icon: 'chevrons', seg: 7, ann: 'thr', re: /^v_power_toggle_thrusters$/ },
  { key: 'shields', label: T('Shields', 'Boucliers'), icon: 'shield', seg: 6, ann: 'shld', re: /^v_power_toggle_shields$/ },
  // pas de champ `power` pour le quantique : allumé sauf quantum_travel.state = OFF (5.0), sinon voyant QDRV éteint
  { key: 'quantum', label: 'Quantum', icon: 'quantum', seg: 3, ann: 'qdrv', re: /^$/,
    read: (f, pw) => {
      const qs = SCTelemetry.short(getPath(f, `${S}.quantum_travel.state`));
      if (qs && qs !== 'UNSPECIFIED') return qs === 'OFF' ? 0 : 1;
      const a = SCTelemetry.short(getPath(f, `${S}.annunciators.qdrv`));
      return a ? (a === 'OFF' ? 0 : 1) : pw ? 0 : null;
    } },
  { key: 'sensors', label: 'Radar', icon: 'radar', seg: 4, ann: 'radr', re: /^$/ },
  { key: 'life_support', label: T('Life Support', 'Survie'), icon: 'life', seg: 4, re: /^$/ },
  { key: 'coolers', label: 'Coolers', icon: 'snow', seg: 5, ann: 'cool', re: /^$/ },
];
const power = {
  title: T('Power Management', "Gestion d'énergie"), icon: 'reactor', paths: [`${S}.power`, `${S}.annunciators`], size: [12, 8], min: [8, 6],
  cigGap: {
    short: T('Bars not provided by CIG', 'Barres non transmises par CIG'),
    detail: T('The game only sends on/off per system: bars are indicative (full = on). '
      + 'Actions: weapons, thrusters and shields on/off only; nothing for quantum, radar, life support, coolers or power distribution.',
    "Le jeu n'envoie que marche/arrêt par système : les barres sont indicatives (pleines = allumé). "
      + 'Commandes : marche/arrêt armes, moteurs, boucliers seulement ; rien pour quantum, radar, survie, coolers, ni répartition.'),
  },
  create(el) {
    el.innerHTML = `<div class="tile power-tile">
      <div class="pw-head">
        <div class="pw-stat" data-k="plant">${icon('reactor')}<div><b>—</b><small>${T('Power Plants', 'Générateurs')}</small></div></div>
        <div class="pw-stat" data-k="count">${icon('battery')}<div><b>—</b><small>${T('Powered systems', 'Systèmes alimentés')}</small></div></div>
        <div class="pw-stat" data-k="alerts">${icon('alert')}<div><b>—</b><small>${T('Alerts', 'Alertes')}</small></div></div>
      </div>
      <div class="pw-main">
        <div class="pw-side"><div class="pw-out-label">${icon('reactor')}${T('Output', 'Sortie')}</div><div class="pw-out"><b data-on>—</b><span>/</span><b data-tot>—</b></div>
          <div class="pw-plant" data-plant>—</div></div>
        <div class="pw-cols">${POWER.map((p) => `<div class="pw-col" data-k="${p.key}">
            <div class="pw-stack">${'<i></i>'.repeat(p.seg)}</div>
            <button class="pw-btn" type="button" data-btn="${p.key}">${icon(p.icon)}<span>${p.label}</span></button></div>`).join('')}</div>
      </div>
      <div class="pw-banner" data-banner>—</div></div>`;
    const stat = (k) => el.querySelector(`[data-k="${k}"] b`);
    const sPlant = stat('plant'), sCount = stat('count'), sAlerts = stat('alerts');
    const on = el.querySelector('[data-on]'), tot = el.querySelector('[data-tot]'), plant = el.querySelector('[data-plant]'), banner = el.querySelector('[data-banner]');
    const cols = POWER.map((p) => ({ p, c: el.querySelector(`.pw-col[data-k="${p.key}"]`) }));
    el.querySelector('.pw-cols').addEventListener('click', (e) => {
      const b = e.target.closest('[data-btn]');
      if (!b) return;
      const p = POWER.find((x) => x.key === b.dataset.btn);
      triggerMatching(p.re, T(`${p.label} power`, `Énergie ${p.label.toLowerCase()}`));
    });
    return {
      update(f) {
        const pw = getPath(f, `${S}.power`);
        const ann = getPath(f, `${S}.annunciators`) ?? {};
        let n = 0, total = 0;
        for (const { p, c } of cols) {
          let v = pw?.[p.key];
          if (p.read) v = pw ? p.read(f, pw) ?? 0 : 0;
          else if (p.key === 'shields' && pw) {
            const g = pw.shield_generators, em = pw.shield_emitters;
            v = g && em ? 1 : g || em ? 0.5 : 0;
          } else v = v ? 1 : 0;
          if (pw) { total++; if (v) n++; }
          const lit = pw ? Math.round(v * p.seg) : 0;
          c.querySelectorAll('.pw-stack i').forEach((i, k) => { setClass(i, 'on', k < lit); setClass(i, 'top', k === lit - 1); });
          const a = p.ann ? annMap(ann[p.ann]) : null;
          setLevel(c, !pw ? 'off' : a && (a.level === 'crit' || a.level === 'warn') ? a.level : v ? 'ok' : 'off');
          setClass(c, 'flash', !!a?.flash);
        }
        const plantOn = !!pw?.powerplants;
        setText(on, pw ? n : '—'); setText(tot, pw ? total : '—');
        setText(plant, !pw ? T('No vehicle', 'Aucun véhicule') : plantOn ? T('Online', 'En ligne') : T('Offline', 'Hors ligne'));
        setLevel(plant, !pw ? 'off' : plantOn ? 'ok' : 'crit');
        setText(sPlant, !pw ? '—' : plantOn ? 'ON' : 'OFF');
        setText(sCount, pw ? `${n}/${total}` : '—');
        const alerts = Object.values(ann).filter((v) => /MINOR|MAJOR/.test(String(v))).length;
        setText(sAlerts, pw ? alerts : '—');
        const bn = alertBanner(f);
        setText(banner, bn.text); setLevel(banner, bn.level);
        setLevel(el, pw ? 'info' : 'off');
      },
    };
  },
};

// ---------------------------------------------------------------- assistances
const SET = `${FL}.settings`;
const ifcs = lampGrid({
  title: T('IFCS — Flight Assists', 'IFCS — assistances de pilotage'), icon: 'ship', cols: 4, size: [12, 8], min: [6, 4],
  items: [
    ['ifcs_core', 'IFCS'], ['ifcs_coupled', T('Coupled', 'Couplé')], ['ifcs_esp', 'ESP'], ['ifcs_stability', T('Stability', 'Stabilité')],
    ['ifcs_g_safe', 'G-Safe'], ['ifcs_gravity_compensation', T('Gravity Comp.', 'Comp. gravité')], ['ifcs_wind_compensation', T('Wind Comp.', 'Comp. vent')], ['ifcs_command_behaviour', T('Cmd Behavior', 'Comport. cmd')],
    ['ifcs_cruise_mode', T('Cruise Mode', 'Croisière')], ['ifcs_speed_limiter', T('Speed Limiter', 'Limiteur')], ['ifcs_proximity_assist', T('Proximity Assist', 'Assist. proximité')], ['ifcs_proximity_assist_landing', T('Landing Assist', 'Assist. atterr.')],
  ].map(([k, label]) => ({ path: `${SET}.${k}`, label })),
});
const yesNo = (v) => (v ? { text: T('Yes', 'Oui'), level: 'ok' } : { text: T('No', 'Non'), level: 'off' });
const flightopts = lampGrid({
  title: T('HUD and Options', 'HUD et options'), icon: 'data', cols: 2, size: [8, 8], min: [4, 4],
  items: [
    ['advanced_hud_enabled_scm', T('Advanced HUD in SCM', 'HUD avancé SCM')], ['advanced_hud_enabled_nav', T('Advanced HUD in NAV', 'HUD avancé NAV')], ['advanced_hud_labels', T('HUD Labels', 'Étiquettes HUD')],
    ['course_prediction', T('Course Prediction', 'Prédiction trajectoire')], ['ifcs_spacebreak_enables_boost', T('Space Brake Uses Boost', 'Frein spatial → boost')],
    ['ifcs_g_safe_disabled_by_boost', T('Boost Disables G-Safe', 'Boost coupe G-Safe')], ['flight_light_amplification', T('Light Amplification', 'Amplification lumière')],
  ].map(([k, label]) => ({ path: `${SET}.${k}`, label, map: yesNo })),
});

// ---------------------------------------------------------------- combat
const weapons = {
  title: T('Weapons', 'Armes'), icon: 'bullets', paths: ['weapons.weapons'], size: [9, 12], min: [4, 4],
  create(el) {
    el.innerHTML = `<div class="tile list-tile"><div class="tile-label">${T('Weapons', 'Armes')} <span class="chip" data-c>—</span></div><ul class="list" data-l></ul></div>`;
    const ul = el.querySelector('[data-l]'), cnt = el.querySelector('[data-c]');
    let sig = '';
    return {
      update(f) {
        const ws = getPath(f, 'weapons.weapons') ?? [];
        const s = ws.map((w) => `${w.name}${+w.is_powered}${+w.ready_to_fire}${+w.contained_in_preset}`).join('|') + (f?.weapons ? '' : '!');
        const ready = ws.filter((w) => w.ready_to_fire).length;
        setText(cnt, ws.length ? T(`Ready ${ready}/${ws.length}`, `Prêtes ${ready}/${ws.length}`) : '—');
        setLevel(el, !ws.length ? 'off' : ready < ws.length ? 'warn' : 'info');
        if (s === sig) return;
        sig = s;
        ul.innerHTML = !ws.length ? `<li class="empty">${f?.weapons ? T('No weapons', 'Aucune arme') : T('No armed vehicle', 'Aucun véhicule armé')}</li>`
          : ws.map((w, i) => {
            const n = splitName(w.name);
            const lvl = !w.is_powered ? 'off' : w.ready_to_fire ? 'ok' : 'warn';
            return `<li class="item weapon" data-level="${lvl}"><span class="w-idx">${i + 1}</span>
              <span class="item-text">${n.model}<small>${n.manuf}</small></span>
              <span class="tags"><em class="${w.is_powered ? 'on' : ''}">${T('PWR', 'Alim.')}</em><em class="${w.ready_to_fire ? 'on' : ''}">${T('Ready', 'Prête')}</em><em class="${w.contained_in_preset ? 'on' : ''}">${T('Group', 'Groupe')}</em></span></li>`;
          }).join('');
      },
    };
  },
};

const cms = {
  title: T('Countermeasures', 'Contre-mesures'), icon: 'decoy', paths: ['weapons.countermeasures'], size: [6, 4], min: [3, 3],
  create(el) {
    el.innerHTML = `<div class="tile"><div class="tile-label">${T('Countermeasures', 'Contre-mesures')}</div><div class="cms">
      <div class="cm" data-t="DECOY">${icon('decoy')}<b>—</b><span>${T('Decoy', 'Leurres')}</span></div>
      <div class="cm" data-t="NOISE">${icon('noise')}<b>—</b><span>${T('Noise', 'Bruiteurs')}</span></div></div></div>`;
    const cells = ['DECOY', 'NOISE'].map((t) => { const c = el.querySelector(`[data-t="${t}"]`); return { t, c, b: c.querySelector('b') }; });
    return {
      update(f) {
        const list = getPath(f, 'weapons.countermeasures') ?? [];
        for (const { t, c, b } of cells) {
          const m = list.find((x) => SCTelemetry.short(x.type) === t);
          setText(b, m ? m.amount : '—');
          setLevel(c, !m ? 'off' : m.amount === 0 ? 'crit' : m.amount < 5 ? 'warn' : 'info');
        }
        setLevel(el, list.length ? 'info' : 'off');
      },
    };
  },
};

const wsettings = lampGrid({
  title: T('Weapon Settings', 'Réglages de tir'), icon: 'crosshair', cols: 3, size: [11, 5], min: [5, 3],
  items: [
    { path: 'weapons.preset_name', label: T('Preset', 'Préréglage'), map: (v) => ({ text: v || T('Default', 'Par défaut'), level: 'info' }) },
    { path: 'weapons.preset_index', label: T('Preset No.', 'N° préréglage'), map: (v) => ({ text: `#${v + 1}`, level: 'info' }) },
    ...[['gimbals_locked', T('Gimbals Locked', 'Cardans verrouillés')], ['staggered_fire', T('Staggered Fire', 'Tir décalé')], ['fallback_convergence_distance', T('Fallback Conv.', 'Convergence défaut')],
      ['precision_lines', T('Precision Lines', 'Lignes de précision')], ['use_lag_pips', T('Lag PIPs', 'Pips de retard')], ['use_single_pips', T('Single PIPs', 'Pip unique')],
      ['use_fading_pips', T('Fading PIPs', 'Pips estompés')], ['magnified_ui', T('Magnified UI', 'Interface agrandie')]].map(([k, label]) => ({ path: `weapons.settings.${k}`, label, map: yesNo })),
  ],
});

// ---------------------------------------------------------------- retour de force (manette / HOSAS) + tourelle
const FFB = 'force_feedback';
const ffb = {
  title: T('Force Feedback', 'Retour de force'), icon: 'spark', paths: [FFB, 'turret'], size: [12, 4], min: [6, 3],
  create(el) {
    const axes = (group, label) => `<div class="ffb-group"><div class="ffb-head">${label}<small>${T('resistance · damping', 'résistance · amortissement')}</small></div>
      ${['x', 'y', 'z'].map((a) => `<div class="ffb-axis" data-a="${group}.${a}"><b>${a.toUpperCase()}</b>
        <div class="ffb-bar"><i class="ffb-r"></i><i class="ffb-d"></i></div><span>—</span></div>`).join('')}</div>`;
    el.innerHTML = `<div class="tile ffb-tile"><div class="tile-label">${T('Force Feedback', 'Retour de force')}</div><div class="ffb-body">
      ${axes('angular', T('Angular', 'Angulaire'))}${axes('linear', T('Linear', 'Linéaire'))}
      <div class="ffb-lamps">
        <div class="lamp-cell" data-k="gunfire"><i class="led"></i><b>${T('Gunfire', 'Recul tir')}</b><small>—</small></div>
        <div class="lamp-cell" data-k="stick_shaker"><i class="led"></i><b>${T('Stick Shaker', 'Vibreur')}</b><small>—</small></div>
        <div class="lamp-cell" data-k="turret"><i class="led"></i><b>${T('Turret Light Amp.', 'Amplif. tourelle')}</b><small>—</small></div>
      </div></div></div>`;
    const rows = [...el.querySelectorAll('.ffb-axis')].map((r) => ({
      path: r.dataset.a, r: r.querySelector('.ffb-r'), d: r.querySelector('.ffb-d'), v: r.querySelector('span'),
    }));
    const lamp = (k) => { const c = el.querySelector(`[data-k="${k}"]`); return { c, s: c.querySelector('small') }; };
    const L = { gunfire: lamp('gunfire'), stick_shaker: lamp('stick_shaker'), turret: lamp('turret') };
    const pct = (v) => `${Math.round(clamp(v, 0, 1) * 100)}${PCT}`;
    return {
      update(f) {
        const fb = f?.[FFB];
        for (const row of rows) {
          const ax = getPath(fb, row.path);
          const r = num(ax?.resistance), d = num(ax?.damping);
          setVar(row.r, '--p', clamp(r ?? 0, 0, 1).toFixed(3));
          setVar(row.d, '--p', clamp(d ?? 0, 0, 1).toFixed(3));
          setText(row.v, r == null ? '—' : `${Math.round(r * 100)} · ${Math.round((d ?? 0) * 100)}`);
        }
        for (const k of ['gunfire', 'stick_shaker']) {
          const v = num(fb?.[k]);
          setText(L[k].s, v == null ? '—' : v > 0 ? pct(v) : T('Inactive', 'Inactif'));
          setLevel(L[k].c, v == null ? 'off' : v > 0 ? 'warn' : 'off');
        }
        const amp = f?.turret?.light_amplification;
        setText(L.turret.s, amp == null ? '—' : amp ? T('Active', 'Active') : T('Inactive', 'Inactive'));
        setLevel(L.turret.c, amp ? 'ok' : 'off');
        setLevel(el, fb ? 'info' : 'off');
      },
    };
  },
};

// ---------------------------------------------------------------- hologramme 3D
const HOLO_COLORS = { ok: '#4fc3ff', warn: '#ffb547', crit: '#ff4d5e' };
/** Pose du modèle : train sorti (ou posé, si le vaisseau n'a pas de train) → modèle au sol. */
export const isDeployed = (f) => {
  const g = getPath(f, `${FL}.state.gear`);
  return g ? /_(DEPLOYED|DEPLOYING)$/.test(g) : !!getPath(f, `${FL}.state.is_landed`);
};
const HOLO_VIEWS = { // [yaw, pitch] ; yaw 0 = vu de l'arrière
  iso: ['3/4', [Math.PI - 0.7, 0.32]], front: [T('Front', 'Avant'), [Math.PI, 0.12]], rear: [T('Back', 'Arrière'), [0, 0.12]],
  left: [T('Left', 'Gauche'), [Math.PI / 2, 0.08]], right: [T('Right', 'Droite'), [-Math.PI / 2, 0.08]], top: [T('Top', 'Dessus'), [0, Math.PI / 2]],
};
const HOLO_KEY = 'mfd.holo.view'; // {spin, view} ou {spin, at: [yaw, pitch]} (position choisie au doigt)
const holo = {
  title: T('3D Hologram', 'Hologramme 3D'), icon: 'ship', paths: [], size: [10, 7], min: [4, 4],
  create(el) {
    el.innerHTML = `<div class="tile holo-tile"><div class="holo-stage"></div><div class="tile-label">${T('Hologram', 'Hologramme')}</div>
      <div class="holo-msg" data-s></div><div class="holo-views"><button type="button" data-spin title="${T('Auto-rotate', 'Rotation automatique')}" aria-label="${T('Auto-rotate', 'Rotation automatique')}">${icon('rotate')}</button>${
  Object.entries(HOLO_VIEWS).map(([k, [label]]) => `<button type="button" data-view="${k}">${label}</button>`).join('')}</div>
      <div class="holo-foot" data-d></div></div>`;
    const msg = el.querySelector('[data-s]'), foot = el.querySelector('[data-d]');
    const n = (v) => v.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
    let onTurn = () => {};
    const view = createHoloView(el.querySelector('.holo-stage'), {
      onTurn: (...a) => onTurn(...a),
      onState(state, d) {
        setText(msg, { loading: T('Loading model…', 'Chargement du modèle…'), error: T(`3D model unavailable\n${d ?? ''}`, `Modèle 3D indisponible\n${d ?? ''}`), empty: T('No vehicle', 'Aucun véhicule') }[state] ?? '');
        setText(foot, state === 'ready' && d.length ? `${n(d.length)} × ${n(d.beam)} × ${n(d.height)} m${d.mass ? ` · ${n(d.mass / 1000)} t` : ''}` : '');
      },
    });
    // position : rotation automatique, vue choisie, ou laissée là où le doigt l'a mise
    let pos = { spin: true };
    try { pos = { ...pos, ...JSON.parse(localStorage.getItem(HOLO_KEY) ?? '{}') }; } catch { /* réglage illisible : défaut */ }
    const bar = el.querySelector('.holo-views');
    const applyView = (animate) => {
      view.setView({ spin: pos.spin, at: pos.spin ? null : HOLO_VIEWS[pos.view]?.[1] ?? pos.at, animate });
      for (const b of bar.children) b.classList.toggle('active', 'spin' in b.dataset ? pos.spin : !pos.spin && b.dataset.view === pos.view);
    };
    const setPos = (p) => { pos = p; localStorage.setItem(HOLO_KEY, JSON.stringify(p)); applyView(true); };
    onTurn = (yaw, pitch) => { if (!pos.spin) setPos({ spin: false, at: [yaw, pitch] }); };
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.view) setPos({ spin: false, view: b.dataset.view });
      else setPos(pos.spin ? { spin: false, at: view.angles() } : { spin: true });
    });
    applyView(false);
    return {
      update(f) {
        const st = f?.vehicle?.state;
        view.set(st ? (st.class_name || st.name || '').replace(/_\d{6,}$/, '') : null, isDeployed(f));
        const h = is50(f) ? num(getPath(f, `${S}.health`)) : null, lv = h == null || h >= 0.6 ? 'ok' : h < 0.3 ? 'crit' : 'warn'; // mêmes seuils que Coque
        view.setColor(HOLO_COLORS[lv]);
        view.setShields(st?.shields?.faces);
        setLevel(el, !st ? 'off' : lv === 'ok' ? 'info' : lv);
      },
      destroy() { view.destroy(); },
    };
  },
};

export const VEHICLE_WIDGETS = {  holo, vname, speed, heading, altitude, gmeter, boost, fuel, landing, mastermode,
  hull, shields, doors, annunciators, combatalerts, power, ifcs, flightopts, weapons, cms, wsettings, ffb,
};
