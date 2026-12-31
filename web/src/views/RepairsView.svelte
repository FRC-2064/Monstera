<script lang="ts">
  import {
    ActionMenu,
    Banner,
    Card,
    EmptyState,
    M3Input,
    M3Select,
    M3Textarea,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    StatusText,
    toasts,
    type ActionMenuItem,
    type SegmentedOption,
    type SelectOption,
    type StatusTone,
  } from '@frc2064/ui';
  import { phone } from '@frc2064/ui/viewport';
  import { QrCode, RefreshCw, RotateCcw, ScanBarcode, Send, Trash2, Wrench } from 'lucide-svelte';
  import CompactHero from '../components/CompactHero.svelte';
  import TransferCard from '../components/TransferCard.svelte';
  import { draftStore } from '../lib/drafts.svelte';
  import { formatDateTime } from '../lib/format';
  import { standStore } from '../lib/localdb.svelte';
  import { appStore } from '../lib/store.svelte';

  let { onopenscanner }: { onopenscanner: () => void } = $props();

  const pending = $derived(appStore.snapshot?.pending_issues ?? []);
  const deliveredCount = $derived(appStore.snapshot?.delivered_ids?.length ?? 0);

  let confirmDeleteId = $state<string | null>(null);

  const fixCategoryOptions: SelectOption[] = [
    { value: 'mechanical', label: 'Mechanical' },
    { value: 'electrical', label: 'Electrical' },
    { value: 'software', label: 'Software' },
    { value: 'strategy', label: 'Strategy' },
  ];

  const fixPriorityOptions: SegmentedOption[] = [
    { value: 'high', label: 'High' },
    { value: 'normal', label: 'Normal' },
    { value: 'low', label: 'Low' },
  ];

  const mobileTabOptions = $derived<SegmentedOption[]>([
    { value: 'report', label: 'Report' },
    {
      value: 'transfer',
      label: 'Transfer',
      badge: standStore.unsentTickets.length || undefined,
    },
    ...(appStore.snapshot
      ? [{ value: 'laptop', label: 'Laptop', badge: pending.length || undefined }]
      : []),
  ]);

  const activeMobileTab = $derived(
    !appStore.snapshot && draftStore.repairTab === 'laptop' ? 'report' : draftStore.repairTab,
  );

  const mobileHeroMeta = $derived.by(() => {
    const unsent = standStore.unsentTickets.length;
    if (appStore.snapshot) {
      return `${pending.length} waiting for Kapok · ${unsent} on device`;
    }
    if (unsent > 0) {
      return `${unsent} ${unsent === 1 ? 'repair' : 'repairs'} ready to transfer`;
    }
    return 'Save offline · transfer for Kapok';
  });

  const mobileHeaderMenu = $derived<ActionMenuItem[]>([
    {
      label: 'Refresh laptop queue',
      icon: RefreshCw,
      onclick: () => {
        void appStore
          .refresh()
          .catch(() => toasts.show('Could not refresh the laptop queue', 'error'));
      },
    },
  ]);

  function priorityTone(priority: string): StatusTone {
    if (priority === 'high') return 'error';
    if (priority === 'normal') return 'warning';
    return 'neutral';
  }

  function capitalize(value: string): string {
    return value ? value[0].toUpperCase() + value.slice(1) : '';
  }

  function submitFixTicket(e: SubmitEvent) {
    e.preventDefault();
    if (!draftStore.fixTitle.trim()) return;
    if (
      !standStore.addFixTicket({
        title: draftStore.fixTitle,
        details: draftStore.fixDetails,
        category: draftStore.fixCategory,
        priority: draftStore.fixPriority,
        match_tag: draftStore.fixMatchTag,
      })
    ) {
      return;
    }
    toasts.show('Repair saved on this device', 'success');
    draftStore.resetRepairForm();
  }
</script>

{#snippet laptopQueue()}
  <section class="space-y-3 sm:space-y-4">
    <SectionHeader
      title="Laptop queue"
      subtitle={`${pending.length} waiting for Kapok${deliveredCount > 0 ? ` · ${deliveredCount} delivered to Kapok` : ''}. Reports stay on the laptop until Kapok confirms receipt.`}
    />

    {#if appStore.fixesError}
      <Banner tone="error" title="Could not send to Kapok">
        {appStore.fixesError}
      </Banner>
    {/if}

    {#if pending.length > 0}
      <SegmentedList ariaLabel="Repairs waiting for Kapok">
        {#each pending as issue (issue.id)}
          <SegmentedRow
            expandable
            showChevron
            title={issue.title}
            subtitle={issue.details}
            meta={`${capitalize(issue.category)}${issue.match_tag ? ` · ${issue.match_tag}` : ''}`}
          >
            {#snippet trailing()}
              <StatusText
                label={`${capitalize(issue.priority)} priority`}
                tone={priorityTone(issue.priority)}
                fallback={formatDateTime(issue.created_at)}
              />
            {/snippet}
            {#snippet detail()}
              <div class="space-y-2.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone={priorityTone(issue.priority)} size="sm">
                    {capitalize(issue.priority)} priority
                  </StatusPill>
                  <StatusPill tone="warning" size="sm">Waiting for Kapok</StatusPill>
                </div>
                <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
                  {capitalize(issue.category)}{issue.match_tag ? ` · ${issue.match_tag}` : ''} · {formatDateTime(issue.created_at)}
                </p>
                {#if issue.details}
                  <p
                    class="type-body-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
                    style="color: var(--color-on-surface)"
                  >
                    {issue.details}
                  </p>
                {:else}
                  <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                    No extra details recorded.
                  </p>
                {/if}
                <p class="type-body-sm type-mono" style="color: var(--color-on-surface-subtle)">
                  {issue.id}
                </p>
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn btn-filled w-full sm:w-auto"
          disabled={appStore.busy}
          onclick={() => appStore.exchange('fixes')}
        >
          <Send size={16} />
          <span class="type-num">
            {appStore.busy
              ? 'Sending…'
              : appStore.fixesError
                ? `Retry sending ${pending.length} to Kapok`
                : `Send ${pending.length} to Kapok`}
          </span>
        </button>
        {#if phone.current}
          <button
            type="button"
            class="btn btn-secondary w-full sm:w-auto"
            onclick={() =>
              appStore.refresh().catch(() => toasts.show('Could not refresh the laptop queue', 'error'))}
          >
            Refresh
          </button>
        {/if}
      </div>
    {:else}
      <Card padding={phone.current ? 'sm' : 'md'} class="flex flex-wrap items-center justify-between gap-2">
        <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
          No repair reports waiting on this laptop.{deliveredCount > 0 ? ` ${deliveredCount} already delivered to Kapok.` : ''}
        </p>
        {#if phone.current}
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            onclick={() =>
              appStore.refresh().catch(() => toasts.show('Could not refresh the laptop queue', 'error'))}
          >
            Refresh
          </button>
        {/if}
      </Card>
    {/if}
  </section>
{/snippet}

{#snippet reportForm()}
  <form
    id="repair-report-form"
    class={phone.current ? 'space-y-3' : 'min-w-0 lg:col-span-7'}
    onsubmit={submitFixTicket}
  >
    <Card padding={phone.current ? 'sm' : 'md'} class="space-y-3.5 sm:space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <h2 class={phone.current ? 'type-title' : 'type-title-lg'}>Report a repair</h2>
          {#if !phone.current}
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              Save offline, then transfer to the laptop.
            </p>
          {/if}
        </div>
      </div>

      <M3Input
        label="What needs fixing?"
        bind:value={draftStore.fixTitle}
        oninput={() => draftStore.persist()}
        required
        placeholder="Left intake wheel slipping"
      />

      <div class="space-y-1.5">
        <span class="field-label block">Priority</span>
        <SegmentedToggle
          class="field-segmented segmented-on-card"
          options={fixPriorityOptions}
          bind:value={draftStore.fixPriority}
          onchange={() => draftStore.persist()}
          ariaLabel="Priority"
        />
      </div>

      <div class="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2.5 sm:grid-cols-2 sm:gap-3">
        <M3Select
          label="Category"
          options={fixCategoryOptions}
          bind:value={draftStore.fixCategory}
          onchange={() => draftStore.persist()}
        />
        <M3Input
          label="Match (optional)"
          bind:value={draftStore.fixMatchTag}
          oninput={() => draftStore.persist()}
          placeholder="Q7"
        />
      </div>

      <M3Textarea
        label="Details (optional)"
        bind:value={draftStore.fixDetails}
        oninput={() => draftStore.persist()}
        rows={phone.current ? 2 : 3}
        placeholder="Symptoms, part location, or what happened on the field…"
      />

      <div class="hidden flex-wrap items-center justify-end gap-2 pt-1 md:flex">
        {#if draftStore.hasRepairDraft}
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => draftStore.resetRepairForm()}
          >
            Clear
          </button>
        {/if}
        <button type="submit" class="btn btn-filled" disabled={!draftStore.fixTitle.trim()}>
          <Wrench size={17} />
          <span>Save repair locally</span>
        </button>
      </div>
    </Card>

    {#if phone.current}
      <div class="mobile-action-bar" role="region" aria-label="Repair actions">
        <div class="flex min-w-0 items-center gap-1.5">
          {#if draftStore.hasRepairDraft}
            <button
              type="button"
              class="icon-btn icon-btn-sm shrink-0"
              onclick={() => draftStore.resetRepairForm()}
              title="Clear repair draft"
              aria-label="Clear repair draft"
            >
              <RotateCcw size={16} />
            </button>
            <div class="min-w-0 leading-tight">
              <p class="type-label truncate">{capitalize(draftStore.fixPriority)} priority</p>
              <p class="type-label-sm truncate" style="color: var(--color-on-surface-variant)">
                {capitalize(draftStore.fixCategory)}{draftStore.fixMatchTag ? ` · ${draftStore.fixMatchTag}` : ''}
              </p>
            </div>
          {:else if standStore.unsentTickets.length > 0}
            <button
              type="button"
              class="btn btn-tonal btn-sm shrink-0"
              onclick={() => {
                draftStore.repairTab = 'transfer';
                draftStore.persist();
              }}
            >
              <QrCode size={15} />
              <span class="type-num">Show QR ({standStore.unsentTickets.length})</span>
            </button>
          {:else}
            <span class="type-body-sm truncate pl-1" style="color: var(--color-on-surface-variant)">
              Saved offline
            </span>
          {/if}
        </div>
        <button
          type="submit"
          class="btn btn-filled shrink-0"
          disabled={!draftStore.fixTitle.trim()}
        >
          <Wrench size={17} />
          <span>Save repair</span>
        </button>
      </div>
    {/if}
  </form>
{/snippet}

{#snippet deviceQueue()}
  <div class="min-w-0 space-y-3 sm:space-y-4">
    <SectionHeader
      title="Repairs on this device"
      subtitle={`${standStore.unsentTickets.length} unsent · Sent means received by the laptop.`}
      actionLabel={standStore.tickets.some((t) => t.sent) ? 'Clear sent' : undefined}
      onaction={() => {
        if (!standStore.clearSentRepairs()) return;
        confirmDeleteId = null;
        toasts.show('Cleared sent repairs from this device', 'info');
      }}
    />
    {#if standStore.tickets.length > 0}
      <SegmentedList ariaLabel="Local repair reports">
        {#each standStore.tickets as t (t.id)}
          <SegmentedRow
            expandable
            showChevron
            title={t.title}
            subtitle={t.details}
            meta={`${capitalize(t.category)}${t.match_tag ? ` · ${t.match_tag}` : ''} · ${t.sent ? 'Received on laptop' : 'Unsent on device'}`}
          >
            {#snippet trailing()}
              <StatusText
                label={t.sent
                  ? 'Received on laptop'
                  : t.priority === 'high'
                    ? 'Unsent · High priority'
                    : 'Unsent'}
                tone={t.sent ? 'success' : t.priority === 'high' ? 'error' : 'warning'}
                fallback={formatDateTime(t.created_at)}
              />
            {/snippet}
            {#snippet detail()}
              <div class="space-y-3">
                <div class="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone={t.sent ? 'success' : 'warning'} size="sm">
                    {t.sent ? 'Received on laptop' : 'Unsent on device'}
                  </StatusPill>
                  <StatusPill tone={priorityTone(t.priority)} size="sm">
                    {capitalize(t.priority)} priority
                  </StatusPill>
                </div>

                <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
                  {capitalize(t.category)}{t.match_tag ? ` · ${t.match_tag}` : ''} · {formatDateTime(t.created_at)}
                </p>

                {#if t.details}
                  <p
                    class="type-body-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
                    style="color: var(--color-on-surface)"
                  >
                    {t.details}
                  </p>
                {:else}
                  <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                    No extra details recorded.
                  </p>
                {/if}

                <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span class="type-body-sm type-mono" style="color: var(--color-on-surface-subtle)">
                    {t.id}
                  </span>

                  {#if confirmDeleteId === t.id}
                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        class="btn btn-text btn-sm"
                        onclick={() => (confirmDeleteId = null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        class="btn btn-danger btn-sm"
                        onclick={() => {
                          standStore.deleteFixTicket(t.id);
                          confirmDeleteId = null;
                          toasts.show('Deleted repair report', 'info');
                        }}
                      >
                        <Trash2 size={14} />
                        <span>Confirm delete</span>
                      </button>
                    </div>
                  {:else}
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm"
                      onclick={() => (confirmDeleteId = t.id)}
                    >
                      <Trash2 size={14} />
                      <span>Delete</span>
                    </button>
                  {/if}
                </div>
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    {:else}
      <EmptyState
        title="No repairs saved on this device"
        description="Saved repair reports stay on this device until you clear them."
        icon={Wrench}
      />
    {/if}
  </div>
{/snippet}

{#snippet transferPanel()}
  <div id="repair-transfer">
    <TransferCard kind="repairs" />
  </div>
{/snippet}

<div class="space-y-3 sm:space-y-5">
  <CompactHero
    title="Pit repairs"
    description="Report a problem here. The pit crew manages work orders in Kapok."
    mobileMeta={mobileHeroMeta}
  >
    {#snippet actions()}
      {#if appStore.snapshot}
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-filled" onclick={onopenscanner}>
            <ScanBarcode size={18} />
            <span>Scan QR</span>
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() =>
              appStore.refresh().catch(() => toasts.show('Could not refresh the laptop queue', 'error'))}
          >
            Refresh
          </button>
        </div>
      {/if}
    {/snippet}
    {#snippet mobileActions()}
      {#if appStore.snapshot}
        <button
          type="button"
          class="btn btn-tonal btn-sm"
          onclick={onopenscanner}
          title="Scan pit repair QR"
          aria-label="Scan pit repair QR"
        >
          <ScanBarcode size={16} />
          <span>Scan</span>
        </button>
        <ActionMenu label="More repair actions" items={mobileHeaderMenu} size="sm" />
      {/if}
    {/snippet}
  </CompactHero>

  {#if phone.current}
    <SegmentedToggle
      responsive
      options={mobileTabOptions}
      value={activeMobileTab}
      onchange={(v) => {
        draftStore.repairTab = v as 'report' | 'transfer' | 'laptop';
        confirmDeleteId = null;
        draftStore.persist();
      }}
      ariaLabel="Pit repairs sections"
    />

    {#if activeMobileTab === 'report'}
      {@render reportForm()}
    {:else if activeMobileTab === 'transfer'}
      <div class="space-y-4">
        {@render transferPanel()}
        {@render deviceQueue()}
      </div>
    {:else if appStore.snapshot}
      {@render laptopQueue()}
    {/if}
  {:else}
    {#if appStore.snapshot}
      {@render laptopQueue()}
    {/if}

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {@render reportForm()}
      <div class="min-w-0 lg:col-span-5">
        {@render deviceQueue()}
      </div>
    </div>

    {#if standStore.tickets.length > 0}
      {@render transferPanel()}
    {/if}
  {/if}
</div>
