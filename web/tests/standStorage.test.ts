import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STORAGE_KEY,
  buildMatchBundle,
  buildRepairBundle,
  commitStandMutation,
  createFallbackStandData,
  defaultGenericSchema,
  diffStandData,
  getSafeStorage,
  loadPersistedStandData,
  mergeKapokBackup,
  readPersistedStandData,
  type LocalFixTicket,
  type LocalScoutingEntry,
  type StorageLike,
} from '../src/lib/standStorage.ts';
import { QrChunkAssembler, encodeQrFrames } from '../src/lib/qr.ts';

function memoryStorage(initial?: Record<string, string>): StorageLike {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function sampleMatch(id: string, sent = false): LocalScoutingEntry {
  return {
    id,
    event_key: '2026test',
    match_label: 'Qualification 1',
    comp_level: 'qm',
    match_number: 1,
    team_number: 2064,
    alliance: 'blue',
    station: 1,
    scout_name: 'Sam',
    schema_id: 'frc-generic-v1',
    values: { auto_scored: 3, notes: 'Clean auto' },
    created_at: '2026-03-01T12:00:00.000Z',
    sent,
  };
}

function sampleTicket(id: string, sent = false): LocalFixTicket {
  return {
    id,
    title: 'Left intake wheel slipping',
    details: 'Belt looks loose',
    category: 'mechanical',
    priority: 'high',
    match_tag: 'Q1',
    created_at: '2026-03-01T12:05:00.000Z',
    sent,
  };
}

test('preserves existing phone storage key', () => {
  assert.equal(STORAGE_KEY, 'bromeliad_stand_pwa_v1');
});

test('prevents stale tab overwrites across /scout and /repairs', () => {
  const storage = memoryStorage();
  const tabASnapshot = loadPersistedStandData(storage);
  const tabBSnapshot = loadPersistedStandData(storage);

  // Tab B (/repairs) saves a repair ticket first.
  const bRes = commitStandMutation(storage, tabBSnapshot, (cur) => ({
    tickets: [sampleTicket('iss-1'), ...cur.tickets],
  }));
  assert.equal(bRes.ok, true);

  // Tab A (/scout) still holds stale in-memory state with 0 tickets and saves a match.
  const aRes = commitStandMutation(storage, tabASnapshot, (cur) => ({
    matches: [sampleMatch('sc-1'), ...cur.matches],
  }));
  assert.equal(aRes.ok, true);

  // Storage and returned state must contain BOTH the match and the repair ticket.
  const latest = loadPersistedStandData(storage);
  assert.deepEqual(
    latest.matches.map((m) => m.id),
    ['sc-1'],
  );
  assert.deepEqual(
    latest.tickets.map((t) => t.id),
    ['iss-1'],
  );
});

test('returns failure without losing fallback data when browser storage throws', () => {
  const throwingStorage: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const fallback = createFallbackStandData();
  const res = commitStandMutation(throwingStorage, fallback, (cur) => ({
    tickets: [sampleTicket('iss-fail'), ...cur.tickets],
  }));
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'storage');
  assert.equal(res.data.tickets.length, 0);
});

test('fails safely without overwriting storage when getItem throws or JSON decoding fails', () => {
  const fallback = createFallbackStandData();
  fallback.matches = [sampleMatch('sc-in-memory')];

  let writes = 0;
  const throwingGetStorage: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      writes++;
    },
  };
  const getRes = commitStandMutation(throwingGetStorage, fallback, (cur) => ({
    tickets: [sampleTicket('iss-new'), ...cur.tickets],
  }));
  assert.equal(getRes.ok, false);
  if (!getRes.ok) assert.equal(getRes.reason, 'storage');
  assert.equal(writes, 0);
  assert.deepEqual(
    getRes.data.matches.map((m) => m.id),
    ['sc-in-memory'],
  );
  assert.equal(readPersistedStandData(throwingGetStorage).status, 'error');

  for (const corruptRaw of [
    '{truncated-json',
    '',
    'null',
    '[]',
    '"string"',
    JSON.stringify({ matches: 'not-an-array' }),
    JSON.stringify({ tickets: 42 }),
  ]) {
    let setCalls = 0;
    const rawMap = new Map([[STORAGE_KEY, corruptRaw]]);
    const corruptStorage: StorageLike = {
      getItem: (key) => (rawMap.has(key) ? rawMap.get(key)! : null),
      setItem: (key, value) => {
        setCalls++;
        rawMap.set(key, value);
      },
    };
    const res = commitStandMutation(corruptStorage, fallback, (cur) => ({
      tickets: [sampleTicket('iss-new'), ...cur.tickets],
    }));
    assert.equal(res.ok, false, `expected failure for raw=${corruptRaw}`);
    if (!res.ok) assert.equal(res.reason, 'storage');
    assert.equal(setCalls, 0, `must not overwrite storage for raw=${corruptRaw}`);
    assert.equal(rawMap.get(STORAGE_KEY), corruptRaw);
    assert.equal(readPersistedStandData(corruptStorage).status, 'error');
  }
});

test('handles throwing localStorage property access safely', () => {
  const host = {
    get localStorage(): StorageLike {
      throw new Error('SecurityError: access denied');
    },
  };
  const storage = getSafeStorage(host);
  assert.equal(storage, undefined);
  assert.equal(readPersistedStandData(storage).status, 'error');

  const loaded = loadPersistedStandData(storage);
  assert.equal(loaded.matches.length, 0);
  assert.equal(loaded.tickets.length, 0);

  const res = commitStandMutation(storage, loaded, (cur) => ({
    tickets: [sampleTicket('iss-1'), ...cur.tickets],
  }));
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'storage');
});

test('commitStandMutation distinguishes aborted mutations from storage errors', () => {
  const storage = memoryStorage();
  const fallback = createFallbackStandData();
  const res = commitStandMutation(storage, fallback, () => null);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'aborted');
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('diffStandData avoids invalidating unchanged slices across cross-tab syncs', () => {
  const base = createFallbackStandData();
  base.profile = {
    scoutName: 'Alex',
    station: 'Red 1',
    eventKey: '2026test',
    eventName: 'Test Event',
    teamNumber: 2064,
  };
  base.schedule = [{ m: 1, c: 'qm', l: 'Q1', r: ['2064', '100', '200'], b: ['300', '400', '500'] }];
  base.matches = [sampleMatch('sc-1')];

  // Re-parsed identical snapshot (e.g. storage event or identical setup sync) changes nothing.
  const reparsed = JSON.parse(JSON.stringify(base));
  assert.deepEqual(diffStandData(base, reparsed), {
    profileFields: [],
    schema: false,
    schedule: false,
    matches: false,
    tickets: false,
  });

  // Adding a repair in another tab only invalidates tickets, keeping schema/profile/schedule/matches stable.
  const withRepair = JSON.parse(JSON.stringify(base));
  withRepair.tickets = [sampleTicket('iss-1')];
  assert.deepEqual(diffStandData(base, withRepair), {
    profileFields: [],
    schema: false,
    schedule: false,
    matches: false,
    tickets: true,
  });

  // Updating scoutName only invalidates scoutName, not station/schema/schedule/matches/tickets.
  const renamed = JSON.parse(JSON.stringify(base));
  renamed.profile.scoutName = 'Jordan';
  assert.deepEqual(diffStandData(base, renamed), {
    profileFields: ['scoutName'],
    schema: false,
    schedule: false,
    matches: false,
    tickets: false,
  });

  // Adding a match only invalidates matches, not tickets/schema/schedule/profile.
  const withSecondMatch = JSON.parse(JSON.stringify(base));
  withSecondMatch.matches = [sampleMatch('sc-2'), ...withSecondMatch.matches];
  assert.deepEqual(diffStandData(base, withSecondMatch), {
    profileFields: [],
    schema: false,
    schedule: false,
    matches: true,
    tickets: false,
  });
});

test('builds strictly scoped match and repair bundles with include-sent toggle', () => {
  const data = createFallbackStandData();
  data.profile.eventKey = '2026test';
  data.profile.scoutName = 'Alex';
  data.matches = [sampleMatch('sc-unsent', false), sampleMatch('sc-sent', true)];
  data.tickets = [sampleTicket('iss-unsent', false), sampleTicket('iss-sent', true)];

  const unsentMatches = buildMatchBundle(data, false);
  assert.equal(unsentMatches.issues, undefined);
  assert.equal(unsentMatches.event_key, '2026test');
  assert.equal(unsentMatches.scout_name, 'Alex');
  assert.deepEqual(
    unsentMatches.matches?.map((m) => m.id),
    ['sc-unsent'],
  );
  assert.equal('sent' in unsentMatches.matches![0], false);

  const allMatches = buildMatchBundle(data, true);
  assert.equal(allMatches.issues, undefined);
  assert.deepEqual(
    allMatches.matches?.map((m) => m.id),
    ['sc-unsent', 'sc-sent'],
  );

  const unsentRepairs = buildRepairBundle(data, false);
  assert.equal(unsentRepairs.matches, undefined);
  assert.equal('event_key' in unsentRepairs, false);
  assert.equal('scout_name' in unsentRepairs, false);
  assert.deepEqual(
    unsentRepairs.issues?.map((i) => i.id),
    ['iss-unsent'],
  );

  const allRepairs = buildRepairBundle(data, true);
  assert.equal(allRepairs.matches, undefined);
  assert.equal('event_key' in allRepairs, false);
  assert.equal('scout_name' in allRepairs, false);
  assert.deepEqual(
    allRepairs.issues?.map((i) => i.id),
    ['iss-unsent', 'iss-sent'],
  );
});

test('restores legacy Kapok phone backup and deduplicates by stable ID', () => {
  const current = createFallbackStandData();
  current.matches = [sampleMatch('sc-existing', true)];
  current.tickets = [sampleTicket('iss-existing', false)];

  const backupJson = JSON.stringify({
    profile: { scoutName: 'OldScout', station: 'Red 1', eventKey: '2026old', eventName: 'Old Event', teamNumber: 2064 },
    schema: defaultGenericSchema(),
    schedule: [{ m: 1, c: 'qm', l: 'Q1', r: ['2064'], b: ['100'] }],
    matches: [sampleMatch('sc-existing', false), sampleMatch('sc-legacy', false)],
    tickets: [sampleTicket('iss-existing', true), sampleTicket('iss-legacy', false)],
  });

  const merged = mergeKapokBackup(current, backupJson);
  assert.ok(merged);
  assert.equal(merged.hasTickets, true);
  assert.deepEqual(
    merged.patch.matches?.map((m) => [m.id, m.sent]),
    [
      ['sc-existing', true],
      ['sc-legacy', false],
    ],
  );
  assert.deepEqual(
    merged.patch.tickets?.map((t) => [t.id, t.sent]),
    [
      ['iss-existing', false],
      ['iss-legacy', false],
    ],
  );
  // Existing device already has records so backup setup does not clobber local setup.
  assert.equal(merged.patch.profile, undefined);

  // Invalid backup returns null.
  assert.equal(mergeKapokBackup(current, '{"bad":true}'), null);
});

test('encodes and reassembles BRM1 match, repair, and legacy mixed multi-frame transfers', () => {
  const legacyMixed = {
    v: 1,
    kind: 'bundle',
    event_key: '2026test',
    scout_name: 'Sam',
    matches: [
      { ...sampleMatch('sc-1'), sent: undefined },
      { ...sampleMatch('sc-2'), sent: undefined },
    ],
    issues: [
      {
        id: 'iss-1',
        title: 'Loose bumper mount',
        details: 'Check front-left bracket after Q1',
        category: 'mechanical',
        priority: 'high',
        match_tag: 'Q1',
        created_at: '2026-03-01T12:05:00.000Z',
      },
    ],
  };

  // Force multi-frame output with a small chunk limit and feed frames out of order.
  const frames = encodeQrFrames(legacyMixed, 120);
  assert.ok(frames.length > 1, 'expected multi-frame BRM1 payload');
  for (const f of frames) {
    assert.match(f, /^BRM1:[a-z0-9]+:\d+\/\d+:[A-Za-z0-9_-]+$/);
  }

  const assembler = new QrChunkAssembler();
  const reversed = [...frames].reverse();
  let finalResult;
  for (const f of reversed) {
    finalResult = assembler.accept<typeof legacyMixed>(f);
  }
  assert.equal(finalResult?.status, 'complete');
  assert.equal(finalResult?.payload?.matches.length, 2);
  assert.equal(finalResult?.payload?.issues.length, 1);
  assert.equal(finalResult?.payload?.issues[0].id, 'iss-1');
});
