// Langue de l'interface : anglais par défaut, français au choix (Paramètres › Langue, `localStorage mfd.lang`).
// Chaque texte porte ses deux versions côte à côte : T('Speed', 'Vitesse'). Termes anglais = ceux du jeu (global.ini).
// La langue est fixée au chargement : setLang() recharge la page. `?lang=fr|en` l'impose sans l'enregistrer.
const pick = (l) => (l === 'fr' || l === 'en' ? l : null);
const stored = () => { try { return localStorage.getItem('mfd.lang'); } catch { return null; } };
export const LANG = pick(new URLSearchParams(globalThis.location?.search ?? '').get('lang')) ?? pick(stored()) ?? 'en';
export const T = (en, fr) => (LANG === 'fr' ? fr : en);
/** Nombres et heures (24 h dans les deux langues). */
export const LOCALE = T('en-GB', 'fr-FR');
/** « 50% » en anglais, « 50 % » en français. */
export const PCT = T('%', '\u00a0%');

export function setLang(lang) {
  localStorage.setItem('mfd.lang', lang);
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  history.replaceState(null, '', url);
  location.reload();
}

/** Pages HTML : écrites en anglais, versions françaises dans data-fr (texte), data-fr-title, data-fr-aria-label, data-fr-placeholder. */
export function translatePage(root = document) {
  document.documentElement.lang = LANG;
  if (LANG !== 'fr') return;
  for (const el of root.querySelectorAll('[data-fr]')) {
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
    if (node) node.data = el.dataset.fr; else el.prepend(el.dataset.fr);
  }
  for (const a of ['title', 'aria-label', 'placeholder']) {
    for (const el of root.querySelectorAll(`[data-fr-${a}]`)) el.setAttribute(a, el.getAttribute(`data-fr-${a}`));
  }
}
