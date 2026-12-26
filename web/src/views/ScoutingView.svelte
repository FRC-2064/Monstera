<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    Banner,
    Card,
    DataGrid,
    EmptyState,
    FilterBar,
    M3Drawer,
    M3Input,
    M3Modal,
    M3Select,
    MetricTile,
    LandscapeBand,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    toasts,
    type DataGridColumn,
    type SegmentedOption,
    type SelectOption,
  } from '@frc2064/ui';
  import {
    BarChart3,
    ChevronLeft,
    ChevronRight,
    ClipboardList,
    Download,
    Plus,
    QrCode,
    Save,
    ScanBarcode,
    SlidersHorizontal,
    Trash2,
  } from 'lucide-svelte';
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
  let teamSortBy = $state('avgPoints');
  let teamSortDir = $state<'asc' | 'desc'>('desc');
  let entrySortBy = $state('match_number');
  let entrySortDir = $state<'asc' | 'desc'>('desc');

  // Team detail drawer
  let teamDrawerOpen = $state(false);
  let selectedTeamNum = $state<number | null>(null);

  // Setup QR modal (beaming schedule + schema to scout phones)
  let setupQrOpen = $state(false);
  let setupQrUrls = $state<string[]>([]);
  let setupQrIdx = $state(0);
  let setupQrLoading = $state(false);
  let setupQrGeneration = 0;
  let setupQrTimer: ReturnType<typeof setInterval> | null = null;

  // Schema editor state
  let schemaName = $state('');
  type DraftField = ScoutingField & { optionsText?: string };
  let draftFields = $state<DraftField[]>([]);
  let schemaHydrated = $state(false);
  let savingSchema = $state(false);

  const schema = $derived(appStore.snapshot?.scouting_schema);
  const entries = $derived(appStore.snapshot?.scouting_entries ?? []);

  $effect(() => {
    if (schema && !schemaHydrated) {
      schemaName = schema.name;
      draftFields = schema.fields.map((f) => ({ ...f, points: f.points ?? 0 }));
      schemaHydrated = true;
    }
  });

  interface TeamAggregate {
    teamNumber: number;
    matchCount: number;
    avgPoints: number;
    avgAuto: number;
    avgTeleop: number;
    avgDefense: number;
    reliabilityPct: number;
    entries: ScoutingEntry[];
  }

  function scoreEntry(e: ScoutingEntry, sch: ScoutingSchema | undefined): { total: number; auto: number; teleop: number } {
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

  const teamAggregates = $derived.by<TeamAggregate[]>(() => {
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

  // Dashboard metrics cover all scouted teams, even during a table search.
  const topScorer = $derived.by(() => {
    let best: TeamAggregate | undefined;
    for (const team of teamAggregates) {
      if (!best || team.avgPoints > best.avgPoints) best = team;
    }
    return best;
  });

  const teamRows = $derived.by(() => {
    const q = searchQuery.trim();
    const filtered = teamAggregates.filter((t) => String(t.teamNumber).includes(q));

    return filtered.sort((a, b) => {
      let cmp = 0;
      if (teamSortBy === 'teamNumber') cmp = a.teamNumber - b.teamNumber;
      else if (teamSortBy === 'matchCount') cmp = a.matchCount - b.matchCount;
      else if (teamSortBy === 'avgAuto') cmp = a.avgAuto - b.avgAuto;
      else if (teamSortBy === 'reliabilityPct') cmp = a.reliabilityPct - b.reliabilityPct;
      else cmp = a.avgPoints - b.avgPoints;
      return teamSortDir === 'asc' ? cmp : -cmp;
    });
  });

  const filteredEntries = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((e) => {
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
    selectedTeamNum != null ? teamAggregates.find((t) => t.teamNumber === selectedTeamNum) ?? null : null,
  );

  const tabOptions = $derived<SegmentedOption[]>([
    { value: 'teams', label: 'Team summary', icon: BarChart3, badge: teamRows.length },
    { value: 'entries', label: 'All matches', icon: ClipboardList, badge: entries.length },
    { value: 'schema', label: 'Form schema', icon: SlidersHorizontal },
  ]);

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
    { key: 'notes', label: 'Notes', hideBelowMd: true },
    { key: 'actions', label: 'Actions', align: 'right' },
  ];

  const fieldTypeOptions: SelectOption[] = [
    { value: 'counter', label: 'Counter (+/-)' },
    { value: 'toggle', label: 'Toggle (Yes/No)' },
    { value: 'rating', label: 'Rating (1–5)' },
    { value: 'select', label: 'Select options' },
    { value: 'text', label: 'Text notes' },
  ];

  async function openSetupQrModal() {
    const generation = ++setupQrGeneration;
    setupQrOpen = true;
    setupQrLoading = true;
    setupQrUrls = [];
    setupQrIdx = 0;
    if (setupQrTimer) clearInterval(setupQrTimer);
    try {
      const setup = await api.getSetupBundle();
      if (generation !== setupQrGeneration) return;
      const frames = encodeQrFrames(setup);
      const urls = await Promise.all(frames.map((f) => renderQrDataUrl(f)));
      if (generation !== setupQrGeneration) return;
      setupQrUrls = urls;
      if (setupQrUrls.length > 1) {
        setupQrTimer = setInterval(() => {
          setupQrIdx = (setupQrIdx + 1) % setupQrUrls.length;
        }, 1200);
      }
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
    if (setupQrTimer) {
      clearInterval(setupQrTimer);
      setupQrTimer = null;
    }
    setupQrOpen = false;
  }

  onDestroy(closeSetupQrModal);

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
          if (optionsText !== undefined) {
            field.options = optionsText.split(',').map((option) => option.trim()).filter(Boolean);
          }
          return field;
        }),
      });
      if (ok) schemaHydrated = false;
    } finally {
      savingSchema = false;
    }
  }
</script>

<div class="space-y-6">
  <LandscapeBand title="Match scouting" variant="monstera"
    description={`${appStore.snapshot?.event_name || appStore.snapshot?.event_key || 'Team ' + appStore.snapshot?.team_number} · ${entries.length} matches`}>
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
  </LandscapeBand>

  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-tonal" disabled={appStore.busy} onclick={() => appStore.exchange('schedule')}>
        Load Kapok schedule
      </button>
      <span class="type-body-sm type-num text-on-surface-variant">{appStore.snapshot?.schedule.length ?? 0} matches cached</span>
    </div>
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-text" type="button" onclick={() => appStore.refresh().catch(() => toasts.show('Could not refresh records', 'error'))}>Refresh</button>
      <a class="btn btn-secondary" href={api.scoutingCsvUrl()}><Download size={16} /> CSV</a>
      <a class="btn btn-secondary" href={api.scoutingJsonUrl()}><Download size={16} /> JSON</a>
    </div>
  </div>
  {#if appStore.snapshot?.pending_issues.length}
    <Banner tone="warning" title={`${appStore.snapshot.pending_issues.length} pending pit fixes`}>
      Saved on this laptop until Kapok confirms receipt.
      {#snippet action()}
        <button type="button" class="btn btn-filled" disabled={appStore.busy} onclick={() => appStore.exchange('fixes')}>Send fixes</button>
      {/snippet}
    </Banner>
  {/if}

  <div class="grid gap-3 sm:grid-cols-3">
    <MetricTile
      label="Scouted records"
      value={entries.length}
      unit="matches"
      note={`Across ${teamAggregates.length} unique teams`}
      status="Saved locally"
      statusTone="teal"
    />
    <MetricTile
      label="Top est. scorer"
      value={topScorer ? `Team ${topScorer.teamNumber}` : '—'}
      note={topScorer
        ? `${topScorer.avgPoints.toFixed(1)} avg pts · ${topScorer.matchCount} matches`
        : 'Scan scout QR codes to rank teams'}
      status={topScorer ? `${topScorer.reliabilityPct}% reliable` : 'Waiting'}
      statusTone={topScorer ? 'success' : 'neutral'}
    />
    <MetricTile
      label="Active form schema"
      value={schema?.fields.length ?? 0}
      unit="fields"
      note={`${schema?.name ?? 'Generic'} (v${schema?.version ?? 1})`}
      status="Ready to share"
      statusTone="primary"
      interactive
      onclick={openSetupQrModal}
    />
  </div>

  <div class="overflow-x-auto pb-1">
    <SegmentedToggle options={tabOptions} bind:value={activeTab} ariaLabel="Scouting views" />
  </div>

  <!-- TEAM SUMMARY -->
  {#if activeTab === 'teams'}
    <FilterBar bind:search={searchQuery} showSearch searchPlaceholder="Filter by team number…" />

    <DataGrid
      columns={teamColumns}
      rows={teamRows}
      rowKey={(t) => String(t.teamNumber)}
      gridTemplate="minmax(0, 1.4fr) 100px 110px 110px 110px 124px"
      bind:sortBy={teamSortBy}
      bind:sortDir={teamSortDir}
      interactive
      onrowclick={(t) => {
        selectedTeamNum = t.teamNumber;
        teamDrawerOpen = true;
      }}
      ariaLabel="Team scouting summary"
    >
      {#snippet row(t)}
        <div class="flex items-center gap-2.5">
          <span class="type-title type-num">Team {t.teamNumber}</span>
          {#if t.teamNumber === (appStore.snapshot?.team_number ?? 2064)}
            <StatusPill tone="primary" size="sm">Us</StatusPill>
          {/if}
        </div>
        <span class="type-title type-num md:text-right">{t.matchCount}</span>
        <span class="type-title type-num md:text-right" style="color: var(--color-primary)">
          {t.avgPoints.toFixed(1)}
        </span>
        <span class="hidden md:block type-body type-num md:text-right">{t.avgAuto.toFixed(1)}</span>
        <span class="hidden md:block type-body type-num md:text-right">
          {t.avgDefense ? `${t.avgDefense.toFixed(1)} / 5` : '—'}
        </span>
        <div class="flex md:justify-end">
          <StatusPill
            tone={t.reliabilityPct >= 90 ? 'success' : t.reliabilityPct >= 70 ? 'warning' : 'error'}
            size="sm"
          >
            <span class="type-num">{t.reliabilityPct}%</span>
          </StatusPill>
        </div>
      {/snippet}

      {#snippet empty()}
        <EmptyState
          title="No scouting data imported yet"
          description="Have scouts record matches on the stand form, then scan their QR code here using your USB 2D barcode scanner or webcam."
          icon={ScanBarcode}
        >
          {#snippet action()}
            <button type="button" class="btn btn-filled" onclick={onopenscanner}>
              <ScanBarcode size={16} />
              <span>Scan first QR</span>
            </button>
          {/snippet}
        </EmptyState>
      {/snippet}
    </DataGrid>

  <!-- ALL RAW MATCH ENTRIES -->
  {:else if activeTab === 'entries'}
    <FilterBar bind:search={searchQuery} showSearch searchPlaceholder="Search team, match, scout, or notes…" />

    <DataGrid
      columns={entryColumns}
      rows={filteredEntries}
      rowKey={(e) => e.id}
      gridTemplate="minmax(0, 1.4fr) 130px 100px minmax(0, 1.8fr) 90px"
      bind:sortBy={entrySortBy}
      bind:sortDir={entrySortDir}
      ariaLabel="All match scouting entries"
    >
      {#snippet row(e)}
        {@const pts = scoreEntry(e, schema)}
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="type-title type-num">Team {e.team_number}</span>
            <StatusPill tone={e.alliance === 'red' ? 'error' : e.alliance === 'blue' ? 'info' : 'neutral'} size="sm">
              {e.match_label}
            </StatusPill>
          </div>
          <p class="type-body-sm" style="color: var(--color-on-surface-subtle)">
            {formatDateTime(e.created_at)}
          </p>
        </div>

        <div class="hidden md:block">
          <p class="type-body-sm truncate">{e.scout_name || '—'}</p>
          <StatusPill tone="neutral" size="sm">{e.source || 'qr'}</StatusPill>
        </div>

        <span class="type-title type-num md:text-right">{pts.total.toFixed(0)}</span>

        <p class="hidden md:block type-body-sm truncate" style="color: var(--color-on-surface-variant)">
          {String(e.values?.notes ?? '—')}
        </p>

        <div class="flex items-center justify-end">
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => appStore.deleteScoutingEntry(e.id)}
            title="Delete scouting entry" aria-label="Delete scouting entry"
          >
            <Trash2 size={14} />
          </button>
        </div>
      {/snippet}

      {#snippet empty()}
        <EmptyState
          title="No scouting entries"
          description="Scanned match scouting records appear here and can be exported to CSV or JSON."
          icon={ClipboardList}
        />
      {/snippet}
    </DataGrid>

  <!-- GENERIC FORM SCHEMA EDITOR -->
  {:else}
    <form class="space-y-4" onsubmit={saveSchema}>
      <Card class="space-y-4">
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
                  <M3Input compact label="Pts" type="number" step="0.5" bind:value={field.points} />
                </div>
                <div class="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    class="btn btn-secondary"
                    onclick={() => removeSchemaField(idx)}
                    title="Remove field" aria-label="Remove field"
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
                      oninput={(e) => (field.optionsText = e.currentTarget.value)}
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
          <SegmentedRow
            title={e.match_label}
            meta={`${e.scout_name ? `Scout: ${e.scout_name} · ` : ''}${formatDateTime(e.created_at)}`}
            subtitle={String(e.values?.notes ?? '')}
            expandable
          >
            {#snippet trailing()}
              <div class="flex items-center gap-2">
                <span class="type-title type-num">{pts.total.toFixed(0)} pts</span>
                {#if e.values?.broke}
                  <StatusPill tone="error" size="sm">Broke</StatusPill>
                {/if}
              </div>
            {/snippet}
            {#snippet detail()}
              <div class="grid gap-2 sm:grid-cols-2">
                {#each schema?.fields ?? [] as f (f.key)}
                  {#if e.values?.[f.key] !== undefined && e.values?.[f.key] !== ''}
                    <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px]" style="background: var(--color-surface)">
                      <span class="type-body-sm" style="color: var(--color-on-surface-variant)">{f.label}</span>
                      <span class="type-label type-num">{String(e.values[f.key])}</span>
                    </div>
                  {/if}
                {/each}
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
  onclose={closeSetupQrModal}
>
  <div class="flex flex-col items-center gap-4">
    {#if setupQrLoading}
      <p class="type-body" style="color: var(--color-on-surface-variant)">Generating Setup QR…</p>
    {:else if setupQrUrls.length > 0}
      <div class="w-full max-w-[320px]">
        <img
          src={setupQrUrls[setupQrIdx]}
          alt={`Monstera setup QR frame ${setupQrIdx + 1} of ${setupQrUrls.length}`}
          class="block h-auto w-full max-w-[320px]"
        />
      </div>
      {#if setupQrUrls.length > 1}
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => (setupQrIdx = (setupQrIdx - 1 + setupQrUrls.length) % setupQrUrls.length)}
            title="Previous setup QR" aria-label="Previous setup QR"
          >
            <ChevronLeft size={16} />
          </button>
          <StatusPill tone="info" size="md">
            <span class="type-num">Frame {setupQrIdx + 1} / {setupQrUrls.length}</span>
          </StatusPill>
          <button
            type="button"
            class="btn btn-secondary"
            onclick={() => (setupQrIdx = (setupQrIdx + 1) % setupQrUrls.length)}
            title="Next setup QR" aria-label="Next setup QR"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      {/if}
      <Banner tone="info" title="Works 100% offline">
        Includes active event schedule + the current scouting form ({schema?.fields.length ?? 0} fields).
      </Banner>
    {/if}
  </div>
</M3Modal>
