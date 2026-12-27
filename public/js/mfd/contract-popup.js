// Popup verte au centre de l'écran quand un contrat est réussi. Source : session.missions.done (Game.log, lu toutes les 5 s) ;
// la télémétrie ne signale pas la fin d'un contrat. Plusieurs contrats finis ensemble s'affichent l'un après l'autre.
import { T } from '../i18n.js';
import { icon } from './icons.js';

const SHOW_MS = 6000;

export function createContractPopup(sc) {
  const el = document.createElement('div');
  el.className = 'contract-pop';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="cp-icon">${icon('check')}</span><div><small>${T('Contract Complete', 'Contrat terminé')}</small><b></b></div>`;
  document.body.append(el);
  const title = el.querySelector('b');
  const queue = [];
  let seen = null, busy = false;

  function next() {
    const c = queue.shift();
    if (!c) { busy = false; return; }
    busy = true;
    title.textContent = c.title ?? '';
    title.hidden = !c.title;
    el.classList.add('on');
    setTimeout(() => { el.classList.remove('on'); setTimeout(next, 500); }, SHOW_MS);
  }

  sc.on('session', (s) => {
    const done = s?.missions?.done;
    if (!done) return;
    const first = !seen; // à l'ouverture de la page, les contrats déjà finis ne sont pas annoncés
    seen ??= new Set();
    for (const c of done) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      if (!first && Date.now() - Date.parse(c.at) < 120e3) queue.push(c);
    }
    if (!busy) next();
  });
}
