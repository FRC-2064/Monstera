import type { ScoutState, SetupBundle, IngestBundle, IngestResult, ScoutingSchema } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (HTTP ${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  state: () => request<ScoutState>('/api/state', { signal: AbortSignal.timeout(3500) }),
  loadSchedule: () => request<ScoutState>('/api/kapok/schedule', { method: 'POST' }),
  sendFixes: () => request<ScoutState>('/api/kapok/fixes', { method: 'POST' }),
  ingestBundle: (bundle: IngestBundle, source: 'qr' | 'lan' | 'manual' = 'qr') =>
    request<IngestResult>('/api/ingest', {
      method: 'POST',
      body: JSON.stringify({ source, bundle }),
    }),

  getSetupBundle: () => request<SetupBundle>('/api/setup'),

  saveScoutingSchema: (schema: ScoutingSchema) =>
    request<ScoutState>('/api/schema', {
      method: 'PUT',
      body: JSON.stringify(schema),
    }),

  deleteScoutingEntry: (id: string) =>
    request<ScoutState>(`/api/entries/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  scoutingCsvUrl: () => '/api/export.csv',
  scoutingJsonUrl: () => '/api/export.json',
};
