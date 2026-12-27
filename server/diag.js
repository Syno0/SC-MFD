// Diagnostic: node server/diag.js [host:port ...]  — tests the telemetry gRPC service on each address.
// 5.0 : envoie `authorization: Bearer <phrase>` — SC_TELEMETRY_PASSPHRASE, sinon USER.cfg / profil du jeu (comme le pont).
import * as grpc from '@grpc/grpc-js';
import { GameTelemetryService } from './proto.js';
import { createPassphraseSource } from './passphrase.js';
const pp = createPassphraseSource({
  explicit: process.env.SC_TELEMETRY_PASSPHRASE ?? null,
  dirs: () => [process.env.SC_GAME_DIR, 'C:\\Program Files\\Roberts Space Industries\\StarCitizen', 'G:\\Games\\RSI\\StarCitizen'].filter(Boolean),
  branchDir: () => null,
}).pick();
console.log(`phrase secrète : ${pp ? pp.source : 'aucune'}`);
const md = () => { const m = new grpc.Metadata(); if (pp) m.set('authorization', `Bearer ${pp.value}`); return m; };
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['127.0.0.1:2942'];
const probe = (addr) => new Promise((resolve) => {
  const c = new GameTelemetryService(addr, grpc.credentials.createInsecure());
  c.ListTriggerableActions({}, md(), { deadline: Date.now() + 3000 }, (err, res) => {
    const list = err ? `${grpc.status[err.code]} ${err.details}` : `OK ${res.actions.length} actions`;
    let n = 0; const t0 = Date.now();
    const call = c.TelemetryStream({}, md(), { deadline: Date.now() + 4000 });
    call.on('data', () => n++);
    call.on('error', (e) => done(`${grpc.status[e.code]} ${e.details}`));
    call.on('status', (s) => s.code === 0 && done('OK (ended by server)'));
    let fin = false;
    function done(st) { if (fin) return; fin = true; c.close(); resolve(`${addr}\n  ListTriggerableActions: ${list}\n  TelemetryStream: ${st}, ${n} frames in ${Date.now() - t0} ms`); }
  });
});
for (const t of targets) console.log(await probe(t));
process.exit(0);
