import test from 'node:test';
import assert from 'node:assert/strict';
import { applyJump } from '../server/mock-game.js';
import { createJumpWatch } from '../public/js/mfd/jump-watch.js';

test('--mock-jump is detected like the real thing', () => {
  const w = createJumpWatch(), seen = [];
  const frame = (t) => ({ actor: { state: { location: {} } }, vehicle: { state: { flight: { instruments: { speed: 200 + (t % 7), quantum_fuel: 0.88, g_meter: { current: 1 } } } } } });
  for (let t = 0; t < 208; t += 0.05) { const e = w.feed(applyJump(frame(t), t), t * 1000); if (e) seen.push([e, Math.round(t)]); }
  assert.deepEqual(seen, [['start', 12], ['system', 92], ['end', 104], ['start', 116], ['system', 196]]);
});
