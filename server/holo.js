// Hologrammes 3D des véhicules : maillages officiels (holoviewer RSI / jeu) convertis en .glb par FleetYards (API publique, api.fleetyards.net).
// Rien n'est embarqué dans le projet : le pont télécharge le modèle du véhicule occupé à la première utilisation, le garde dans
// cache/holo/, puis le ressert hors ligne. Seul l'identifiant du modèle est envoyé, aucune donnée du joueur.
//
// Mise à jour : le catalogue (≈ 250 véhicules) est relu s'il a plus de 7 jours, ou si une classe est inconnue (nouveau vaisseau ; 6 h mini
// entre deux essais). La fiche du véhicule occupé est revérifiée au plus une fois par jour ; si son fichier a changé, il est remplacé.
//
//   npm run holo                       état du cache
//   npm run holo -- DRAK_Cutlass_Black …  télécharger des modèles précis
//   npm run holo -- --all              tout télécharger (≈ 1,4 Go), un par un
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './paths.js';
import { T, localize } from './i18n.js';

const API = 'https://api.fleetyards.net/v1';
export const HOLO_DIR = path.join(DATA_DIR, 'cache', 'holo');
const INDEX = path.join(HOLO_DIR, 'index.json');
const H = 3600e3, INDEX_TTL = 7 * 24 * H, MISS_TTL = 6 * H, MODEL_TTL = 24 * H, RETRY = 5 * 60e3;
const MAX_FILE = 80e6;

/** Fiche compacte : on ne garde que ce qui sert au MFD. Le nom de fichier change quand FleetYards remplace le modèle. */
function compact(m) {
  const id = String(m.scIdentifier ?? '').toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(id)) return null;
  const file = (pose, ...keys) => {
    const f = keys.map((k) => m.media?.[k]).find((x) => x?.url);
    return f ? { url: f.url, size: f.size, name: `${id}.${pose}.${crypto.createHash('sha1').update(f.signedId ?? f.url).digest('hex').slice(0, 10)}.glb` } : null;
  };
  const x = m.metrics ?? {};
  return {
    id, slug: m.slug, name: m.name, manufacturer: m.manufacturer?.name ?? null, ground: !!x.isGroundVehicle,
    length: x.length ?? null, beam: x.beam ?? null, height: x.height ?? null, mass: x.mass ?? null,
    flight: file('flight', 'holoLite', 'holo'), landed: file('landed', 'landedHoloLite', 'landedHolo'), checkedAt: Date.now(),
  };
}

export function createHoloStore({ log = () => {} } = {}) {
  let index = null, indexJob = null, indexTriedAt = 0;
  const jobs = new Map(); // téléchargements en cours, par nom de fichier

  async function getJson(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60e3) });
    if (!r.ok) throw new Error(T(`FleetYards: HTTP ${r.status}`, `FleetYards : HTTP ${r.status}`));
    return r.json();
  }
  async function saveIndex() {
    await fsp.mkdir(HOLO_DIR, { recursive: true });
    await fsp.writeFile(`${INDEX}.tmp`, JSON.stringify(index));
    await fsp.rename(`${INDEX}.tmp`, INDEX);
  }
  function refreshIndex() {
    indexTriedAt = Date.now();
    return (indexJob ??= (async () => {
      const models = {};
      for (let page = 1, total = 1; page <= total; page++) {
        const j = await getJson(`${API}/models?perPage=240&page=${page}`);
        total = j.meta?.pagination?.totalPages ?? 1;
        for (const m of j.items ?? []) { const c = compact(m); if (c) models[c.id] = c; }
      }
      if (!Object.keys(models).length) throw new Error(T('FleetYards: empty catalog', 'FleetYards : catalogue vide'));
      index = { at: Date.now(), models };
      await saveIndex();
      log(`[holo] catalog: ${Object.keys(models).length} vehicles`);
    })().finally(() => { indexJob = null; }));
  }
  async function ensureIndex() {
    if (!index) { try { index = JSON.parse(await fsp.readFile(INDEX, 'utf8')); } catch { /* premier lancement */ } }
    if (!index) return Date.now() - indexTriedAt > RETRY || indexJob ? refreshIndex() : Promise.reject(new Error(T('catalog unavailable, will retry later', 'catalogue indisponible, nouvel essai plus tard')));
    if (Date.now() - index.at > INDEX_TTL && Date.now() - indexTriedAt > H) refreshIndex().catch((e) => log(`[holo] ${e.message}`)); // en arrière-plan
  }

  /** Classe du jeu → fiche. À défaut de la variante exacte, le modèle de base (RSI_Ursa_Rover_X → RSI_Ursa_Rover). */
  function find(cls) {
    const parts = cls.toLowerCase().replace(/_\d{6,}$/, '').split('_');
    for (let n = parts.length; n >= 2; n--) {
      const m = index.models[parts.slice(0, n).join('_')];
      if (m) return { m, exact: n === parts.length };
    }
    return null;
  }

  const has = (f) => !!f && fs.existsSync(path.join(HOLO_DIR, f.name));
  function download(f) {
    if (has(f)) return Promise.resolve();
    if (!jobs.has(f.name)) {
      jobs.set(f.name, (async () => {
        const r = await fetch(f.url, { signal: AbortSignal.timeout(180e3) });
        if (!r.ok) throw new Error(T(`model: HTTP ${r.status}`, `modèle : HTTP ${r.status}`));
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > MAX_FILE || buf.toString('latin1', 0, 4) !== 'glTF') throw new Error(T('model: unexpected file', 'modèle : fichier inattendu'));
        await fsp.mkdir(HOLO_DIR, { recursive: true });
        const dest = path.join(HOLO_DIR, f.name);
        await fsp.writeFile(`${dest}.tmp`, buf);
        await fsp.rename(`${dest}.tmp`, dest);
        log(`[holo] ${f.name} (${(buf.length / 1e6).toFixed(1)} MB)`);
        // anciennes versions du même modèle
        const prefix = f.name.split('.').slice(0, 2).join('.') + '.';
        for (const old of await fsp.readdir(HOLO_DIR)) if (old.startsWith(prefix) && old.endsWith('.glb') && old !== f.name) await fsp.rm(path.join(HOLO_DIR, old), { force: true });
      })().finally(() => jobs.delete(f.name)));
    }
    return jobs.get(f.name);
  }

  /** Fiche revérifiée une fois par jour : nouveau fichier → téléchargé, servi à la prochaine demande. */
  async function recheck(m) {
    const last = m.checkedAt;
    m.checkedAt = Date.now();
    try {
      const c = compact(await getJson(`${API}/models/${encodeURIComponent(m.slug)}`));
      if (c?.id !== m.id) return;
      for (const f of [c.flight, c.landed]) if (f) await download(f);
      index.models[c.id] = c;
      await saveIndex();
    } catch (e) { m.checkedAt = last + H; log(`[holo] checking ${m.id}: ${e.message}`); }
  }

  async function get(cls) {
    if (!/^[\w-]{3,80}$/.test(cls ?? '')) return { ok: false, error: T('invalid class', 'classe invalide') };
    await ensureIndex();
    let hit = find(cls);
    if (!hit?.exact && Date.now() - Math.max(index.at, indexTriedAt) > MISS_TTL) { await refreshIndex().catch((e) => log(`[holo] ${e.message}`)); hit = find(cls); }
    if (!hit?.m.flight) return { ok: false, error: T('no model for this vehicle', 'aucun modèle pour ce véhicule') };
    const { m, exact } = hit;
    if (has(m.flight) && Date.now() - m.checkedAt > MODEL_TTL) recheck(m);
    await download(m.flight);
    if (m.landed) await download(m.landed).catch((e) => log(`[holo] landed pose: ${e.message}`));
    const { id, name, manufacturer, ground, length, beam, height, mass } = m;
    return { ok: true, id, exact, name, manufacturer, ground, length, beam, height, mass, flight: `/holo/${m.flight.name}`, landed: has(m.landed) ? `/holo/${m.landed.name}` : null };
  }
  return { get, ensureIndex, refreshIndex, age: () => Date.now() - (index?.at ?? 0), all: () => Object.values(index?.models ?? {}), has };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), store = createHoloStore({ log: (t) => console.log(localize(t)) });
  await store.ensureIndex();
  if (args.length && store.age() > 60e3) await store.refreshIndex();
  const list = args.includes('--all') ? store.all().map((m) => m.id) : args;
  for (const c of list) { const r = await store.get(c).catch((e) => ({ error: e.message })); console.log(localize(r.ok ? `OK   ${r.name}` : `FAILED ${c}: ${r.error}`)); }
  const all = store.all();
  console.log(`${all.filter((m) => store.has(m.flight)).length} of ${all.length} models cached — ${HOLO_DIR}`);
}
