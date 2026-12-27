// Phrase secrète de la télémétrie (5.0, exe PTU du 05/12/2026) : le jeu exige `authorization: Bearer <phrase>` sur chaque appel gRPC.
// Texte de l'exe : « Passphrase that telemetry clients send as 'authorization: Bearer <passphrase>'. Up to 128 characters.
// When empty while Game Telemetry is on, the game generates one and saves it in the profile. » (cvar server.game.telemetry.passphrase)
// Format généré (tests unitaires de l'exe) : mots en minuscules reliés par des tirets ; une phrase libre est acceptée si elle ne
// contient que de l'ASCII imprimable (espaces compris, pas de tabulation ni d'accent).
//
// Sources essayées dans l'ordre ; si le jeu répond UNAUTHENTICATED, le pont passe à la suivante :
//   1. --passphrase / SC_TELEMETRY_PASSPHRASE
//   2. USER.cfg de la branche : server.game.telemetry.passphrase = …
//   3. profil du jeu : USER/Client/0/Profiles/default/attributes.xml, attribut *Telemetry*Pass* (nom exact encore inconnu)
//   4. phrase collée dans le MFD (config.local.json, hors de public/)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';
import { T } from './i18n.js';

export const MAX_LENGTH = 128;
const CONFIG_FILE = path.join(DATA_DIR, 'config.local.json');
const BRANCHES = ['PTU', 'LIVE', 'EPTU', 'TECH-PREVIEW', 'HOTFIX'];

/** null si valide, sinon le motif du refus (en français). */
export function checkPassphrase(p) {
  if (typeof p !== 'string' || !p) return T('empty passphrase', 'phrase vide');
  if (p.length > MAX_LENGTH) return T(`${MAX_LENGTH} characters maximum`, `${MAX_LENGTH} caractères au maximum`);
  if (!/^[\x20-\x7e]+$/.test(p)) return T('printable ASCII characters only (no accents or tabs)', 'caractères ASCII imprimables uniquement (pas d\'accent ni de tabulation)');
  return null;
}

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const unXml = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e.toLowerCase()]
  ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));

function fromUserCfg(text) {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*server\.game\.telemetry\.passphrase\s*=\s*(.*?)\s*$/i.exec(line);
    if (m) return m[1].replace(/^"(.*)"$/, '$1');
  }
  return null;
}

function fromAttributes(text) {
  for (const m of text.matchAll(/<Attr\s+name="([^"]*)"\s+value="([^"]*)"/g)) {
    if (/telemetry/i.test(m[1]) && /pass/i.test(m[1])) return unXml(m[2]);
  }
  return null;
}

function loadSaved() {
  try { return JSON.parse(readText(CONFIG_FILE) ?? '{}').passphrase || null; } catch { return null; }
}

/**
 * @param {{explicit?: string|null, dirs: () => string[], branchDir: () => string|null, log?: Function}} o
 *   dirs : dossiers StarCitizen candidats ; branchDir : dossier de la branche dont on suit le Game.log (prioritaire)
 */
export function createPassphraseSource({ explicit = null, dirs, branchDir, log = () => {} }) {
  let saved = loadSaved();
  const rejected = new Set();
  let current = null; // {value, source}
  let accepted = null;
  let tryFirst = null; // phrase tout juste collée : essayée avant les autres

  function candidates() {
    const out = [];
    const add = (value, source) => {
      value = value?.trim();
      if (value && !checkPassphrase(value) && !out.some((c) => c.value === value)) out.push({ value, source });
    };
    add(explicit, T('option', 'option'));
    const branchDirs = [branchDir(), ...dirs().flatMap((d) => BRANCHES.map((b) => path.join(d, b)))].filter(Boolean);
    for (const d of [...new Set(branchDirs)]) {
      const cfg = readText(path.join(d, 'USER.cfg'));
      if (cfg) add(fromUserCfg(cfg), `USER.cfg (${path.basename(d)})`);
      const attrs = readText(path.join(d, 'USER', 'Client', '0', 'Profiles', 'default', 'attributes.xml'));
      if (attrs) add(fromAttributes(attrs), T(`game profile (${path.basename(d)})`, `profil du jeu (${path.basename(d)})`));
    }
    add(saved, T('entered in the MFD', 'saisie MFD'));
    return out;
  }

  return {
    /** Choisit la phrase à envoyer au prochain appel (relit les fichiers). Renvoie {value, source} ou null. */
    pick() {
      const list = candidates();
      const fresh = tryFirst && list.find((c) => c.value === tryFirst);
      tryFirst = null;
      if (fresh) return (current = fresh);
      if (accepted && list.some((c) => c.value === accepted.value)) return (current = accepted);
      let next = list.find((c) => !rejected.has(c.value));
      if (!next && list.length) { rejected.clear(); next = list[0]; }
      return (current = next ?? null);
    },
    get current() { return current; },
    /** Le jeu a refusé la phrase `c` (celle de l'appel). Renvoie true s'il reste une autre phrase à essayer tout de suite. */
    reject(c = current) {
      if (!c) return false;
      rejected.add(c.value);
      if (accepted?.value === c.value) accepted = null;
      log(`[auth] passphrase rejected (${c.source})`);
      return candidates().some((x) => !rejected.has(x.value));
    },
    /** Le jeu a accepté la phrase `c` (celle de l'appel, pas forcément la courante si elle a changé entre-temps). */
    accept(c = current) {
      if (!c || rejected.has(c.value) && c !== current) return;
      if (accepted?.value !== c.value) { accepted = c; log(`[auth] passphrase accepted (${c.source})`); }
      current = c;
    },
    /** Phrase collée dans le MFD ; '' ou null pour l'effacer. Renvoie null ou un message d'erreur. */
    save(p) {
      p = typeof p === 'string' ? p.trim() : '';
      if (p) { const err = checkPassphrase(p); if (err) return err; }
      saved = p || null;
      rejected.clear();
      accepted = null;
      current = null;
      tryFirst = saved;
      try {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...JSON.parse(readText(CONFIG_FILE) ?? '{}'), passphrase: saved }, null, 2));
      } catch (e) { return T(`cannot write file: ${e.message}`, `écriture impossible : ${e.message}`); }
      log(`[auth] passphrase ${saved ? 'saved' : 'cleared'} (entered in the MFD)`);
      return null;
    },
    get hasSaved() { return !!saved; },
  };
}
