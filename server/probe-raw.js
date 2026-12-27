// Sonde : node server/probe-raw.js [host:port] [secondes]
// 1) réflexion gRPC (schéma publié par le jeu, s'il l'expose) ;
// 2) flux de télémétrie brut décodé au niveau « wire » : liste chaque champ rencontré (chemin de numéros), le compare au proto
//    local et signale les champs INCONNUS (ajoutés par CIG mais absents de proto/sc_telemetry_v1.proto, donc perdus au décodage).
import * as grpc from '@grpc/grpc-js';
import protobuf from 'protobufjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPassphraseSource } from './passphrase.js';

const addr = process.argv[2] ?? '127.0.0.1:2942';
const secs = Number(process.argv[3] ?? 8);
// 5.0 : `authorization: Bearer <phrase>` — SC_TELEMETRY_PASSPHRASE, sinon USER.cfg / profil du jeu (comme le pont)
const pp = createPassphraseSource({
  explicit: process.env.SC_TELEMETRY_PASSPHRASE ?? null,
  dirs: () => [process.env.SC_GAME_DIR, 'C:\\Program Files\\Roberts Space Industries\\StarCitizen', 'G:\\Games\\RSI\\StarCitizen'].filter(Boolean),
  branchDir: () => null,
}).pick();
console.log(`Phrase secrète : ${pp ? pp.source : 'aucune'}`);
const authMd = () => { const m = new grpc.Metadata(); if (pp) m.set('authorization', `Bearer ${pp.value}`); return m; };
const root = await protobuf.load(path.join(path.dirname(fileURLToPath(import.meta.url)), '../proto/sc_telemetry_v1.proto'));
const T = (n) => root.lookupType(`sc.game.telemetry.v1.${n}`);

// ---- 1. réflexion (v1 puis v1alpha), requête list_services encodée à la main : ServerReflectionRequest{ list_services = 7 : "" }
async function reflect(svc) {
  const client = new grpc.Client(addr, grpc.credentials.createInsecure());
  const req = Buffer.from([0x3a, 0x00]);
  return new Promise((resolve) => {
    const call = client.makeBidiStreamRequest(`/${svc}/ServerReflectionInfo`, (b) => b, (b) => b, new grpc.Metadata(), { deadline: Date.now() + 3000 });
    call.on('data', (b) => { resolve(`OK ${b.toString('latin1').replace(/[^\x20-\x7e]+/g, ' ').trim()}`); call.end(); });
    call.on('error', (e) => resolve(`${grpc.status[e.code]} ${e.details}`));
    call.write(req);
  }).finally(() => client.close());
}
console.log('Réflexion v1      :', await reflect('grpc.reflection.v1.ServerReflection'));
console.log('Réflexion v1alpha :', await reflect('grpc.reflection.v1alpha.ServerReflection'));

// ---- 2. décodage wire
function readVarint(buf, pos) {
  let x = 0n, shift = 0n, b;
  do { b = buf[pos++]; x |= BigInt(b & 0x7f) << shift; shift += 7n; } while (b & 0x80);
  return [x, pos];
}
/** Parcourt un message ; type = protobuf.Type connu (ou null). seen : Map(chemin → {known, wire, sample, count}) */
function walk(buf, type, prefix, seen, depth = 0) {
  let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos);
    const no = Number(key >> 3n), wt = Number(key & 7n);
    const field = type?.fieldsById?.[no] ?? null;
    const p = `${prefix}${prefix ? '.' : ''}${field ? field.name : '#' + no}`;
    let sample, sub = null;
    if (wt === 0) { let v; [v, pos] = readVarint(buf, pos); sample = v.toString(); }
    else if (wt === 1) { sample = buf.readDoubleLE(pos).toPrecision(6); pos += 8; }
    else if (wt === 5) { sample = buf.readFloatLE(pos).toPrecision(6); pos += 4; }
    else if (wt === 2) {
      let len; [len, pos] = readVarint(buf, pos); len = Number(len);
      sub = buf.subarray(pos, pos + len); pos += len;
      sample = `${len} o`;
    } else { sample = `wire ${wt} ?`; pos = buf.length; }
    const e = seen.get(p) ?? { known: !!field, wire: wt, sample, count: 0, values: new Set() };
    e.count++; e.sample = sample;
    if (wt !== 2 && e.values.size < 6) e.values.add(sample);
    seen.set(p, e);
    if (sub && depth < 8) {
      const rt = field?.resolvedType;
      if (rt instanceof protobuf.Type) walk(sub, rt, p, seen, depth + 1);
      else if (field?.repeated && (field.type === 'float' || field.type === 'fixed32')) {
        // repeated scalaire « packed » : un bloc de valeurs de 4 octets
        const vals = [];
        for (let i = 0; i + 4 <= sub.length; i += 4) vals.push(sub.readFloatLE(i).toPrecision(4));
        if (e.values.size < 6) e.values.add(`[${vals.join(', ')}]`); e.sample = `${vals.length} valeurs`;
      } else if (field?.repeated && field.type !== 'string' && field.type !== 'bytes') {
        const vals = []; let q = 0;
        while (q < sub.length && vals.length < 32) { let v; [v, q] = readVarint(sub, q); vals.push(String(v)); }
        if (e.values.size < 6) e.values.add(`[${vals.join(', ')}]`); e.sample = `${vals.length} valeurs`;
      } else if (!field || !(field.type === 'string' || field.type === 'bytes')) {
        // inconnu (ou packed) : essai en sous-message, sinon texte
        try { walk(sub, null, p, seen, depth + 1); }
        catch { e.sample = JSON.stringify(sub.toString('utf8').slice(0, 60)); }
      } else if (e.values.size < 6) e.values.add(JSON.stringify(sub.toString('utf8').slice(0, 50)));
    }
  }
}

const client = new grpc.Client(addr, grpc.credentials.createInsecure());
const seen = new Map();
let frames = 0;
await new Promise((resolve) => {
  const call = client.makeServerStreamRequest('/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream',
    () => Buffer.alloc(0), (b) => b, {}, authMd(), { deadline: Date.now() + secs * 1000 });
  call.on('data', (b) => { frames++; try { walk(b, T('TelemetryStreamResponse'), '', seen); } catch (e) { console.log('décodage :', e.message); } });
  call.on('error', resolve);
  call.on('status', resolve);
});
client.close();
console.log(`\n${frames} frames en ${secs} s, ${seen.size} champs vus`);
const unknown = [...seen].filter(([p, e]) => !e.known || p.includes('#'));
console.log(`\nChamps INCONNUS (${unknown.length}) :`);
for (const [p, e] of unknown) console.log(`  ${p}  wire=${e.wire}  ×${e.count}  ex: ${[...e.values].join(' | ') || e.sample}`);
console.log('\nTous les champs connus vus :');
for (const [p, e] of seen) if (e.known && !p.includes('#')) console.log(`  ${p}  ${[...e.values].slice(0, 4).join(' | ')}`);
process.exit(0);
