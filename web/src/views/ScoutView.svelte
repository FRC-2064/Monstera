<script lang="ts">
  import { matchCandidates, resolveMatch, stationTeam } from '../lib/schedule';
  import { untrack } from 'svelte';
  import {
    Banner,
    Card,
    EmptyState,
    M3Input,
    M3Modal,
    M3Select,
    M3Textarea,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    StatusText,
    Switch,
    toasts,
    type SegmentedOption,
    type SelectOption,
  } from '@frc2064/ui';
  import { phone } from '@frc2064/ui/viewport';
  import {
    CheckCircle2,
    Minus,
    Plus,
    QrCode,
    RotateCcw,
    Send,
    Trash2,
    Upload,
    Wifi,
  } from 'lucide-svelte';
  import CompactHero from '../components/CompactHero.svelte';
  import QrScannerPanel from '../components/QrScannerPanel.svelte';
  import TransferCard from '../components/TransferCard.svelte';
  import { api } from '../lib/api';
  import { buildDefaultFieldValues, draftStore, type CompLevel } from '../lib/drafts.svelte';
  import { formatDateTime } from '../lib/format';
  import { standStore, type LocalScoutingEntry } from '../lib/localdb.svelte';
  import { appStore } from '../lib/store.svelte';
  import type { ScoutingField, SetupBundle } from '../lib/types';

  // --- Phone Setup Scanner Modal ---
  let setupScanOpen = $state(false);
  let syncingSetup = $state(false);
  let confirmReset = $state(false);
  let confirmDeleteId = $state<string | null>(null);
  let teamInputEl = $state<HTMLInputElement | null>(null);
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  const tabOptions = $derived<SegmentedOption[]>([
    { value: 'match', label: 'Match' },
    {
      value: 'send',
      label: 'Transfer',
      badge: standStore.unsentMatches.length || undefined,
    },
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

  const compShortMap: Record<CompLevel, string> = {
    qm: 'Q',
    pm: 'P',
    sf: 'SF',
    f: 'F',
  };

  const sections = $derived.by(() => {
    const map = new Map<string, ScoutingField[]>();
    for (const f of standStore.schema.fields) {
      const sec = f.section || 'General';
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(f);
    }
    return Array.from(map.entries());
  });

  const heroDescription = $derived(
    `${standStore.profile.eventName || standStore.profile.eventKey || 'Offline local storage'}${standStore.profile.scoutName ? ` · Scout: ${standStore.profile.scoutName}` : ''}${standStore.profile.station ? ` · ${standStore.profile.station}` : ''}`,
  );

  const mobileHeroMeta = $derived.by(() => {
    const parts: string[] = [];
    if (standStore.profile.eventName || standStore.profile.eventKey) {
      parts.push(standStore.profile.eventName || standStore.profile.eventKey);
    }
    if (standStore.profile.scoutName) parts.push(standStore.profile.scoutName);
    if (!parts.length) {
      return standStore.schedule.length > 0
        ? `${standStore.schedule.length} matches cached`
        : 'Offline on device';
    }
    return parts.join(' · ');
  });

  const candidates = $derived(matchCandidates(standStore.schedule, draftStore.compLevel, Number(draftStore.matchNumber)));
  const playoff = $derived(draftStore.compLevel === 'sf' || draftStore.compLevel === 'f');
  const sets = $derived([...new Set(candidates.flatMap(m => m.s ? [m.s] : []))]);
  let selectedSet = $derived(candidates.length === 1 && candidates[0].s ? String(candidates[0].s) : '');
  const scheduled = $derived(resolveMatch(candidates, selectedSet));
  const scheduledTeam = $derived(stationTeam(scheduled, standStore.profile.station));

  const matchShortTag = $derived(`${compShortMap[draftStore.compLevel]}${draftStore.matchNumber}`);

  const hasModifiedFields = $derived.by(() => {
    const defaults = buildDefaultFieldValues(standStore.schema);
    return standStore.schema.fields.some(
      (f) => draftStore.fieldValues[f.key] !== defaults[f.key],
    );
  });

  $effect(() => {
    // Keep defaults aligned when a setup QR replaces the form without losing compatible drafts.
    const schema = standStore.schema;
    untrack(() => draftStore.syncSchema(schema));
  });

  // Auto-populate team number & alliance from cached schedule when matchNumber, compLevel, or station changes
  $effect(() => {
    const st = standStore.profile.station;
    const mNum = Number(draftStore.matchNumber);
    const cLvl = draftStore.compLevel;
    const target = scheduledTeam;
    const [color, position] = st.split(' ');
    if (color === 'Red' || color === 'Blue') {
      draftStore.alliance = color === 'Red' ? 'red' : 'blue';
      draftStore.station = Number(position);
    }
    const key = target ? `${st}|${cLvl}|${mNum}|${target}` : '';
    untrack(() => {
      if (key === draftStore.lastAutoFillKey) return;
      // Discard stale schedule values without erasing a manually entered team.
      if (target || draftStore.lastAutoFillKey.endsWith('|' + draftStore.teamNumberInput)) {
        draftStore.teamNumberInput = target;
      }
      draftStore.lastAutoFillKey = key;
      draftStore.persist();
    });
  });

  // Apply the laptop setup once on first use. An empty event has no schedule.
  let initialized = false;
  $effect(() => {
    if (
      !initialized &&
      appStore.snapshot &&
      !standStore.profile.eventKey &&
      !standStore.schedule.length &&
      !standStore.matches.length
    ) {
      initialized = true;
      void pullSetup(true);
    }
  });

  function setFieldValue(key: string, value: string | number | boolean) {
    draftStore.fieldValues = { ...draftStore.fieldValues, [key]: value };
    draftStore.persist();
  }

  function stepCounter(key: string, delta: number, min = 0, max = 99) {
    const cur = Number(draftStore.fieldValues[key] ?? 0);
    const next = Math.max(min, Math.min(max, cur + delta));
    if (next === cur) return;
    setFieldValue(key, next);
  }

  function stepMatchNumber(delta: number) {
    const cur = Number(draftStore.matchNumber) || 1;
    const next = Math.max(1, Math.min(200, cur + delta));
    if (next === cur) return;
    draftStore.matchNumber = next;
    draftStore.persist();
  }

  function clearConfirmReset() {
    confirmReset = false;
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  }

  function handleClearForm() {
    if (hasModifiedFields && !confirmReset) {
      confirmReset = true;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        confirmReset = false;
        resetTimer = null;
      }, 3200);
      return;
    }
    clearConfirmReset();
    draftStore.resetMatchFields(standStore.schema);
    toasts.show('Cleared current match fields', 'info');
  }

  function useSegmentedForSelect(options: string[] | undefined): boolean {
    if (!options || options.length === 0 || options.length > 4) return false;
    const maxLen = Math.max(...options.map((o) => o.length));
    const totalLen = options.reduce((sum, o) => sum + o.length, 0);
    return maxLen <= 10 && totalLen <= 28;
  }

  function submitMatch(e: SubmitEvent) {
    e.preventDefault();
    const teamNum = Number(draftStore.teamNumberInput);
    if (!teamNum || teamNum <= 0) {
      toasts.show('Enter a valid team number to scout', 'error');
      teamInputEl?.focus();
      teamInputEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const labelPrefix =
      draftStore.compLevel === 'pm'
        ? 'Practice'
        : draftStore.compLevel === 'sf'
          ? 'Playoff'
          : draftStore.compLevel === 'f'
            ? 'Final'
            : 'Qualification';
    const setNumber = playoff ? scheduled?.s : undefined;
    const matchLabel = `${labelPrefix} ${setNumber ? setNumber + '-' : ''}${draftStore.matchNumber}`;
    if (
      !standStore.addMatchEntry({
        event_key: standStore.profile.eventKey || undefined,
        match_label: matchLabel,
        set_number: setNumber,
        comp_level: draftStore.compLevel,
        match_number: Number(draftStore.matchNumber) || 1,
        team_number: teamNum,
        alliance: draftStore.alliance,
        station: draftStore.station,
        scout_name: standStore.profile.scoutName || undefined,
        schema_id: standStore.schema.id,
        values: { ...draftStore.fieldValues },
      })
    ) {
      return;
    }

    clearConfirmReset();
    toasts.show(`Saved Team ${teamNum} · ${matchLabel} locally`, 'success');
    draftStore.matchNumber = (Number(draftStore.matchNumber) || 1) + 1;
    draftStore.teamNumberInput = '';
    draftStore.lastAutoFillKey = '';
    draftStore.resetMatchFields(standStore.schema);
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
        toasts.show(
          err instanceof Error ? err.message : 'Failed to load setup from scouting laptop',
          'error',
        );
      }
    } finally {
      syncingSetup = false;
    }
  }

  function handleSetupScanned(payload: unknown) {
    const setup = payload as SetupBundle;
    if (
      setup?.kind !== 'setup' ||
      setup.v !== 1 ||
      !Array.isArray(setup.schema?.fields) ||
      !setup.schema.fields.length ||
      !Array.isArray(setup.schedule)
    ) {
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

  function summarizeMatchValues(entry: LocalScoutingEntry): {
    items: Array<{ label: string; value: string }>;
    notes: string[];
  } {
    const items: Array<{ label: string; value: string }> = [];
    const notes: string[] = [];
    const seen = new Set<string>();

    for (const f of standStore.schema.fields) {
      if (!Object.prototype.hasOwnProperty.call(entry.values, f.key)) continue;
      seen.add(f.key);
      const raw = entry.values[f.key];
      if (f.type === 'text') {
        const txt = String(raw ?? '').trim();
        if (txt) notes.push(`${f.label}: ${txt}`);
      } else if (f.type === 'toggle') {
        if (raw) items.push({ label: f.label, value: 'Yes' });
      } else if (f.type === 'counter') {
        const n = Number(raw ?? 0);
        if (n !== 0) items.push({ label: f.label, value: String(n) });
      } else if (f.type === 'rating') {
        items.push({ label: f.label, value: `${raw}/5` });
      } else if (raw !== '' && raw !== null && raw !== undefined) {
        items.push({ label: f.label, value: String(raw) });
      }
    }

    // Include any extra keys from an older/custom schema cleanly.
    for (const [key, raw] of Object.entries(entry.values)) {
      if (seen.has(key)) continue;
      if (typeof raw === 'string' && raw.trim()) {
        items.push({ label: key, value: raw.trim() });
      } else if (typeof raw === 'boolean' && raw) {
        items.push({ label: key, value: 'Yes' });
      } else if (typeof raw === 'number' && raw !== 0) {
        items.push({ label: key, value: String(raw) });
      }
    }

    return { items, notes };
  }
</script>

<div class="space-y-3 sm:space-y-5">
  <CompactHero
    title="Stand scout"
    description={heroDescription}
    mobileMeta={mobileHeroMeta}
  >
    {#snippet badge()}
      {#if standStore.profile.station}
        <StatusPill
          tone={standStore.profile.station.toLowerCase().startsWith('red') ? 'error' : 'info'}
          size="sm"
        >
          {standStore.profile.station}
        </StatusPill>
      {/if}
    {/snippet}
  </CompactHero>

  <SegmentedToggle
    responsive
    options={tabOptions}
    bind:value={draftStore.scoutTab}
    onchange={() => {
      confirmDeleteId = null;
      draftStore.persist();
    }}
    ariaLabel="Stand scout tabs"
  />

  {#if draftStore.scoutTab === 'match'}
    <form
      id="scout-match-form"
      class="space-y-3 sm:space-y-5"
      onsubmit={submitMatch}
    >
      <Card padding={phone.current ? 'sm' : 'md'} class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <h2 class={phone.current ? 'type-title' : 'type-title-lg'}>Match &amp; robot</h2>
            {#if !phone.current}
              <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                {standStore.schedule.length > 0
                  ? 'Team auto-fills from your loaded event schedule'
                  : 'Enter match number and team being scouted'}
              </p>
            {/if}
          </div>
          {#if scheduledTeam}
            <StatusText label="Schedule auto-fill" tone="teal" mode="inline" />
          {:else if standStore.schedule.length > 0 && !standStore.profile.station}
            <button
              type="button"
              class="btn btn-text btn-sm"
              onclick={() => {
                draftStore.scoutTab = 'setup';
                draftStore.persist();
              }}
            >
              Set station
            </button>
          {/if}
        </div>

        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          <M3Select
            label="Match type"
            bind:value={draftStore.compLevel}
            options={compLevelOptions}
            onchange={() => draftStore.persist()}
          />

          {#if playoff && sets.length}
            <M3Select label="Playoff set" bind:value={selectedSet} required
              options={[{ value: '', label: 'Choose a set' }, ...sets.map(set => ({ value: String(set), label: `Set ${set}` }))]} />
          {:else if candidates.length > 1 && !scheduled}
            <p class="type-body-sm">Multiple matches found. Enter the team manually.</p>
          {/if}

          <div class="field">
            <label for="inp_match_number" class="field-label">
              Match # <span style="color: var(--color-error)">*</span>
            </label>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="btn btn-secondary stepper-btn"
                disabled={Number(draftStore.matchNumber) <= 1}
                onclick={() => stepMatchNumber(-1)}
                title="Previous match"
                aria-label="Previous match"
              >
                <Minus size={16} />
              </button>
              <input
                id="inp_match_number"
                type="number"
                inputmode="numeric"
                min={1}
                max={200}
                required
                bind:value={draftStore.matchNumber}
                oninput={() => draftStore.persist()}
                class="text-input type-num min-w-0 flex-1 px-2 text-center font-medium"
              />
              <button
                type="button"
                class="btn btn-tonal stepper-btn"
                disabled={Number(draftStore.matchNumber) >= 200}
                onclick={() => stepMatchNumber(1)}
                title="Next match"
                aria-label="Next match"
              >
                <Plus size={16} />
              </button>
            </div>
          </div>

          <div class="field">
            <label for="inp_team_number" class="field-label">
              Team # <span style="color: var(--color-error)">*</span>
            </label>
            <input
              bind:this={teamInputEl}
              id="inp_team_number"
              type="number"
              inputmode="numeric"
              min={1}
              max={25599}
              required
              placeholder="2064"
              bind:value={draftStore.teamNumberInput}
              oninput={() => draftStore.persist()}
              class="text-input type-num font-medium"
            />
          </div>

          <div class="field">
            <span class="field-label">Alliance</span>
            <div class="alliance-toggle" role="group" aria-label="Alliance">
              <button
                type="button"
                class={`alliance-btn ${draftStore.alliance === 'red' ? 'is-red' : ''}`}
                aria-pressed={draftStore.alliance === 'red'}
                onclick={() => {
                  draftStore.alliance = 'red';
                  draftStore.persist();
                }}
              >
                Red
              </button>
              <button
                type="button"
                class={`alliance-btn ${draftStore.alliance === 'blue' ? 'is-blue' : ''}`}
                aria-pressed={draftStore.alliance === 'blue'}
                onclick={() => {
                  draftStore.alliance = 'blue';
                  draftStore.persist();
                }}
              >
                Blue
              </button>
            </div>
          </div>
        </div>
      </Card>

      {#each sections as [sectionName, fields] (sectionName)}
        <Card padding={phone.current ? 'sm' : 'md'} class="space-y-2.5 sm:space-y-3.5">
          <h2 class={phone.current ? 'type-title' : 'type-title-lg'}>{sectionName}</h2>
          <div class="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
            {#each fields as field (field.key)}
              {#if field.type === 'counter'}
                {@const count = Number(draftStore.fieldValues[field.key] ?? 0)}
                {@const minVal = field.min ?? 0}
                {@const maxVal = field.max ?? 99}
                <Card variant="recessed" padding="sm" class="flex items-center justify-between gap-2.5">
                  <div class="min-w-0 flex-1">
                    <p class="type-title leading-snug">{field.label}</p>
                    {#if field.points}
                      <p class="type-body-sm type-num" style="color: var(--color-on-surface-subtle)">
                        +{field.points} pts each
                      </p>
                    {/if}
                  </div>
                  <div class="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      class="btn btn-secondary counter-btn"
                      disabled={count <= minVal}
                      onclick={() => stepCounter(field.key, -1, minVal, maxVal)}
                      title={`Decrease ${field.label}`}
                      aria-label={`Decrease ${field.label}`}
                    >
                      <Minus size={20} />
                    </button>
                    <span class="type-metric type-num min-w-[2.2ch] text-center font-medium">
                      {count}
                    </span>
                    <button
                      type="button"
                      class="btn btn-tonal counter-btn"
                      disabled={count >= maxVal}
                      onclick={() => stepCounter(field.key, 1, minVal, maxVal)}
                      title={`Increase ${field.label}`}
                      aria-label={`Increase ${field.label}`}
                    >
                      <Plus size={20} />
                    </button>
                  </div>
                </Card>
              {:else if field.type === 'toggle'}
                <Card variant="recessed" padding="sm" class="flex min-h-[54px] items-center">
                  <Switch
                    class="w-full"
                    checked={Boolean(draftStore.fieldValues[field.key])}
                    label={field.label}
                    description={field.points ? `+${field.points} pts` : undefined}
                    onchange={(v) => setFieldValue(field.key, v)}
                  />
                </Card>
              {:else if field.type === 'rating'}
                <Card variant="recessed" padding="sm" class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <p class="type-title leading-snug">{field.label}</p>
                    <span class="type-label type-num" style="color: var(--color-on-surface-variant)">
                      {draftStore.fieldValues[field.key] ?? 3} / 5
                    </span>
                  </div>
                  <SegmentedToggle
                    class="field-segmented"
                    ariaLabel={field.label}
                    value={String(draftStore.fieldValues[field.key] ?? 3)}
                    onchange={(v) => setFieldValue(field.key, Number(v))}
                    options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
                  />
                </Card>
              {:else if field.type === 'select'}
                <Card variant="recessed" padding="sm" class="space-y-2">
                  <p class="type-title leading-snug">{field.label}</p>
                  {#if useSegmentedForSelect(field.options)}
                    <SegmentedToggle
                      class="field-segmented"
                      ariaLabel={field.label}
                      value={String(draftStore.fieldValues[field.key] ?? field.options?.[0] ?? '')}
                      onchange={(v) => setFieldValue(field.key, v)}
                      options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
                    />
                  {:else if (field.options?.length ?? 0) <= 6}
                    <div class="choice-grid" role="group" aria-label={field.label}>
                      {#each field.options ?? [] as opt (opt)}
                        {@const active = String(draftStore.fieldValues[field.key] ?? field.options?.[0] ?? '') === opt}
                        <button
                          type="button"
                          class="choice-pill"
                          aria-pressed={active}
                          onclick={() => setFieldValue(field.key, opt)}
                        >
                          {opt}
                        </button>
                      {/each}
                    </div>
                  {:else}
                    <M3Select
                      value={String(draftStore.fieldValues[field.key] ?? '')}
                      options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
                      onchange={(e) => {
                        const target = e.currentTarget as HTMLSelectElement;
                        setFieldValue(field.key, target.value);
                      }}
                    />
                  {/if}
                </Card>
              {:else}
                <div class="sm:col-span-2">
                  <M3Textarea
                    label={field.label}
                    rows={phone.current ? 2 : 3}
                    value={String(draftStore.fieldValues[field.key] ?? '')}
                    placeholder="Driver habits, cycle speed, intake issues, climb reliability…"
                    oninput={(e) => setFieldValue(field.key, e.currentTarget.value)}
                  />
                </div>
              {/if}
            {/each}
          </div>
        </Card>
      {/each}

      <!-- Desktop primary action row -->
      <div class="hidden flex-wrap items-center justify-end gap-3 md:flex">
        <button type="button" class="btn btn-secondary" onclick={handleClearForm}>
          {confirmReset ? 'Confirm clear' : 'Clear form'}
        </button>
        <button type="submit" class="btn btn-filled">
          <CheckCircle2 size={18} />
          <span>Save match locally &amp; advance</span>
        </button>
      </div>

      {#if phone.current}
        <div class="mobile-action-bar" role="region" aria-label="Match actions">
          <div class="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              class={confirmReset ? 'btn btn-danger btn-sm shrink-0' : 'icon-btn icon-btn-sm shrink-0'}
              onclick={handleClearForm}
              title={confirmReset ? 'Tap again to clear fields' : 'Clear match fields'}
              aria-label={confirmReset ? 'Tap again to clear fields' : 'Clear match fields'}
            >
              <RotateCcw size={16} />
              {#if confirmReset}
                <span>Clear?</span>
              {/if}
            </button>
            {#if !confirmReset}
              <div class="min-w-0 leading-tight">
                <p class="type-label type-num truncate">
                  {matchShortTag}{draftStore.teamNumberInput ? ` · #${draftStore.teamNumberInput}` : ''}
                </p>
                <p class="type-label-sm truncate" style="color: var(--color-on-surface-variant)">
                  {draftStore.teamNumberInput
                    ? `${draftStore.alliance === 'red' ? 'Red' : 'Blue'} alliance`
                    : 'Enter team #'}
                </p>
              </div>
            {/if}
          </div>
          <button type="submit" class="btn btn-filled shrink-0">
            <CheckCircle2 size={18} />
            <span>Save &amp; next</span>
          </button>
        </div>
      {/if}
    </form>

  {:else if draftStore.scoutTab === 'send'}
    <div class="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12">
      <TransferCard kind="matches" class="lg:col-span-7" />

      <div class="lg:col-span-5 space-y-3 sm:space-y-4">
        <SectionHeader
          title="Matches on this device"
          subtitle={`${standStore.unsentMatches.length} unsent · ${standStore.matches.length} total`}
          actionLabel={standStore.matches.some((m) => m.sent) ? 'Clear sent' : undefined}
          onaction={() => {
            if (!standStore.clearSentMatches()) return;
            confirmDeleteId = null;
            toasts.show('Cleared sent matches from this device', 'info');
          }}
        />

        {#if standStore.matches.length === 0}
          <EmptyState
            title="Device queue empty"
            description="Saved matches stay on this device until you clear them."
            icon={Send}
          />
        {:else}
          <SegmentedList ariaLabel="Stored matches">
            {#each standStore.matches as m (m.id)}
              {@const summary = summarizeMatchValues(m)}
              {@const broke = m.values?.broke === true}
              <SegmentedRow
                expandable
                showChevron
                meta={`${m.match_label} · ${m.alliance === 'red' ? 'Red' : m.alliance === 'blue' ? 'Blue' : 'Robot'} · ${m.sent ? 'Received on laptop' : 'Unsent on device'}`}
                title={`Team ${m.team_number}`}
              >
                {#snippet trailing()}
                  <StatusText
                    label={!m.sent && broke
                      ? 'Unsent · Broke'
                      : !m.sent
                        ? 'Unsent'
                        : broke
                          ? 'Robot broke'
                          : 'Received on laptop'}
                    tone={broke ? 'error' : !m.sent ? 'warning' : 'success'}
                    fallback={formatDateTime(m.created_at)}
                  />
                {/snippet}
                {#snippet detail()}
                  <div class="space-y-3">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <StatusPill tone={m.sent ? 'success' : 'warning'} size="sm">
                        {m.sent ? 'Received on laptop' : 'Unsent on device'}
                      </StatusPill>
                      {#if broke}
                        <StatusPill tone="error" size="sm">Robot broke</StatusPill>
                      {/if}
                    </div>

                    <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
                      {m.match_label} · {m.alliance === 'red' ? 'Red alliance' : m.alliance === 'blue' ? 'Blue alliance' : 'No alliance'} · {formatDateTime(m.created_at)}
                    </p>

                    {#if summary.items.length > 0}
                      <div class="grid gap-1.5 sm:grid-cols-2">
                        {#each summary.items as item (item.label)}
                          <div
                            class="flex items-center justify-between gap-2 rounded-[10px] px-3 py-1.5"
                            style="background: var(--color-surface)"
                          >
                            <span class="type-body-sm" style="color: var(--color-on-surface-variant)">
                              {item.label}
                            </span>
                            <span class="type-label type-num">{item.value}</span>
                          </div>
                        {/each}
                      </div>
                    {:else}
                      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                        No non-zero scoring values recorded.
                      </p>
                    {/if}

                    {#each summary.notes as note (note)}
                      <p
                        class="type-body-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
                        style="color: var(--color-on-surface)"
                      >
                        {note}
                      </p>
                    {/each}

                    <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span class="type-body-sm type-mono" style="color: var(--color-on-surface-subtle)">
                        {m.scout_name ? `${m.scout_name} · ` : ''}{m.id}
                      </span>

                      {#if confirmDeleteId === m.id}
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
                              standStore.deleteMatchEntry(m.id);
                              confirmDeleteId = null;
                              toasts.show(`Deleted Team ${m.team_number} · ${m.match_label}`, 'info');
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
                          onclick={() => (confirmDeleteId = m.id)}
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
        {/if}
      </div>
    </div>

  {:else}
    <div class="grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
      <Card padding={phone.current ? 'sm' : 'md'} class="space-y-4">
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
          oninput={(e) =>
            standStore.updateProfile({ eventKey: e.currentTarget.value.trim().toLowerCase() })}
        />
      </Card>

      <Card padding={phone.current ? 'sm' : 'md'} class="space-y-4">
        <SectionHeader
          title="Event schedule &amp; schema"
          subtitle="Load the active schedule and form from the scouting laptop so team numbers auto-fill offline"
        />
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <StatusText label={`Schema: ${standStore.schema.name}`} tone="neutral" />
          <StatusText
            label={standStore.schedule.length > 0
              ? `${standStore.schedule.length} matches cached`
              : 'No schedule cached'}
            tone={standStore.schedule.length > 0 ? 'success' : 'warning'}
            mode="inline"
          />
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
            class={appStore.snapshot ? 'btn btn-tonal' : 'btn btn-filled'}
            onclick={() => (setupScanOpen = true)}
          >
            <QrCode size={16} />
            <span>Scan setup QR</span>
          </button>
        </div>

        <div class="space-y-1.5 pt-1">
          <span class="type-label block" style="color: var(--color-on-surface-variant)">
            Restore phone data from Kapok
          </span>
          <label class="btn btn-secondary cursor-pointer">
            <Upload size={16} />
            <span>Choose backup JSON</span>
            <input
              class="sr-only"
              type="file"
              accept=".json,application/json"
              onchange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) standStore.restore(await file.text());
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>

        {#if !appStore.snapshot}
          <Banner tone="info" title="Offline stand use">
            Open the HTTPS app online once, add it to your home screen, and test reopening both Stand scout and Repairs in airplane mode.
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
  hideDescriptionOnMobile
  onclose={() => (setupScanOpen = false)}
>
  <QrScannerPanel defaultMode="camera" allowBarcode={false} oncomplete={handleSetupScanned} />
</M3Modal>
