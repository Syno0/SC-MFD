// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { indexMap, createLocator, dist } from '../public/js/mfd/starmap-pos.js';

const map = indexMap(JSON.parse(fs.readFileSync(new URL('../public/data/starmap.json', import.meta.url), 'utf8')));
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const frame = (ids, qt = null) => ({ actor: { state: { location: { hierarchy: ids.map((id) => ({ id, display_name: id })) } } }, vehicle: { state: { quantum_travel: qt } } });
const jump = (id, m) => ({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', remaining_distance_m: m, destination: { id, display_name: id } });
const NYX = 'NyxSolarSystem';

test('every parent exists and positions are finite', () => {
  for (const o of map.byId.values()) {
    assert.ok(o.pos.length === 3 && o.pos.every(Number.isFinite), o.id);
    if (o.parent) assert.ok(map.byId.has(o.parent), `${o.id} → ${o.parent}`);
  }
});
test('known place, then body only, then free space keeps the last known place', () => {
  const l = createLocator(map, mem());
  l.feed(frame([NYX, 'Nyx_Levski']));
  assert.deepEqual([l.P.kind, l.P.system, l.P.obj.name], ['place', 'nyx', 'Levski']);
  l.feed(frame([NYX, 'Nyx1', 'something_not_on_the_map']));
  assert.deepEqual([l.P.kind, l.P.obj.name], ['body', 'Nyx I']);
  l.feed(frame([NYX]));
  assert.deepEqual([l.P.kind, l.P.obj.name], ['last', 'Nyx I']);
});
test('jump: the point moves on the line, at the remaining distance from the destination', () => {
  const l = createLocator(map, mem()), a = map.byId.get('Nyx1').pos, b = map.byId.get('Nyx_Levski').pos, D = dist(a, b);
  l.feed(frame([NYX, 'Nyx1']), 1000);
  l.feed(frame([NYX], jump('Nyx_Levski', D * 1000)), 2000);
  l.feed(frame([NYX], jump('Nyx_Levski', D * 250)), 3000);
  assert.equal(l.P.kind, 'travel');
  assert.ok(Math.abs(dist(l.P.pos, b) - D / 4) < 1);
  assert.ok(Math.abs(dist(l.P.pos, a) - D * 0.75) < 1);
  l.feed(frame([NYX], jump('Nyx_Levski', 1e6)), 4000);
  l.feed(frame([NYX], { state: 'QUANTUM_TRAVEL_STATE_COOLDOWN' }), 5000);
  assert.deepEqual([l.P.kind, l.P.obj.name, l.trips.length, l.trips[0].arrived], ['last', 'Levski', 1, true]);
});
test('MFD opened during a jump: uses the departure announced by the game', () => {
  const l = createLocator(map, mem()), D = dist(map.byId.get('Nyx1').pos, map.byId.get('Nyx_Levski').pos);
  l.setSession({ nav: { start: 'Nyx I', at: new Date(1e12).toISOString() } });
  l.feed(frame([NYX], jump('Nyx_Levski', D * 300)), 1e12 + 60e3);
  assert.ok(Math.abs(dist(l.P.pos, map.byId.get('Nyx_Levski').pos) - D * 0.3) < 1);
  assert.ok(Math.abs(l.P.trip.total - D) < 1);
});
test('MFD opened during a jump: the session arrives after the first frame', () => {
  const l = createLocator(map, mem()), D = dist(map.byId.get('Nyx1').pos, map.byId.get('Nyx_Levski').pos), now = Date.now();
  l.feed(frame([NYX], jump('Nyx_Levski', D * 500)), now);
  assert.equal(l.P.pos, null);
  l.setSession({ nav: { start: 'Nyx I', at: new Date(now - 30e3).toISOString(), arrivedAt: new Date(now).toISOString() } }); // trajet précédent
  l.feed(frame([NYX], jump('Nyx_Levski', D * 490)), now + 50);
  assert.equal(l.P.pos, null);
  l.setSession({ nav: { start: 'Nyx I', at: new Date(now - 30e3).toISOString(), arrivedAt: null } });
  l.feed(frame([NYX], jump('Nyx_Levski', D * 300)), now + 100);
  assert.ok(Math.abs(dist(l.P.pos, map.byId.get('Nyx_Levski').pos) - D * 0.3) < 1);
});
test('jump from an unknown or wrong place: no invented position', () => {
  const l = createLocator(map, mem());
  l.feed(frame([NYX], jump('Nyx_Levski', 5e9)));
  assert.deepEqual([l.P.kind, l.P.pos], ['travel', null]);
  const w = createLocator(map, mem());
  w.feed(frame([NYX, 'Nyx1']));
  w.feed(frame([NYX], jump('Nyx_Levski', 3e9))); // Nyx I est bien plus loin
  assert.equal(w.P.pos, null);
});
test('interrupted jump: stays where it stopped', () => {
  const l = createLocator(map, mem()), D = dist(map.byId.get('Nyx1').pos, map.byId.get('Nyx_Levski').pos);
  l.feed(frame([NYX, 'Nyx1']));
  l.feed(frame([NYX], jump('Nyx_Levski', D * 1000)));
  l.feed(frame([NYX], jump('Nyx_Levski', D * 500)));
  l.feed(frame([NYX], { state: 'QUANTUM_TRAVEL_STATE_IDLE' }));
  assert.deepEqual([l.P.kind, l.P.obj, l.trips[0].arrived], ['last', null, false]);
  assert.ok(Math.abs(dist(l.P.pos, map.byId.get('Nyx_Levski').pos) - D / 2) < 1);
});
test('another system: the last place of the previous one is not reused', () => {
  const l = createLocator(map, mem());
  l.feed(frame([NYX, 'Nyx_Levski']));
  l.feed(frame(['PyroSolarSystem']));
  assert.deepEqual([l.P.kind, l.P.system, l.P.pos], ['system', 'pyro', null]);
});
