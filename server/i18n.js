// Textes du pont en deux langues. Une même donnée part vers des pages de langues différentes : T() renvoie donc une chaîne qui
// contient les deux versions entre caractères de contrôle ; elle se combine dans n'importe quel texte (même un autre T()).
// localize() garde la bonne au moment d'envoyer (JSON) ou d'écrire dans la console. Rien de tout ça ne sort du pont.
const A = '\u0001', B = '\u0002', C = '\u0003';
const PAIR = /\u0001([^\u0001-\u0003]*)\u0002([^\u0001-\u0003]*)\u0003/g;
export const T = (en, fr) => `${A}${en}${B}${fr}${C}`;
export const langOf = (url) => (/[?&]lang=fr\b/.test(url ?? '') ? 'fr' : 'en');

/** Texte ou JSON : ne garde que la langue demandée (les T() imbriqués sont résolus de l'intérieur vers l'extérieur). */
export function localize(text, lang = 'en') {
  if (text.includes('\\u0001')) text = text.replace(/\\u000([123])/g, (_, n) => String.fromCharCode(n)); // échappés par JSON.stringify
  while (text.includes(A)) {
    const next = text.replace(PAIR, lang === 'fr' ? '$2' : '$1');
    if (next === text) return text.replace(/[\u0001-\u0003]/g, '');
    text = next;
  }
  return text;
}
