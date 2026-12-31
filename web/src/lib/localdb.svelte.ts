import { untrack } from 'svelte';
import { toasts } from '@frc2064/ui';
import type { CompactScheduleMatch, IngestBundle, IssuePriority, ScoutingSchema, SetupBundle } from './types';
import {
  STORAGE_KEY,
  applySetupToStandData,
  buildMatchBundle,
  buildRepairBundle,
  commitStandMutation,
  defaultGenericSchema,
  diffStandData,
  getSafeStorage,
  loadPersistedStandData,
  mergeKapokBackup,
  readPersistedStandData,
  type LocalFixTicket,
  type LocalScoutingEntry,
  type PersistedStandData,
  type StandProfile,
  type StorageLike,
} from './standStorage';

export { STORAGE_KEY, defaultGenericSchema };
export type { LocalFixTicket, LocalScoutingEntry, StandProfile };

function makeUuid(prefix: string): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function getStorage(): StorageLike | undefined {
  return getSafeStorage();
}

const initial = loadPersistedStandData(getStorage());

class LocalStandStore {
  profile = $state<StandProfile>(initial.profile);
  schema = $state<ScoutingSchema>(initial.schema);
  schedule = $state<CompactScheduleMatch[]>(initial.schedule);
  matches = $state<LocalScoutingEntry[]>(initial.matches);
  tickets = $state<LocalFixTicket[]>(initial.tickets);

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY || e.key === null) {
          this.syncFromStorage();
        }
      });
    }
  }

  private snapshot(): PersistedStandData {
    return untrack(() => ({
      profile: $state.snapshot(this.profile),
      schema: $state.snapshot(this.schema),
      schedule: $state.snapshot(this.schedule),
      matches: $state.snapshot(this.matches),
      tickets: $state.snapshot(this.tickets),
    }));
  }

  private applyState(data: PersistedStandData): void {
    const diff = diffStandData(this.snapshot(), data);
    for (const key of diff.profileFields) {
      if (key === 'teamNumber') {
        this.profile.teamNumber = data.profile.teamNumber;
      } else {
        this.profile[key] = data.profile[key];
      }
    }
    if (diff.schema) {
      this.schema = data.schema;
    }
    if (diff.schedule) {
      this.schedule = data.schedule;
    }
    if (diff.matches) {
      this.matches = data.matches;
    }
    if (diff.tickets) {
      this.tickets = data.tickets;
    }
  }

  syncFromStorage(): void {
    const res = readPersistedStandData(getStorage());
    if (res.status === 'error') return;
    this.applyState(res.data);
  }

  private commit(mutator: (current: PersistedStandData) => Partial<PersistedStandData> | null): boolean {
    const res = commitStandMutation(getStorage(), this.snapshot(), mutator);
    if (!res.ok) {
      if (res.reason === 'storage') {
        toasts.show('Could not save on this device. Check browser storage and try again.', 'error');
      }
      return false;
    }
    this.applyState(res.data);
    return true;
  }

  restore(text: string): boolean {
    let hasTickets = false;
    let valid = true;
    const ok = this.commit((current) => {
      const merged = mergeKapokBackup(current, text);
      if (!merged) {
        valid = false;
        return null;
      }
      hasTickets = merged.hasTickets;
      return merged.patch;
    });
    if (!valid) {
      toasts.show('Select a phone backup downloaded from Kapok.', 'error');
      return false;
    }
    if (ok) {
      toasts.show(
        hasTickets ? 'Phone data restored. Saved repairs are in Repairs.' : 'Phone data restored',
        'success',
      );
    }
    return ok;
  }

  get unsentMatches(): LocalScoutingEntry[] {
    return this.matches.filter((m) => !m.sent);
  }

  get unsentTickets(): LocalFixTicket[] {
    return this.tickets.filter((t) => !t.sent);
  }

  updateProfile(patch: Partial<StandProfile>): boolean {
    return this.commit((current) => ({ profile: { ...current.profile, ...patch } }));
  }

  applySetupBundle(setup: SetupBundle): boolean {
    return this.commit((current) => applySetupToStandData(current, setup));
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
    return this.commit((current) => ({ tickets: [ticket, ...current.tickets] }));
  }

  deleteFixTicket(id: string): boolean {
    return this.commit((current) => ({ tickets: current.tickets.filter((row) => row.id !== id) }));
  }

  addMatchEntry(input: Omit<LocalScoutingEntry, 'id' | 'created_at' | 'sent'>): boolean {
    const entry: LocalScoutingEntry = {
      ...input,
      id: makeUuid('sc'),
      created_at: new Date().toISOString(),
      sent: false,
    };
    return this.commit((current) => ({ matches: [entry, ...current.matches] }));
  }

  deleteMatchEntry(id: string): boolean {
    return this.commit((current) => ({ matches: current.matches.filter((row) => row.id !== id) }));
  }

  matchBundle(includeSent = false): IngestBundle {
    return buildMatchBundle(
      {
        profile: {
          eventKey: this.profile.eventKey,
          scoutName: this.profile.scoutName,
        },
        matches: this.matches,
      },
      includeSent,
    );
  }

  repairBundle(includeSent = false): IngestBundle {
    return buildRepairBundle({ tickets: this.tickets }, includeSent);
  }

  markMatchesSent(matchIds: string[]): boolean {
    if (matchIds.length === 0) return true;
    const mSet = new Set(matchIds);
    return this.commit((current) => ({
      matches: current.matches.map((m) => (mSet.has(m.id) ? { ...m, sent: true } : m)),
    }));
  }

  markRepairsSent(ticketIds: string[]): boolean {
    if (ticketIds.length === 0) return true;
    const tSet = new Set(ticketIds);
    return this.commit((current) => ({
      tickets: current.tickets.map((t) => (tSet.has(t.id) ? { ...t, sent: true } : t)),
    }));
  }

  clearSentMatches(): boolean {
    return this.commit((current) => ({
      matches: current.matches.filter((m) => !m.sent),
    }));
  }

  clearSentRepairs(): boolean {
    return this.commit((current) => ({
      tickets: current.tickets.filter((t) => !t.sent),
    }));
  }
}

export const standStore = new LocalStandStore();
