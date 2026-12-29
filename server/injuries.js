// Blessures affichées = blessures lues dans Game.log (seule source de la zone touchée), corrigées par la télémétrie :
//   - événement ACTOR_DEAD / ACTOR_RESPAWN : toutes les blessures antérieures sont oubliées (le log 5.0 ne note plus la mort) ;
//   - santé max revenue à 100 (une blessure l'abaisse) : les blessures signalées avant sont masquées après 3 s, et
//     oubliées après 60 s (au cas où le jeu annoncerait 100 un instant pendant l'apparition du personnage).
// L'heure d'oubli est gardée par branche dans injuries.json : relire le log au redémarrage du pont ne les fait pas revenir.
import fs from 'node:fs/promises';
import path from 'node:path';
import { dataDir } from './playtime.js';

const HIDE_MS = 3000, FORGET_MS = 60e3;

export function createInjuryTracker({ file = path.join(dataDir(), 'injuries.json'), log = () => {}, onChange = () => {}, onDeath = () => {} } = {}) {
  let cleared = {};         // branche → heure (ms) : les blessures signalées avant sont oubliées
  let fullSince = null, hidden = false;
  const done = fs.readFile(file, 'utf8').then((t) => { cleared = { ...JSON.parse(t).cleared, ...cleared }; onChange(); })
    .catch((e) => { if (e.code !== 'ENOENT') log(`[injuries] ${e.message}`); });
  let saving = done;

  function forget(branch, at) {
    if (!branch || (cleared[branch] ?? 0) >= at) return;
    cleared = { ...cleared, [branch]: at };
    saving = saving.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify({ version: 1, cleared }));
    }).catch((e) => log(`[injuries] ${e.message}`));
  }

  return {
    done,
    /** À chaque frame de télémétrie. `branch` : branche du Game.log suivi. */
    frame(f, branch, now = Date.now()) {
      const types = (f?.events?.events ?? []).map((e) => String(e.type));
      const died = types.some((t) => t.endsWith('ACTOR_DEAD'));
      if (died || types.some((t) => t.endsWith('ACTOR_RESPAWN'))) {
        forget(branch, now);
        if (died) onDeath(new Date(now).toISOString());
        onChange();
      }
      const max = f?.actor?.vitals?.health?.max;
      if (!(max >= 99.5)) { // blessé, ou santé inconnue (menu, chargement)
        fullSince = null;
        if (hidden) { hidden = false; onChange(); }
        return;
      }
      fullSince ??= now;
      if (!hidden && now - fullSince >= HIDE_MS) { hidden = true; onChange(); }
      if (now - fullSince >= FORGET_MS) forget(branch, fullSince);
    },
    /** Blessures encore d'actualité. */
    visible(list, branch) {
      const limit = Math.max(cleared[branch] ?? 0, hidden ? fullSince : 0);
      return (list ?? []).filter((i) => Date.parse(i.at) > limit);
    },
    saved: () => saving,
  };
}
