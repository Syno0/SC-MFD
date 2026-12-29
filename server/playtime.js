// Temps de jeu : durée pendant laquelle le jeu est ouvert (première → dernière ligne de chaque Game.log).
// Au démarrage du pont, les anciens journaux (<branche>/logbackups) sont relus : seulement le début et la fin de chaque fichier.
// Chaque partie est gardée dans playtime.json (début → fin) : le total survit aux mises à jour de l'appli et du jeu, et à
// l'effacement des anciens journaux. Une même partie (même heure de début) n'est jamais comptée deux fois.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const BRANCHES = ['LIVE', 'PTU', 'EPTU', 'TECH-PREVIEW', 'HOTFIX'];
// Même fichier pour l'appli installée et le pont lancé depuis les sources (dossier utilisateur de l'appli, hors installation).
export const dataDir = () => process.env.MFD_DATA_DIR || (process.env.APPDATA ? path.join(process.env.APPDATA, 'sc-mfd') : DATA_DIR);
const STAMP = /^<(\d{4}-\d\d-\d\dT[\d:.]+Z)>/gm;
const SAVE_MS = 60e3, DAY = 86400e3;

/** Première et dernière heure d'un journal, ou null. */
async function logSpan(file) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const read = async (pos, len) => { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.toString('latin1', 0, bytesRead); };
    const start = (await read(0, Math.min(size, 4096))).matchAll(STAMP).next().value?.[1];
    if (!start) return null;
    const tail = Math.min(size, 65536);
    const end = [...(await read(size - tail, tail)).matchAll(STAMP)].at(-1)?.[1] ?? start;
    return [Date.parse(start), Date.parse(end)];
  } finally { await fh.close(); }
}

/** Durée totale entre from et to, sans compter deux fois les parties simultanées. sessions : [début, fin] triées. */
export function totalMs(sessions, from = 0, to = Infinity) {
  let sum = 0, last = from;
  for (const [a, b] of sessions) {
    const s = Math.max(a, last), e = Math.min(b, to);
    if (e > s) { sum += e - s; last = e; }
  }
  return sum;
}

export function createPlaytime({ dirs, file = path.join(dataDir(), 'playtime.json'), log = () => {}, onChange = () => {} }) {
  const sessions = new Map(); // début (ms) → fin (ms)
  let ready = false, dirty = false, savedAt = 0, saving = null;
  const add = (a, b) => {
    if (!(a > 0) || !(b >= a) || (sessions.get(a) ?? -1) >= b) return;
    sessions.set(a, b);
    dirty = true;
  };

  async function load() {
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    try {
      for (const [a, b] of JSON.parse(text).sessions) add(Date.parse(a), Date.parse(b));
    } catch { // fichier abîmé : mis de côté, jamais écrasé
      await fs.rename(file, `${file}.damaged-${Date.now()}`);
      log('[playtime] damaged file set aside, rebuilding from game logs');
    }
  }
  async function save() {
    dirty = false;
    savedAt = Date.now();
    await load(); // un autre pont a pu écrire entre-temps : on fusionne
    dirty = false;
    const iso = (t) => new Date(t).toISOString();
    const rows = [...sessions].sort((x, y) => x[0] - y[0]).map(([a, b]) => JSON.stringify([iso(a), iso(b)]));
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `{"version":1,"sessions":[\n${rows.join(',\n')}\n]}\n`);
    await fs.rename(tmp, file);
  }
  const trySave = () => { saving ??= save().catch((e) => { dirty = true; log(`[playtime] ${e.message}`); }).finally(() => { saving = null; }); return saving; };

  async function init() {
    try { await load(); } catch (e) { return log(`[playtime] ${e.message}`); } // illisible : ne rien écrire par-dessus
    dirty = false;
    for (const dir of dirs) for (const branch of BRANCHES) {
      const old = path.join(dir, branch, 'logbackups');
      const names = (await fs.readdir(old).catch(() => [])).filter((n) => /^Game.*\.log$/i.test(n)).map((n) => path.join(old, n));
      for (const f of [...names, path.join(dir, branch, 'Game.log')]) {
        const span = await logSpan(f).catch(() => null);
        if (span) add(...span);
      }
    }
    ready = true;
    if (dirty) await trySave();
    log(`[playtime] ${sessions.size} sessions, ${Math.round(totalMs([...sessions].sort((x, y) => x[0] - y[0])) / 3600e3)} h`);
    onChange();
  }
  const done = init();

  return {
    done,
    /** Partie en cours, d'après le Game.log suivi par le pont. */
    touch(startedAt, updatedAt) {
      if (!ready || !startedAt || !updatedAt) return;
      add(Date.parse(startedAt), Date.parse(updatedAt));
      if (dirty && Date.now() - savedAt > SAVE_MS) trySave();
    },
    /** {total, today, week (7 jours glissants), current, count, since} en ms, ou null tant que l'historique n'est pas lu. */
    get(startedAt = null) {
      if (!ready) return null;
      const list = [...sessions].sort((x, y) => x[0] - y[0]);
      const a = Date.parse(startedAt), midnight = new Date().setHours(0, 0, 0, 0);
      return {
        total: totalMs(list), today: totalMs(list, midnight), week: totalMs(list, Date.now() - 7 * DAY),
        current: sessions.has(a) ? sessions.get(a) - a : null, count: list.length, since: list.length ? new Date(list[0][0]).toISOString() : null,
      };
    },
  };
}
