<script lang="ts">
  import { Banner, M3Modal, SegmentedList, SegmentedRow, StatusText, toasts } from '@frc2064/ui';
  import QrScannerPanel from './QrScannerPanel.svelte';
  import { appStore } from '../lib/store.svelte';
  import type { IngestBundle, IngestResult } from '../lib/types';

  interface Props {
    open: boolean;
    context?: 'scouting' | 'repairs';
    onclose: () => void;
  }

  let { open = $bindable(), context = 'scouting', onclose }: Props = $props();

  let recentImports = $state<
    Array<{ at: string; summary: string; hasMatches: boolean; hasIssues: boolean; res: IngestResult }>
  >([]);

  const modalTitle = $derived(
    context === 'repairs' ? 'Scan pit repair QR' : 'Scan match scouting QR',
  );
  const modalDescription = $derived(
    context === 'repairs'
      ? 'Aim your USB 2D barcode scanner (or switch to webcam) to import pit repair reports for Kapok. Legacy mixed transfers with matches are also accepted.'
      : 'Aim your USB 2D barcode scanner (or switch to webcam) to import match scouting records. Legacy mixed transfers with pit repairs are also accepted.',
  );

  const importedAnyIssues = $derived(recentImports.some((item) => item.hasIssues));
  const importedAnyMatches = $derived(recentImports.some((item) => item.hasMatches));

  async function handleDecoded(payload: unknown) {
    const bundle = payload as IngestBundle;
    const hasMatches = Array.isArray(bundle?.matches) && bundle.matches.length > 0;
    const hasIssues = Array.isArray(bundle?.issues) && bundle.issues.length > 0;
    if (!bundle || bundle.kind !== 'bundle' || (!hasMatches && !hasIssues)) {
      toasts.show('Expected a match or repair transfer QR', 'error');
      return;
    }
    const res = await appStore.ingestBundle(bundle, 'qr');
    if (res) {
      const parts: string[] = [];
      if (res.matches_added > 0) parts.push(`+${res.matches_added} match${res.matches_added === 1 ? '' : 'es'}`);
      if (res.issues_added > 0) parts.push(`+${res.issues_added} pit repair${res.issues_added === 1 ? '' : 's'}`);
      if (res.matches_duplicate + res.issues_duplicate > 0) {
        parts.push(`${res.matches_duplicate + res.issues_duplicate} already imported`);
      }
      recentImports = [
        {
          at: new Date().toLocaleTimeString(),
          summary: `${bundle.scout_name ? `${bundle.scout_name}: ` : ''}${parts.join(' · ') || 'No new items'}`,
          hasMatches,
          hasIssues,
          res,
        },
        ...recentImports.slice(0, 5),
      ];
    }
  }
</script>

<M3Modal
  bind:open
  title={modalTitle}
  description={modalDescription}
  hideDescriptionOnMobile
  maxWidth="lg"
  {onclose}
>
  <div class="space-y-4">
    <QrScannerPanel defaultMode="barcode" allowBarcode oncomplete={handleDecoded} />

    {#if recentImports.length > 0}
      <div class="space-y-2">
        {#if context === 'scouting' && importedAnyIssues}
          <Banner tone="info" title="Imported this session">
            Match records are saved here. Pit repairs from a mixed transfer were queued too — open Repairs to send them to Kapok.
            {#snippet action()}
              <a href="/repairs" class="btn btn-tonal">Open Repairs</a>
            {/snippet}
          </Banner>
        {:else if context === 'repairs' && importedAnyMatches}
          <Banner tone="info" title="Imported this session">
            Repair reports are queued here for Kapok. Match records from a mixed transfer were saved to Analysis.
            {#snippet action()}
              <a href="/" class="btn btn-tonal">Open Analysis</a>
            {/snippet}
          </Banner>
        {:else if context === 'repairs'}
          <Banner tone="success" title="Imported this session">
            Repair reports are queued on this laptop. Use Send to Kapok on this page to deliver them.
          </Banner>
        {:else}
          <Banner tone="success" title="Imported this session">
            Match records are saved on this laptop.
          </Banner>
        {/if}

        <SegmentedList ariaLabel="Recent QR imports">
          {#each recentImports as item, idx (idx)}
            <SegmentedRow title={item.summary} meta={item.at}>
              {#snippet trailing()}
                <StatusText label="Saved on laptop" tone="success" mode="inline" />
              {/snippet}
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </div>
    {/if}
  </div>
</M3Modal>
