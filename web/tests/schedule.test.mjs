import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeQrFrames, QrChunkAssembler } from '../src/lib/qr.ts';
import { matchCandidates, resolveMatch, stationTeam } from '../src/lib/schedule.ts';

test('a missing next match or empty station clears the previous team', () => {
  const schedule = [{ c: 'qm', m: 1, r: ['111'], b: [] }];
  const match = number => resolveMatch(matchCandidates(schedule, 'qm', number), '');
  assert.equal(stationTeam(match(1), 'Red 1'), '111');
  assert.equal(stationTeam(match(2), 'Red 1'), '');
  assert.equal(stationTeam(match(1), 'Red 2'), '');
  assert.equal(stationTeam(match(1), ''), '');
});

test('setup QR preserves distinct playoff sets and never guesses between legacy rows', () => {
  const schedule = [
    { c: 'sf', m: 1, s: 1, r: ['222'], b: [] },
    { c: 'sf', m: 1, s: 2, r: ['333'], b: [] },
  ];
  const reader = new QrChunkAssembler();
  const frames = encodeQrFrames({ v: 1, kind: 'setup', schedule });
  const { payload } = frames.map(frame => reader.accept(frame)).at(-1);
  const team = (rows, set = '') => stationTeam(resolveMatch(rows, set), 'Red 1');
  assert.equal(team(payload.schedule), '');
  assert.equal(team(payload.schedule, '1'), '222');
  assert.equal(team(payload.schedule, '2'), '333');
  const legacy = schedule.map(({ s, ...row }) => row);
  assert.equal(team(legacy), '');
  assert.equal(team(legacy.slice(1)), '333');
});
