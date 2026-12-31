import type {
  CompactScheduleMatch,
  IngestBundle,
  IssuePriority,
  ScoutingEntry,
  ScoutingSchema,
  SetupBundle,
  TransferIssue,
} from './types.ts';

export const STORAGE_KEY = 'bromeliad_stand_pwa_v1';

export interface LocalFixTicket {
  id: string;
  title: string;
  details: string;
  category: 'mechanical' | 'electrical' | 'software' | 'strategy';
  priority: IssuePriority;
  match_tag: string;
  created_at: string;
  sent: boolean;
}

export interface LocalScoutingEntry extends ScoutingEntry {
  sent: boolean;
}

export interface StandProfile {
  scoutName: string;
  station: string; // "Red 1".."Blue 3" | ""
  eventKey: string;
  eventName: string;
  teamNumber: number;
}

export interface PersistedStandData {
  profile: StandProfile;
  schema: ScoutingSchema;
  schedule: CompactScheduleMatch[];
  matches: LocalScoutingEntry[];
  tickets: LocalFixTicket[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type StandReadResult =
  | { status: 'empty'; data: PersistedStandData }
  | { status: 'ok'; data: PersistedStandData }
  | { status: 'error' };

export type StandCommitResult =
  | { ok: true; data: PersistedStandData }
  | { ok: false; data: PersistedStandData; reason: 'storage' | 'aborted' };

export interface StandDataDiff {
  profileFields: (keyof StandProfile)[];
  schema: boolean;
  schedule: boolean;
  matches: boolean;
  tickets: boolean;
}

const PROFILE_KEYS: readonly (keyof StandProfile)[] = [
  'scoutName',
  'station',
  'eventKey',
  'eventName',
  'teamNumber',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function getSafeStorage(
  host: { readonly localStorage?: StorageLike } = globalThis as { readonly localStorage?: StorageLike },
): StorageLike | undefined {
  try {
    return host.localStorage;
  } catch {
    return undefined;
  }
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj).filter((k) => aObj[k] !== undefined);
    const bKeys = Object.keys(bObj).filter((k) => bObj[k] !== undefined);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(bObj, k)) return false;
      if (!valuesEqual(aObj[k], bObj[k])) return false;
    }
    return true;
  }
  return false;
}

export function diffStandData(prev: PersistedStandData, next: PersistedStandData): StandDataDiff {
  return {
    profileFields: PROFILE_KEYS.filter((key) => prev.profile[key] !== next.profile[key]),
    schema: !valuesEqual(prev.schema, next.schema),
    schedule: !valuesEqual(prev.schedule, next.schedule),
    matches: !valuesEqual(prev.matches, next.matches),
    tickets: !valuesEqual(prev.tickets, next.tickets),
  };
}

export function defaultGenericSchema(): ScoutingSchema {
  return {
    id: 'frc-generic-v1',
    name: 'FRC Generic Match Scouting',
    version: 1,
    fields: [
      { key: 'auto_leave', label: 'Left starting zone', section: 'Auto', type: 'toggle', points: 3 },
      { key: 'auto_scored', label: 'Auto scored', section: 'Auto', type: 'counter', points: 5, min: 0, max: 30 },
      { key: 'auto_missed', label: 'Auto missed', section: 'Auto', type: 'counter', min: 0, max: 30 },
      { key: 'teleop_scored', label: 'Teleop scored', section: 'Teleop', type: 'counter', points: 3, min: 0, max: 60 },
      { key: 'teleop_missed', label: 'Teleop missed', section: 'Teleop', type: 'counter', min: 0, max: 60 },
      { key: 'teleop_amp_coop', label: 'Bonus / assisted cycles', section: 'Teleop', type: 'counter', points: 2, min: 0, max: 30 },
      { key: 'endgame', label: 'Endgame result', section: 'Endgame', type: 'select', options: ['None', 'Parked', 'Shallow', 'Deep'] },
      { key: 'defense', label: 'Defense effectiveness', section: 'Qualities', type: 'rating' },
      { key: 'driver_skill', label: 'Driver skill', section: 'Qualities', type: 'rating' },
      { key: 'broke', label: 'Broke / disabled', section: 'Qualities', type: 'toggle' },
      { key: 'notes', label: 'Match notes', section: 'Qualities', type: 'text' },
    ],
  };
}

export function createFallbackStandData(): PersistedStandData {
  return {
    profile: {
      scoutName: '',
      station: '',
      eventKey: '',
      eventName: '',
      teamNumber: 2064,
    },
    schema: defaultGenericSchema(),
    schedule: [],
    matches: [],
    tickets: [],
  };
}

export function readPersistedStandData(storage: StorageLike | undefined): StandReadResult {
  if (!storage) return { status: 'error' };
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { status: 'error' };
  }
  if (raw === null) {
    return { status: 'empty', data: createFallbackStandData() };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainObject(parsed)) {
      return { status: 'error' };
    }
    if (
      (parsed.profile !== undefined && !isPlainObject(parsed.profile)) ||
      (parsed.schema !== undefined && !isPlainObject(parsed.schema)) ||
      (parsed.schedule !== undefined && !Array.isArray(parsed.schedule)) ||
      (parsed.matches !== undefined && !Array.isArray(parsed.matches)) ||
      (parsed.tickets !== undefined && !Array.isArray(parsed.tickets))
    ) {
      return { status: 'error' };
    }
    const defaults = createFallbackStandData();
    const rawProfile = (parsed.profile as Partial<StandProfile> | undefined) ?? {};
    const rawSchema = parsed.schema as Partial<ScoutingSchema> | undefined;
    const schema =
      rawSchema && Array.isArray(rawSchema.fields) && rawSchema.fields.length > 0
        ? (rawSchema as ScoutingSchema)
        : defaults.schema;
    return {
      status: 'ok',
      data: {
        profile: { ...defaults.profile, ...rawProfile },
        schema,
        schedule: (parsed.schedule as CompactScheduleMatch[] | undefined) ?? [],
        matches: (parsed.matches as LocalScoutingEntry[] | undefined) ?? [],
        tickets: (parsed.tickets as LocalFixTicket[] | undefined) ?? [],
      },
    };
  } catch {
    return { status: 'error' };
  }
}

export function loadPersistedStandData(storage: StorageLike | undefined): PersistedStandData {
  const res = readPersistedStandData(storage);
  return res.status === 'error' ? createFallbackStandData() : res.data;
}

/**
 * Performs a read-modify-write against the latest persisted state so concurrent
 * tabs (e.g. /scout and /repairs open side by side) never clobber each other's
 * queues or profile updates. Fails safely without overwriting storage when
 * reading or decoding existing data fails.
 */
export function commitStandMutation(
  storage: StorageLike | undefined,
  fallback: PersistedStandData,
  mutator: (current: PersistedStandData) => Partial<PersistedStandData> | null,
): StandCommitResult {
  const read = readPersistedStandData(storage);
  if (read.status === 'error') {
    return { ok: false, data: fallback, reason: 'storage' };
  }

  const patch = mutator(read.data);
  if (!patch) {
    return { ok: false, data: fallback, reason: 'aborted' };
  }

  const payload: PersistedStandData = {
    ...read.data,
    ...patch,
  };
  try {
    storage!.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    return { ok: false, data: fallback, reason: 'storage' };
  }
  return { ok: true, data: payload };
}

export function applySetupToStandData(current: PersistedStandData, setup: SetupBundle): Partial<PersistedStandData> {
  return {
    profile: {
      ...current.profile,
      eventKey: setup.event_key || current.profile.eventKey,
      eventName: setup.event_name || '',
      teamNumber: setup.team_number || current.profile.teamNumber,
    },
    schema: setup.schema,
    schedule: setup.schedule,
  };
}

export function mergeKapokBackup(
  current: PersistedStandData,
  text: string,
): { patch: Partial<PersistedStandData>; hasTickets: boolean } | null {
  try {
    const backup = JSON.parse(text) as PersistedStandData;
    if (
      !backup ||
      !Array.isArray(backup.matches) ||
      !Array.isArray(backup.tickets) ||
      !Array.isArray(backup.schedule) ||
      !backup.schema?.fields?.length ||
      !backup.profile ||
      backup.matches.some((m) => !m.id || !m.team_number || !m.values) ||
      backup.tickets.some((t) => !t.id || !t.title)
    ) {
      return null;
    }
    const unique = <T extends { id: string }>(records: T[]) =>
      [...new Map(records.map((row) => [row.id, row])).values()];
    const matches = unique([...backup.matches, ...current.matches]);
    const tickets = unique([...backup.tickets, ...current.tickets]);
    const setup =
      current.matches.length || current.tickets.length || current.profile.eventKey
        ? {}
        : {
            profile: { ...createFallbackStandData().profile, ...backup.profile },
            schema: backup.schema,
            schedule: backup.schedule,
          };
    return {
      patch: { ...setup, matches, tickets },
      hasTickets: backup.tickets.length > 0,
    };
  } catch {
    return null;
  }
}

export function buildMatchBundle(
  data: Pick<PersistedStandData, 'matches'> & { profile: Pick<StandProfile, 'eventKey' | 'scoutName'> },
  includeSent = false,
): IngestBundle {
  const targetMatches = includeSent ? data.matches : data.matches.filter((m) => !m.sent);
  const matches: ScoutingEntry[] = targetMatches.map(({ sent: _sent, ...rest }) => rest);
  return {
    v: 1,
    kind: 'bundle',
    event_key: data.profile.eventKey || undefined,
    scout_name: data.profile.scoutName || undefined,
    matches: matches.length > 0 ? matches : undefined,
  };
}

export function buildRepairBundle(
  data: Pick<PersistedStandData, 'tickets'>,
  includeSent = false,
): IngestBundle {
  const targetTickets = includeSent ? data.tickets : data.tickets.filter((t) => !t.sent);
  const issues: TransferIssue[] = targetTickets.map((t) => ({
    id: t.id,
    title: t.title,
    details: t.details || undefined,
    category: t.category,
    priority: t.priority,
    status: 'open',
    match_tag: t.match_tag || undefined,
    created_at: t.created_at,
  }));
  return {
    v: 1,
    kind: 'bundle',
    issues: issues.length > 0 ? issues : undefined,
  };
}
