// Vrais dégâts aux boucliers. En mode NAV (et en saut) le jeu coupe les générateurs : le niveau descend de 100 à 0 % en
// 6–7 s sans qu'on soit touché, puis remonte au retour en SCM (relevé en jeu le 2026-12-29). Cette décharge est ignorée.
import { SCTelemetry } from '../sc-telemetry.js';

const SMALL = 0.035;     // la décharge fait au plus ~3 % par frame ; au-delà, c'est forcément un impact
const MIN = 0.015;
const CONFIRM_MS = 400;  // la coupure est annoncée ~0,1–0,3 s après le début de la baisse : une petite baisse attend ce délai

/** Les boucliers sont-ils alimentés (donc une baisse = un impact) ? */
export function shieldsLive(v) {
  return !!v?.shields && SCTelemetry.short(v.master_mode?.mode) !== 'NAVIGATION' && SCTelemetry.short(v.annunciators?.shld) !== 'OFF'
    && v.power?.shield_generators !== false && v.power?.shield_emitters !== false;
}

/** feed(state du véhicule, ms) → {from, to} quand un dégât est confirmé, sinon null. */
export function createShieldWatch() {
  let prev = null, pending = null; // pending : {from, since}
  return {
    feed(v, now) {
      const raw = v?.shields?.level, lv = typeof raw === 'number' && shieldsLive(v) ? (raw > 1 ? raw / 100 : raw) : null;
      const was = prev;
      prev = lv;
      if (lv == null || was == null) { pending = null; return null; }
      if (lv < was) pending ??= { from: was, since: now };
      if (!pending) return null;
      if (was - lv <= SMALL && now - pending.since < CONFIRM_MS) return null;
      const { from } = pending;
      pending = null;
      return from - lv > MIN ? { from, to: lv } : null;
    },
  };
}
