import { toasts } from '@frc2064/ui';
import type {
  CompactScheduleMatch,
  IngestBundle,
  IssuePriority,
  PitIssue,
  ScoutingEntry,
  ScoutingSchema,
  SetupBundle,
} from './types';

const STORAGE_KEY = 'bromeliad_stand_pwa_v1';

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

interface PersistedStandData {
  profile: StandProfile;
  schema: ScoutingSchema;
  schedule: CompactScheduleMatch[];
  matches: LocalScoutingEntry[];
  tickets: LocalFixTicket[];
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

function makeUuid(prefix: string): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadPersisted(): PersistedStandData {
  const fallback: PersistedStandData = {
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
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedStandData>;
    return {
      profile: { ...fallback.profile, ...(parsed.profile ?? {}) },
      schema: parsed.schema?.fields?.length ? parsed.schema : fallback.schema,
      schedule: Array.isArray(parsed.schedule) ? parsed.schedule : [],
      matches: Array.isArray(parsed.matches) ? parsed.matches : [],
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
    };
  } catch {
    return fallback;
  }
}

const initial = loadPersisted();

class LocalStandStore {
  profile = $state<StandProfile>(initial.profile);
  schema = $state<ScoutingSchema>(initial.schema);
  schedule = $state<CompactScheduleMatch[]>(initial.schedule);
  matches = $state<LocalScoutingEntry[]>(initial.matches);
  tickets = $state<LocalFixTicket[]>(initial.tickets);

  private save(changes: Partial<PersistedStandData>): boolean {
    const payload: PersistedStandData = {
      profile: this.profile,
      schema: this.schema,
      schedule: this.schedule,
      matches: this.matches,
      tickets: this.tickets,
      ...changes,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      toasts.show('Could not save on this device. Check browser storage and try again.', 'error');
      return false;
    }
    Object.assign(this, changes);
    return true;
  }

  restore(text: string): void {
    try {
      const backup = JSON.parse(text) as PersistedStandData;
      if (!Array.isArray(backup.matches) || !Array.isArray(backup.tickets) ||
          !Array.isArray(backup.schedule) || !backup.schema?.fields?.length || !backup.profile ||
          backup.matches.some(m => !m.id || !m.team_number || !m.values) ||
          backup.tickets.some(t => !t.id || !t.title)) throw new Error();
      const unique = <T extends { id: string }>(records: T[]) =>
        [...new Map(records.map(row => [row.id, row])).values()];
      const matches = unique([...backup.matches, ...this.matches]);
      const tickets = unique([...backup.tickets, ...this.tickets]);
      const setup = this.matches.length || this.tickets.length || this.profile.eventKey
        ? {} : { profile: backup.profile, schema: backup.schema, schedule: backup.schedule };
      if (this.save({ ...setup, matches, tickets })) toasts.show('Phone data restored', 'success');
    } catch {
      toasts.show('Select a phone backup downloaded from Kapok.', 'error');
    }
  }

  get unsentMatches(): LocalScoutingEntry[] {
    return this.matches.filter((m) => !m.sent);
  }

  get unsentTickets(): LocalFixTicket[] {
    return this.tickets.filter((t) => !t.sent);
  }

  get unsentCount(): number {
    return this.unsentMatches.length + this.unsentTickets.length;
  }

  updateProfile(patch: Partial<StandProfile>): void {
    this.save({ profile: { ...this.profile, ...patch } });
  }

  applySetupBundle(setup: SetupBundle): boolean {
    const profile = {
      ...this.profile,
      eventKey: setup.event_key || this.profile.eventKey,
      eventName: setup.event_name || '',
      teamNumber: setup.team_number || this.profile.teamNumber,
    };
    return this.save({ profile, schema: setup.schema, schedule: setup.schedule });
  }

  addFixTicket(input: {
    title: string;
    details: string;
    category: LocalFixTicket['category'];
    priority: IssuePriority;
    match_tag: string;
  }): boolean {
    const ticket: LocalFixTicket = {
      id: makeUuid('iss'),
      title: input.title.trim(),
      details: input.details.trim(),
      category: input.category,
      priority: input.priority,
      match_tag: input.match_tag.trim(),
      created_at: new Date().toISOString(),
      sent: false,
    };
    return this.save({ tickets: [ticket, ...this.tickets] });
  }

  deleteFixTicket(id: string): void {
    this.save({ tickets: this.tickets.filter(row => row.id !== id) });
  }

  addMatchEntry(input: Omit<LocalScoutingEntry, 'id' | 'created_at' | 'sent'>): boolean {
    const entry: LocalScoutingEntry = {
      ...input,
      id: makeUuid('sc'),
      created_at: new Date().toISOString(),
      sent: false,
    };
    return this.save({ matches: [entry, ...this.matches] });
  }

  deleteMatchEntry(id: string): void {
    this.save({ matches: this.matches.filter(row => row.id !== id) });
  }

  buildTransferBundle(onlyUnsent = true): IngestBundle {
    const targetTickets = onlyUnsent ? this.unsentTickets : this.tickets;
    const targetMatches = onlyUnsent ? this.unsentMatches : this.matches;

    const issues: Partial<PitIssue>[] = targetTickets.map((t) => ({
      id: t.id,
      title: t.title,
      details: t.details || undefined,
      category: t.category,
      priority: t.priority,
      status: 'open',
      match_tag: t.match_tag || undefined,
      created_at: t.created_at,
    }));

    const matches: ScoutingEntry[] = targetMatches.map(({ sent: _sent, ...rest }) => rest);

    return {
      v: 1,
      kind: 'bundle',
      event_key: this.profile.eventKey || undefined,
      scout_name: this.profile.scoutName || undefined,
      issues: issues.length > 0 ? issues : undefined,
      matches: matches.length > 0 ? matches : undefined,
    };
  }

  markIdsSent(ticketIds: string[], matchIds: string[]): void {
    const tSet = new Set(ticketIds);
    const mSet = new Set(matchIds);
    this.save({
      tickets: this.tickets.map(t => tSet.has(t.id) ? { ...t, sent: true } : t),
      matches: this.matches.map(m => mSet.has(m.id) ? { ...m, sent: true } : m),
    });
  }

  markAllSent(): boolean {
    return this.save({
      tickets: this.tickets.map(t => ({ ...t, sent: true })),
      matches: this.matches.map(m => ({ ...m, sent: true })),
    });
  }

  clearSent(): boolean {
    return this.save({ tickets: this.unsentTickets, matches: this.unsentMatches });
  }
}

export const standStore = new LocalStandStore();
