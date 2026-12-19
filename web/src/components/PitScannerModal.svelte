<script lang="ts">
  import { Banner, M3Modal, SegmentedList, SegmentedRow, StatusPill } from '@frc2064/ui';
  import QrScannerPanel from './QrScannerPanel.svelte';
  import { appStore } from '../lib/store.svelte';
  import type { IngestBundle, IngestResult } from '../lib/types';

  interface Props {
    open: boolean;
    onclose: () => void;
  }

  let { open = $bindable(), onclose }: Props = $props();

  let recentImports = $state<Array<{ at: string; summary: string; res: IngestResult }>>([]);

  async function handleDecoded(payload: unknown) {
    const bundle = payload as IngestBundle;
    if (!bundle || (bundle.kind !== 'bundle' && !bundle.issues && !bundle.matches)) {
      return;
    }
    const res = await appStore.ingestBundle(bundle, 'qr');
    if (res) {
      const parts: string[] = [];
      if (res.matches_added > 0) parts.push(`+${res.matches_added} match${res.matches_added === 1 ? '' : 'es'}`);
      if (res.issues_added > 0) parts.push(`+${res.issues_added} pit fix${res.issues_added === 1 ? '' : 'es'}`);
      if (res.matches_duplicate + res.issues_duplicate > 0) {
        parts.push(`${res.matches_duplicate + res.issues_duplicate} already imported`);
      }
      recentImports = [
        {
          at: new Date().toLocaleTimeString(),
          summary: `${bundle.scout_name ? `${bundle.scout_name}: ` : ''}${parts.join(' · ') || 'No new items'}`,
          res,
        },
        ...recentImports.slice(0, 5),
      ];
    }
  }
</script>

<M3Modal
  bind:open
  title="Scan scout &amp; pit fix QR"
  description="Aim your USB 2D barcode scanner (or switch to webcam) to import match scouting data and stand-logged pit fix tickets."
  maxWidth="lg"
  {onclose}
>
  <div class="space-y-4">
    <QrScannerPanel defaultMode="barcode" allowBarcode oncomplete={handleDecoded} />

    {#if recentImports.length > 0}
      <div class="space-y-2">
        <Banner tone="success" title="Imported this session">
          Match records are saved here. Use Send fixes on the dashboard to pass pending tickets to Kapok.
        </Banner>
        <SegmentedList ariaLabel="Recent QR imports">
          {#each recentImports as item, idx (idx)}
            <SegmentedRow title={item.summary} meta={item.at}>
              {#snippet trailing()}
                <StatusPill tone="success" size="sm">Merged</StatusPill>
              {/snippet}
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </div>
    {/if}
  </div>
</M3Modal>
