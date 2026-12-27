// Libellés français, formatage des valeurs et inventaire des variables d'une frame.
import { SCTelemetry, NO_READING, getPath } from '../sc-telemetry.js';

export { getPath, NO_READING };
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function setText(el, t) {
  t = t == null ? '' : String(t);
  if (el && el.textContent !== t) el.textContent = t;
}
export function setClass(el, cls, on) { if (el) el.classList.toggle(cls, !!on); }
export function setLevel(el, level) {
  if (!el || el.dataset.level === level) return;
  el.dataset.level = level;
}
export function setVar(el, name, v) {
  const s = String(v);
  if (el && el.style.getPropertyValue(name) !== s) el.style.setProperty(name, s);
}

/** {current, max} → fraction 0–1 (null si absent). */
/** Santé du personnage. Le jeu abaisse `max` quand une blessure limite la santé (T3 jambe : max ≈ 95) :
 *  current/max resterait à 100 %. On rapporte donc à l'échelle complète (100) → {p: santé, cap: santé max possible}. */
export function healthOf(v) {
  if (!v || typeof v.current !== 'number' || !v.max) return null;
  const base = v.max <= 1.0001 ? 1 : Math.max(100, v.max);
  return { p: clamp(v.current / base, 0, 1), cap: clamp(v.max / base, 0, 1) };
}

export function ratio(v) {
  if (!v || typeof v.current !== 'number' || !v.max) return null;
  return clamp(v.current / v.max, 0, 1);
}

// ---- libellés ----
export const LABELS = {
  // 5.0
  operator_mode: 'Mode de poste', location: 'Lieu', hierarchy: 'Hiérarchie', jurisdiction: 'Juridiction', armistice_zone: "Zone d'armistice",
  tracked_contract: 'Contrat suivi', details: 'Détails', revision: 'Révision', contract_id: 'Id du contrat', title: 'Titre', giver_name: 'Donneur',
  current_objective: 'Objectif en cours', text: 'Texte', objectives_completed: 'Objectifs terminés', objectives_total: 'Objectifs au total',
  ends_at_unix_ms: 'Échéance', crime_stat: 'CrimeStat', player_name: 'Joueur', display_name: 'Nom', id: 'Id',
  quantum_travel: 'Saut quantique', spool_ratio: 'Spool', calibration_ratio: 'Calibration', destination: 'Destination',
  eta_seconds: 'Arrivée dans', remaining_distance_m: 'Distance restante', header: 'En-tête', sequence: 'N° de frame',
  game_time_unix_ms: 'Heure du jeu', game: 'Jeu', menu_open: 'Menu ouvert', game_mode: 'Mode de jeu', debug: 'Diagnostic',
  fps: 'FPS', frame_time_ms: 'Temps de frame', main_thread_ms: 'Thread principal', render_thread_ms: 'Thread de rendu', gpu_ms: 'GPU',
  vram: 'Mémoire vidéo', used_mb: 'Utilisée', budget_mb: 'Budget', network: 'Réseau', ping_ms: 'Ping', packet_loss_percent: 'Perte de paquets',
  bits_per_second_in: 'Débit entrant', bits_per_second_out: 'Débit sortant', server: 'Serveur', min_frame_time_ms: 'Frame mini',
  max_frame_time_ms: 'Frame maxi', hitch_count: 'Saccades', universe_time_unix_ms: "Heure de l'univers", shard_id: 'Id de shard', shard_name: 'Shard',
  actor: 'Personnage', vitals: 'Signes vitaux', state: 'État', environment: 'Environnement',
  health: 'Santé', oxygen: 'Oxygène', hunger: 'Nutrition', thirst: 'Hydratation', body_temperature: 'Temp. corporelle',
  heart_rate: 'Rythme cardiaque', gravity: 'Gravité', pressure: 'Pression', intoxication_level: 'Intoxication',
  locomotion: 'Déplacement', crew_role: 'Poste', seat_name: 'Siège', uec_balance: 'Solde',
  external_temperature: 'Temp. extérieure', ambient_radiation_rate: 'Radiation', breathable_atmosphere: 'Atmosphère',
  vehicle: 'Véhicule', name: 'Nom', class_name: 'Classe', manufacturer: 'Constructeur', type: 'Type',
  lights_enabled: 'Feux', doors: 'Portes', open_state: 'Ouverture', lock_state: 'Verrou',
  shields: 'Boucliers', level: 'Niveau', faces: 'Face', master_mode: 'Mode maître', mode: 'Mode', spooled: 'Prêt',
  power: 'Énergie', powerplants: 'Générateurs', engines: 'Moteurs', weapons: 'Armes', coolers: 'Refroidisseurs',
  life_support: 'Survie', gravity_generators: 'Gravité artificielle', sensors: 'Capteurs',
  shield_generators: 'Gén. boucliers', shield_emitters: 'Émetteurs boucliers',
  annunciators: 'Voyants', pwr: 'PWR', wpn: 'WPN', thr: 'THR', shld: 'SHLD', cool: 'COOL', qdrv: 'QDRV', radr: 'RADR',
  prox: 'PROX', hit: 'HIT', misl: 'MISL',
  flight: 'Pilotage', is_landed: 'Posé', gear: 'Train', vtol: 'VTOL', transformation: 'Transformation',
  instruments: 'Instruments', speed: 'Vitesse', hydrogen_fuel: 'Hydrogène', quantum_fuel: 'Carburant quantique',
  g_meter: 'Accéléromètre', current: 'Actuel', max: 'Max', boost: 'Boost', engaged: 'Engagé', output: 'Puissance',
  reserves: 'Réserve', critical: 'Critique', altitude: 'Altitude', radar_altitude: 'Altitude radar',
  vertical_speed_indicator: 'Vitesse verticale', atmospheric_density: 'Densité atm.', heading: 'Cap',
  settings: 'Réglages', ifcs_coupled: 'Couplé', ifcs_esp: 'ESP', ifcs_gravity_compensation: 'Compensation gravité',
  ifcs_g_safe: 'G-Safe', ifcs_cruise_mode: 'Croisière', ifcs_speed_limiter: 'Limiteur', ifcs_proximity_assist: 'Assist. proximité',
  ifcs_proximity_assist_landing: 'Assist. atterrissage', ifcs_stability: 'Stabilité', ifcs_core: 'IFCS',
  ifcs_wind_compensation: 'Compensation vent', ifcs_command_behaviour: 'Comportement commandes',
  ifcs_spacebreak_enables_boost: 'Frein → boost', ifcs_g_safe_disabled_by_boost: 'Boost coupe G-Safe',
  advanced_hud_enabled_scm: 'HUD avancé SCM', advanced_hud_enabled_nav: 'HUD avancé NAV', advanced_hud_labels: 'Étiquettes HUD',
  course_prediction: 'Prédiction trajectoire', flight_light_amplification: 'Amplification lumière',
  fallback_convergence_distance: 'Convergence par défaut', magnified_ui: 'Interface agrandie', precision_lines: 'Lignes de précision',
  staggered_fire: 'Tir décalé', use_lag_pips: 'Pips de retard', use_single_pips: 'Pip unique', use_fading_pips: 'Pips estompés',
  gimbals_locked: 'Cardans verrouillés', preset_index: 'Préréglage n°', preset_name: 'Préréglage',
  is_powered: 'Alimentée', ready_to_fire: 'Prête', contained_in_preset: 'Dans le préréglage',
  countermeasures: 'Contre-mesures', amount: 'Quantité',
  force_feedback: 'Retour de force', angular: 'Angulaire', linear: 'Linéaire', resistance: 'Résistance', damping: 'Amortissement',
  gunfire: 'Tir', stick_shaker: 'Vibreur manche', turret: 'Tourelle', light_amplification: 'Amplification lumière',
  x: 'X', y: 'Y', z: 'Z',
};

const humanize = (k) => k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const label = (key) => LABELS[key] ?? humanize(key);

/** Titre + contexte lisibles pour un chemin : 'vehicle.state.power.engines' → {title:'Moteurs', context:'Énergie'} */
export function describePath(path) {
  const segs = path.split('.');
  const named = segs.filter((s) => !/^\d+$/.test(s));
  const idx = segs.filter((s) => /^\d+$/.test(s)).map((n) => `#${Number(n) + 1}`).join(' ');
  const last = named[named.length - 1];
  const parent = named[named.length - 2];
  return { title: `${label(last)}${idx ? ' ' + idx : ''}`, context: parent ? label(parent) : '' };
}

// ---- énumérations ----
const ENUM_FR = {
  SPACESHIP: 'Vaisseau', GROUND: 'Terrestre', GRAVLEV: 'Gravlev', BOAT: 'Bateau',
  OPENED: 'Ouverte', CLOSED: 'Fermée', LOCKED: 'Verrouillée', UNLOCKED: 'Déverrouillée',
  RETRACTED: 'Rentré', DEPLOYED: 'Sorti', DEPLOYING: 'Sortie…', RETRACTING: 'Rentrée…',
  NOMINAL: 'Nominal', OFF: 'Éteint', MINOR_ON: 'Mineur', MINOR_FLASHING: 'Mineur !', MAJOR_ON: 'Majeur', MAJOR_FLASHING: 'Majeur !',
  NAVIGATION: 'NAV', SCM: 'SCM', STEALTH: 'Furtif', DECOY: 'Leurres', NOISE: 'Bruiteurs',
  ON_FOOT: 'À pied', EVA: 'EVA', SEATED: 'Assis', PILOT: 'Pilote', GUNNER: 'Artilleur', CREW: 'Équipage', UNSPECIFIED: '—',
  // 5.0
  INACTIVE: 'Inactif', FLIGHT: 'Pilotage', COMBAT: 'Combat', TURRET: 'Tourelle', MISSILE: 'Missiles', SCANNING: 'Scan', MINING: 'Minage',
  QUANTUM_NAVIGATION: 'Navigation quantique', REFUEL: 'Ravitaillement', SALVAGE: 'Récupération',
  IDLE: 'Prêt', ALIGNING: 'Alignement', TRAVELING: 'En saut', COOLDOWN: 'Refroidissement',
  FRONT_END: 'Menu principal', LOADING: 'Chargement', IN_GAME: 'En jeu',
};
export const enumFr = (v) => { const s = SCTelemetry.short(v); return ENUM_FR[s] ?? humanize(String(s).toLowerCase()); };
export function enumLevel(v) {
  const s = SCTelemetry.short(v);
  if (/^MAJOR/.test(s)) return 'crit';
  if (/^MINOR/.test(s)) return 'warn';
  if (s === 'NOMINAL' || s === 'DEPLOYED' || s === 'OPENED' || s === 'UNLOCKED') return 'ok';
  if (s === 'OFF' || s === 'UNSPECIFIED') return 'off';
  return 'info';
}

// ---- nombres ----
const UNITS = {
  speed: 'm/s', heading: '°', altitude: 'm', radar_altitude: 'm', vertical_speed_indicator: 'm/s', external_temperature: '°C',
  heart_rate: 'bpm', gravity: 'G', ambient_radiation_rate: 'R/s', uec_balance: 'aUEC',
  eta_seconds: 's', remaining_distance_m: 'm', fps: 'i/s', frame_time_ms: 'ms', main_thread_ms: 'ms', render_thread_ms: 'ms', gpu_ms: 'ms',
  used_mb: 'Mo', budget_mb: 'Mo', ping_ms: 'ms', packet_loss_percent: '%', bits_per_second_in: 'bit/s', bits_per_second_out: 'bit/s',
  min_frame_time_ms: 'ms', max_frame_time_ms: 'ms',
};
// clés dont la valeur est une fraction 0–1 → affichées en %
const FRACTION_KEYS = new Set(['health', 'level', 'faces', 'hydrogen_fuel', 'quantum_fuel', 'reserves', 'output', 'oxygen', 'spool_ratio', 'calibration_ratio']);

export function fmtNumber(v) {
  if (v === NO_READING || Math.abs(v) >= 1e30) return '—';
  const a = Math.abs(v);
  // très petites valeurs (densité dans le vide, flottants résiduels…) : pas de « 0,0000000012 »
  if (a > 0 && a < 1e-6) return '0';
  if (a > 0 && a < 1e-3) {
    const e = Math.floor(Math.log10(a)), m = v / 10 ** e;
    const sup = String(e).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]);
    return `${m.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}·10${sup}`;
  }
  if (a > 0 && a < 0.01) return v.toLocaleString('fr-FR', { maximumSignificantDigits: 2 });
  const d = Number.isInteger(v) ? 0 : a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Décrit comment afficher une valeur quelconque : {kind, text, unit, p, level} */
export function describeValue(path, v) {
  const key = path.split('.').filter((s) => !/^\d+$/.test(s)).pop();
  if (v === undefined || v === null) return { kind: 'none', text: '—', unit: '', level: 'off' };
  if (typeof v === 'object' && 'current' in v && 'max' in v) {
    const p = ratio(v);
    return { kind: 'ratio', p: p ?? 0, text: p == null ? '—' : String(Math.round(p * 100)), unit: '%', level: 'info',
      sub: `${fmtNumber(v.current)} / ${fmtNumber(v.max)}` };
  }
  if (typeof v === 'object' && 'enabled' in v && 'active' in v) {
    return v.active ? { kind: 'lamp', text: 'Actif', unit: '', level: 'ok' }
      : v.enabled ? { kind: 'lamp', text: 'Disponible', unit: '', level: 'info' }
        : { kind: 'lamp', text: 'Indisponible', unit: '', level: 'off' };
  }
  if (typeof v === 'boolean') return { kind: 'lamp', text: v ? 'Oui' : 'Non', unit: '', level: v ? 'ok' : 'off' };
  if (typeof v === 'number') {
    if (key === 'atmospheric_density') {
      const d = Math.abs(v) < 1e-4 ? 0 : v;
      return { kind: 'number', text: d === 0 ? '0' : fmtNumber(d), unit: '', level: 'info',
        sub: d === 0 ? 'Vide spatial' : d < 0.1 ? 'Atmosphère ténue' : '' };
    }
    if (FRACTION_KEYS.has(key) && v >= 0 && v <= 1.0001) {
      return { kind: 'ratio', p: clamp(v, 0, 1), text: String(Math.round(v * 100)), unit: '%', level: 'info' };
    }
    return { kind: 'number', text: fmtNumber(v), unit: UNITS[key] ?? '', level: 'info' };
  }
  if (typeof v === 'string' && /^[A-Z0-9_]+$/.test(v) && v.includes('_')) {
    return { kind: 'text', text: enumFr(v), unit: '', level: enumLevel(v) };
  }
  if (typeof v === 'string') return { kind: 'text', text: v || '—', unit: '', level: 'info' };
  return { kind: 'text', text: JSON.stringify(v), unit: '', level: 'info' };
}

// ---- inventaire des variables ----
const isComposite = (o) => o && typeof o === 'object' && !Array.isArray(o)
  && (('current' in o && 'max' in o) || ('enabled' in o && 'active' in o));

/** Toutes les variables « feuilles » sous les préfixes donnés : Map(chemin → valeur). */
export function flatten(frame, prefixes) {
  const out = new Map();
  const walk = (v, path) => {
    if (v === null || v === undefined) return;
    if (typeof v !== 'object' || isComposite(v)) { out.set(path, v); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}.${i}`)); return; }
    for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  };
  for (const p of prefixes) walk(getPath(frame, p), p);
  return out;
}

/** Échappe un texte pour l'insérer dans du HTML (noms de joueurs, textes du Game.log…). */
export const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
