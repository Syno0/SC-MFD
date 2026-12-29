// Filtres des journaux (widgets `journal` et `fightlog`) : engrenage en haut à droite de la tuile → fenêtre de cases à cocher.
// On filtre à l'affichage, pas à l'enregistrement : recocher une catégorie fait réapparaître ses événements récents.
// Seules les catégories masquées sont gardées (`localStorage mfd.logfilter.<journal>`) : une catégorie ajoutée plus tard est visible.
import { T } from '../i18n.js';
import { icon } from './icons.js';

/** Garde les `max` éléments les plus récents de chaque catégorie (liste triée du plus récent au plus ancien) :
 *  une catégorie masquée mais bavarde ne doit pas chasser les événements affichés. */
export function capByCat(items, max) {
  const n = {};
  return items.filter((i) => (n[i.cat] = (n[i.cat] ?? 0) + 1) <= max);
}

/** cats : { id: [titre, détail] } ; un événement de catégorie inconnue compte comme `other`. */
export function createLogFilter(id, title, cats) {
  const key = `mfd.logfilter.${id}`, subs = new Set();
  let hidden = new Set(), version = 0;
  try { hidden = new Set(JSON.parse(localStorage.getItem(key) ?? '[]').filter((c) => cats[c])); } catch { /* réglage illisible : tout afficher */ }
  const set = (next) => {
    hidden = new Set(next);
    localStorage.setItem(key, JSON.stringify([...hidden]));
    version++;
    for (const fn of subs) fn();
  };
  return {
    title, cats,
    get version() { return version; },
    get active() { return hidden.size > 0; },
    shows: (cat) => !hidden.has(cats[cat] ? cat : 'other'),
    toggle(cat) { const next = new Set(hidden); if (!next.delete(cat)) next.add(cat); set(next); },
    all(on) { set(on ? [] : Object.keys(cats)); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

export const filterButton = () => `<button class="mini-btn log-cog" type="button" data-filter aria-label="${T('Choose what to show', 'Choisir quoi afficher')}">${icon('cog')}</button>`;

let modal = null, current = null;
const close = () => { if (modal) modal.hidden = true; current = null; };
function render() {
  for (const b of modal.querySelectorAll('[data-cat]')) {
    const on = current.shows(b.dataset.cat);
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on);
  }
}
export function openLogFilter(filter) {
  if (!modal) {
    modal = document.createElement('div');
    modal.className = 'modal';
    document.body.append(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest('[data-close]')) return close();
      const cat = e.target.closest('[data-cat]')?.dataset.cat, all = e.target.closest('[data-all]')?.dataset.all;
      if (cat) current.toggle(cat); else if (all) current.all(all === '1'); else return;
      render();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }
  current = filter;
  modal.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-label="${filter.title}">
    <header class="set-head"><h2>${filter.title}</h2><button class="btn icon-btn" type="button" data-close aria-label="${T('Close', 'Fermer')}">${icon('close')}</button></header>
    <div class="log-cats">${Object.entries(filter.cats).map(([id, [name, detail]]) => `<button type="button" role="checkbox" data-cat="${id}">
      <i>${icon('check')}</i><span>${name}<small>${detail}</small></span></button>`).join('')}</div>
    <footer class="log-all"><button class="mini-btn" type="button" data-all="1">${T('Show all', 'Tout afficher')}</button>
      <button class="mini-btn" type="button" data-all="0">${T('Hide all', 'Tout masquer')}</button></footer></div>`;
  render();
  modal.hidden = false;
}
