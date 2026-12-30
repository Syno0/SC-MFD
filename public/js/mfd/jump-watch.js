// Passage d'un jump point entre deux systèmes. Le jeu ne l'annonce pas : `quantum_travel` reste IDLE. Signature relevée en jeu
// (Nyx → Stanton, 2026-12-30, 92 s) :
//   entrée  pic de G (204) alors que `speed` reste figée à l'identique ;
//   dedans  `speed` figée, G qui varient, carburant quantique qui baisse en continu (~0,28 %/s) sans saut quantique ;
//   système `location.hierarchy` passe au nouveau système ~12 s avant la sortie ;     sortie  `speed` revit d'un coup (1 203 m/s).
// Le pic déclenche tout de suite ; sans baisse de carburant dans les 10 s, c'était autre chose (annulé).

/** Couleur du tunnel côté système (captures du jeu du 2026-12-30) et durée, fixe, d'un passage. */
export const JUMP_COLOR = { stanton: '#4fc0ff', pyro: '#ff9a45', nyx: '#2fe0c0' };
export const JUMP_S = 92;
const FADE = 20; // s : passage d'une couleur à l'autre, centré sur le milieu
/** Part de la couleur du système d'arrivée (0–1) après `s` secondes ; destination connue seulement à `known` s → le fondu attend. */
export function jumpMix(s, known = 0) {
  if (known == null) return 0;
  const x = Math.min(1, Math.max(0, (s - Math.max(JUMP_S / 2 - FADE / 2, known)) / FADE));
  return x * x * (3 - 2 * x);
}

const systemOf = (id = '') => /^(stanton|pyro|nyx)/i.exec(id)?.[1].toLowerCase() ?? null;
const SPIKE = 50, CONFIRM = 10e3, LOST = 5e3, MAX = 10 * 60e3;

/** feed(frame, now) → 'start' | 'cancel' | 'system' | 'end' | null ; `state` = passage en cours ou null */
export function createJumpWatch() {
  let state = null, speed = null, since = 0, moved = 0, fuel = null, drops = [], quantumAt = -Infinity, seenAt = 0, system = null;
  const stop = (what) => { state = null; drops = []; since = seenAt; return what; };
  return {
    get state() { return state; },
    feed(f, now = Date.now()) {
      const v = f?.vehicle?.state, i = v?.flight?.instruments;
      const sys = systemOf(f?.actor?.state?.location?.hierarchy?.[0]?.id);
      let changed = false;
      if (sys && sys !== system) { changed = !!system; system = sys; }
      if (typeof i?.speed !== 'number') {
        speed = fuel = null; drops = [];
        return state && now - seenAt > LOST ? stop('cancel') : null;
      }
      seenAt = now;
      if (/(TRAVELING|ALIGNING)$/.test(v.quantum_travel?.state ?? '')) quantumAt = now;
      const still = i.speed === speed;
      if (!still && !state) { speed = i.speed; since = now; }
      moved = still ? 0 : moved + 1;
      const q = i.quantum_fuel;
      if (typeof q === 'number') { if (fuel != null && q < fuel) drops.push(now); fuel = q; }
      drops = drops.filter((t) => now - t < 4000);

      if (!state) {
        if (now - quantumAt < 3000) { drops = []; return null; } // le carburant baisse encore ~1 s après un saut quantique
        if (now - since < 400) return null;
        const burning = drops.length >= 4 && drops.at(-1) - drops[0] > 1000; // MFD ouvert dans le tunnel
        if (!burning && !((i.g_meter?.current ?? 0) > SPIKE)) return null;
        state = { startAt: now, from: system, to: null, fuel: q ?? null, confirmed: burning };
        return 'start';
      }
      state.left = q ?? null;
      if (drops.length >= 3) state.confirmed = true;
      if (moved >= 2) { speed = i.speed; return stop(state.confirmed ? 'end' : 'cancel'); } // un seul changement isolé ne suffit pas
      if ((!state.confirmed && now - state.startAt > CONFIRM) || now - state.startAt > MAX) return stop('cancel');
      if (changed) { state.to = system; return 'system'; }
      return null;
    },
  };
}
