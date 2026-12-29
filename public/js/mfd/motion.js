// Horloge unique de l'affichage. Mesuré le 2026-12-29 : le plus gros coût du MFD n'était pas l'hologramme mais les transitions CSS des
// jauges, relancées 20 fois/s par la télémétrie ; elles redessinaient la page à la fréquence de l'écran PRINCIPAL (180 Hz sur la machine
// du jeu), même si le MFD est sur un écran à 60 Hz. Ici tout avance ensemble, à 30 images/s au plus, et s'arrête quand rien ne bouge.
// Mode « potato » (`localStorage mfd.potato`) : 5 mises à jour/s, aucune animation, hologramme fixe redessiné seulement s'il change.
const FPS = 30, POTATO_FPS = 5, KEY = 'mfd.potato';
const jobs = new Set(), watchers = new Set();
let timer = 0, last = 0, due = 0, on = localStorage.getItem(KEY) === '1';

function tick() {
  timer = 0;
  const now = performance.now(), dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  let busy = false;
  for (const job of jobs) {
    try { busy = job(now, dt) || busy; } catch (e) { console.error('[motion]', e); }
  }
  if (busy) wake();
}
/** Relance l'horloge (sans effet si elle tourne déjà). */
export function wake() {
  if (timer) return;
  const now = performance.now(), step = 1000 / (on ? POTATO_FPS : FPS);
  due = now - due > step ? now : due + step; // échéances régulières : le retard d'un minuteur ne s'accumule pas
  timer = setTimeout(tick, Math.max(0, due - now));
}
/** job(maintenant ms, dt s) → true tant qu'il a du travail ; sinon appeler wake() pour le relancer. */
export function addJob(job) { jobs.add(job); wake(); return () => jobs.delete(job); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

// ---------------------------------------------------------------- mode potato
export const potato = () => on;
/** fn(actif) : appelée maintenant et à chaque changement. */
export function onPotato(fn) { watchers.add(fn); fn(on); return () => watchers.delete(fn); }
export function setPotato(v) {
  on = v;
  localStorage.setItem(KEY, on ? '1' : '0');
  clearTimeout(timer); timer = 0;
  for (const fn of watchers) fn(on);
  wake();
}
onPotato((v) => document.body.classList.toggle('potato', v));

// ---------------------------------------------------------------- valeurs lissées (remplace les transitions CSS des jauges et barres)
const TAU = 0.16; // s : ~98 % du chemin en 0,65 s, comme l'ancienne transition
const values = new WeakMap(), moving = new Set();
const write = (s) => {
  const text = s.cur.toFixed(s.digits) + s.unit;
  if (text !== s.text) { s.text = text; s.el.style.setProperty(s.prop, text); }
};
/** Amène une propriété numérique de `el` à `target` en douceur ; n'écrit que si la valeur affichée change. */
export function smooth(el, prop, target, unit = '', digits = 3) {
  if (!el) return;
  let props = values.get(el);
  if (!props) values.set(el, props = {});
  const s = (props[prop] ??= { el, prop, unit, digits, cur: 0, target: null, text: null });
  if (s.target === target) return;
  s.target = target;
  if (on) { s.cur = target; moving.delete(s); write(s); return; }
  moving.add(s);
  wake();
}
/** Barre horizontale / verticale : fraction 0–1. */
export const smoothBar = (el, prop, p) => smooth(el, prop, p * 100, '%', 1);
addJob((now, dt) => {
  const k = 1 - Math.exp(-dt / TAU);
  for (const s of moving) {
    s.cur += (s.target - s.cur) * k;
    if (on || !s.el.isConnected || Math.abs(s.target - s.cur) < 0.5 * 10 ** -s.digits) { s.cur = s.target; moving.delete(s); }
    write(s);
  }
  return moving.size > 0;
});

// ---------------------------------------------------------------- animations CSS sans fin (pouls, balayage, halos…)
// Mises en pause puis avancées par l'horloge : même mouvement, sans suivre la fréquence de l'écran.
const loops = new Map();
document.addEventListener('animationstart', (e) => {
  for (const a of e.target.getAnimations({ subtree: true })) {
    if (loops.has(a) || !(a instanceof CSSAnimation) || a.effect?.getTiming().iterations !== Infinity) continue;
    loops.set(a, Number(a.currentTime) || 0);
    a.pause();
  }
  if (loops.size) wake();
});
addJob((now, dt) => {
  // tout lire avant d'écrire : un seul calcul de style par image
  for (const a of [...loops.keys()]) if (a.playState === 'idle' || !a.effect?.target?.isConnected) loops.delete(a);
  if (document.hidden) return false;
  for (const [a, t] of loops) { loops.set(a, t + dt * 1000); a.currentTime = t + dt * 1000; }
  return loops.size > 0;
});
