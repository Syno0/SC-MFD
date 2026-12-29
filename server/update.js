// Nouvelle version ? Une simple lecture de la dernière release publiée sur GitHub (API publique, sans compte ni donnée envoyée),
// au démarrage du pont puis une fois par jour. Rien n'est téléchargé ni installé : la page propose seulement d'ouvrir la release.
// Désactivable : --no-update-check ou MFD_NO_UPDATE_CHECK=1.
import fs from 'node:fs';

const REPO = 'Syno0/SC-MFD';
const DAY_MS = 86400e3, RETRY_MS = 3600e3;
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** a est-elle plus récente que b ? (« 0.10.0 » > « 0.9.1 ») */
export function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Appelle onUpdate({version, url}) quand une version plus récente que `current` est publiée. */
export function startUpdateCheck({ onUpdate, current = VERSION, log = () => {} }) {
  async function check() {
    let next = DAY_MS;
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const version = String((await r.json()).tag_name).match(/^v?(\d+\.\d+\.\d+)$/)?.[1];
      if (version && isNewer(version, current)) {
        log(`[update] version ${version} is available (installed: ${current})`);
        onUpdate({ version, url: `https://github.com/${REPO}/releases/tag/v${version}` });
      }
    } catch (e) { // hors ligne, GitHub indisponible… : sans conséquence, on réessaie plus tard
      log(`[update] check failed: ${e.message}`);
      next = RETRY_MS;
    }
    setTimeout(check, next).unref();
  }
  return check();
}
