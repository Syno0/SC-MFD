// Client library for MFD pages: connects to the bridge's WebSocket and exposes the telemetry.
//
//   import { SCTelemetry } from './js/sc-telemetry.js';
//   const sc = new SCTelemetry();                       // ws://<same host>/ws, auto-reconnect
//   sc.watch('vehicle.state.lights_enabled', (on) => led.classList.toggle('on', on));
//   sc.watch('vehicle.state.flight.instruments.speed', (v) => speed.textContent = v.toFixed(0));
//   sc.on('event', (type) => { if (type === 'ACTOR_ENTER_SEAT') ... });
//   button.onclick = () => sc.trigger('v_lights');      // → Promise<{status, message, ok}>
//
// Paths use the proto field names (snake_case), dot-separated, array indexes as numbers:
//   'weapons.weapons.0.ready_to_fire', 'vehicle.state.shields.faces.2'
// Enum values arrive as full names ('VEHICLE_MASTER_MODE_SCM'); SCTelemetry.short() → 'SCM'.

import { T, LANG } from './i18n.js';

const ENUM_PREFIXES = [
  'VEHICLE_COMPONENT_DEPLOYMENT_STATE_', 'VEHICLE_TYPE_', 'VEHICLE_MASTER_MODE_', 'ACTOR_LOCOMOTION_STATE_',
  'ACTOR_CREW_ROLE_', 'DOOR_OPEN_STATE_', 'DOOR_LOCK_STATE_', 'ANNUNCIATOR_STATE_', 'COUNTERMEASURE_TYPE_',
  'GAME_EVENT_TYPE_', 'TRIGGER_GAME_ACTION_STATUS_', 'ACTOR_OPERATOR_MODE_', 'QUANTUM_TRAVEL_STATE_', 'GAME_STATE_',
];

export const NO_READING = 3.4028234663852886e38; // altitude / radar_altitude when there is no reading

export function getPath(obj, path) {
  if (!path) return obj;
  let cur = obj;
  for (const key of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[key];
  }
  return cur;
}

function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export class SCTelemetry {
  /** @param {{url?: string, reconnectMs?: number}} [opts] */
  constructor(opts = {}) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = opts.url ?? `${proto}//${location.host}/ws?lang=${opts.lang ?? LANG}`;
    this.reconnectMs = opts.reconnectMs ?? 1500;
    this.frame = null;          // latest full frame
    this.frameAt = 0;           // bridge timestamp of that frame (ms)
    this.actions = null;        // [{action_name, category, holdable}]
    this.actionsError = null;
    this.session = null;        // infos de Game.log (build, shard, serveur) — voir server/gamelog.js
    this.status = { link: 'offline', bridge: false };
    this._listeners = new Map();
    this._watchers = [];
    this._pending = new Map();
    this._nextId = 1;
    this._connect();
  }

  // ---- subscriptions ----
  /** Events: 'restarting'(), 'session'(session), 'frame'(frame), 'status'(status), 'stats'({fps,frames}), 'actions'(actions, error), 'event'(shortType, raw), 'trigger'(result) */
  on(name, fn) {
    if (!this._listeners.has(name)) this._listeners.set(name, new Set());
    this._listeners.get(name).add(fn);
    return () => this._listeners.get(name).delete(fn);
  }

  /** Calls fn(value, previous) now (if a frame exists) and every time the value at `path` changes. */
  watch(path, fn, { deadband = 0 } = {}) {
    const w = { path, fn, deadband, value: undefined, init: false };
    this._watchers.push(w);
    if (this.frame) this._runWatcher(w);
    return () => { this._watchers = this._watchers.filter((x) => x !== w); };
  }

  get(path) { return getPath(this.frame, path); }

  get connected() { return this.status.link === 'streaming'; }

  // ---- actions ----
  /** Trigger a game action. holdMs only for holdable actions. Resolves with {status, message, ok}. */
  trigger(action, { holdMs } = {}) {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return resolve({ status: 'BRIDGE_OFFLINE', message: 'not connected to the bridge', ok: false });
      const id = this._nextId++;
      const timer = setTimeout(() => { this._pending.delete(id); resolve({ status: 'BRIDGE_TIMEOUT', message: 'no answer', ok: false }); }, 8000);
      this._pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
      const msg = { type: 'trigger', id, action };
      if (holdMs != null) msg.hold_ms = Math.round(holdMs);
      this.ws.send(JSON.stringify(msg));
    });
  }

  /** Demande au pont de se relancer (la connexion revient seule). */
  restartBridge() { this.ws?.readyState === WebSocket.OPEN && this.ws.send(JSON.stringify({ type: 'restart' })); }

  /** Phrase secrète de la télémétrie 5.0 (copiée depuis le menu du jeu) ; '' pour l'effacer. → Promise<{ok, error}>.
   *  L'état est dans status.auth = {state: none|sent|ok|rejected, source, saved} ; la phrase n'est jamais renvoyée par le pont. */
  setPassphrase(passphrase) {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return resolve({ ok: false, error: T('bridge unreachable', 'pont injoignable') });
      const id = this._nextId++;
      const timer = setTimeout(() => { this._pending.delete(id); resolve({ ok: false, error: T('no response from the bridge', 'pas de réponse du pont') }); }, 5000);
      this._pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
      this.ws.send(JSON.stringify({ type: 'set_passphrase', id, passphrase }));
    });
  }

  refreshActions() { this.ws?.readyState === WebSocket.OPEN && this.ws.send(JSON.stringify({ type: 'list_actions' })); }

  static short(enumValue) {
    if (typeof enumValue !== 'string') return enumValue;
    for (const p of ENUM_PREFIXES) if (enumValue.startsWith(p)) return enumValue.slice(p.length);
    return enumValue;
  }

  // ---- internals ----
  _emit(name, ...args) {
    for (const fn of this._listeners.get(name) ?? []) {
      try { fn(...args); } catch (e) { console.error(`[sc-telemetry] '${name}' listener failed`, e); }
    }
  }

  _runWatcher(w) {
    const v = getPath(this.frame, w.path);
    if (w.init) {
      if (w.deadband && typeof v === 'number' && typeof w.value === 'number' && Math.abs(v - w.value) <= w.deadband) return;
      if (same(v, w.value)) return;
    }
    const prev = w.value;
    w.value = v;
    w.init = true;
    try { w.fn(v, prev); } catch (e) { console.error(`[sc-telemetry] watcher '${w.path}' failed`, e); }
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this._emit('status', this.status);
  }

  _connect() {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => this._setStatus({ bridge: true });
    ws.onclose = () => {
      this._setStatus({ bridge: false, link: 'offline' });
      for (const resolve of this._pending.values()) resolve({ status: 'BRIDGE_OFFLINE', message: 'connection lost', error: T('connection to the bridge lost', 'connexion au pont perdue'), ok: false });
      this._pending.clear();
      setTimeout(() => this._connect(), this.reconnectMs);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      switch (msg.type) {
        case 'hello':
        case 'status': {
          const { type, ...rest } = msg;
          this._setStatus(rest);
          break;
        }
        case 'stats':
          this.status.fps = msg.fps;
          this.status.frames = msg.frames;
          this._emit('stats', msg);
          break;
        case 'frame':
          this.frame = msg.data;
          this.frameAt = msg.t;
          for (const e of msg.data?.events?.events ?? []) this._emit('event', SCTelemetry.short(e.type), e.type);
          for (const w of this._watchers) this._runWatcher(w);
          this._emit('frame', msg.data, msg.t);
          break;
        case 'restarting':
          this._emit('restarting');
          break;
        case 'session':
          this.session = msg.data;
          this._emit('session', msg.data);
          break;
        case 'actions':
          this.actions = msg.actions;
          this.actionsError = msg.error;
          this._emit('actions', msg.actions, msg.error);
          break;
        case 'passphrase_result':
          this._pending.get(msg.id)?.({ ok: msg.ok, error: msg.error });
          this._pending.delete(msg.id);
          break;
        case 'trigger_result': {
          const r = { action: msg.action, status: msg.status, message: msg.message, ok: msg.status === 'TRIGGER_GAME_ACTION_STATUS_OK' };
          this._pending.get(msg.id)?.(r);
          this._pending.delete(msg.id);
          this._emit('trigger', r);
          break;
        }
      }
    };
  }
}
