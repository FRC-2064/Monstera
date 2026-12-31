import { toasts } from '@frc2064/ui';
import { api } from './api';
import type { IngestBundle, IngestResult, ScoutState, ScoutingSchema } from './types';

class ScoutStore {
  snapshot = $state<ScoutState | null>(null);
  busy = $state(false);
  fixesError = $state('');

  async refresh() {
    const data = await api.state();
    if (data.format !== 'monstera-v1') throw new Error('Scouting service unavailable');
    this.snapshot = data;
    if (!data.pending_issues?.length) {
      this.fixesError = '';
    }
  }

  async exchange(action: 'schedule' | 'fixes'): Promise<boolean> {
    this.busy = true;
    if (action === 'fixes') this.fixesError = '';
    try {
      this.snapshot = await (action === 'fixes' ? api.sendFixes() : api.loadSchedule());
      toasts.show(action === 'fixes' ? 'Kapok confirmed the repairs' : 'Schedule saved', 'success');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kapok unavailable';
      if (action === 'fixes') this.fixesError = msg;
      toasts.show(msg, 'error');
      return false;
    } finally {
      this.busy = false;
    }
  }

  async ingestBundle(bundle: IngestBundle, source: 'qr' | 'lan' | 'manual' = 'qr'): Promise<IngestResult | null> {
    try {
      const res = await api.ingestBundle(bundle, source);
      this.snapshot = res.state;
      const parts: string[] = [];
      if (res.matches_added > 0) parts.push(`${res.matches_added} match${res.matches_added === 1 ? '' : 'es'}`);
      if (res.issues_added > 0) parts.push(`${res.issues_added} pit repair${res.issues_added === 1 ? '' : 's'}`);
      if (parts.length > 0) {
        toasts.show(`Imported ${parts.join(' and ')}`, 'success');
      } else {
        toasts.show('Already imported (all items deduplicated)', 'info');
      }
      return res;
    } catch (err) {
      toasts.show(err instanceof Error ? err.message : 'Failed to import scanned data', 'error');
      return null;
    }
  }

  async saveScoutingSchema(schema: ScoutingSchema): Promise<boolean> {
    try {
      this.snapshot = await api.saveScoutingSchema(schema);
      toasts.show('Scouting schema saved', 'success');
      return true;
    } catch (err) {
      toasts.show(err instanceof Error ? err.message : 'Failed to save schema', 'error');
      return false;
    }
  }

  async deleteScoutingEntry(id: string): Promise<void> {
    try {
      this.snapshot = await api.deleteScoutingEntry(id);
      toasts.show('Scouting record deleted', 'info');
    } catch (err) {
      toasts.show(err instanceof Error ? err.message : 'Failed to delete scouting record', 'error');
    }
  }
}

export const appStore = new ScoutStore();
