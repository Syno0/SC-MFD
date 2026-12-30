import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/gamelog.js';
const line = (z, o = 'obj1') => `<2026-12-30T12:04:56.277Z> [Notice] <CObjectiveMarkerComponent::AddToPlayerDataBank> MissionObjectiveMarker_9099[9099] - Added to DataBank of Player: X[1] - ZonePos: x: ${z}, y: -11490734473.539660, z: -93642.550800, missionId[95bdfb8f-fe6e-47e2-8671-792046c8c71d], objectiveId[${o}] [Team_MissionFeatures][Missions]`;
test('mission markers: system coordinates are kept once, local ones ignored, ended missions removed', () => {
  const s = G.freshState('x', 'LIVE');
  assert.equal(G.parseLine(s, line('-9641672902.905437')), true);
  assert.equal(G.parseLine(s, line('-9641672902.905437')), false);
  assert.deepEqual(s.markers[0].pos, [-9641672.9, -11490734.47, -93.64]);
  assert.equal(G.parseLine(s, line('20370.05', 'obj2').replace('-11490734473.539660', '97821.52')), false);
  G.parseLine(s, '<2026-12-30T12:44:00.000Z> [Notice] <MissionEnded> x mission_id 95bdfb8f-fe6e-47e2-8671-792046c8c71d - mission_state MISSION_STATE_SUCCEEDED');
  assert.equal(s.markers.length, 0);
});
