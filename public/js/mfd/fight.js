// Détecte qu'on se bat à bord d'un véhicule : on tire, ou le véhicule prend des dégâts → changement d'onglet (app.js).
// La télémétrie n'a pas d'indicateur « tir » : une arme alimentée qui passe de prête à non prête (cadence) = un coup parti,
// sauf si le mode de vol ou l'alimentation vient de changer. `force_feedback.gunfire` est lu aussi (pas encore rempli par le jeu).
import { SCTelemetry } from '../sc-telemetry.js';
import { createShieldWatch } from './shield-watch.js';

const SETTLE_MS = 2000; // après un changement de mode / d'alimentation / de vaisseau, « non prête » n'est pas un tir
const CALM_MS = 20e3;   // un combat est fini après 20 s de calme : on ne ramène pas sans cesse le joueur sur l'onglet

/** onFight('fire' | 'damage') : appelé une fois, au début d'un combat. */
export function createFightWatch(onFight) {
  const shields = createShieldWatch();
  let prev = null, settledAt = 0, last = -Infinity;
  const frac = (v) => (typeof v === 'number' ? (v > 1 ? v / 100 : v) : null);

  function read(f) {
    const v = f?.vehicle?.state, ws = f?.weapons?.weapons ?? [], pw = v?.power ?? {};
    if (!v && !ws.length) return null;
    return {
      context: [v?.class_name, v?.name, v?.master_mode?.mode, v?.master_mode?.spooled, pw.weapons, pw.shield_generators, pw.shield_emitters,
        f.actor?.state?.operator_mode, f.actor?.state?.location?.armistice_zone, f.weapons?.preset_index, ws.map((w) => w.name + w.is_powered)].join('|'),
      ready: ws.map((w) => !!w.ready_to_fire),
      gun: (f.force_feedback?.gunfire ?? 0) > 0,
      hull: frac(v?.health),
      hit: /^(MINOR|MAJOR)/.test(SCTelemetry.short(v?.annunciators?.hit) ?? ''),
    };
  }

  return {
    feed(f, now = Date.now()) {
      const cur = read(f), p = prev;
      prev = cur;
      const shieldHit = shields.feed(f?.vehicle?.state, now);
      if (!cur || !p || cur.context !== p.context) { settledAt = now + SETTLE_MS; return; }
      const settled = now >= settledAt;
      const damage = (cur.hit && !p.hit) || (cur.hull != null && p.hull != null && cur.hull < p.hull - 0.001)
        || !!shieldHit;
      const fire = cur.gun || (settled && cur.ready.some((r, i) => !r && p.ready[i]));
      if (!damage && !fire) return;
      const fresh = now - last > CALM_MS;
      last = now;
      if (fresh) onFight(damage ? 'damage' : 'fire');
    },
  };
}
