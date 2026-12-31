import type { IssuePriority, ScoutingSchema } from './types';

const DRAFT_STORAGE_KEY = 'monstera_ui_drafts_v1';

export type ScoutTab = 'match' | 'send' | 'setup';
export type RepairTab = 'report' | 'transfer' | 'laptop';
export type RepairCategory = 'mechanical' | 'electrical' | 'software' | 'strategy';
export type CompLevel = 'qm' | 'pm' | 'sf' | 'f';

interface StoredDrafts {
  scout?: {
    activeTab?: ScoutTab;
    matchNumber?: number;
    compLevel?: CompLevel;
    teamNumberInput?: string;
    alliance?: 'red' | 'blue';
    station?: number;
    schemaId?: string;
    lastAutoFillKey?: string;
    fieldValues?: Record<string, string | number | boolean>;
  };
  repairs?: {
    activeTab?: RepairTab;
    title?: string;
    details?: string;
    category?: RepairCategory;
    priority?: IssuePriority;
    matchTag?: string;
  };
}

function readDrafts(): StoredDrafts {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as StoredDrafts) : {};
  } catch {
    return {};
  }
}

function writeDrafts(payload: StoredDrafts): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode restrictions; in-memory state still works.
  }
}

export function buildDefaultFieldValues(schema: ScoutingSchema): Record<string, string | number | boolean> {
  const next: Record<string, string | number | boolean> = {};
  for (const f of schema.fields) {
    if (f.type === 'counter') next[f.key] = f.min ?? 0;
    else if (f.type === 'toggle') next[f.key] = false;
    else if (f.type === 'rating') next[f.key] = 3;
    else if (f.type === 'select') next[f.key] = f.options?.[0] ?? '';
    else next[f.key] = '';
  }
  return next;
}

const initial = readDrafts();

class DraftStore {
  // Stand scout draft
  scoutTab = $state<ScoutTab>(initial.scout?.activeTab ?? 'match');
  matchNumber = $state<number>(
    typeof initial.scout?.matchNumber === 'number' && initial.scout.matchNumber >= 1
      ? initial.scout.matchNumber
      : 1,
  );
  compLevel = $state<CompLevel>(initial.scout?.compLevel ?? 'qm');
  teamNumberInput = $state<string>(initial.scout?.teamNumberInput ?? '');
  alliance = $state<'red' | 'blue'>(initial.scout?.alliance === 'red' ? 'red' : 'blue');
  station = $state<number>(
    typeof initial.scout?.station === 'number' && initial.scout.station >= 1 && initial.scout.station <= 3
      ? initial.scout.station
      : 1,
  );
  scoutSchemaId = $state<string>(initial.scout?.schemaId ?? '');
  lastAutoFillKey = $state<string>(initial.scout?.lastAutoFillKey ?? '');
  fieldValues = $state<Record<string, string | number | boolean>>(initial.scout?.fieldValues ?? {});

  // Pit repair draft
  repairTab = $state<RepairTab>(initial.repairs?.activeTab ?? 'report');
  fixTitle = $state<string>(initial.repairs?.title ?? '');
  fixDetails = $state<string>(initial.repairs?.details ?? '');
  fixCategory = $state<RepairCategory>(initial.repairs?.category ?? 'mechanical');
  fixPriority = $state<IssuePriority>(initial.repairs?.priority ?? 'high');
  fixMatchTag = $state<string>(initial.repairs?.matchTag ?? '');

  persist(): void {
    writeDrafts({
      scout: {
        activeTab: this.scoutTab,
        matchNumber: this.matchNumber,
        compLevel: this.compLevel,
        teamNumberInput: this.teamNumberInput,
        alliance: this.alliance,
        station: this.station,
        schemaId: this.scoutSchemaId,
        lastAutoFillKey: this.lastAutoFillKey,
        fieldValues: { ...this.fieldValues },
      },
      repairs: {
        activeTab: this.repairTab,
        title: this.fixTitle,
        details: this.fixDetails,
        category: this.fixCategory,
        priority: this.fixPriority,
        matchTag: this.fixMatchTag,
      },
    });
  }

  syncSchema(schema: ScoutingSchema): void {
    const defaults = buildDefaultFieldValues(schema);
    if (this.scoutSchemaId !== schema.id) {
      this.scoutSchemaId = schema.id;
      this.fieldValues = defaults;
      this.persist();
      return;
    }
    const next: Record<string, string | number | boolean> = { ...defaults };
    for (const f of schema.fields) {
      if (Object.prototype.hasOwnProperty.call(this.fieldValues, f.key)) {
        next[f.key] = this.fieldValues[f.key];
      }
    }
    this.fieldValues = next;
  }

  resetMatchFields(schema: ScoutingSchema): void {
    this.scoutSchemaId = schema.id;
    this.fieldValues = buildDefaultFieldValues(schema);
    this.persist();
  }

  resetRepairForm(): void {
    this.fixTitle = '';
    this.fixDetails = '';
    this.fixMatchTag = '';
    this.persist();
  }

  get hasRepairDraft(): boolean {
    return Boolean(this.fixTitle.trim() || this.fixDetails.trim() || this.fixMatchTag.trim());
  }
}

export const draftStore = new DraftStore();
