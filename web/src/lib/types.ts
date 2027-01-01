export type IssuePriority = 'high' | 'normal' | 'low';
export type IssueStatus = 'open' | 'in_progress' | 'fixed';

export interface PitIssue {
  id: string;
  title: string;
  details?: string;
  category: string;
  priority: IssuePriority;
  status?: IssueStatus;
  match_tag?: string;
  created_at: string;
  updated_at?: string;
  resolved_at?: string;
}

export interface TransferIssue {
  id: string;
  title: string;
  details?: string;
  category: string;
  priority: IssuePriority;
  status?: IssueStatus;
  match_tag?: string;
  created_at: string;
}

export type ScoutingFieldType = 'counter' | 'toggle' | 'rating' | 'select' | 'text';

export interface ScoutingField {
  key: string;
  label: string;
  section: string;
  type: ScoutingFieldType;
  options?: string[];
  points?: number;
  min?: number;
  max?: number;
}

export interface ScoutingSchema {
  id: string;
  name: string;
  version: number;
  fields: ScoutingField[];
}

export interface ScoutingEntry {
  id: string;
  event_key?: string;
  match_label: string;
  comp_level?: string;
  set_number?: number;
  match_number: number;
  team_number: number;
  alliance?: 'red' | 'blue' | '';
  station?: number;
  scout_name?: string;
  schema_id?: string;
  values: Record<string, string | number | boolean>;
  created_at: string;
  ingested_at?: string;
  source?: string;
}

export interface IngestBundle {
  v: 1;
  kind: 'bundle';
  event_key?: string;
  scout_name?: string;
  issues?: TransferIssue[];
  matches?: ScoutingEntry[];
}

export interface IngestResult {
  issues_added: number;
  issues_duplicate: number;
  matches_added: number;
  matches_duplicate: number;
  state: ScoutState;
}

export interface CompactScheduleMatch {
  s?: number;
  m: number;
  c: string;
  l: string;
  r: string[];
  b: string[];
}

export interface SetupBundle {
  v: 1;
  kind: 'setup';
  event_key: string;
  event_name?: string;
  team_number: number;
  schema: ScoutingSchema;
  schedule: CompactScheduleMatch[];
}

export interface ScoutState {
  format: 'monstera-v1';
  scouting_schema: ScoutingSchema;
  scouting_entries: ScoutingEntry[];
  team_number: number;
  event_key: string;
  event_name: string;
  schedule: CompactScheduleMatch[];
  pending_issues: PitIssue[];
  delivered_ids?: string[];
}
