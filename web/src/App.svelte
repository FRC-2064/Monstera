<script lang="ts">
  import { onMount } from 'svelte';
  import {
    BottomNav,
    LandscapeMark,
    SiteHeader,
    StatusText,
    ThemeToggle,
    Toast,
    type NavItem,
  } from '@frc2064/ui';
  import wordmark from '@frc2064/ui/assets/wordmark.png';
  import { createTheme } from '@frc2064/ui/theme';
  import { ChartColumn, ClipboardList, Wifi, WifiOff, Wrench } from 'lucide-svelte';
  import PitScannerModal from './components/PitScannerModal.svelte';
  import { standStore } from './lib/localdb.svelte';
  import { appStore } from './lib/store.svelte';
  import { keyboardOpen } from './lib/viewport.svelte';
  import RepairsView from './views/RepairsView.svelte';
  import ScoutView from './views/ScoutView.svelte';
  import ScoutingView from './views/ScoutingView.svelte';

  const theme = createTheme({ key: 'monstera_theme_v1' });
  const APP_ROUTES = new Set(['/', '/scout', '/repairs']);

  function normalizePath(path: string): string {
    return path.replace(/\/+$/, '') || '/';
  }

  let route = $state(normalizePath(location.pathname));
  const isRepairs = $derived(route === '/repairs');
  const isScout = $derived(route === '/scout');

  let scannerOpen = $state(false);
  let scannerContext = $state<'scouting' | 'repairs'>('scouting');
  let loading = $state(true);

  const repairsBacklog = $derived(
    (appStore.snapshot?.pending_issues.length ?? 0) + standStore.unsentTickets.length,
  );

  const navItems = $derived<NavItem[]>([
    ...(appStore.snapshot ? [{ href: '/', label: 'Analysis', icon: ChartColumn }] : []),
    { href: '/scout', label: 'Stand scout', mobileLabel: 'Scout', icon: ClipboardList },
    { href: '/repairs', label: 'Repairs', icon: Wrench, badge: repairsBacklog || undefined },
  ]);

  const activePath = $derived(
    isRepairs ? '/repairs' : (isScout || !appStore.snapshot) ? '/scout' : '/',
  );

  function navigateTo(href: string) {
    const next = normalizePath(href);
    if (next === route) return;
    history.pushState(null, '', next);
    route = next;
    scannerOpen = false;
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }

  function handleAppClick(e: MouseEvent) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const target = e.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    if (anchor.target || anchor.hasAttribute('download')) return;

    let url: URL;
    try {
      url = new URL(anchor.href, window.location.origin);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    const targetPath = normalizePath(url.pathname);
    if (!APP_ROUTES.has(targetPath)) return;
    // Allow same-page hash anchors to scroll normally.
    if (targetPath === route && url.hash) return;

    e.preventDefault();
    navigateTo(targetPath);
  }

  function openScanner(context: 'scouting' | 'repairs') {
    scannerContext = context;
    scannerOpen = true;
  }

  onMount(() => {
    const onPopState = () => {
      route = normalizePath(location.pathname);
      scannerOpen = false;
    };
    window.addEventListener('popstate', onPopState);

    // The static phone installation has no API. It can always open the phone views.
    if (import.meta.env.MODE === 'phone') {
      loading = false;
    } else {
      void appStore.refresh().catch(() => {}).finally(() => (loading = false));
    }

    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="app-shell" data-keyboard-open={keyboardOpen.current ? 'true' : 'false'} onclick={handleAppClick}>
  <SiteHeader items={navItems} pathname={activePath}>
    {#snippet brand()}
      <a
        class="flex min-w-0 items-center gap-1.5 sm:gap-2 no-underline text-on-surface"
        href={appStore.snapshot ? '/' : '/scout'}
        aria-label="Monstera home"
      >
        <LandscapeMark variant="monstera" />
        <img src={wordmark} alt="2064 Panther Project" class="h-6 w-auto max-[380px]:hidden sm:h-7" />
        <span class="type-title truncate">Monstera</span>
      </a>
    {/snippet}
    {#snippet actions()}
      {#if !loading}
        <StatusText
          mode="inline"
          tone={appStore.snapshot ? 'success' : 'teal'}
          icon={appStore.snapshot ? Wifi : WifiOff}
          label={appStore.snapshot ? 'Laptop' : 'On device'}
          title={appStore.snapshot
            ? 'Connected to Monstera laptop service'
            : 'Offline — records save on this device'}
          class="shrink-0"
        />
      {/if}
      <ThemeToggle {theme} />
    {/snippet}
  </SiteHeader>
  <main class="mx-auto max-w-7xl px-3.5 pt-2.5 pb-6 sm:px-6 md:pt-6 md:pb-8">
    {#if isRepairs}
      <RepairsView onopenscanner={() => openScanner('repairs')} />
    {:else if isScout || (!loading && !appStore.snapshot)}
      <ScoutView />
    {:else if appStore.snapshot}
      <ScoutingView onopenscanner={() => openScanner('scouting')} />
    {:else}
      <p role="status" class="type-body">Opening scouting data…</p>
    {/if}
    {#if appStore.snapshot}
      <PitScannerModal
        bind:open={scannerOpen}
        context={scannerContext}
        onclose={() => (scannerOpen = false)}
      />
    {/if}
  </main>
  <BottomNav items={navItems} pathname={activePath} />
  <Toast />
</div>
