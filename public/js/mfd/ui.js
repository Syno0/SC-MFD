// Briques HTML communes aux widgets.
import { T } from '../i18n.js';
import { icon } from './icons.js';
import { describeValue, setText, setLevel, getPath } from './format.js';

/** Contexte partagé, rempli par app.js : client télémétrie (actions) et notifications. */
export const ctx = { sc: null, toast: () => {} };

/**
 * Déclenche la première action du jeu dont le nom correspond à `re`. Les noms réels ne sont connus qu'avec
 * ListTriggerableActions (5.0) : sur 4.10, ou si aucune ne correspond, on prévient sans rien envoyer.
 */
export async function triggerMatching(re, label) {
  const acts = ctx.sc?.actions;
  if (!acts?.length) return ctx.toast(T(`${label}: actions require 5.0`, `${label} : commandes disponibles en 5.0 uniquement`), 'bad');
  const a = acts.find((x) => re.test(x.action_name));
  if (!a) return ctx.toast(T(`${label}: no matching action in this version`, `${label} : aucune action correspondante dans cette version`), 'bad');
  const r = await ctx.sc.trigger(a.action_name);
  ctx.toast(r.ok ? T(`${label}: command sent`, `${label} : commande envoyée`) : T(`${label}: ${actionStatusText(r)}`, `${label} : ${actionStatusText(r)}`), r.ok ? '' : 'bad');
}

/** Statuts de TriggerGameAction (énum officielle TriggerGameActionStatus) en clair. */
const ACTION_STATUS = {
  UNKNOWN_ACTION: T('action unknown to the game', 'action inconnue du jeu'),
  MAP_INACTIVE: T('unavailable here (e.g. ship action while on foot)', 'indisponible ici (ex. action de vaisseau à pied)'),
  RATE_LIMITED: T('too soon (200 ms minimum, or hold in progress)', 'trop rapproché (200 ms mini, ou maintien en cours)'),
  FAILED: T('failed in game', 'échec côté jeu'),
  HOLD_NOT_ALLOWED: T('this action cannot be held', 'cette action ne peut pas être maintenue'),
  FILTERED: T('blocked by the game (menu, cinematic, incapacitated pilot)', 'bloquée par le jeu (menu, cinématique, pilote neutralisé)'),
  UNSPECIFIED: T('empty response from the game', 'réponse vide du jeu'),
};
export const actionStatusText = (r) => {
  const k = String(r?.status ?? '').replace(/^TRIGGER_GAME_ACTION_STATUS_/, '');
  return ACTION_STATUS[k] ?? (r?.message || k || T('error', 'erreur'));
};

/** Donnée absente : avant la 5.0 elle n'existe pas ; en 5.0 (frames avec `header`) le jeu ne la fournit pas dans ce contexte. */
export const na50 = (f, where = '') => (f?.header ? T(`Not provided by the game${where ? ' ' + where : ''}`, `Non fourni par le jeu${where ? ' ' + where : ''}`) : T('Available in 5.0', 'Disponible en 5.0'));

export const tile =({ label, body, sub = true }) => `
  <div class="tile">
    <div class="tile-label">${label}</div>
    <div class="tile-body">${body}</div>
    <div class="tile-value"><b data-v>—</b><small data-u></small></div>
    ${sub ? '<div class="tile-sub" data-s></div>' : ''}
  </div>`;

export const gauge = (ic, kind = 'ring') => `
  <div class="gauge ${kind}"><div class="gauge-track"></div><div class="gauge-arc"></div>${kind === 'spectrum' ? '<div class="needle"></div>' : ''}
    <div class="gauge-icon">${ic ? icon(ic) : ''}</div></div>`;

export const iconBody = (ic) => `<div class="big-icon">${icon(ic)}</div>`;

export function bind(el) {
  return { v: el.querySelector('[data-v]'), u: el.querySelector('[data-u]'), s: el.querySelector('[data-s]'), g: el.querySelector('.gauge') };
}

/** Message affiché quand une donnée n'existe qu'en 5.0 (ou que le véhicule n'en a pas). */
export const unavailable = (text = T('Available in 5.0', 'Disponible en 5.0')) => `<div class="na">${icon('alert')}<span>${text}</span></div>`;

/**
 * Panneau de voyants : items [{path, label, map?}] ; map(v) → {text, level} (sinon describeValue).
 * press(v) → [action du jeu, libellé] : le voyant devient un bouton ; v = valeur affichée au moment de l'appui.
 * row : toutes les cases côte à côte, sur toute la hauteur (faciles à toucher).
 * hideMissing : les voyants dont la variable est absente sont masqués (champs optionnels).
 */
export function lampGrid({ title, icon: ic = 'data', items, cols = 3, size = [6, 4], min = [3, 3], hideMissing = false, row = false, empty }) {
  return {
    title, icon: ic, paths: items.map((i) => i.path), size, min,
    create(el) {
      el.innerHTML = `<div class="tile lamp-tile"><div class="tile-label">${title}</div>
        <div class="lamps${row ? ' row' : ''}" style="--lcols:${cols}">${items.map((i, n) => `<div class="lamp-cell${i.press ? ' press' : ''}" data-n="${n}"${i.press ? ' role="button"' : ''}>
          <i class="led"></i><b>${i.label}</b><small></small></div>`).join('')}</div>
        ${empty ? `<div class="lamp-empty" hidden>${unavailable(empty)}</div>` : ''}</div>`;
      const cells = [...el.querySelectorAll('.lamp-cell')].map((c) => ({ c, s: c.querySelector('small') }));
      const last = []; // valeurs affichées
      el.querySelector('.lamps').addEventListener('click', (e) => {
        const n = e.target.closest('.lamp-cell.press')?.dataset.n;
        if (n == null || last[n] == null) return;
        const [action, label] = items[n].press(last[n]);
        triggerMatching(new RegExp(`^${action}$`), label);
      });
      const emptyEl = el.querySelector('.lamp-empty'), grid = el.querySelector('.lamps');
      // cases trop basses pour voyant + libellé + valeur empilés : on passe sur une seule ligne
      const ro = new ResizeObserver(() => {
        const cell = cells.find((x) => !x.c.hidden)?.c;
        if (!cell || row) return;
        const low = cell.clientHeight < 64, narrow = cell.clientWidth < 170;
        grid.classList.toggle('compact', low && !narrow);
        grid.classList.toggle('tight', low && narrow); // trop étroit aussi : sans voyant, texte resserré
        grid.classList.toggle('stack', low && cell.clientWidth < 120 && cell.clientHeight >= 40); // libellé au-dessus de la valeur
      });
      ro.observe(grid);
      return {
        destroy() { ro.disconnect(); },
        update(f) {
          let shown = 0;
          items.forEach((it, n) => {
            const v = getPath(f, it.path);
            const { c, s } = cells[n];
            last[n] = v;
            const missing = v === undefined || v === null;
            c.hidden = missing && hideMissing;
            if (!c.hidden) shown++;
            const d = missing ? { text: '—', level: 'off' } : it.map ? it.map(v) : describeValue(it.path, v);
            setText(s, d.text);
            setLevel(c, d.level);
            c.classList.toggle('flash', !!d.flash);
          });
          if (emptyEl && emptyEl.hidden !== shown > 0) { emptyEl.hidden = shown > 0; grid.hidden = shown === 0; }
        },
      };
    },
  };
}
