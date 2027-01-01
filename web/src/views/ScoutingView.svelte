<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    ActionMenu,
    Banner,
    Card,
    DataGrid,
    EmptyState,
    FilterBar,
    FilterDrawer,
    M3Drawer,
    M3Input,
    M3Modal,
    M3Select,
    MetricTile,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    StatusText,
    toasts,
    type ActionMenuItem,
    type DataGridColumn,
    type FilterOption,
    type SegmentedOption,
    type SelectOption,
  } from '@frc2064/ui';
  import { phone } from '@frc2064/ui/viewport';
  import {
    AlertTriangle,
    BarChart3,
    CalendarSync,
    ChevronLeft,
    ChevronRight,
    ClipboardList,
    Download,
    Pause,
    Play,
    Plus,
    QrCode,
    RefreshCw,
    Save,
    ScanBarcode,
    SlidersHorizontal,
    Trash2,
  } from 'lucide-svelte';
  import CompactHero from '../components/CompactHero.svelte';
  import { api } from '../lib/api';
  import { formatDateTime } from '../lib/format';
  import { encodeQrFrames, renderQrDataUrl } from '../lib/qr';
  import { appStore } from '../lib/store.svelte';
  import type { ScoutingEntry, ScoutingField, ScoutingFieldType, ScoutingSchema } from '../lib/types';

  interface Props {
    onopenscanner: () => void;
  }

  let { onopenscanner }: Props = $props();

  let activeTab = $state<'teams' | 'entries' | 'schema'>('teams');
  let searchQuery = $state('');
  let teamFilter = $state<'all' | 'issues' | 'clean'>('all');
  let entryFilter = $state<'all' | 'broke' | 'red' | 'blue'>('all');
  let teamSortBy = $state('avgPoints');
  let teamSortDir = $state<'asc' | 'desc'>('desc');
  let entrySortBy = $state('match_number');
  let entrySortDir = $state<'asc' | 'desc'>('desc');
  let confirmDeleteEntryId = $state<string | null>(null);

  // Team detail drawer
  let teamDrawerOpen = $state(false);
  let selectedTeamNum = $state<number | null>(null);

  // Setup QR modal (beaming schedule + schema to scout phones)
  let setupQrOpen = $state(false);
  let setupQrUrls = $state<string[]>([]);
  let setupQrIdx = $state(0);
  let setupQrPlaying = $state(true);
  let setupQrLoading = $state(false);
  let setupQrTimer: ReturnType<typeof setInterval> | null = null;

  // Schema editor state
  let schemaName = $state('');
  let draftFields = $state<(ScoutingField & { optionsText?: string })[]>([]);
  let schemaHydrated = $state(false);
  let savingSchema = $state(false);

  const schema = $derived(appStore.snapshot?.scouting_schema);
  const entries = $derived(appStore.snapshot?.scouting_entries ?? []);

  $effect(() => {
    if (schema && !schemaHydrated) {
      schemaName = schema.name;
      draftFields = schema.fields.map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }));
      schemaHydrated = true;
    }
  });

  $effect(() => {
    if (setupQrTimer) {
      clearInterval(setupQrTimer);
      setupQrTimer = null;
    }
    if (!setupQrOpen || !setupQrPlaying || setupQrUrls.length < 2) return;
    setupQrTimer = setInterval(() => {
      setupQrIdx = (setupQrIdx + 1) % setupQrUrls.length;
    }, 1200);
    return () => {
      if (setupQrTimer) {
        clearInterval(setupQrTimer);
        setupQrTimer = null;
      }
    };
  });

  interface TeamAggregate {
    teamNumber: number;
    matchCount: number;
    brokeCount: number;
    avgPoints: number;
    avgAuto: number;
    avgTeleop: number;
    avgDefense: number;
    reliabilityPct: number;
    entries: ScoutingEntry[];
  }

  function capitalize(value: string): string {
    return value ? value[0].toUpperCase() + value.slice(1) : '';
  }

  function scoreEntry(
    e: ScoutingEntry,
    sch: ScoutingSchema | undefined,
  ): { total: number; auto: number; teleop: number } {
    let total = 0;
    let auto = 0;
    let teleop = 0;
    for (const f of sch?.fields ?? []) {
      if (!f.points) continue;
      const raw = e.values?.[f.key];
      const val = typeof raw === 'boolean' ? (raw ? 1 : 0) : Number(raw || 0);
      const pts = Number.isFinite(val) ? val * f.points : 0;
      total += pts;
      if (f.section.toLowerCase().includes('auto')) auto += pts;
      if (f.section.toLowerCase().includes('teleop')) teleop += pts;
    }
    return { total, auto, teleop };
  }

  const allTeamAggregates = $derived.by<TeamAggregate[]>(() => {
    const byTeam = new Map<number, ScoutingEntry[]>();
    for (const e of entries) {
      if (!byTeam.has(e.team_number)) byTeam.set(e.team_number, []);
      byTeam.get(e.team_number)!.push(e);
    }

    const list: TeamAggregate[] = [];
    for (const [teamNumber, listEntries] of byTeam.entries()) {
      let sumPts = 0;
      let sumAuto = 0;
      let sumTele = 0;
      let sumDef = 0;
      let defCount = 0;
      let brokeCount = 0;
      for (const e of listEntries) {
        const s = scoreEntry(e, schema);
        sumPts += s.total;
        sumAuto += s.auto;
        sumTele += s.teleop;
        if (e.values?.defense != null) {
          sumDef += Number(e.values.defense);
          defCount++;
        }
        if (e.values?.broke === true) brokeCount++;
      }
      const n = listEntries.length;
      list.push({
        teamNumber,
        matchCount: n,
        brokeCount,
        avgPoints: n ? sumPts / n : 0,
        avgAuto: n ? sumAuto / n : 0,
        avgTeleop: n ? sumTele / n : 0,
        avgDefense: defCount ? sumDef / defCount : 0,
        reliabilityPct: n ? Math.round(((n - brokeCount) / n) * 100) : 100,
        entries: listEntries,
      });
    }
    return list;
  });

  const teamAggregates = $derived.by<TeamAggregate[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allTeamAggregates.filter((t) => {
      if (q && !String(t.teamNumber).includes(q)) return false;
      if (teamFilter === 'issues') return t.brokeCount > 0;
      if (teamFilter === 'clean') return t.brokeCount === 0;
      return true;
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (teamSortBy === 'teamNumber') cmp = a.teamNumber - b.teamNumber;
      else if (teamSortBy === 'matchCount') cmp = a.matchCount - b.matchCount;
      else if (teamSortBy === 'avgAuto') cmp = a.avgAuto - b.avgAuto;
      else if (teamSortBy === 'reliabilityPct') cmp = a.reliabilityPct - b.reliabilityPct;
      else cmp = a.avgPoints - b.avgPoints;
      return teamSortDir === 'asc' ? cmp : -cmp;
    });
  });

  const topTeam = $derived.by<TeamAggregate | null>(() => {
    if (!allTeamAggregates.length) return null;
    return [...allTeamAggregates].sort((a, b) => b.avgPoints - a.avgPoints)[0] ?? null;
  });

  const filteredEntries = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (entryFilter === 'broke' && e.values?.broke !== true) return false;
      if (entryFilter === 'red' && e.alliance !== 'red') return false;
      if (entryFilter === 'blue' && e.alliance !== 'blue') return false;
      if (!q) return true;
      const notes = String(e.values?.notes ?? '');
      return `${e.team_number} ${e.match_label} ${e.scout_name ?? ''} ${notes}`.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (entrySortBy === 'team_number') cmp = a.team_number - b.team_number;
      else cmp = a.match_number - b.match_number;
      return entrySortDir === 'asc' ? cmp : -cmp;
    });
  });

  const selectedTeamAgg = $derived(
    selectedTeamNum != null ? allTeamAggregates.find((t) => t.teamNumber === selectedTeamNum) ?? null : null,
  );

  const brokeEntryCount = $derived(entries.filter((e) => e.values?.broke === true).length);
  const teamsWithBreakdowns = $derived(allTeamAggregates.filter((t) => t.brokeCount > 0).length);

  const tabOptions = $derived<SegmentedOption[]>([
    { value: 'teams', label: 'Teams', icon: BarChart3, badge: allTeamAggregates.length },
    { value: 'entries', label: 'Matches', icon: ClipboardList, badge: entries.length },
    { value: 'schema', label: 'Schema', icon: SlidersHorizontal },
  ]);

  const teamFilterOptions = $derived<FilterOption[]>([
    { value: 'all', label: 'All teams', count: allTeamAggregates.length },
    ...(teamsWithBreakdowns > 0
      ? [{ value: 'issues', label: 'Breakdowns', count: teamsWithBreakdowns, icon: AlertTriangle, tone: 'warning' as const }]
      : []),
    { value: 'clean', label: '100% reliable', count: allTeamAggregates.length - teamsWithBreakdowns },
  ]);

  const entryFilterOptions = $derived<FilterOption[]>([
    { value: 'all', label: 'All', count: entries.length },
    ...(brokeEntryCount > 0
      ? [{ value: 'broke', label: 'Breakdowns', count: brokeEntryCount, icon: AlertTriangle, tone: 'warning' as const }]
      : []),
    { value: 'red', label: 'Red', count: entries.filter((e) => e.alliance === 'red').length },
    { value: 'blue', label: 'Blue', count: entries.filter((e) => e.alliance === 'blue').length },
  ]);

  const teamFilterSelectOptions = $derived<SelectOption[]>(
    teamFilterOptions.map((o) => ({
      value: o.value,
      label: o.count !== undefined ? `${o.label} (${o.count})` : o.label,
    })),
  );

  const entryFilterSelectOptions = $derived<SelectOption[]>(
    entryFilterOptions.map((o) => ({
      value: o.value,
      label: o.count !== undefined ? `${o.label} (${o.count})` : o.label,
    })),
  );

  const teamColumns: DataGridColumn[] = [
    { key: 'teamNumber', label: 'Team', sortable: true },
    { key: 'matchCount', label: 'Matches', align: 'right', sortable: true },
    { key: 'avgPoints', label: 'Est. pts', align: 'right', sortable: true },
    { key: 'avgAuto', label: 'Auto pts', align: 'right', sortable: true, hideBelowMd: true },
    { key: 'avgDefense', label: 'Defense', align: 'right', hideBelowMd: true },
    { key: 'reliabilityPct', label: 'Reliability', align: 'right', sortable: true },
  ];

  const entryColumns: DataGridColumn[] = [
    { key: 'match_number', label: 'Match & team', sortable: true },
    { key: 'scout', label: 'Scout', hideBelowMd: true },
    { key: 'score', label: 'Est. pts', align: 'right' },
    { key: 'status', label: 'Status' },
    { key: 'notes', label: 'Notes', hideBelowMd: true },
  ];

  const fieldTypeOptions: SelectOption[] = [
    { value: 'counter', label: 'Counter (+/-)' },
    { value: 'toggle', label: 'Toggle (Yes/No)' },
    { value: 'rating', label: 'Rating (1–5)' },
    { value: 'select', label: 'Select options' },
    { value: 'text', label: 'Text notes' },
  ];

  const mobileHeaderMenu = $derived<ActionMenuItem[]>([
    { label: 'Setup QR', icon: QrCode, onclick: () => void openSetupQrModal() },
    {
      label: 'Load Kapok schedule',
      icon: CalendarSync,
      disabled: appStore.busy,
      onclick: () => void appStore.exchange('schedule'),
    },
    {
      label: 'Refresh records',
      icon: RefreshCw,
      onclick: () => {
        void appStore.refresh().catch(() => toasts.show('Could not refresh records', 'error'));
      },
    },
    { label: 'Export CSV', icon: Download, href: api.scoutingCsvUrl() },
    { label: 'Export JSON', icon: Download, href: api.scoutingJsonUrl() },
  ]);

  const heroDescription = $derived(
    `${appStore.snapshot?.event_name || appStore.snapshot?.event_key || 'Team ' + appStore.snapshot?.team_number} · ${entries.length} ${entries.length === 1 ? 'match' : 'matches'}`,
  );

  const mobileHeroMeta = $derived(
    `${entries.length} ${entries.length === 1 ? 'match' : 'matches'} · ${appStore.snapshot?.schedule.length ?? 0} scheduled`,
  );

  function resetTeamFilters() {
    teamFilter = 'all';
    searchQuery = '';
  }

  function resetEntryFilters() {
    entryFilter = 'all';
    searchQuery = '';
  }

  let setupQrGeneration = 0;
  async function openSetupQrModal() {
    const generation = ++setupQrGeneration;
    setupQrOpen = true;
    setupQrLoading = true;
    setupQrUrls = [];
    setupQrIdx = 0;
    setupQrPlaying = true;
    try {
      const setup = await api.getSetupBundle();
      const frames = encodeQrFrames(setup);
      const urls = await Promise.all(frames.map((f) => renderQrDataUrl(f)));
      if (generation === setupQrGeneration) setupQrUrls = urls;
    } catch (err) {
      if (generation !== setupQrGeneration) return;
      toasts.show(err instanceof Error ? err.message : 'Failed to generate Setup QR', 'error');
      setupQrOpen = false;
    } finally {
      if (generation === setupQrGeneration) setupQrLoading = false;
    }
  }

  function closeSetupQrModal() {
    setupQrGeneration++;
    setupQrOpen = false;
  }

  onDestroy(() => {
    setupQrGeneration++;
    if (setupQrTimer) clearInterval(setupQrTimer);
  });

  function addSchemaField() {
    draftFields = [
      ...draftFields,
      {
        key: `field_${draftFields.length + 1}`,
        label: 'New metric',
        section: 'Teleop',
        type: 'counter' as ScoutingFieldType,
        points: 0,
        min: 0,
        max: 50,
      },
    ];
  }

  function removeSchemaField(idx: number) {
    draftFields = draftFields.filter((_, i) => i !== idx);
  }

  async function saveSchema(e: SubmitEvent) {
    e.preventDefault();
    savingSchema = true;
    try {
      const ok = await appStore.saveScoutingSchema({
        id: schema?.id || 'frc-custom-v1',
        name: schemaName.trim() || 'FRC Match Scouting',
        version: (schema?.version ?? 0) + 1,
        fields: draftFields.map(({ optionsText, ...field }) => {
          if (optionsText !== undefined) field.options = optionsText.split(',').map(s => s.trim()).filter(Boolean);
          return field;
        }),
      });
      if (ok) schemaHydrated = false;
    } finally {
      savingSchema = false;
    }
  }
</script>

<div class="space-y-4 sm:space-y-6">
  <CompactHero
    title="Match scouting"
    mobileTitle="Analysis"
    description={heroDescription}
    mobileMeta={mobileHeroMeta}
  >
    {#snippet actions()}
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-secondary" onclick={openSetupQrModal}>
          <QrCode size={16} />
          <span>Setup QR</span>
        </button>

        <button type="button" class="btn btn-filled" onclick={onopenscanner}>
          <ScanBarcode size={18} />
          <span>Scan QR</span>
        </button>
      </div>
    {/snippet}
    {#snippet mobileActions()}
      <button
        type="button"
        class="btn btn-tonal btn-sm"
        onclick={onopenscanner}
        title="Scan match scouting QR"
        aria-label="Scan match scouting QR"
      >
        <ScanBarcode size={16} />
        <span>Scan</span>
      </button>
      <ActionMenu label="More scouting actions" items={mobileHeaderMenu} size="sm" />
    {/snippet}
  </CompactHero>

  {#if !phone.current}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn btn-tonal"
          disabled={appStore.busy}
          onclick={() => appStore.exchange('schedule')}
        >
          <CalendarSync size={16} />
          <span>Load Kapok schedule</span>
        </button>
        <span class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
          {appStore.snapshot?.schedule.length ?? 0} matches cached
        </span>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          class="btn btn-text"
          type="button"
          onclick={() =>
            appStore.refresh().catch(() => toasts.show('Could not refresh records', 'error'))}
        >
          Refresh
        </button>
        <a class="btn btn-secondary" href={api.scoutingCsvUrl()}>
          <Download size={16} />
          <span>CSV</span>
        </a>
        <a class="btn btn-secondary" href={api.scoutingJsonUrl()}>
          <Download size={16} />
          <span>JSON</span>
        </a>
      </div>
    </div>
  {/if}

  <div class="grid gap-3 sm:grid-cols-3">
    <MetricTile
      label="Scouted records"
      value={entries.length}
      unit="matches"
      note={`Across ${allTeamAggregates.length} unique teams`}
      status={brokeEntryCount > 0 ? `${brokeEntryCount} breakdown${brokeEntryCount === 1 ? '' : 's'}` : undefined}
      statusTone="warning"
    />
    <MetricTile
      label="Top est. scorer"
      value={topTeam ? `Team ${topTeam.teamNumber}` : '—'}
      note={topTeam
        ? `${topTeam.avgPoints.toFixed(1)} avg pts · ${topTeam.matchCount} ${topTeam.matchCount === 1 ? 'match' : 'matches'}`
        : 'Scan scout QR codes to rank teams'}
      status={topTeam && topTeam.brokeCount > 0 ? `${topTeam.reliabilityPct}% reliable` : undefined}
      statusTone={topTeam && topTeam.reliabilityPct < 70 ? 'error' : 'warning'}
    />
    <MetricTile
      label="Active form schema"
      value={schema?.fields.length ?? 0}
      unit="fields"
      note={`${schema?.name ?? 'Generic'} (v${schema?.version ?? 1}) · Tap for Setup QR`}
      interactive
      onclick={openSetupQrModal}
    />
  </div>

  <SegmentedToggle responsive options={tabOptions} bind:value={activeTab} ariaLabel="Scouting views" />

  <!-- TEAM SUMMARY -->
  {#if activeTab === 'teams'}
    <FilterBar
      options={phone.current ? [] : teamFilterOptions}
      bind:value={teamFilter}
      bind:search={searchQuery}
      showSearch
      searchPlaceholder="Filter by team number…"
      optionsLabel="Filter teams by reliability"
    >
      {#snippet trailing()}
        {#if phone.current}
          <FilterDrawer
            columns={teamColumns}
            defaultSort="avgPoints"
            bind:sortBy={teamSortBy}
            bind:sortDir={teamSortDir}
            activeCount={teamFilter === 'all' ? 0 : 1}
            count={teamAggregates.length}
            resultLabel="team"
            resultLabelPlural="teams"
            onclear={resetTeamFilters}
          >
            <M3Select
              label="Reliability"
              options={teamFilterSelectOptions}
              bind:value={teamFilter}
            />
          </FilterDrawer>
        {/if}
      {/snippet}
    </FilterBar>

    <DataGrid
      columns={teamColumns}
      rows={teamAggregates}
      rowKey={(t) => String(t.teamNumber)}
      gridTemplate="minmax(0, 1.3fr) 92px 104px 96px 96px 168px"
      bind:sortBy={teamSortBy}
      bind:sortDir={teamSortDir}
      hideMobileSort={phone.current}
      interactive
      onrowclick={(t) => {
        selectedTeamNum = t.teamNumber;
        teamDrawerOpen = true;
      }}
      ariaLabel="Team scouting summary"
    >
      {#snippet row(t)}
        <div class="flex items-center justify-between gap-2 md:justify-start">
          <div class="flex items-center gap-2">
            <span class="type-title type-num">Team {t.teamNumber}</span>
            {#if t.teamNumber === (appStore.snapshot?.team_number ?? 2064)}
              <StatusPill tone="primary" size="sm">Us</StatusPill>
            {/if}
          </div>
          <span class="type-title type-num md:hidden" style="color: var(--color-primary)">
            {t.avgPoints.toFixed(1)} pts
          </span>
        </div>

        <span class="type-body-sm type-num md:type-title md:text-right" style="color: var(--color-on-surface-variant)">
          <span class="md:hidden">{t.matchCount} {t.matchCount === 1 ? 'match' : 'matches'} · Auto {t.avgAuto.toFixed(1)}</span>
          <span class="hidden md:inline" style="color: var(--color-on-surface)">{t.matchCount}</span>
        </span>

        <span class="hidden md:block type-title type-num md:text-right" style="color: var(--color-primary)">
          {t.avgPoints.toFixed(1)}
        </span>

        <span class="hidden md:block type-body type-num md:text-right">{t.avgAuto.toFixed(1)}</span>

        <span class="hidden md:block type-body type-num md:text-right">
          {t.avgDefense ? `${t.avgDefense.toFixed(1)} / 5` : '—'}
        </span>

        <div class="flex md:justify-end">
          <StatusText
            label={t.brokeCount > 0
              ? `${t.reliabilityPct}% (${t.brokeCount} broke)`
              : '100% reliable'}
            tone={t.reliabilityPct < 70 ? 'error' : t.brokeCount > 0 ? 'warning' : 'success'}
            fallback={`${t.reliabilityPct}% reliable`}
          />
        </div>
      {/snippet}

      {#snippet empty()}
        <EmptyState
          title={allTeamAggregates.length > 0 ? 'No matching teams' : 'No scouting data imported yet'}
          description={allTeamAggregates.length > 0
            ? 'Clear your search or reliability filter to see all scouted teams.'
            : 'Have scouts record matches on the stand form, then scan their QR code here using your USB 2D barcode scanner or webcam.'}
          icon={ScanBarcode}
        >
          {#snippet action()}
            {#if allTeamAggregates.length > 0}
              <button type="button" class="btn btn-tonal" onclick={resetTeamFilters}>
                Reset filters
              </button>
            {:else}
              <button type="button" class="btn btn-filled" onclick={onopenscanner}>
                <ScanBarcode size={16} />
                <span>Scan first QR</span>
              </button>
            {/if}
          {/snippet}
        </EmptyState>
      {/snippet}
    </DataGrid>

  <!-- ALL RAW MATCH ENTRIES -->
  {:else if activeTab === 'entries'}
    <FilterBar
      options={phone.current ? [] : entryFilterOptions}
      bind:value={entryFilter}
      bind:search={searchQuery}
      showSearch
      searchPlaceholder="Search team, match, scout, or notes…"
      optionsLabel="Filter match entries"
    >
      {#snippet trailing()}
        {#if phone.current}
          <FilterDrawer
            columns={entryColumns}
            defaultSort="match_number"
            bind:sortBy={entrySortBy}
            bind:sortDir={entrySortDir}
            activeCount={entryFilter === 'all' ? 0 : 1}
            count={filteredEntries.length}
            resultLabel="match"
            resultLabelPlural="matches"
            onclear={resetEntryFilters}
          >
            <M3Select
              label="Filter"
              options={entryFilterSelectOptions}
              bind:value={entryFilter}
            />
          </FilterDrawer>
        {/if}
      {/snippet}
    </FilterBar>

    <DataGrid
      columns={entryColumns}
      rows={filteredEntries}
      rowKey={(e) => e.id}
      gridTemplate="minmax(0, 1.35fr) 128px 88px 156px minmax(0, 1.4fr)"
      bind:sortBy={entrySortBy}
      bind:sortDir={entrySortDir}
      hideMobileSort={phone.current}
      ariaLabel="All match scouting entries"
    >
      {#snippet row(e)}
        {@const pts = scoreEntry(e, schema)}
        {@const broke = e.values?.broke === true}
        <div class="flex items-start justify-between gap-2 min-w-0">
          <div class="min-w-0">
            <p class="type-title type-num truncate">Team {e.team_number}</p>
            <p class="type-body-sm type-num truncate" style="color: var(--color-on-surface-variant)">
              {e.match_label}{e.alliance ? ` · ${capitalize(e.alliance)}` : ''}
            </p>
          </div>
          <span class="type-title type-num shrink-0 md:hidden">{pts.total.toFixed(0)} pts</span>
        </div>

        <div class="hidden md:block min-w-0">
          <p class="type-body-sm truncate">{e.scout_name || '—'}</p>
          <p class="type-label-sm truncate" style="color: var(--color-on-surface-subtle)">
            {e.source || 'qr'}
          </p>
        </div>

        <span class="hidden md:block type-title type-num md:text-right">{pts.total.toFixed(0)}</span>

        <div class="min-w-0">
          <StatusText
            label={broke ? 'Robot broke' : 'Completed'}
            tone={broke ? 'error' : 'success'}
            fallback={formatDateTime(e.created_at)}
          />
        </div>

        <p class="hidden md:block type-body-sm truncate" style="color: var(--color-on-surface-variant)">
          {String(e.values?.notes ?? '—')}
        </p>
      {/snippet}

      {#snippet detail(e)}
        {@const broke = e.values?.broke === true}
        <div class="space-y-3">
          <div class="flex flex-wrap items-center gap-1.5">
            <StatusPill tone={broke ? 'error' : 'success'} size="sm">
              {broke ? 'Robot broke' : 'Completed'}
            </StatusPill>
            <span class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
              {e.match_label}{e.alliance ? ` · ${capitalize(e.alliance)} alliance` : ''} · {e.scout_name || 'Unknown scout'} · {e.source || 'qr'} · {formatDateTime(e.created_at)}
            </span>
          </div>

          <div class="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {#each schema?.fields ?? [] as f (f.key)}
              {#if e.values?.[f.key] !== undefined && e.values?.[f.key] !== '' && f.type !== 'text'}
                <div
                  class="flex items-center justify-between gap-2 rounded-[10px] px-3 py-1.5"
                  style="background: var(--color-surface)"
                >
                  <span class="type-body-sm" style="color: var(--color-on-surface-variant)">{f.label}</span>
                  <span class="type-label type-num">
                    {typeof e.values[f.key] === 'boolean'
                      ? e.values[f.key]
                        ? 'Yes'
                        : 'No'
                      : String(e.values[f.key])}
                  </span>
                </div>
              {/if}
            {/each}
          </div>

          {#if String(e.values?.notes ?? '').trim()}
            <p
              class="type-body-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
              style="color: var(--color-on-surface)"
            >
              {String(e.values?.notes)}
            </p>
          {/if}

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span class="type-body-sm type-mono" style="color: var(--color-on-surface-subtle)">
              {e.id}
            </span>
            {#if confirmDeleteEntryId === e.id}
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="btn btn-text btn-sm"
                  onclick={() => (confirmDeleteEntryId = null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="btn btn-danger btn-sm"
                  onclick={() => {
                    confirmDeleteEntryId = null;
                    void appStore.deleteScoutingEntry(e.id);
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
                onclick={() => (confirmDeleteEntryId = e.id)}
              >
                <Trash2 size={14} />
                <span>Delete entry</span>
              </button>
            {/if}
          </div>
        </div>
      {/snippet}

      {#snippet empty()}
        <EmptyState
          title={entries.length > 0 ? 'No matching entries' : 'No scouting entries'}
          description={entries.length > 0
            ? 'Clear your search or filter to see all scouted matches.'
            : 'Scanned match scouting records appear here and can be exported to CSV or JSON.'}
          icon={ClipboardList}
        >
          {#snippet action()}
            {#if entries.length > 0}
              <button type="button" class="btn btn-tonal" onclick={resetEntryFilters}>
                Reset filters
              </button>
            {/if}
          {/snippet}
        </EmptyState>
      {/snippet}
    </DataGrid>

  <!-- GENERIC FORM SCHEMA EDITOR -->
  {:else}
    <form class="space-y-4" onsubmit={saveSchema}>
      <Card padding={phone.current ? 'sm' : 'md'} class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="type-headline">Generic scouting form schema</h2>
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              Customize fields for any FRC season, then click Setup QR to push the new form to every scout phone.
            </p>
          </div>
          <button type="submit" class="btn btn-filled" disabled={savingSchema}>
            <Save size={16} />
            <span>{savingSchema ? 'Saving…' : 'Save schema'}</span>
          </button>
        </div>

        <M3Input label="Schema name" bind:value={schemaName} required />

        <div class="space-y-2.5">
          {#each draftFields as field, idx (idx)}
            <Card variant="recessed" padding="sm">
              <div class="grid gap-2.5 sm:grid-cols-12 items-end">
                <div class="sm:col-span-2">
                  <M3Input compact label="Section" bind:value={field.section} placeholder="Auto" />
                </div>
                <div class="sm:col-span-3">
                  <M3Input compact label="Field key" bind:value={field.key} placeholder="auto_scored" />
                </div>
                <div class="sm:col-span-3">
                  <M3Input compact label="Label" bind:value={field.label} placeholder="Auto scored" />
                </div>
                <div class="sm:col-span-2">
                  <M3Select compact label="Type" bind:value={field.type} options={fieldTypeOptions} />
                </div>
                <div class="sm:col-span-1">
                  <M3Input compact label="Pts" type="number" step="0.5" value={field.points ?? ''} oninput={(e) => field.points = e.currentTarget.value === '' ? undefined : e.currentTarget.valueAsNumber} />
                </div>
                <div class="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    class="btn btn-secondary"
                    onclick={() => removeSchemaField(idx)}
                    title="Remove field"
                    aria-label="Remove field"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {#if field.type === 'select'}
                  <div class="sm:col-span-12">
                    <M3Input
                      compact
                      label="Options (comma-separated)"
                      value={field.optionsText ?? field.options?.join(', ') ?? ''}
                      oninput={(e) => field.optionsText = e.currentTarget.value}
                      placeholder="None, Parked, Shallow, Deep"
                    />
                  </div>
                {/if}
              </div>
            </Card>
          {/each}
        </div>

        <button type="button" class="btn btn-surface w-full" onclick={addSchemaField}>
          <Plus size={16} />
          <span>Add scouting field</span>
        </button>
      </Card>
    </form>
  {/if}
</div>

<!-- Team Detail Drawer -->
<M3Drawer
  bind:open={teamDrawerOpen}
  mobileBottom
  title={selectedTeamAgg ? `Team ${selectedTeamAgg.teamNumber}` : 'Team details'}
  description={selectedTeamAgg
    ? `${selectedTeamAgg.matchCount} scouted matches · ${selectedTeamAgg.avgPoints.toFixed(1)} avg est. pts · ${selectedTeamAgg.reliabilityPct}% reliable`
    : ''}
  onclose={() => (teamDrawerOpen = false)}
>
  {#if selectedTeamAgg}
    <div class="space-y-4">
      <SegmentedList ariaLabel="Scouted matches for team">
        {#each selectedTeamAgg.entries as e (e.id)}
          {@const pts = scoreEntry(e, schema)}
          {@const broke = e.values?.broke === true}
          <SegmentedRow
            title={e.match_label}
            meta={[
              e.alliance ? `${capitalize(e.alliance)} alliance` : '',
              e.scout_name ? `Scout: ${e.scout_name}` : '',
            ]
              .filter(Boolean)
              .join(' · ') || undefined}
            subtitle={String(e.values?.notes ?? '')}
            expandable
          >
            {#snippet trailing()}
              <div class="text-right">
                <p class="type-title type-num">{pts.total.toFixed(0)} pts</p>
                <StatusText
                  label={broke ? 'Robot broke' : 'Completed'}
                  tone={broke ? 'error' : 'success'}
                  fallback={formatDateTime(e.created_at)}
                />
              </div>
            {/snippet}
            {#snippet detail()}
              <div class="space-y-3">
                {#if broke}
                  <StatusPill tone="error" size="sm">Robot broke</StatusPill>
                {/if}
                <div class="grid gap-2 sm:grid-cols-2">
                  {#each schema?.fields ?? [] as f (f.key)}
                    {#if e.values?.[f.key] !== undefined && e.values?.[f.key] !== ''}
                      <div
                        class="flex items-center justify-between gap-2 rounded-[10px] px-3 py-2"
                        style="background: var(--color-surface)"
                      >
                        <span class="type-body-sm" style="color: var(--color-on-surface-variant)">
                          {f.label}
                        </span>
                        <span class="type-label type-num">
                          {typeof e.values[f.key] === 'boolean'
                            ? e.values[f.key]
                              ? 'Yes'
                              : 'No'
                            : String(e.values[f.key])}
                        </span>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    </div>
  {/if}
</M3Drawer>

<!-- Beam Setup QR Modal (Pit PC -> Scout Phones) -->
<M3Modal
  bind:open={setupQrOpen}
  title="Share scouting setup"
  description="Have scouts open Monstera’s stand form → Setup → Scan setup QR to load the match schedule and scouting form offline."
  hideDescriptionOnMobile
  onclose={closeSetupQrModal}
>
  <div class="flex flex-col items-center gap-4">
    {#if setupQrLoading}
      <p class="type-body" style="color: var(--color-on-surface-variant)">Generating Setup QR…</p>
    {:else if setupQrUrls.length > 0}
      <div class="w-full max-w-[320px] overflow-hidden rounded-[16px]">
        <img
          src={setupQrUrls[setupQrIdx]}
          alt={`Monstera setup QR frame ${setupQrIdx + 1} of ${setupQrUrls.length}`}
          class="block h-auto w-full max-w-[320px]"
        />
      </div>
      {#if setupQrUrls.length > 1}
        <div class="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => {
              setupQrPlaying = false;
              setupQrIdx = (setupQrIdx - 1 + setupQrUrls.length) % setupQrUrls.length;
            }}
            title="Previous setup QR"
            aria-label="Previous setup QR"
          >
            <ChevronLeft size={16} />
          </button>
          <StatusPill tone="info" size="md">
            <span class="type-num">Frame {setupQrIdx + 1} / {setupQrUrls.length}</span>
          </StatusPill>
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => {
              setupQrPlaying = false;
              setupQrIdx = (setupQrIdx + 1) % setupQrUrls.length;
            }}
            title="Next setup QR"
            aria-label="Next setup QR"
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            class="btn btn-tonal"
            onclick={() => (setupQrPlaying = !setupQrPlaying)}
          >
            {#if setupQrPlaying}
              <Pause size={15} />
              <span>Pause</span>
            {:else}
              <Play size={15} />
              <span>Auto-cycle</span>
            {/if}
          </button>
        </div>
      {/if}
      <Banner tone="info" title="Works 100% offline">
        Includes active event schedule + the current scouting form ({schema?.fields.length ?? 0} fields).
      </Banner>
    {/if}
  </div>
</M3Modal>
