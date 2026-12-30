// Fake Star Citizen client: a gRPC server implementing GameTelemetryService with plausible data (every field of the
// schema), plus startMockSession(): a fake Game.log session for the Session tab (used by the bridge with --mock).
// Lets the bridge and the pages be developed without the game running.
// Standalone:  node server/mock-game.js [port]   (default 2943)
// Actions: the real 5.0 list (server/actions-5.0.json, from `npm run list-actions`); only a few have a visible effect.
import * as grpc from '@grpc/grpc-js';
import { T } from './i18n.js';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { GameTelemetryService } from './proto.js';

const E = {
  dep: (s) => `VEHICLE_COMPONENT_DEPLOYMENT_STATE_${s}`,
  ann: (s) => `ANNUNCIATOR_STATE_${s}`,
  mode: (s) => `VEHICLE_MASTER_MODE_${s}`,
  evt: (s) => `GAME_EVENT_TYPE_ACTOR_${s}`,
};

// Liste réelle relevée sur la PTU 5.0.205.26720 (ListTriggerableActions, 191 actions, 2026-12-18).
const MOCK_ACTIONS = JSON.parse(fs.readFileSync(new URL('./actions-5.0.json', import.meta.url), 'utf8'));

// Démonstration : un Cutlass Black en vol en atmosphère, toutes les variables du schéma remplies, avec des
// valeurs vivantes (boost, impacts sur les boucliers, verrouillage missile, tirs) pour des captures d'écran parlantes.
// Démo : un saut quantique de 40 s toutes les 150 s (horloge commune aux frames et à la fausse session Game.log).
const QT_PERIOD = 150, QT_START = 60, QT_LEN = 40;
// Autour du saut : passage en mode NAV (boucliers coupés, qui se vident comme en jeu), puis retour en SCM. Ensuite deux gros impacts
// (coque sous 50 %, puis sous 25 %) et réparation : avertissement de santé, journal de combat.
const NAV_START = 44, NAV_END = 106, HURT_AT = 116, CRIT_AT = 127, FIXED_AT = 139;
// Un aller, un retour : microTech ↔ MIC-L1 (vrais identifiants et vraie distance, pour la carte).
const QT_PLACES = [{ id: 'Stanton4', name: 'microTech' }, { id: 'RR_MIC_L1', name: 'MIC-L1 Shallow Frontier Station' }];
const QT_DIST = 4.341e9, QT_CRUISE = QT_DIST / (QT_LEN - 3); // m, m/s
const qtLeg = (now = Date.now()) => { const back = Math.floor(now / 1000 / QT_PERIOD) % 2; return { from: QT_PLACES[back], to: QT_PLACES[1 - back] }; };
const qtPhase = (now = Date.now()) => (now / 1000) % QT_PERIOD;
/** Vitesse pendant le saut (m/s) ou null hors saut : accélération 4 s, croisière ~0,6 c, décélération 3 s. */
/** Bloc vehicle.state.quantum_travel (5.0) synchronisé avec la démo : alignement 8 s avant, refroidissement 12 s après. */
function qtBlock(now = Date.now()) {
  const p = qtPhase(now) - QT_START, { to } = qtLeg(now), dest = { id: to.id, display_name: to.name };
  const st = (k) => `QUANTUM_TRAVEL_STATE_${k}`;
  if (p >= -8 && p < 0) {
    const r = (p + 8) / 8;
    return { state: st('ALIGNING'), spool_ratio: Math.min(1, r * 1.6), calibration_ratio: r, destination: dest };
  }
  if (p >= 0 && p < QT_LEN) {
    return { state: st('TRAVELING'), spool_ratio: 1, calibration_ratio: 1, destination: dest,
      eta_seconds: QT_LEN - p, remaining_distance_m: Math.max(1000, (QT_LEN - 3 - p) * QT_CRUISE) };
  }
  if (p >= QT_LEN && p < QT_LEN + 12) return { state: st('COOLDOWN'), spool_ratio: 0, calibration_ratio: 0 };
  return { state: st('IDLE'), spool_ratio: 0, calibration_ratio: 0 };
}
const inQt = (now = Date.now()) => { const p = qtPhase(now) - QT_START; return p >= 0 && p < QT_LEN; };

function qtSpeed(now = Date.now()) {
  const p = qtPhase(now) - QT_START;
  if (p < 0 || p >= QT_LEN) return null;
  const cruise = QT_CRUISE;
  return p < 4 ? 3e4 + (cruise * p) / 4 : p > QT_LEN - 3 ? 3e4 + (cruise * (QT_LEN - p)) / 3 : cruise;
}

/** actor.state.location.hierarchy : système seul pendant le saut, comme en jeu. */
function mockPlace(seated, now = Date.now()) {
  const system = ['StantonSolarSystem', 'Stanton System'], { from, to } = qtLeg(now), p = qtPhase(now) - QT_START;
  if (!seated) return [system, ['Stanton4', 'microTech'], ['RR_MIC_LEO', 'Port Tressler']];
  if (p >= 0 && p < QT_LEN) return [system];
  const at = p < 0 ? from : to;
  return [system, [at.id, at.name]];
}

// --mock-jump : passages de jump point à la chaîne (12 s devant le portail, 92 s de tunnel), comme relevé en jeu (test/jump-tunnel.json) :
// vitesse figée, pic de G, carburant quantique qui baisse, système suivant annoncé 12 s avant la sortie.
const JUMPS = [['Nyx', 'RR_JP_NyxCastra', 'Stanton'], ['Stanton', 'RR_JP_StantonPyro', 'Pyro'], ['Pyro', 'RR_JP_PyroNyx', 'Nyx']];
export function applyJump(f, t) {
  const v = f.vehicle?.state, p = (t % 104) - 12, [from, gate, to] = JUMPS[Math.floor(t / 104) % JUMPS.length];
  if (!v) return f;
  const i = v.flight.instruments, sys = p < 80 ? from : to;
  f.actor.state.location.hierarchy = [{ id: `${sys}SolarSystem`, display_name: `${sys} System` }, ...(p < -4 ? [{ id: gate, display_name: `${to} Gateway` }] : [])];
  f.actor.state.location.jurisdiction = null;
  v.quantum_travel = { state: 'QUANTUM_TRAVEL_STATE_IDLE', spool_ratio: 0, calibration_ratio: 0 };
  v.health = 1;
  if (p < 0) return f;
  i.speed = 1200;
  i.g_meter.current = p < 1 ? 204 : 3 + Math.abs(Math.sin(t)) * 8;
  i.quantum_fuel = 0.88 - Math.max(0, p - 5) * 0.0028;
  return f;
}

export function createMockGame() {
  const t0 = Date.now();
  const s = {
    seq: 0,
    seated: false,
    pendingEvents: [],
    power: true,
    lights: true,
    gearDown: false,
    gearMoveUntil: 0,
    coupled: true,
    gsafe: true,
    esp: true,
    cruise: false,
    mode: 'SCM',
    spooledAt: 0,
    phase: null, autoNav: false,
    shieldK: 1, frameAt: 0, // remplissage des boucliers : se vident en 6,5 s (NAV), remontent en 2 s
    landed: false,
    decoys: 12,
    noise: 6,
    lastTrigger: new Map(),
  };

  setTimeout(() => {
    s.seated = true;
    s.pendingEvents.push(E.evt('ENTER_SEAT'));
  }, 1500);
  s.pendingEvents.push(E.evt('SPAWN'));

  const wave = (t, period, phase = 0) => Math.sin((t / period + phase) * 2 * Math.PI);
  const pulse = (t, period, len, phase = 0) => ((t + phase) % period) < len; // vrai pendant `len` s toutes les `period` s
  let lockWasOn = false;

  function frame() {
    const t = (Date.now() - t0) / 1000;
    const events = s.pendingEvents.splice(0).map((type) => ({ type }));
    const ph = qtPhase(), crossed = (at) => s.phase != null && s.phase < at && ph >= at;
    if (s.seated && !s.landed && s.power && crossed(NAV_START) && s.mode === 'SCM') { effects.v_master_mode_cycle(); s.autoNav = true; }
    if (crossed(NAV_END) && s.autoNav) { if (s.mode !== 'SCM') effects.v_master_mode_cycle(); s.autoNav = false; }
    s.phase = ph;
    const hull = s.landed || ph < HURT_AT || ph >= FIXED_AT ? 0.78 : ph < CRIT_AT ? 0.44 : 0.21;
    const bigHit = !s.landed && [HURT_AT, CRIT_AT].some((at) => ph >= at && ph < at + 1.6);
    const boosting = !s.landed && pulse(t, 24, 5, 8);
    const firing = s.seated && !s.landed && s.mode === 'SCM' && pulse(t, 9, 2.2, 3);
    const hit = bigHit || (!s.landed && !inQt() && pulse(t, 31, 1.6, 12));
    const lock = !s.landed && !inQt() && pulse(t, 47, 6, 30);
    if (lock && !lockWasOn && s.decoys > 2) s.decoys -= 2; // leurres largués au verrouillage
    lockWasOn = lock;
    if (s.decoys < 4) s.decoys = 12;

    const actor = {
      vitals: {
        health: { current: 86, max: 90 }, // blessures : santé max limitée à 90
        oxygen: { current: 92 + wave(t, 40) * 2, max: 100 },
        hunger: { current: 58, max: 100 },
        thirst: { current: 26, max: 100 },               // « Soif » : alimente le widget Conditions
        body_temperature: { current: 37.1 + wave(t, 60) * 0.15, max: 42 },
        heart_rate: 78 + wave(t, 6) * 4 + (boosting ? 14 : 0) + (lock ? 22 : 0),
        gravity: s.landed ? 0.96 : 1.0,
        pressure: 1.0,
        intoxication_level: 0,
      },
      state: {
        locomotion: s.seated ? 'ACTOR_LOCOMOTION_STATE_SEATED' : 'ACTOR_LOCOMOTION_STATE_ON_FOOT',
        crew_role: s.seated ? 'ACTOR_CREW_ROLE_PILOT' : 'ACTOR_CREW_ROLE_UNSPECIFIED',
        seat_name: s.seated ? 'Seat_Pilot' : '',
        uec_balance: 1284560,
        // 5.0
        operator_mode: !s.seated ? 'ACTOR_OPERATOR_MODE_INACTIVE' : inQt() ? 'ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION'
          : s.mode === 'SCM' && pulse(t, 9, 2.2, 3) ? 'ACTOR_OPERATOR_MODE_COMBAT' : 'ACTOR_OPERATOR_MODE_FLIGHT',
        location: {
          hierarchy: mockPlace(s.seated).map(([id, display_name]) => ({ id, display_name })),
          jurisdiction: { id: 'microTech', display_name: 'microTech' },
          armistice_zone: !s.seated,
        },
        tracked_contract: {
          revision: 3,
          details: {
            contract_id: 'demo', title: T('Elimination: Pirate Cell near Clio', 'Élimination : cellule pirate près de Clio'), giver_name: 'Crusader Security',
            current_objective: { text: T('Neutralize Hostile Targets (3/5)', 'Neutraliser les cibles hostiles (3/5)') }, objectives_completed: 2, objectives_total: 4,
            ends_at_unix_ms: t0 + 45 * 60e3,
          },
        },
        crime_stat: pulse(t, 120, 40, 70) ? 2 : 0,
        player_name: T('Pilot', 'Pilote'),
      },
      environment: {
        external_temperature: 21.4 + wave(t, 90) * 0.3,
        ambient_radiation_rate: 0.18 + wave(t, 25) * 0.03,  // légère exposition : condition « radiations »
        breathable_atmosphere: true,
      },
    };
    const header = { sequence: ++s.seq, game_time_unix_ms: Date.now() };
    const game = {
      state: 'GAME_STATE_IN_GAME', menu_open: false, game_mode: 'SC_Default',
      debug: {
        fps: 58 + wave(t, 11) * 6, frame_time_ms: 1000 / (58 + wave(t, 11) * 6), main_thread_ms: 12.5 + wave(t, 9) * 2,
        render_thread_ms: 9.8 + wave(t, 7) * 1.5, gpu_ms: 14.2 + wave(t, 13) * 2,
        vram: { used_mb: 9800 + Math.round(wave(t, 40) * 300), budget_mb: 12000 },
        network: { ping_ms: 38 + Math.abs(wave(t, 17)) * 14, packet_loss_percent: pulse(t, 60, 4, 20) ? 1.5 : 0, bits_per_second_in: 420000, bits_per_second_out: 96000 },
        server: { fps: 22 + wave(t, 23) * 6, min_frame_time_ms: 31, max_frame_time_ms: 96, hitch_count: 3 },
        universe_time_unix_ms: Date.now(), shard_id: 'pub_euw1b_11218823_042', shard_name: 'EUW1B-042',
      },
    };
    if (!s.seated) return { header, game, actor, events: { events } };

    const now = Date.now();
    const gearMoving = now < s.gearMoveUntil;
    const gear = gearMoving
      ? E.dep(s.gearDown ? 'DEPLOYING' : 'RETRACTING')
      : E.dep(s.gearDown ? 'DEPLOYED' : 'RETRACTED');
    s.landed = s.gearDown && !gearMoving;
    const nav = s.mode === 'NAVIGATION';
    const qt = s.landed ? null : qtSpeed();
    const speed = qt ?? (s.landed ? 0 : (nav ? 950 + wave(t, 30) * 120 : 215 + wave(t, 18) * 45) + (boosting ? 70 : 0));
    const shieldsOn = s.power && !nav;
    s.shieldK = Math.max(0, Math.min(1, s.shieldK + (s.frameAt ? (now - s.frameAt) / 1000 : 0) * (shieldsOn ? 0.5 : -1 / 6.5)));
    s.frameAt = now;
    const base = 0.84 + wave(t, 20) * 0.06;
    const faces = [0, 1, 2, 3].map((i) => {
      const dmg = shieldsOn && hit && i === 0 ? 0.35 : 0;                   // impact sur l'avant
      return Math.max(0, Math.min(1, base + [0.1, -0.12, 0.04, -0.22][i] + wave(t, 11, i / 4) * 0.04 - dmg)) * s.shieldK;
    });
    const shieldLevel = faces.reduce((a, b) => a + b, 0) / 4;
    const ann = (x) => E.ann(x);
    const reserves = boosting ? Math.max(0.08, 0.9 - ((t + 8) % 24) * 0.16) : Math.min(1, 0.55 + ((t + 8) % 24 - 5) * 0.03);
    const altitude = s.landed ? 2.4 : 4200 + wave(t, 70) * 450;

    return {
      header, game,
      actor,
      events: { events },
      vehicle: {
        state: {
          name: 'DRAK_Cutlass_Black_9876543210',
          class_name: 'DRAK_Cutlass_Black',
          manufacturer: 'Drake Interplanetary',
          type: 'VEHICLE_TYPE_SPACESHIP',
          lights_enabled: s.lights,
          doors: { open_state: `DOOR_OPEN_STATE_${s.doorsOpen ? 'OPENED' : 'CLOSED'}`, lock_state: `DOOR_LOCK_STATE_${s.doorsUnlocked ? 'UNLOCKED' : 'LOCKED'}` },
          annunciators: {
            pwr: s.power ? ann('NOMINAL') : ann('OFF'),
            wpn: !s.power ? ann('OFF') : firing ? ann('MINOR_ON') : ann('NOMINAL'),
            thr: !s.power ? ann('OFF') : boosting ? ann('MINOR_FLASHING') : ann('NOMINAL'),
            shld: !shieldsOn ? ann('OFF') : hit ? ann('MAJOR_FLASHING') : faces.some((f) => f < 0.6) ? ann('MINOR_ON') : ann('NOMINAL'),
            cool: !s.power ? ann('OFF') : boosting ? ann('MINOR_ON') : ann('NOMINAL'),
            qdrv: nav ? ann('NOMINAL') : ann('OFF'),
            radr: s.power ? ann('NOMINAL') : ann('OFF'),
            prox: s.landed ? ann('OFF') : altitude < 3800 ? ann('MINOR_FLASHING') : ann('OFF'),
            hit: hit ? ann('MAJOR_FLASHING') : ann('OFF'),
            misl: lock ? ann('MAJOR_FLASHING') : ann('OFF'),
          },
          flight: {
            state: { is_landed: s.landed, gear, vtol: E.dep((s.vtol ?? (s.landed || speed < 120)) ? 'DEPLOYED' : 'RETRACTED'), transformation: E.dep('RETRACTED') },
            settings: {
              ifcs_coupled: { enabled: true, active: s.coupled },
              ifcs_esp: { enabled: true, active: s.esp },
              ifcs_gravity_compensation: { enabled: true, active: true },
              ifcs_g_safe: { enabled: true, active: s.gsafe },
              ifcs_cruise_mode: { enabled: true, active: s.cruise },
              ifcs_spacebreak_enables_boost: true,
              ifcs_speed_limiter: { enabled: true, active: !boosting },
              ifcs_proximity_assist: { enabled: true, active: true },
              ifcs_proximity_assist_landing: { enabled: true, active: s.gearDown },
              ifcs_stability: { enabled: true, active: true },
              ifcs_core: { enabled: true, active: s.power },
              advanced_hud_enabled_scm: true,
              advanced_hud_enabled_nav: true,
              advanced_hud_labels: true,
              course_prediction: true,
              ifcs_wind_compensation: { enabled: true, active: true },
              ifcs_g_safe_disabled_by_boost: boosting,
              ifcs_command_behaviour: { enabled: true, active: false },
              flight_light_amplification: false,
            },
            instruments: {
              speed,
              hydrogen_fuel: Math.max(0.2, 0.71 - t / 7200),
              quantum_fuel: 0.88,
              g_meter: { current: s.landed ? 1 : 1.2 + Math.abs(wave(t, 7)) * (boosting ? 3.4 : 1.6), max: 9 },
              boost: { engaged: boosting, output: boosting ? 0.85 + wave(t, 1.3) * 0.15 : 0, reserves, critical: reserves < 0.15 },
              altitude,
              radar_altitude: s.landed ? 2.4 : altitude - 380 + wave(t, 13) * 60,
              vertical_speed_indicator: s.landed ? 0 : Math.cos((t / 70) * 2 * Math.PI) * 40,
              atmospheric_density: s.landed ? 0.98 : 0.62 - (altitude - 4200) / 20000,
              heading: (128 + t * 2.5) % 360,
            },
          },
          power: {
            powerplants: s.power, engines: s.power, weapons: s.power, coolers: s.power, life_support: s.power,
            gravity_generators: s.power, sensors: s.power, shield_generators: shieldsOn, shield_emitters: shieldsOn,
          },
          shields: { level: shieldLevel, faces },
          health: hull,
          master_mode: { mode: E.mode(s.mode), spooled: now > s.spooledAt },
          quantum_travel: qtBlock(now),
        },
      },
      weapons: {
        settings: {
          fallback_convergence_distance: true, magnified_ui: false, precision_lines: true, staggered_fire: true,
          use_lag_pips: true, use_single_pips: false, use_fading_pips: true, gimbals_locked: false,
        },
        preset_index: 1,
        preset_name: T('Assault', 'Assaut'),
        weapons: [
          ...[1, 2, 3, 4].map((i) => ({ name: `KLWE_LaserRepeater_S3_${400 + i}`, is_powered: s.power, ready_to_fire: s.power && !nav && !(firing && i > 2), contained_in_preset: true })),
          { name: 'BEHR_BallisticGatling_S2_501', is_powered: s.power, ready_to_fire: s.power && !nav, contained_in_preset: false },
          { name: 'BEHR_BallisticGatling_S2_502', is_powered: false, ready_to_fire: false, contained_in_preset: false },
        ],
        countermeasures: [
          { type: 'COUNTERMEASURE_TYPE_DECOY', amount: s.decoys },
          { type: 'COUNTERMEASURE_TYPE_NOISE', amount: s.noise },
        ],
      },
      force_feedback: {
        angular: { x: { resistance: 0.35 + wave(t, 5) * 0.1, damping: 0.4 }, y: { resistance: 0.3 + wave(t, 6) * 0.1, damping: 0.4 }, z: { resistance: 0.2, damping: 0.3 } },
        linear: { x: { resistance: 0.15, damping: 0.2 }, y: { resistance: 0.15, damping: 0.2 }, z: { resistance: boosting ? 0.6 : 0.25, damping: 0.25 } },
        gunfire: firing ? 0.6 + Math.abs(wave(t, 0.15)) * 0.4 : 0,
        stick_shaker: boosting && reserves < 0.3 ? 0.5 : 0,
      },
      turret: { light_amplification: false },
    };
  }

  const effects = {
    v_toggle_landing_system: () => { s.gearDown = !s.gearDown; s.gearMoveUntil = Date.now() + 4000; },
    v_deploy_landing_system: () => { if (!s.gearDown) effects.v_toggle_landing_system(); },
    v_retract_landing_system: () => { if (s.gearDown) effects.v_toggle_landing_system(); },
    v_vtol_toggle: () => { s.vtol = !s.vtol; },
    v_open_all_doors: () => { s.doorsOpen = true; },
    v_close_all_doors: () => { s.doorsOpen = false; },
    v_toggle_all_doors: () => { s.doorsOpen = !s.doorsOpen; },
    v_unlock_all_doors: () => { s.doorsUnlocked = true; },
    v_lock_all_doors: () => { s.doorsUnlocked = false; },
    v_toggle_all_doorlocks: () => { s.doorsUnlocked = !s.doorsUnlocked; },
    v_lights: () => { s.lights = !s.lights; },
    v_lights_on: () => { s.lights = true; },
    v_lights_off: () => { s.lights = false; },
    v_ifcs_vector_decoupling_toggle: () => { s.coupled = !s.coupled; },
    v_ifcs_vector_decoupling_on: () => { s.coupled = false; },
    v_ifcs_vector_decoupling_off: () => { s.coupled = true; },
    v_ifcs_toggle_gforce_safety: () => { s.gsafe = !s.gsafe; },
    v_ifcs_gsafe_on: () => { s.gsafe = true; },
    v_ifcs_gsafe_off: () => { s.gsafe = false; },
    v_ifcs_toggle_esp: () => { s.esp = !s.esp; },
    v_power_toggle: () => { s.power = !s.power; },
    v_power_set_on: () => { s.power = true; },
    v_power_set_off: () => { s.power = false; },
    v_master_mode_set_scm: () => { if (s.mode !== 'SCM') effects.v_master_mode_cycle(); },
    v_master_mode_set_nav: () => { if (s.mode === 'SCM') effects.v_master_mode_cycle(); },
    v_master_mode_cycle: () => { s.mode = s.mode === 'SCM' ? 'NAVIGATION' : 'SCM'; s.spooledAt = Date.now() + 2500; },
  };

  function trigger(req) {
    const action = MOCK_ACTIONS.find((a) => a.action_name === req.action_name);
    if (!action) return { status: 'TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION', message: `unknown action '${req.action_name}'` };
    if (req.hold_ms != null && !action.holdable) return { status: 'TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED', message: 'action is not holdable' };
    const last = s.lastTrigger.get(action.action_name) ?? 0;
    if (Date.now() - last < 200) return { status: 'TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED', message: 'debounced' };
    s.lastTrigger.set(action.action_name, Date.now());
    if (!s.seated && action.category.startsWith('spaceship')) return { status: 'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE', message: 'not seated' };
    effects[action.action_name]?.();
    return { status: 'TRIGGER_GAME_ACTION_STATUS_OK', message: '' };
  }

  return { frame, trigger, actions: MOCK_ACTIONS };
}

// passphrase : comme la 5.0 (exe du 05/12/2026), exige `authorization: Bearer <phrase>` sinon UNAUTHENTICATED.
export function startMockGame(port = 2943, { intervalMs = 50, log = console.log, passphrase = null, jump = false } = {}) {
  const game = createMockGame(), t0 = Date.now();
  const server = new grpc.Server();
  const denied = (call) => {
    if (!passphrase || call.metadata.get('authorization')[0] === `Bearer ${passphrase}`) return null;
    return { code: grpc.status.UNAUTHENTICATED, details: 'invalid or missing passphrase' };
  };
  server.addService(GameTelemetryService.service, {
    TelemetryStream(call) {
      const err = denied(call);
      if (err) { log('[mock-game] client refused (passphrase)'); call.emit('error', err); return; }
      log(`[mock-game] client connected`);
      // Comme le jeu (doc officielle) : `tracked_contract.details` envoyé une fois par révision et par client.
      let sentRevision = null;
      const timer = setInterval(() => {
        const f = jump ? applyJump(game.frame(), (Date.now() - t0) / 1000) : game.frame(), tc = f.actor?.state?.tracked_contract;
        if (tc?.details) { if (sentRevision === tc.revision) delete tc.details; else sentRevision = tc.revision; }
        call.write(f);
      }, intervalMs);
      const stop = () => clearInterval(timer);
      call.on('cancelled', stop);
      call.on('close', stop);
      call.on('error', stop);
    },
    ListTriggerableActions(call, cb) {
      const err = denied(call);
      if (err) return cb(err);
      cb(null, { actions: game.actions });
    },
    TriggerGameAction(call, cb) {
      const err = denied(call);
      if (err) return cb(err);
      const res = game.trigger(call.request);
      log(`[mock-game] trigger ${call.request.action_name}${call.request.hold_ms != null ? ` hold=${call.request.hold_ms}` : ''} → ${res.status}`);
      cb(null, res);
    },
  });
  return new Promise((resolve, reject) => {
    server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
      if (err) return reject(err);
      log(`[mock-game] fake GameTelemetryService on 127.0.0.1:${boundPort}${passphrase ? ' (passphrase required)' : ''}`);
      resolve({ server, port: boundPort });
    });
  });
}

// ---- fausse session (remplace la lecture de Game.log en mode --mock) : même interface que startGameLogWatcher
const MOCK_BUILD = { version: '5.0.202.46035', changelist: '13284307', env: 'ptu-sc-alpha-500-13284307-13189109', shard: 'ptu_euw1b_13284307_042' };
const MOCK_EVENTS = [ // tirés au hasard toutes les ~25 s ; noms de joueurs inventés
  [T('Hornet Mk II (Anvil) destroyed · combat · by Nova_Wing', 'Hornet Mk II (Anvil) détruit · combat · par Nova_Wing'), 'info', 'ship', 'ships'],
  [T('Gladius (Aegis) disabled · combat · by Raptor-7', 'Gladius (Aegis) neutralisé · combat · par Raptor-7'), 'info', 'ship', 'ships'],
  [T('New Objective: Neutralize Reinforcements', 'Nouvel objectif : Neutraliser les renforts'), 'info', 'data', 'contract'],
  [T('Objective Complete: Neutralize Scouts', 'Objectif terminé : Neutraliser les éclaireurs'), 'ok', 'check', 'contract'],
  [T('Hangar Request Completed', 'Demande de hangar acceptée'), 'ok', 'ship', 'travel'],
  [T('Refinery Work Order completed at Port Tressler', 'Raffinage terminé à Port Tressler'), 'ok', 'reactor', 'money'],
  [T('Arrow (Anvil) destroyed · collision', 'Arrow (Anvil) détruit · collision'), 'info', 'ship', 'ships'],
  [T('Cutter (Drake) disabled · ejection', 'Cutter (Drake) neutralisé · éjection'), 'info', 'ship', 'ships'],
  [T('Purchase: 10 × Medpen hemozal (CureLife) — 2,650 aUEC · Hospital Pharmacy', 'Achat : 10 × Medpen hemozal (CureLife) — 2 650 aUEC · Hospital Pharmacy'), 'info', 'coin', 'money'],
  [T('Quantum Drive arrived', 'Arrivée quantique'), 'ok', 'radar', 'travel'],
  [T('Received Blueprint: Hofstede-S1 Mining Laser', 'Plan reçu : Hofstede-S1 Mining Laser'), 'ok', 'data', 'contract'],
];

export function startMockSession({ intervalMs = 2000, onChange = () => {} } = {}) {
  const now = Date.now(), iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  let seq = 0;
  const ev = (text, level, icon, msAgo = 0, kind = undefined) => ({ id: ++seq, at: iso(msAgo), text, level, icon, kind });
  const base = () => {
    const info = MOCK_BUILD;
    return {
      file: T('(PTU simulation)', '(simulation PTU)'), branch: 'PTU', version: info.version, changelist: info.changelist, env: info.env, handle: T('Pilot', 'Pilote'), playerId: '1',
      gameStartedAt: new Date(now - 52 * 60e3).toISOString(), logUpdatedAt: null,
      telemetryService: 'on', phase: 'pu',
      server: {
        address: '35.190.42.17', port: 64310, shard: info.shard, region: 'euw1b', regionName: T('Europe West', 'Europe Ouest'),
        locationId: '1', joinedAt: new Date(now - 43 * 60e3).toISOString(),
      },
      disconnect: null, joins: 1,
      zone: { armistice: false, monitored: true, jurisdiction: 'UEE', at: iso(9 * 60e3) },
      location: { raw: 'Stanton4_PortTressler', name: 'Port Tressler', area: 'microTech', at: iso(30 * 60e3) },
      contract: {
        missionId: 'demo', title: T('Elimination: Pirate Cell near Clio', 'Élimination : cellule pirate près de Clio'), state: 'active',
        objective: T('Neutralize Hostile Targets (3/5)', 'Neutraliser les cibles hostiles (3/5)'), acceptedAt: iso(18 * 60e3), endedAt: null, progress: { done: 2, total: 4 },
      },
      playtime: { total: 1284.6 * 3600e3, today: 2.2 * 3600e3, week: 14.5 * 3600e3, current: 52 * 60e3, count: 612, since: '2025-01-11T10:59:22.400Z' },
      missions: { completed: 3, failed: 1, ended: [], done: [] },
      gear: Object.fromEntries([
        ['weapon_attach_hand_right', T('Energy Rifle (Klaus & Werner)', 'Fusil énergétique (Klaus & Werner)')], ['wep_stocked_2', T('Ballistic Sniper Rifle (Gemini)', 'Sniper balistique (Gemini)')],
        ['wep_sidearm', T('Medical Gun (CureLife)', 'Pistolet médical (CureLife)')], ['utility_attach_1', T('Multi-Tool (Greycat)', 'Multi-outil (Greycat)')],
        ['Armor_Helmet', 'Morningstar helmet (CDS)'], ['Armor_Torso', 'Morningstar core (CDS)'], ['Armor_Arms', 'Morningstar arms (CDS)'],
        ['Armor_Legs', 'Morningstar legs (CDS)'], ['Armor_Undersuit', T('Undersuit (RSI)', 'Sous-combinaison (RSI)')], ['backpack', 'Pembroke backpack (RSI)'],
        ['medPen_attach_1', T('MedPen (CureLife)', 'MédiPen (CureLife)')], ['grenade_attach_1', T('Frag Grenade (Kastak Arms)', 'Grenade à fragmentation (Kastak Arms)')],
        ['magazine_attach_1', T('Magazine · Energy Rifle', 'Chargeur · Fusil énergétique')], ['magazine_attach_2', T('Magazine · Energy Rifle', 'Chargeur · Fusil énergétique')],
      ].map(([port, name], n) => [port, { id: String(9000 + n), cls: port, name, at: iso(25 * 60e3) }])),
      party: {
        ids: ['1', '2', '3'], names: { 2: T('Wingman-1', 'Ailier-1') },
        activity: [{ name: T('Wingman-1', 'Ailier-1'), what: T('Calibrating quantum travel', 'Calibre un saut quantique'), done: false, at: iso(2 * 60e3) }],
      },
      loading: false, transit: null,
      markers: [{ id: 'demo', missionId: 'demo', title: T('Elimination: Pirate Cell near Clio', 'Élimination : cellule pirate près de Clio'), pos: [22476728, 37091020, 500], at: iso(18 * 60e3) }],
      nav: { destination: 'RR_MIC_L1', label: 'MIC-L1 Shallow Frontier Station', start: null, fuel: 412500, at: iso(7 * 60e3), arrivedAt: null },
      ship: { cls: 'DRAK_Cutlass_Black', name: 'Cutlass Black (Drake)', piloting: true, at: iso(12 * 60e3) },
      aboard: { name: 'Drake Cutlass Black', owner: T('Pilot', 'Pilote'), at: iso(12 * 60e3) },
      combat: {
        kills: 2, shipKills: 3, deaths: 1,
        lastKill: { at: iso(90e3), victim: 'Buccaneer (Drake)', ship: null, weapon: null, cause: 'combat' },
        lastDeath: { at: iso(35 * 60e3), cause: 'collision', killer: null },
        attacker: { name: T('NPC criminal pilot (light)', 'PNJ pilote criminel (léger)'), target: 'Cutlass Black (Drake)', at: iso(4 * 60e3), hits: 12 },
      },
      purchases: {
        total: 7850, count: 2, last: [
          { item: 'Medpen hemozal (CureLife)', qty: 10, price: 2650, shop: 'Hospital Pharmacy', at: iso(28 * 60e3) },
          { item: 'Volt rifle energy mag', qty: 8, price: 5200, shop: 'Port Tressler Live Fire', at: iso(29 * 60e3) },
        ],
      },
      injuries: [{ part: T('left arm', 'bras gauche'), key: 'left_arm', severity: T('minor', 'légère'), tier: 3, at: iso(20 * 60e3) }, { part: T('right leg', 'jambe droite'), key: 'right_leg', severity: T('moderate', 'modérée'), tier: 2, at: iso(12 * 60e3) }],
      breathing: { suffocating: false, depressurized: false, at: null },
      events: [
        ev(T(`Connected to shard euw1b · no. ${info.shard.split('_').pop()}`, `Connecté à la shard euw1b · n° ${info.shard.split('_').pop()}`), 'ok', 'radar', 43 * 60e3, 'server'),
        ev(T('Contract Accepted: Elimination: Pirate Cell near Clio', 'Contrat accepté : Élimination : cellule pirate près de Clio'), 'info', 'data', 14 * 60e3, 'contract'),
        ev(T('New Objective: Neutralize Scouts', 'Nouvel objectif : Neutraliser les éclaireurs'), 'info', 'data', 13 * 60e3, 'contract'),
        ev(T('Objective Complete: Neutralize Scouts', 'Objectif terminé : Neutraliser les éclaireurs'), 'ok', 'check', 6 * 60e3, 'contract'),
        ev(T('New Objective: Neutralize Hostile Targets', 'Nouvel objectif : Neutraliser les cibles hostiles'), 'info', 'data', 6 * 60e3 - 2000, 'contract'),
        ev(T('Talon (Esperia) destroyed · combat · by Raptor-7', 'Talon (Esperia) détruit · combat · par Raptor-7'), 'info', 'ship', 3 * 60e3, 'ships'),
        ev(T('Buccaneer (Drake) disabled · combat · by Pilot', 'Buccaneer (Drake) neutralisé · combat · par Pilote'), 'info', 'ship', 90e3, 'combat'),
      ],
      eventSeq: 0,
    };
  };
  let state = base();
  let ticks = 0;
  let lastPhase = qtPhase();
  const tick = () => {
    state.logUpdatedAt = new Date().toISOString();
    const ph = qtPhase(), end = QT_START + QT_LEN;
    if (lastPhase < end && ph >= end) { // « Quantum Drive Arrived »
      state.nav = { ...state.nav, arrivedAt: state.logUpdatedAt };
      state.events = [...state.events, ev(T(`Quantum arrival: ${state.nav.label}`, `Arrivée quantique : ${state.nav.label}`), 'ok', 'radar', 0, 'travel')].slice(-40);
    }
    if (lastPhase < QT_START && ph >= QT_START) { const { from, to } = qtLeg(); state.nav = { ...state.nav, destination: to.id, label: to.name, start: from.name, at: state.logUpdatedAt, arrivedAt: null }; }
    lastPhase = ph;
    if (ticks % 20 < 4) { // ~8 s « sous le feu » toutes les ~40 s
      const a = state.combat.attacker;
      state.combat = { ...state.combat, attacker: { ...a, at: state.logUpdatedAt, hits: a.hits + 1 } };
    }
    if (ticks % 30 === 10) { // contrat réussi (popup) et vaisseau détruit
      const title = state.contract.title;
      state.missions = { ...state.missions, completed: state.missions.completed + 1, done: [...state.missions.done, { id: `demo-${ticks}`, title, at: state.logUpdatedAt }].slice(-5) };
      state.combat = { ...state.combat, shipKills: state.combat.shipKills + 1, lastKill: { ...state.combat.lastKill, at: state.logUpdatedAt } };
      state.events = [...state.events, ev(T(`Contract Complete: ${title}`, `Contrat terminé : ${title}`), 'ok', 'data', 0, 'contract')].slice(-40);
    }
    if (++ticks % 12 === 0) { // ~25 s
      const [text, level, icon, kind] = MOCK_EVENTS[Math.floor(Math.random() * MOCK_EVENTS.length)];
      state.events = [...state.events, ev(text, level, icon, 0, kind)].slice(-40);
    }
    state.eventSeq = seq;
    onChange({ ...state });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  setTimeout(tick, 0);
  return {
    get: () => ({ ...state, eventSeq: seq }),
    stop: () => clearInterval(timer),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startMockGame(Number(process.argv[2]) || 2943);
}
