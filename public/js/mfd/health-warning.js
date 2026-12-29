// Avertissement visible sur tous les onglets : coque ou santé du personnage sous 50 % (orange), sous 25 % (rouge, clignotant).
// Le bandeau a sa propre bande sous les tuiles (la grille se réduit) : il ne cache rien. Liseré de la même couleur autour de l'écran.
import { T, PCT } from '../i18n.js';
import { healthOf, setText } from './format.js';
import { icon } from './icons.js';

const WARN = 0.5, CRIT = 0.25;
const levelOf = (p) => (p == null || p >= WARN ? null : p < CRIT ? 'crit' : 'warn');
/** Coque 0–1. Avant la 5.0 (frames sans `header`), 0 veut dire « non rempli ». */
const hullOf = (f) => {
  const h = f?.vehicle?.state?.health;
  return typeof h !== 'number' || (!h && !f.header) ? null : h > 1 ? h / 100 : h;
};

export function createHealthWarning(sc) {
  const bar = document.createElement('div');
  bar.className = 'hp-warn';
  bar.setAttribute('role', 'alert');
  bar.hidden = true;
  bar.innerHTML = [['hull', 'ship', T('Hull', 'Coque')], ['body', 'health', T('Character health', 'Santé du personnage')]]
    .map(([k, ic, label]) => `<div data-k="${k}" hidden>${icon(ic)}<span>${label}</span><em></em><b></b></div>`).join('');
  const edge = document.createElement('div');
  edge.className = 'hp-edge';
  edge.hidden = true;
  document.body.append(bar, edge);
  const cells = Object.fromEntries([...bar.children].map((c) => [c.dataset.k, c]));

  sc.on('frame', (f) => {
    const values = { hull: hullOf(f), body: healthOf(f?.actor?.vitals?.health)?.p ?? null };
    let worst = null;
    for (const [k, p] of Object.entries(values)) {
      const c = cells[k], lv = levelOf(p);
      if (c.hidden === !!lv) c.hidden = !lv;
      if (!lv) continue;
      if (worst !== 'crit') worst = lv;
      if (c.dataset.level !== lv) c.dataset.level = lv;
      setText(c.querySelector('em'), lv === 'crit' ? T('Critical', 'Critique') : T('Low', 'Faible'));
      setText(c.querySelector('b'), `${Math.floor(p * 100 + 0.01)}${PCT}`); // (+ 0,01 : 0,44 arrive en 0,43999…) arrondi vers le bas : jamais « 50 % » en alerte
    }
    if (bar.hidden === !!worst) bar.hidden = edge.hidden = !worst;
    if (worst && edge.dataset.level !== worst) edge.dataset.level = worst;
  });
}
