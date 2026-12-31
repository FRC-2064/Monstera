<script lang="ts">
  import type { Snippet } from 'svelte';
  import { LandscapeBand, LandscapeScene } from '@frc2064/ui';
  import { phone } from '@frc2064/ui/viewport';

  interface Props {
    title: string;
    mobileTitle?: string;
    description?: string;
    mobileMeta?: string;
    badge?: Snippet;
    actions?: Snippet;
    mobileActions?: Snippet;
  }

  let { title, mobileTitle, description, mobileMeta, badge, actions, mobileActions }: Props = $props();
</script>

{#if phone.current}
  <section
    class="compact-hero @container relative rounded-[20px] px-4 py-3"
    data-landscape="monstera"
    style="background: var(--color-landscape-base)"
  >
    <div class="pointer-events-none absolute inset-0 overflow-hidden rounded-[20px]">
      <LandscapeScene variant="monstera" class="opacity-85" />
    </div>
    <div class="relative flex items-center justify-between gap-2">
      <div class="min-w-0 max-w-[74%] flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="type-headline truncate" style="color: var(--color-on-surface)">
            {mobileTitle || title}
          </h1>
          {#if badge}
            {@render badge()}
          {/if}
        </div>
        {#if mobileMeta || description}
          <p class="type-body-sm type-num mt-0.5 truncate" style="color: var(--color-on-surface-variant)">
            {mobileMeta || description}
          </p>
        {/if}
      </div>
      {#if mobileActions}
        <div class="compact-hero-actions flex shrink-0 items-center gap-1.5">
          {@render mobileActions()}
        </div>
      {/if}
    </div>
  </section>
{:else}
  <LandscapeBand variant="monstera" {title} {description}>
    {#if actions}
      {@render actions()}
    {/if}
  </LandscapeBand>
{/if}

<style>
  .compact-hero-actions :global(.icon-btn) {
    background: color-mix(in srgb, var(--color-surface-container) 88%, transparent);
    color: var(--color-on-surface);
  }
</style>
