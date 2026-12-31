<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, Card, EmptyState, StatusPill, StatusText, Switch, toasts } from '@frc2064/ui';
  import { phone } from '@frc2064/ui/viewport';
  import {
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Pause,
    Play,
    QrCode,
    RotateCcw,
    Wifi,
  } from 'lucide-svelte';
  import { standStore } from '../lib/localdb.svelte';
  import { encodeQrFrames, renderQrDataUrl } from '../lib/qr';
  import { appStore } from '../lib/store.svelte';

  interface Props {
    kind: 'matches' | 'repairs';
    class?: string;
  }

  let { kind, class: className = '' }: Props = $props();
  let includeAlreadySent = $state(false);
  let qrDataUrls = $state<string[]>([]);
  let renderedIds = $state<string[]>([]);
  let qrFrameIndex = $state(0);
  let qrPlaying = $state(true);
  let qrRetryNonce = $state(0);
  let qrError = $state('');
  let uploadError = $state('');
  let uploadingWifi = $state(false);

  const bundle = $derived(
    kind === 'matches'
      ? standStore.matchBundle(includeAlreadySent)
      : standStore.repairBundle(includeAlreadySent),
  );
  const bundleKey = $derived(JSON.stringify(bundle));
  const ids = $derived(
    (kind === 'matches' ? (bundle.matches ?? []) : (bundle.issues ?? [])).map((row) => row.id),
  );
  const unsentCount = $derived(
    kind === 'matches' ? standStore.unsentMatches.length : standStore.unsentTickets.length,
  );
  const destination = $derived(kind === 'matches' ? 'Analysis' : 'Repairs');
  const singular = $derived(kind === 'matches' ? 'match' : 'repair');
  const plural = $derived(kind === 'matches' ? 'matches' : 'repairs');

  function formatCount(n: number): string {
    return `${n} ${n === 1 ? singular : plural}`;
  }

  $effect(() => {
    void bundleKey;
    void qrRetryNonce;
    const currentBundle = untrack(() => bundle);
    const currentIds = untrack(() => [...ids]);
    qrDataUrls = [];
    renderedIds = [];
    qrFrameIndex = 0;
    qrError = '';
    if (!currentIds.length) return;
    let cancelled = false;
    Promise.all(encodeQrFrames(currentBundle).map(renderQrDataUrl))
      .then((urls) => {
        if (!cancelled) {
          qrDataUrls = urls;
          renderedIds = currentIds;
        }
      })
      .catch(() => {
        if (!cancelled) {
          qrError = 'Could not create the QR. Your records are still saved on this device.';
        }
        toasts.show('Could not create the QR. Your records are saved.', 'error');
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!qrPlaying || qrDataUrls.length < 2) return;
    const timer = setInterval(() => {
      qrFrameIndex = (qrFrameIndex + 1) % qrDataUrls.length;
    }, 1100);
    return () => clearInterval(timer);
  });

  function markSent(sentIds: string[]): boolean {
    return kind === 'matches'
      ? standStore.markMatchesSent(sentIds)
      : standStore.markRepairsSent(sentIds);
  }

  async function upload() {
    // Capture the exact payload and IDs being submitted so concurrent edits
    // in another tab are never marked sent prematurely.
    const submittedBundle = bundle;
    const submittedIds = [...ids];
    if (!submittedIds.length) return;
    uploadingWifi = true;
    uploadError = '';
    try {
      const result = await appStore.ingestBundle(submittedBundle, 'lan');
      if (result) {
        markSent(submittedIds);
      } else {
        uploadError = 'Could not upload to the scouting laptop. Retry or scan the QR instead.';
      }
    } finally {
      uploadingWifi = false;
    }
  }
</script>

<Card padding={phone.current ? 'sm' : 'md'} class={`${className} min-w-0 flex flex-col items-center gap-3.5 sm:gap-4`.trim()}>
  <div class="w-full space-y-2">
    <div class="flex items-center justify-between gap-2">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <h2 class={phone.current ? 'type-title-lg' : 'type-headline'}>Transfer {plural}</h2>
        {#if ids.length > 0}
          <StatusPill tone={unsentCount > 0 ? 'warning' : 'info'} size="sm">
            <span class="type-num">{formatCount(ids.length)}</span>
          </StatusPill>
        {/if}
      </div>
      {#if !phone.current}
        <Switch
          bind:checked={includeAlreadySent}
          label="Include sent"
          size="sm"
        />
      {/if}
    </div>
    <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
      {#if kind === 'repairs'}
        On the laptop, open {destination} → Scan QR. Marking sent confirms laptop receipt — send to Kapok from the laptop queue.
      {:else}
        On the laptop, open {destination} → Scan QR. Wait for confirmation before marking {plural} sent.
      {/if}
    </p>
    {#if phone.current}
      <Card variant="recessed" padding="sm" class="py-2">
        <Switch
          class="w-full"
          bind:checked={includeAlreadySent}
          label="Include already sent"
          size="sm"
        />
      </Card>
    {/if}
    {#if includeAlreadySent && ids.length > unsentCount}
      <p class="type-body-sm type-num" style="color: var(--color-on-surface-subtle)">
        Includes {formatCount(ids.length - unsentCount)} already received on laptop
      </p>
    {/if}
  </div>

  {#if uploadError}
    <Banner tone="error" title="Upload failed" class="w-full">
      {uploadError}
      {#snippet action()}
        <button type="button" class="btn btn-tonal btn-sm" disabled={uploadingWifi} onclick={upload}>
          <RotateCcw size={14} />
          <span>Retry</span>
        </button>
      {/snippet}
    </Banner>
  {/if}

  {#if !ids.length}
    <EmptyState
      title={`No unsent ${plural}`}
      description={`Save new ${plural} or enable Include sent to transfer them again.`}
      icon={QrCode}
    />
  {:else if qrError}
    <Banner tone="error" title="QR transfer unavailable" class="w-full">
      {qrError}
      {#snippet action()}
        <button
          type="button"
          class="btn btn-tonal btn-sm"
          onclick={() => (qrRetryNonce += 1)}
        >
          <RotateCcw size={14} />
          <span>Retry QR</span>
        </button>
      {/snippet}
    </Banner>
  {:else if qrDataUrls.length}
    <!-- White quiet-zone QR card for reliable barcode scanning in dark mode -->
    <div class="w-full max-w-[296px] overflow-hidden rounded-[16px] sm:max-w-[340px]">
      <img
        src={qrDataUrls[qrFrameIndex]}
        alt={`Monstera ${kind} transfer QR frame ${qrFrameIndex + 1} of ${qrDataUrls.length}`}
        class="block h-auto w-full"
      />
    </div>

    {#if qrDataUrls.length > 1}
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          class="btn btn-secondary"
          onclick={() => {
            qrPlaying = false;
            qrFrameIndex = (qrFrameIndex - 1 + qrDataUrls.length) % qrDataUrls.length;
          }}
          title="Previous QR frame"
          aria-label="Previous QR frame"
        >
          <ChevronLeft size={16} />
        </button>

        <StatusPill tone="info" size="md">
          <span class="type-num">Frame {qrFrameIndex + 1} / {qrDataUrls.length}</span>
        </StatusPill>

        <button
          type="button"
          class="btn btn-secondary"
          onclick={() => {
            qrPlaying = false;
            qrFrameIndex = (qrFrameIndex + 1) % qrDataUrls.length;
          }}
          title="Next QR frame"
          aria-label="Next QR frame"
        >
          <ChevronRight size={16} />
        </button>

        <button
          type="button"
          class="btn btn-tonal"
          onclick={() => {
            qrPlaying = !qrPlaying;
          }}
        >
          {#if qrPlaying}
            <Pause size={15} />
            <span>Pause</span>
          {:else}
            <Play size={15} />
            <span>Auto-cycle</span>
          {/if}
        </button>
      </div>
      <p class="type-body-sm text-center" style="color: var(--color-on-surface-variant)">
        Pause to step frame-by-frame with a handheld scanner, or hold steady while auto-cycling.
      </p>
    {:else}
      <StatusText label="Single-scan QR code" tone="success" mode="inline" />
    {/if}

    <div class="flex w-full flex-col gap-2 pt-1 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
      {#if appStore.snapshot}
        <button
          type="button"
          class="btn btn-filled w-full sm:w-auto"
          disabled={uploadingWifi}
          onclick={upload}
        >
          <Wifi size={16} />
          <span>
            {uploadingWifi
              ? 'Uploading…'
              : uploadError
                ? `Retry upload (${formatCount(ids.length)})`
                : `Upload ${formatCount(ids.length)}`}
          </span>
        </button>
      {/if}
      <button
        type="button"
        class={appStore.snapshot ? 'btn btn-tonal w-full sm:w-auto' : 'btn btn-filled w-full sm:w-auto'}
        onclick={() => {
          const targetIds = renderedIds.length ? [...renderedIds] : [...ids];
          if (!targetIds.length || !markSent(targetIds)) return;
          toasts.show(`Marked ${formatCount(targetIds.length)} as received on laptop`, 'success');
        }}
      >
        <CheckCircle2 size={16} />
        <span>Mark as sent after scan</span>
      </button>
    </div>
  {:else}
    <p role="status" class="type-body">Preparing QR…</p>
  {/if}
</Card>
