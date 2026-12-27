// Retour visuel de dégâts « façon FPS » : un contour rouge apparaît sur les bords de l'écran puis s'efface.
// Sources (la plus forte l'emporte, l'intensité suit l'importance du dégât) :
//   - télémétrie : baisse de actor.vitals.health (corps), de vehicle.state.health (coque, 5.0 ; vaut 0 en 4.10 → ignoré),
//     voyant `hit` qui s'allume, baisse des boucliers (5.0, contour bleu : le bouclier encaisse) ;
//   - Game.log : nouvel impact reçu (combat.attacker, absent du log en 4.10), mort du joueur, vaisseau du joueur détruit.
// Réglage `localStorage mfd.damagefx` ('0' = désactivé), modifiable dans le menu Système.
import { healthOf } from './format.js';
import { SCTelemetry } from '../sc-telemetry.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const KEY = 'mfd.damagefx';

export function createDamageFx(sc) {
  const el = document.createElement('div');
  el.className = 'damage-fx';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  let enabled = localStorage.getItem(KEY) !== '0';
  let anim = null, shown = 0, shownKind = null;

  /** kind : 'hit' (rouge) | 'shield' (bleu) ; force 0..1 */
  function flash(kind, force) {
    if (!enabled || document.hidden) return;
    const now = anim?.effect?.getComputedTiming?.().progress;
    const current = anim && now != null && anim.playState === 'running' ? shown * (1 - now) : 0;
    if (kind === 'shield' && shownKind === 'hit' && current > 0.15) return; // ne pas masquer un vrai dégât
    const peak = Math.max(force, current);
    shown = peak;
    shownKind = kind;
    el.dataset.count = String(Number(el.dataset.count ?? 0) + 1); // compteur (diagnostic)
    el.dataset.kind = kind;
    anim?.cancel();
    anim = el.animate(
      [{ opacity: peak, offset: 0 }, { opacity: peak, offset: 0.12 }, { opacity: 0, offset: 1 }],
      { duration: 500 + peak * 900, easing: 'ease-out', fill: 'forwards' },
    );
    el.style.setProperty('--dmg-depth', `${(6 + peak * 10).toFixed(1)}rem`);
  }

  // ---- télémétrie
  let prev = { hp: null, hull: null, shield: null, hitOn: false, veh: null };
  function feed(f) {
    const a = f?.actor, v = f?.vehicle?.state;
    // corps
    const hp = healthOf(a?.vitals?.health)?.p ?? null;
    if (hp != null && prev.hp != null && hp < prev.hp - 0.002) flash('hit', clamp(0.4 + (prev.hp - hp) * 5, 0.4, 1));
    prev.hp = hp;
    // véhicule : on repart de zéro si on change de vaisseau ou qu'on le quitte (pas de faux dégât)
    const veh = v ? `${v.class_name ?? ''}|${v.name ?? ''}` : null;
    if (veh !== prev.veh) prev = { ...prev, hull: null, shield: null, hitOn: false, veh };
    if (!v) return;
    const hull = typeof v.health === 'number' && v.health > 0 ? (v.health > 1 ? v.health / 100 : v.health) : null;
    if (hull != null && prev.hull != null && hull < prev.hull - 0.001) {
      flash('hit', clamp(0.35 + ((prev.hull - hull) / Math.max(prev.hull, 0.05)) * 6, 0.35, 1));
    }
    prev.hull = hull;
    const hitState = SCTelemetry.short(v.annunciators?.hit);
    const hitOn = /^(MINOR|MAJOR)/.test(hitState ?? '');
    if (hitOn && !prev.hitOn) flash('hit', /^MAJOR/.test(hitState) ? 0.6 : 0.4);
    prev.hitOn = hitOn;
    const sh = typeof v.shields?.level === 'number' ? (v.shields.level > 1 ? v.shields.level / 100 : v.shields.level) : null;
    if (sh != null && prev.shield != null && sh < prev.shield - 0.015) flash('shield', clamp(0.25 + (prev.shield - sh) * 4, 0.25, 0.6));
    prev.shield = sh;
  }

  // ---- Game.log (arrive aussi sans télémétrie)
  let lastAttackAt = null, lastEventId = null, lastFile = null;
  function session(s) {
    if (!s) return;
    const fresh = (iso) => iso && Date.now() - Date.parse(iso) < 9000; // Game.log lu toutes les 2 s + marge
    const att = s.combat?.attacker?.at ?? null;
    if (att && att !== lastAttackAt && fresh(att)) flash('hit', 0.45);
    lastAttackAt = att;
    const evs = s.events ?? [];
    if (lastEventId != null && s.file === lastFile) {
      for (const e of evs) {
        if (e.id <= lastEventId || !fresh(e.at)) continue;
        if (e.level === 'crit' && /^(Death|Mort)\b/.test(e.text)) flash('hit', 1);
        else if (/^(Your ship: |Ton vaisseau : )/.test(e.text)) flash('hit', 0.9);
      }
    }
    lastEventId = evs.at(-1)?.id ?? 0;
    lastFile = s.file;
  }

  sc.on('frame', feed);
  sc.on('session', session);
  return {
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on;
      localStorage.setItem(KEY, on ? '1' : '0');
      if (!on) anim?.cancel(); else flash('hit', 0.6); // aperçu à l'activation
    },
    flash,
  };
}
