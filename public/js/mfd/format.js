// Libellés (anglais / français), formatage des valeurs et inventaire des variables d'une frame.
import { SCTelemetry, NO_READING, getPath } from '../sc-telemetry.js';
import { T, LOCALE } from '../i18n.js';
import { smooth } from './motion.js';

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
  if (name === '--p') return smooth(el, name, Number(v)); // jauges : lissées par l'horloge commune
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
  operator_mode: T('Operator Mode', 'Mode de poste'), location: T('Location', 'Lieu'), hierarchy: T('Hierarchy', 'Hiérarchie'), jurisdiction: T('Jurisdiction', 'Juridiction'), armistice_zone: T('Armistice Zone', "Zone d'armistice"),
  tracked_contract: T('Tracked Contract', 'Contrat suivi'), details: T('Details', 'Détails'), revision: T('Revision', 'Révision'), contract_id: T('Contract ID', 'Id du contrat'), title: T('Title', 'Titre'), giver_name: T('Contractor', 'Donneur'),
  current_objective: T('Current Objective', 'Objectif en cours'), text: T('Text', 'Texte'), objectives_completed: T('Objectives Completed', 'Objectifs terminés'), objectives_total: T('Objectives Total', 'Objectifs au total'),
  ends_at_unix_ms: T('Deadline', 'Échéance'), crime_stat: 'CrimeStat', player_name: T('Player', 'Joueur'), display_name: T('Name', 'Nom'), id: 'Id',
  quantum_travel: T('Quantum Travel', 'Saut quantique'), spool_ratio: 'Spool', calibration_ratio: 'Calibration', destination: 'Destination',
  eta_seconds: T('Arrival in', 'Arrivée dans'), remaining_distance_m: T('Remaining Distance', 'Distance restante'), header: T('Header', 'En-tête'), sequence: T('Frame No.', 'N° de frame'),
  game_time_unix_ms: T('Game Time', 'Heure du jeu'), game: T('Game', 'Jeu'), menu_open: T('Menu Open', 'Menu ouvert'), game_mode: T('Game Mode', 'Mode de jeu'), debug: T('Debug Info', 'Diagnostic'),
  fps: 'FPS', frame_time_ms: T('Frame Time', 'Temps de frame'), main_thread_ms: T('Main Thread', 'Thread principal'), render_thread_ms: T('Render Thread', 'Thread de rendu'), gpu_ms: 'GPU',
  vram: T('VRAM', 'Mémoire vidéo'), used_mb: T('Used', 'Utilisée'), budget_mb: 'Budget', network: T('Network', 'Réseau'), ping_ms: 'Ping', packet_loss_percent: T('Packet Loss', 'Perte de paquets'),
  bits_per_second_in: T('Bandwidth In', 'Débit entrant'), bits_per_second_out: T('Bandwidth Out', 'Débit sortant'), server: T('Server', 'Serveur'), min_frame_time_ms: T('Min Frame', 'Frame mini'),
  max_frame_time_ms: T('Max Frame', 'Frame maxi'), hitch_count: T('Hitches', 'Saccades'), universe_time_unix_ms: T('Universe Time', "Heure de l'univers"), shard_id: T('Shard ID', 'Id de shard'), shard_name: 'Shard',
  actor: T('Character', 'Personnage'), vitals: T('Vitals', 'Signes vitaux'), state: T('State', 'État'), environment: T('Environment', 'Environnement'),
  health: T('Health', 'Santé'), oxygen: T('Oxygen', 'Oxygène'), hunger: 'Nutrition', thirst: T('Hydration', 'Hydratation'), body_temperature: T('Body Temp', 'Temp. corporelle'),
  heart_rate: T('Heart Rate', 'Rythme cardiaque'), gravity: T('Gravity', 'Gravité'), pressure: T('Pressure', 'Pression'), intoxication_level: T('Blood Drug Level', 'Intoxication'),
  locomotion: T('Movement', 'Déplacement'), crew_role: T('Crew Role', 'Poste'), seat_name: T('Seat', 'Siège'), uec_balance: T('Balance', 'Solde'),
  external_temperature: T('Ext Temp', 'Temp. extérieure'), ambient_radiation_rate: 'Radiation', breathable_atmosphere: T('Atmosphere', 'Atmosphère'),
  vehicle: T('Vehicle', 'Véhicule'), name: T('Name', 'Nom'), class_name: T('Class', 'Classe'), manufacturer: T('Manufacturer', 'Constructeur'), type: 'Type',
  lights_enabled: T('Headlights', 'Feux'), doors: T('Doors', 'Portes'), open_state: T('Open State', 'Ouverture'), lock_state: T('Lock', 'Verrou'),
  shields: T('Shields', 'Boucliers'), level: T('Level', 'Niveau'), faces: T('Face', 'Face'), master_mode: T('Master Mode', 'Mode maître'), mode: 'Mode', spooled: T('Spooled', 'Prêt'),
  power: T('Power', 'Énergie'), powerplants: T('Power Plants', 'Générateurs'), engines: T('Thrusters', 'Moteurs'), weapons: T('Weapons', 'Armes'), coolers: T('Coolers', 'Refroidisseurs'),
  life_support: T('Life Support', 'Survie'), gravity_generators: T('Gravity Generators', 'Gravité artificielle'), sensors: T('Sensors', 'Capteurs'),
  shield_generators: T('Shield Generators', 'Gén. boucliers'), shield_emitters: T('Shield Emitters', 'Émetteurs boucliers'),
  annunciators: T('Annunciators', 'Voyants'), pwr: 'PWR', wpn: 'WPN', thr: 'THR', shld: 'SHLD', cool: 'COOL', qdrv: 'QDRV', radr: 'RADR',
  prox: 'PROX', hit: 'HIT', misl: 'MISL',
  flight: T('Flight', 'Pilotage'), is_landed: T('Landed', 'Posé'), gear: T('Landing Gear', 'Train'), vtol: 'VTOL', transformation: 'Transformation',
  instruments: 'Instruments', speed: T('Speed', 'Vitesse'), hydrogen_fuel: T('Hydrogen Fuel', 'Hydrogène'), quantum_fuel: T('Quantum Fuel', 'Carburant quantique'),
  g_meter: T('G-Meter', 'Accéléromètre'), current: T('Current', 'Actuel'), max: 'Max', boost: 'Boost', engaged: T('Engaged', 'Engagé'), output: T('Output', 'Puissance'),
  reserves: T('Reserves', 'Réserve'), critical: T('Critical', 'Critique'), altitude: 'Altitude', radar_altitude: T('Radar Altitude', 'Altitude radar'),
  vertical_speed_indicator: T('Vertical Speed', 'Vitesse verticale'), atmospheric_density: T('Atmo Density', 'Densité atm.'), heading: T('Heading', 'Cap'),
  settings: T('Settings', 'Réglages'), ifcs_coupled: T('Coupled', 'Couplé'), ifcs_esp: 'ESP', ifcs_gravity_compensation: T('Gravity Compensation', 'Compensation gravité'),
  ifcs_g_safe: 'G-Safe', ifcs_cruise_mode: T('Cruise Mode', 'Croisière'), ifcs_speed_limiter: T('Speed Limiter', 'Limiteur'), ifcs_proximity_assist: T('Proximity Assist', 'Assist. proximité'),
  ifcs_proximity_assist_landing: T('Landing Assist', 'Assist. atterrissage'), ifcs_stability: T('Stability', 'Stabilité'), ifcs_core: 'IFCS',
  ifcs_wind_compensation: T('Wind Compensation', 'Compensation vent'), ifcs_command_behaviour: T('Command Behavior', 'Comportement commandes'),
  ifcs_spacebreak_enables_boost: T('Space Brake Uses Boost', 'Frein → boost'), ifcs_g_safe_disabled_by_boost: T('Boost Disables G-Safe', 'Boost coupe G-Safe'),
  advanced_hud_enabled_scm: T('Advanced HUD in SCM', 'HUD avancé SCM'), advanced_hud_enabled_nav: T('Advanced HUD in NAV', 'HUD avancé NAV'), advanced_hud_labels: T('HUD Labels', 'Étiquettes HUD'),
  course_prediction: T('Course Prediction', 'Prédiction trajectoire'), flight_light_amplification: T('Light Amplification', 'Amplification lumière'),
  fallback_convergence_distance: T('Fallback Convergence', 'Convergence par défaut'), magnified_ui: T('Magnified UI', 'Interface agrandie'), precision_lines: T('Precision Lines', 'Lignes de précision'),
  staggered_fire: T('Staggered Fire', 'Tir décalé'), use_lag_pips: T('Lag PIPs', 'Pips de retard'), use_single_pips: T('Single PIPs', 'Pip unique'), use_fading_pips: T('Fading PIPs', 'Pips estompés'),
  gimbals_locked: T('Gimbals Locked', 'Cardans verrouillés'), preset_index: T('Preset No.', 'Préréglage n°'), preset_name: T('Preset', 'Préréglage'),
  is_powered: T('Powered', 'Alimentée'), ready_to_fire: T('Ready to Fire', 'Prête'), contained_in_preset: T('In Preset', 'Dans le préréglage'),
  countermeasures: T('Countermeasures', 'Contre-mesures'), amount: T('Amount', 'Quantité'),
  force_feedback: T('Force Feedback', 'Retour de force'), angular: T('Angular', 'Angulaire'), linear: T('Linear', 'Linéaire'), resistance: T('Resistance', 'Résistance'), damping: T('Damping', 'Amortissement'),
  gunfire: T('Gunfire', 'Tir'), stick_shaker: T('Stick Shaker', 'Vibreur manche'), turret: T('Turret', 'Tourelle'), light_amplification: T('Light Amplification', 'Amplification lumière'),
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
  SPACESHIP: T('Spaceship', 'Vaisseau'), GROUND: T('Ground Vehicle', 'Terrestre'), GRAVLEV: 'Gravlev', BOAT: T('Boat', 'Bateau'),
  OPENED: T('Open', 'Ouverte'), CLOSED: T('Closed', 'Fermée'), LOCKED: T('Locked', 'Verrouillée'), UNLOCKED: T('Unlocked', 'Déverrouillée'),
  RETRACTED: T('Retracted', 'Rentré'), DEPLOYED: T('Deployed', 'Sorti'), DEPLOYING: T('Deploying…', 'Sortie…'), RETRACTING: T('Retracting…', 'Rentrée…'),
  NOMINAL: 'Nominal', OFF: T('Off', 'Éteint'), MINOR_ON: T('Minor', 'Mineur'), MINOR_FLASHING: T('Minor!', 'Mineur !'), MAJOR_ON: T('Major', 'Majeur'), MAJOR_FLASHING: T('Major!', 'Majeur !'),
  NAVIGATION: 'NAV', SCM: 'SCM', STEALTH: T('Stealth', 'Furtif'), DECOY: T('Decoy', 'Leurres'), NOISE: T('Noise', 'Bruiteurs'),
  ON_FOOT: T('On Foot', 'À pied'), EVA: 'EVA', SEATED: T('Seated', 'Assis'), PILOT: T('Pilot', 'Pilote'), GUNNER: T('Gunner', 'Artilleur'), CREW: T('Crew', 'Équipage'), UNSPECIFIED: '—',
  // 5.0
  INACTIVE: T('Inactive', 'Inactif'), FLIGHT: T('Flight', 'Pilotage'), COMBAT: 'Combat', TURRET: T('Turret', 'Tourelle'), MISSILE: 'Missiles', SCANNING: T('Scanning', 'Scan'), MINING: T('Mining', 'Minage'),
  QUANTUM_NAVIGATION: T('Quantum Navigation', 'Navigation quantique'), REFUEL: T('Refueling', 'Ravitaillement'), SALVAGE: T('Salvage', 'Récupération'),
  IDLE: T('Ready', 'Prêt'), ALIGNING: T('Aligning', 'Alignement'), TRAVELING: T('Traveling', 'En saut'), COOLDOWN: T('Cooldown', 'Refroidissement'),
  FRONT_END: T('Main Menu', 'Menu principal'), LOADING: T('Loading', 'Chargement'), IN_GAME: T('In Game', 'En jeu'),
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
  eta_seconds: 's', remaining_distance_m: 'm', fps: T('fps', 'i/s'), frame_time_ms: 'ms', main_thread_ms: 'ms', render_thread_ms: 'ms', gpu_ms: 'ms',
  used_mb: T('MB', 'Mo'), budget_mb: T('MB', 'Mo'), ping_ms: 'ms', packet_loss_percent: '%', bits_per_second_in: 'bit/s', bits_per_second_out: 'bit/s',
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
    return `${m.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}·10${sup}`;
  }
  if (a > 0 && a < 0.01) return v.toLocaleString(LOCALE, { maximumSignificantDigits: 2 });
  const d = Number.isInteger(v) ? 0 : a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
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
    return v.active ? { kind: 'lamp', text: T('Active', 'Actif'), unit: '', level: 'ok' }
      : v.enabled ? { kind: 'lamp', text: T('Available', 'Disponible'), unit: '', level: 'info' }
        : { kind: 'lamp', text: T('Unavailable', 'Indisponible'), unit: '', level: 'off' };
  }
  if (typeof v === 'boolean') return { kind: 'lamp', text: v ? T('Yes', 'Oui') : T('No', 'Non'), unit: '', level: v ? 'ok' : 'off' };
  if (typeof v === 'number') {
    if (key === 'atmospheric_density') {
      const d = Math.abs(v) < 1e-4 ? 0 : v;
      return { kind: 'number', text: d === 0 ? '0' : fmtNumber(d), unit: '', level: 'info',
        sub: d === 0 ? T('Vacuum', 'Vide spatial') : d < 0.1 ? T('Thin atmosphere', 'Atmosphère ténue') : '' };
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
