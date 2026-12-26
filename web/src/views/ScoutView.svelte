<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    Banner,
    Card,
    EmptyState,
    M3Input,
    M3Modal,
    M3Select,
    M3Textarea,
    LandscapeBand,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    Switch,
    toasts,
    type SegmentedOption,
    type SelectOption,
  } from '@frc2064/ui';
  import {
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Minus,
    Pause,
    Play,
    Plus,
    QrCode,
    Send,
    Trash2,
    Wifi,
    Wrench,
  } from 'lucide-svelte';
  import QrScannerPanel from '../components/QrScannerPanel.svelte';
  import { api } from '../lib/api';
  import { formatDateTime } from '../lib/format';
  import { standStore } from '../lib/localdb.svelte';
  import { encodeQrFrames, renderQrDataUrl } from '../lib/qr';
  import { matchCandidates, resolveMatch, stationTeam } from '../lib/schedule';
  import { appStore } from '../lib/store.svelte';
  import type { IssuePriority, SetupBundle } from '../lib/types';

  let activeTab = $state<'match' | 'fix' | 'send' | 'setup'>('match');

  // --- Match Scouting Form State ---
  let matchNumber = $state(1);
  let compLevel = $state<'qm' | 'pm' | 'sf' | 'f'>('qm');
  let fieldValues = $state<Record<string, string | number | boolean>>({});

  // --- Stand Fix Ticket Form State ---
  let fixTitle = $state('');
  let fixDetails = $state('');
  let fixCategory = $state<'mechanical' | 'electrical' | 'software' | 'strategy'>('mechanical');
  let fixPriority = $state<IssuePriority>('high');
  let fixMatchTag = $state('');

  // --- QR Transfer State ---
  let includeAlreadySent = $state(false);
  let qrFrames = $state<string[]>([]);
  let qrDataUrls = $state<string[]>([]);
  let qrFrameIndex = $state(0);
  let qrPlaying = $state(true);
  let qrIntervalMs = $state(1100);
  let qrTimer: ReturnType<typeof setInterval> | null = null;
  let uploadingWifi = $state(false);

  // --- Phone Setup Scanner Modal ---
  let setupScanOpen = $state(false);
  let syncingSetup = $state(false);

  const tabOptions = $derived<SegmentedOption[]>([
    { value: 'match', label: 'Match' },
    { value: 'fix', label: 'Log a fix' },
    { value: 'send', label: 'Transfer' },
    { value: 'setup', label: 'Setup' },
  ]);

  const stationOptions: SelectOption[] = [
    { value: '', label: 'Manual / any station' },
    { value: 'Red 1', label: 'Red 1' },
    { value: 'Red 2', label: 'Red 2' },
    { value: 'Red 3', label: 'Red 3' },
    { value: 'Blue 1', label: 'Blue 1' },
    { value: 'Blue 2', label: 'Blue 2' },
    { value: 'Blue 3', label: 'Blue 3' },
  ];

  const compLevelOptions: SelectOption[] = [
    { value: 'qm', label: 'Qualification' },
    { value: 'pm', label: 'Practice' },
    { value: 'sf', label: 'Playoff' },
    { value: 'f', label: 'Final' },
  ];

  const fixCategoryOptions: SegmentedOption[] = [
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

  const sections = $derived.by(() => {
    const map = new Map<string, typeof standStore.schema.fields>();
    for (const f of standStore.schema.fields) {
      const sec = f.section || 'General';
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(f);
    }
    return Array.from(map.entries());
  });

  function initFieldValues() {
    const next: Record<string, string | number | boolean> = {};
    for (const f of standStore.schema.fields) {
      if (f.type === 'counter') next[f.key] = f.min ?? 0;
      else if (f.type === 'toggle') next[f.key] = false;
      else if (f.type === 'rating') next[f.key] = 3;
      else if (f.type === 'select') next[f.key] = f.options?.[0] ?? '';
      else next[f.key] = '';
    }
    fieldValues = next;
  }

  $effect(() => {
    // Keep defaults aligned when a setup QR replaces the form.
    void standStore.schema;
    untrack(initFieldValues);
  });

  const candidates = $derived(matchCandidates(standStore.schedule, compLevel, Number(matchNumber)));
  const playoff = $derived(compLevel === 'sf' || compLevel === 'f');
  const sets = $derived([...new Set(candidates.flatMap(m => m.s ? [m.s] : []))]);
  // A new match or schedule invalidates any previous choice.
  let selectedSet = $derived(candidates.length === 1 && candidates[0].s ? String(candidates[0].s) : '');
  const assigned = $derived(standStore.profile.station);
  const scheduled = $derived(resolveMatch(candidates, selectedSet));
  let teamNumberInput = $derived(stationTeam(scheduled, assigned));
  let alliance = $derived<'red' | 'blue'>(assigned.startsWith('Red ') ? 'red' : 'blue');
  const station = $derived(Number(assigned.split(' ')[1]) || 1);

  // Apply the laptop setup once on first use. An empty event has no schedule.
  let initialized = false;
  $effect(() => {
    if (!initialized && appStore.snapshot && !standStore.profile.eventKey && !standStore.schedule.length && !standStore.matches.length && !standStore.tickets.length) {
      initialized = true;
      void pullSetup(true);
    }
  });

  function stepCounter(key: string, delta: number, min = 0, max = 99) {
    const cur = Number(fieldValues[key] ?? 0);
    const next = Math.max(min, Math.min(max, cur + delta));
    fieldValues = { ...fieldValues, [key]: next };
  }

  function submitMatch(e: SubmitEvent) {
    e.preventDefault();
    const teamNum = Number(teamNumberInput);
    if (!teamNum || teamNum <= 0) {
      toasts.show('Enter a valid team number to scout', 'error');
      return;
    }
    const labelPrefix =
      compLevel === 'pm' ? 'Practice' : compLevel === 'sf' ? 'Playoff' : compLevel === 'f' ? 'Final' : 'Qualification';
    const setNumber = playoff ? scheduled?.s : undefined;
    const matchLabel = `${labelPrefix} ${setNumber ? setNumber + '-' : ''}${matchNumber}`;
    if (!standStore.addMatchEntry({
      event_key: standStore.profile.eventKey || undefined,
      match_label: matchLabel,
      set_number: setNumber,
      comp_level: compLevel,
      match_number: Number(matchNumber) || 1,
      team_number: teamNum,
      alliance,
      station,
      scout_name: standStore.profile.scoutName || undefined,
      schema_id: standStore.schema.id,
      values: { ...fieldValues },
    })) return;

    toasts.show(`Saved Team ${teamNum} · ${matchLabel} locally`, 'success');
    teamNumberInput = '';
    matchNumber = Number(matchNumber) + 1;
    initFieldValues();
  }

  function submitFixTicket(e: SubmitEvent) {
    e.preventDefault();
    if (!fixTitle.trim()) return;
    if (!standStore.addFixTicket({
      title: fixTitle,
      details: fixDetails,
      category: fixCategory,
      priority: fixPriority,
      match_tag: fixMatchTag || `Q${matchNumber}`,
    })) return;
    toasts.show('Fix saved on this device', 'success');
    fixTitle = '';
    fixDetails = '';
  }

  let qrGeneration = 0;
  async function rebuildQrCodes() {
    const generation = ++qrGeneration;
    const bundle = standStore.buildTransferBundle(!includeAlreadySent);
    const hasData = (bundle.issues?.length ?? 0) > 0 || (bundle.matches?.length ?? 0) > 0;
    if (!hasData) {
      qrFrames = [];
      qrDataUrls = [];
      qrFrameIndex = 0;
      stopQrLoop();
      return;
    }
    const frames = encodeQrFrames(bundle);
    const urls = await Promise.all(frames.map((f) => renderQrDataUrl(f)));
    if (generation !== qrGeneration || activeTab !== 'send') return;
    qrFrames = frames;
    qrDataUrls = urls;
    qrFrameIndex = 0;
    restartQrLoop();
  }

  function stopQrLoop() {
    if (qrTimer) {
      clearInterval(qrTimer);
      qrTimer = null;
    }
  }

  function restartQrLoop() {
    stopQrLoop();
    if (qrPlaying && qrFrames.length > 1) {
      qrTimer = setInterval(() => {
        qrFrameIndex = (qrFrameIndex + 1) % qrFrames.length;
      }, qrIntervalMs);
    }
  }

  $effect(() => {
    if (activeTab === 'send') {
      void rebuildQrCodes().catch(() => toasts.show('Could not create the transfer QR. Your entries are saved.', 'error'));
    } else {
      stopQrLoop();
    }
  });

  onDestroy(() => { qrGeneration++; stopQrLoop(); });

  async function uploadDirectToPit() {
    if (!appStore.snapshot) return;
    const bundle = standStore.buildTransferBundle(!includeAlreadySent);
    const issueIds = (bundle.issues ?? []).map((i) => i.id!).filter(Boolean);
    const matchIds = (bundle.matches ?? []).map((m) => m.id).filter(Boolean);
    if (issueIds.length === 0 && matchIds.length === 0) return;

    uploadingWifi = true;
    try {
      const res = await appStore.ingestBundle(bundle, 'lan');
      if (res) {
        standStore.markIdsSent(issueIds, matchIds);
      }
    } finally {
      uploadingWifi = false;
    }
  }

  async function pullSetup(silent = false) {
    if (!appStore.snapshot) return;
    syncingSetup = true;
    try {
      const setup = await api.getSetupBundle();
      if (!standStore.applySetupBundle(setup)) return;
      if (!silent) {
        toasts.show(
          `Loaded ${setup.event_name || setup.event_key || 'event'} (${setup.schedule.length} matches & schema)`,
          'success',
        );
      }
    } catch (err) {
      if (!silent) {
        toasts.show(err instanceof Error ? err.message : 'Failed to load setup from scouting laptop', 'error');
      }
    } finally {
      syncingSetup = false;
    }
  }

  function handleSetupScanned(payload: unknown) {
    const setup = payload as SetupBundle;
    if (setup?.kind !== 'setup' || setup.v !== 1 || !Array.isArray(setup.schema?.fields) ||
        !setup.schema.fields.length || !Array.isArray(setup.schedule)) {
      toasts.show('That QR code is not a Monstera setup QR', 'error');
      return;
    }
    if (!standStore.applySetupBundle(setup)) return;
    setupScanOpen = false;
    toasts.show(
      `Loaded ${setup.event_name || setup.event_key || 'event'} (${setup.schedule?.length ?? 0} matches)`,
      'success',
    );
  }
</script>

<div class="space-y-6">
  <LandscapeBand variant="monstera"
    title="Stand scout"
    description={`${standStore.profile.eventName || standStore.profile.eventKey || 'Offline local storage'}${standStore.profile.scoutName ? ` · Scout: ${standStore.profile.scoutName}` : ''}${standStore.profile.station ? ` · ${standStore.profile.station}` : ''}`}
  >
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-filled"
        onclick={() => (activeTab = 'send')}
      >
        <QrCode size={18} />
        <span class="type-num">Transfer ({standStore.unsentCount})</span>
      </button>
    </div>
  </LandscapeBand>

  <div class="overflow-x-auto pb-1">
    <SegmentedToggle options={tabOptions} bind:value={activeTab} ariaLabel="Stand scout tabs" />
  </div>

  <!-- TAB 1: MATCH SCOUTING -->
  {#if activeTab === 'match'}
    <form class="space-y-6" onsubmit={submitMatch}>
      <Card class="space-y-4">
        <SectionHeader
          title="Match & robot"
          subtitle={standStore.schedule.length > 0
            ? 'Team auto-fills from your loaded event schedule'
            : 'Enter match number and team being scouted'}
        />
        <div class="grid gap-3 {playoff && sets.length ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}">
          <M3Select label="Match type" bind:value={compLevel} options={compLevelOptions} />
          <M3Input label="Match #" type="number" min={1} max={200} bind:value={matchNumber} required />
          {#if playoff && sets.length}
            <M3Select
              label="Playoff set"
              bind:value={selectedSet}
              options={[
                { value: '', label: 'Choose a set' },
                ...sets.map(set => ({ value: String(set), label: `Set ${set}` })),
              ]}
              required
            />
          {/if}
          <M3Input label="Team #" type="number" min={1} max={25599} bind:value={teamNumberInput} required placeholder="2064" />
          <M3Select
            label="Alliance"
            bind:value={alliance}
            options={[
              { value: 'red', label: 'Red alliance' },
              { value: 'blue', label: 'Blue alliance' },
            ]}
          />
        </div>
        {#if assigned && candidates.length > 1 && !scheduled && !sets.length}
          <p class="type-body-sm">Multiple matches found. Check the schedule and enter the team manually.</p>
        {/if}
      </Card>

      {#each sections as [sectionName, fields] (sectionName)}
        <Card class="space-y-4">
          <SectionHeader title={sectionName} />
          <div class="grid gap-3 sm:grid-cols-2">
            {#each fields as field (field.key)}
              {#if field.type === 'counter'}
                <Card variant="recessed" padding="sm" class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <p class="type-title">{field.label}</p>
                    {#if field.points}
                      <p class="type-body-sm type-num" style="color: var(--color-on-surface-subtle)">
                        {field.points} pts each
                      </p>
                    {/if}
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      class="btn btn-secondary"
                      onclick={() => stepCounter(field.key, -1, field.min ?? 0, field.max ?? 99)}
                      title={`Decrease ${field.label}`}
                      aria-label={`Decrease ${field.label}`}
                    >
                      <Minus size={18} />
                    </button>
                    <span class="type-metric type-num w-10 text-center">
                      {Number(fieldValues[field.key] ?? 0)}
                    </span>
                    <button
                      type="button"
                      class="btn btn-tonal"
                      onclick={() => stepCounter(field.key, 1, field.min ?? 0, field.max ?? 99)}
                      title={`Increase ${field.label}`}
                      aria-label={`Increase ${field.label}`}
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                </Card>
              {:else if field.type === 'toggle'}
                <Card variant="recessed" padding="sm" class="flex items-center justify-between">
                  <Switch
                    checked={Boolean(fieldValues[field.key])}
                    label={field.label}
                    onchange={(v) => (fieldValues = { ...fieldValues, [field.key]: v })}
                  />
                </Card>
              {:else if field.type === 'rating'}
                <Card variant="recessed" padding="sm" class="space-y-2">
                  <p class="type-title">{field.label}</p>
                  <SegmentedToggle
                    ariaLabel={field.label}
                    value={String(fieldValues[field.key] ?? 3)}
                    onchange={(v) => (fieldValues = { ...fieldValues, [field.key]: Number(v) })}
                    options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
                  />
                </Card>
              {:else if field.type === 'select'}
                <Card variant="recessed" padding="sm" class="space-y-2">
                  <p class="type-title">{field.label}</p>
                  {#if (field.options?.length ?? 0) <= 4}
                    <SegmentedToggle
                      ariaLabel={field.label}
                      value={String(fieldValues[field.key] ?? field.options?.[0] ?? '')}
                      onchange={(v) => (fieldValues = { ...fieldValues, [field.key]: v })}
                      options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
                    />
                  {:else}
                    <M3Select
                      value={String(fieldValues[field.key] ?? '')}
                      options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
                      onchange={(e) => {
                        const target = e.currentTarget as HTMLSelectElement;
                        fieldValues = { ...fieldValues, [field.key]: target.value };
                      }}
                    />
                  {/if}
                </Card>
              {:else}
                <div class="sm:col-span-2">
                  <M3Textarea
                    label={field.label}
                    rows={3}
                    value={String(fieldValues[field.key] ?? '')}
                    placeholder="Driver habits, cycle speed, intake issues, climb reliability…"
                    oninput={(e) => (fieldValues = { ...fieldValues, [field.key]: e.currentTarget.value })}
                  />
                </div>
              {/if}
            {/each}
          </div>
        </Card>
      {/each}

      <div class="flex flex-wrap items-center justify-end gap-3">
        <button type="button" class="btn btn-secondary" onclick={initFieldValues}>
          Clear form
        </button>
        <button type="submit" class="btn btn-filled">
          <CheckCircle2 size={18} />
          <span>Save match locally &amp; advance</span>
        </button>
      </div>
    </form>

  <!-- TAB 2: QUICK STAND-TO-PIT FIX TICKET LOGGER -->
  {:else if activeTab === 'fix'}
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <form class="lg:col-span-7" onsubmit={submitFixTicket}>
        <Card class="space-y-4">
          <SectionHeader
            title="Log something to fix in the pit"
            subtitle="Saved offline on your phone — scan with Monstera and send fixes to Kapok"
          />

          <M3Input
            label="What needs fixing?"
            bind:value={fixTitle}
            required
            placeholder="Left intake wheel slipping on ground pickup"
          />

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="space-y-1.5">
              <span class="type-label" style="color: var(--color-on-surface-variant)">Category</span>
              <SegmentedToggle options={fixCategoryOptions} bind:value={fixCategory} ariaLabel="Fix category" />
            </div>

            <div class="space-y-1.5">
              <span class="type-label" style="color: var(--color-on-surface-variant)">Priority</span>
              <SegmentedToggle options={fixPriorityOptions} bind:value={fixPriority} ariaLabel="Fix priority" />
            </div>
          </div>

          <M3Input
            label="Match observed"
            bind:value={fixMatchTag}
            placeholder={`Q${matchNumber}`}
          />

          <M3Textarea
            label="Extra details / symptoms (optional)"
            bind:value={fixDetails}
            rows={3}
            placeholder="Happened twice during teleop right after hard collision near source…"
          />

          <div class="flex items-center justify-end gap-2 pt-1">
            <button type="submit" class="btn btn-filled">
              <Wrench size={17} />
              <span>Save fix ticket</span>
            </button>
          </div>
        </Card>
      </form>

      <div class="lg:col-span-5 space-y-3">
        <SectionHeader
          title="Queued on this device"
          subtitle={`${standStore.unsentTickets.length} waiting to send · ${standStore.tickets.length} total`}
        />
        {#if standStore.tickets.length === 0}
          <EmptyState
            title="No fix tickets logged yet"
            description="Log anything broken or loose while watching a match, then bring your phone back to the pit."
            icon={Wrench}
          />
        {:else}
          <SegmentedList ariaLabel="Local stand fix tickets">
            {#each standStore.tickets as t (t.id)}
              <SegmentedRow
                meta={`${t.category} · ${t.match_tag || 'No match'} · ${formatDateTime(t.created_at)}`}
                title={t.title}
                subtitle={t.details}
              >
                {#snippet trailing()}
                  <div class="flex items-center gap-1.5">
                    <StatusPill tone={t.priority === 'high' ? 'error' : 'primary'} size="sm">{t.priority}</StatusPill>
                    <StatusPill tone={t.sent ? 'success' : 'warning'} size="sm">
                      {t.sent ? 'Sent' : 'Unsent'}
                    </StatusPill>
                    <button
                      type="button"
                      class="btn btn-secondary"
                      onclick={() => standStore.deleteFixTicket(t.id)}
                      title="Delete ticket" aria-label="Delete ticket"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                {/snippet}
              </SegmentedRow>
            {/each}
          </SegmentedList>
        {/if}
      </div>
    </div>

  <!-- TAB 3: SEND TO PIT (QR CODE + DIRECT PIT WI-FI) -->
  {:else if activeTab === 'send'}
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <Card class="lg:col-span-7 flex flex-col items-center gap-4">
        <div class="w-full flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="type-headline">Scan at the scouting laptop</h2>
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              Works with a USB 2D barcode scanner or the scouting laptop webcam — 100% offline
            </p>
          </div>
          <Switch
            bind:checked={includeAlreadySent}
            label="Include sent items"
            size="sm"
          />
        </div>

        {#if qrDataUrls.length === 0}
          <EmptyState
            title="Nothing waiting to transfer"
            description="Scout a match or log a pit fix first, or toggle 'Include sent items' to re-generate a QR code."
            icon={QrCode}
          />
        {:else}
          <!-- White quiet-zone QR card for reliable barcode scanning in dark mode -->
          <div class="w-full max-w-[340px]">
            <img
              src={qrDataUrls[qrFrameIndex]}
              alt={`Monstera transfer QR frame ${qrFrameIndex + 1} of ${qrDataUrls.length}`}
              class="block h-auto w-full max-w-[340px]"
            />
          </div>

          {#if qrDataUrls.length > 1}
            <div class="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                class="btn btn-secondary"
                onclick={() => {
                  qrPlaying = false;
                  stopQrLoop();
                  qrFrameIndex = (qrFrameIndex - 1 + qrDataUrls.length) % qrDataUrls.length;
                }}
                title="Previous QR frame" aria-label="Previous QR frame"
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
                  stopQrLoop();
                  qrFrameIndex = (qrFrameIndex + 1) % qrDataUrls.length;
                }}
                title="Next QR frame" aria-label="Next QR frame"
              >
                <ChevronRight size={16} />
              </button>

              <button
                type="button"
                class="btn btn-tonal"
                onclick={() => {
                  qrPlaying = !qrPlaying;
                  restartQrLoop();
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
              Using a handheld barcode scanner? Pause and step through each frame, or hold steady while auto-cycling.
            </p>
          {:else}
            <StatusPill tone="success" size="sm">Single-scan QR code</StatusPill>
          {/if}

          <div class="flex flex-wrap items-center justify-center gap-2 pt-2">
            {#if appStore.snapshot}
              <button
                type="button"
                class="btn btn-filled"
                disabled={uploadingWifi}
                onclick={uploadDirectToPit}
              >
                <Wifi size={16} />
                <span>{uploadingWifi ? 'Uploading…' : 'Upload directly over local Wi-Fi'}</span>
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-tonal"
              onclick={() => {
                if (!standStore.markAllSent()) return;
                toasts.show('Marked all local items as sent', 'success');
              }}
            >
              <CheckCircle2 size={16} />
              <span>Mark as sent after scan</span>
            </button>
          </div>
        {/if}
      </Card>

      <div class="lg:col-span-5 space-y-4">
        <SectionHeader
          title="Local device queue"
          subtitle={`${standStore.unsentMatches.length} unsent matches · ${standStore.unsentTickets.length} unsent fix tickets`}
          actionLabel={standStore.matches.some((m) => m.sent) || standStore.tickets.some((t) => t.sent) ? 'Clear sent' : undefined}
          onaction={() => {
            if (!standStore.clearSent()) return;
            toasts.show('Cleared already-sent items from device', 'info');
          }}
        />

        {#if standStore.matches.length === 0 && standStore.tickets.length === 0}
          <EmptyState
            title="Device queue empty"
            description="Every scouted match and fix ticket stays saved locally on your phone until you clear it."
            icon={Send}
          />
        {:else}
          <SegmentedList ariaLabel="Stored stand records">
            {#each standStore.tickets as t (t.id)}
              <SegmentedRow
                meta={`Fix ticket · ${t.category}${t.match_tag ? ` · ${t.match_tag}` : ''}`}
                title={t.title}
              >
                {#snippet trailing()}
                  <StatusPill tone={t.sent ? 'success' : 'warning'} size="sm">
                    {t.sent ? 'Sent' : 'Unsent'}
                  </StatusPill>
                {/snippet}
              </SegmentedRow>
            {/each}
            {#each standStore.matches as m (m.id)}
              <SegmentedRow
                meta={`${m.match_label} · ${m.alliance || 'robot'} · ${formatDateTime(m.created_at)}`}
                title={`Team ${m.team_number}`}
              >
                {#snippet trailing()}
                  <div class="flex items-center gap-1.5">
                    <StatusPill tone={m.sent ? 'success' : 'primary'} size="sm">
                      {m.sent ? 'Sent' : 'Unsent'}
                    </StatusPill>
                    <button
                      type="button"
                      class="btn btn-secondary"
                      onclick={() => standStore.deleteMatchEntry(m.id)}
                      title="Delete match entry" aria-label="Delete match entry"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                {/snippet}
              </SegmentedRow>
            {/each}
          </SegmentedList>
        {/if}
      </div>
    </div>

  <!-- TAB 4: PHONE SETUP -->
  {:else}
    <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
      <Card class="space-y-4">
        <SectionHeader
          title="Scout profile"
          subtitle="Persists across matches so you never have to re-type your name or station"
        />
        <M3Input
          label="Scout name"
          value={standStore.profile.scoutName}
          placeholder="Alex"
          oninput={(e) => standStore.updateProfile({ scoutName: e.currentTarget.value })}
        />
        <M3Select
          label="Assigned station"
          value={standStore.profile.station}
          options={stationOptions}
          onchange={(e) =>
            standStore.updateProfile({ station: (e.currentTarget as HTMLSelectElement).value })}
        />
        <M3Input
          label="Event code"
          value={standStore.profile.eventKey}
          placeholder="2026cthar"
          oninput={(e) => standStore.updateProfile({ eventKey: e.currentTarget.value.trim().toLowerCase() })}
        />
      </Card>

      <Card class="space-y-4">
        <SectionHeader
          title="Sync event schedule &amp; schema"
          subtitle="Pulls the active match schedule and scouting form from the scouting laptop so team numbers auto-fill offline"
        />
        <div class="flex flex-wrap gap-2">
          <StatusPill tone="info" size="sm">Schema: {standStore.schema.name}</StatusPill>
          <StatusPill tone={standStore.schedule.length > 0 ? 'success' : 'neutral'} size="sm">
            <span class="type-num">{standStore.schedule.length} matches cached</span>
          </StatusPill>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">
          {#if appStore.snapshot}
            <button
              type="button"
              class="btn btn-filled"
              disabled={syncingSetup}
              onclick={() => pullSetup(false)}
            >
              <Wifi size={16} />
              <span>{syncingSetup ? 'Syncing…' : 'Sync from scouting laptop'}</span>
            </button>
          {/if}
          <button
            type="button"
            class="btn btn-tonal"
            onclick={() => (setupScanOpen = true)}
          >
            <QrCode size={16} />
            <span>Scan setup QR</span>
          </button>
        </div>

        <label class="block space-y-2">
          <span class="type-label">Restore phone data from Kapok</span>
          <input class="block w-full type-body-sm" type="file" accept=".json,application/json"
            onchange={async (e) => {
              const file = e.currentTarget.files?.[0];
              if (file) standStore.restore(await file.text());
            }} />
        </label>
        {#if !appStore.snapshot}
          <Banner tone="info" title="Offline stand use">
            Open the HTTPS app online first, add it to your home screen and test reopening it in airplane mode.
          </Banner>
        {/if}
      </Card>
    </div>
  {/if}
</div>

<M3Modal
  bind:open={setupScanOpen}
  title="Scan setup QR"
  description="Point your phone camera at the Setup QR displayed on the scouting laptop to load the event schedule and scouting form."
  onclose={() => (setupScanOpen = false)}
>
  <QrScannerPanel defaultMode="camera" allowBarcode={false} oncomplete={handleSetupScanned} />
</M3Modal>
