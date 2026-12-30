import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createJumpWatch, jumpMix } from '../public/js/mfd/jump-watch.js';

// enregistrement réel (2 mesures/s), Nyx → Stanton : [ms, vitesse, G, carburant quantique, état quantique, système]
const rows = JSON.parse(fs.readFileSync(new URL('./jump-tunnel.json', import.meta.url), 'utf8'));
const frame = ([, speed, g, quantum_fuel, st, sys]) => ({ actor: { state: { location: { hierarchy: [{ id: sys }] } } },
  vehicle: { state: { quantum_travel: { state: `QUANTUM_TRAVEL_STATE_${st}` }, flight: { instruments: { speed, quantum_fuel, g_meter: { current: g } } } } } });
const run = (list) => { const w = createJumpWatch(), out = []; for (const r of list) { const e = w.feed(frame(r), 1e6 + r[0]); if (e) out.push([e, r[0]]); } return out; };

test('real jump: entry, new system, exit', () => {
  const ev = run(rows);
  assert.deepEqual(ev.map((e) => e[0]), ['start', 'system', 'end']);
  const s = (ev[2][1] - ev[0][1]) / 1000;
  assert.ok(s > 88 && s < 96, `${s} s`);
});
test('MFD opened inside the tunnel', () => {
  assert.deepEqual(run(rows.filter((r) => r[0] > 60e3)).map((e) => e[0]), ['start', 'system', 'end']);
});
test('a violent shock without fuel burn is cancelled', () => {
  assert.deepEqual(run(Array.from({ length: 60 }, (_, i) => [i * 500, 0, i === 5 ? 200 : 0, 0.5, 'IDLE', 'NyxSolarSystem'])).map((e) => e[0]), ['start', 'cancel']);
});
test('fuel burned by a quantum jump is not a tunnel', () => {
  assert.deepEqual(run(Array.from({ length: 80 }, (_, i) => [i * 500, 0, 0, 0.9 - Math.min(i, 62) * 0.002, i < 60 ? 'TRAVELING' : 'COOLDOWN', 'NyxSolarSystem'])), []);
});
test('color: departure first, slow change around the middle, then arrival', () => {
  assert.deepEqual([0, 36, 46, 56, 92].map((t) => jumpMix(t)), [0, 0, 0.5, 1, 1]);
  assert.equal(jumpMix(80, null), 0); // destination inconnue
  assert.deepEqual([80, 90, 100].map((t) => jumpMix(t, 80)), [0, 0.5, 1]);
});
