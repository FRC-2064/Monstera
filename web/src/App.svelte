<script lang="ts">
  import { onMount } from 'svelte';
  import {
    BottomNav, LandscapeMark, SiteHeader, StatusPill, ThemeToggle, Toast, type NavItem
  } from '@frc2064/ui';
  import { createTheme } from '@frc2064/ui/theme';
  import { ChartColumn, ClipboardList } from 'lucide-svelte';
  import PitScannerModal from './components/PitScannerModal.svelte';
  import { appStore } from './lib/store.svelte';
  import ScoutView from './views/ScoutView.svelte';
  import ScoutingView from './views/ScoutingView.svelte';

  const theme = createTheme({ key: 'monstera_theme_v1' });
  const stand = location.pathname === '/scout';
  let scannerOpen = $state(false);
  let loading = $state(true);
  const items: NavItem[] = [
    { href: '/', label: 'Analysis', icon: ChartColumn },
    { href: '/scout', label: 'Stand scout', icon: ClipboardList },
  ];

  onMount(() => {
    // The static phone installation has no API. It can always open the form.
    if (import.meta.env.MODE === 'phone') {
      loading = false;
      return;
    }
    void appStore.refresh().catch(() => {}).finally(() => loading = false);
  });
</script>

<div class="app-shell">
  <SiteHeader items={appStore.snapshot ? items : items.slice(1)} pathname={stand || !appStore.snapshot ? '/scout' : '/'}>
    {#snippet brand()}
      <a class="flex items-center gap-2 no-underline text-on-surface" href={appStore.snapshot ? '/' : '/scout'} aria-label="Monstera home">
        <LandscapeMark variant="monstera" />
        <span class="brand-mark type-num">2064</span>
        <span class="type-title">Monstera</span>
      </a>
    {/snippet}
    {#snippet actions()}
      {#if !loading}
        <StatusPill tone={appStore.snapshot ? 'success' : 'teal'} size="sm">
          {appStore.snapshot ? 'Connected' : 'On device'}
        </StatusPill>
      {/if}
      <ThemeToggle {theme} />
    {/snippet}
  </SiteHeader>
  <main class="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
    {#if stand || (!loading && !appStore.snapshot)}
      <ScoutView />
    {:else if appStore.snapshot}
      <ScoutingView onopenscanner={() => scannerOpen = true} />
      <PitScannerModal bind:open={scannerOpen} onclose={() => scannerOpen = false} />
    {:else}
      <p role="status" class="type-body">Opening scouting data…</p>
    {/if}
  </main>
  {#if appStore.snapshot}
    <BottomNav {items} pathname={stand ? '/scout' : '/'} />
  {/if}
  <Toast />
</div>
