<script lang="ts">
  import type { Snippet } from 'svelte';
  import { PageHeader } from '@frc2064/ui';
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

  let { title, mobileTitle, description, mobileMeta, badge, actions: desktopActions, mobileActions }: Props = $props();
</script>

<PageHeader
  title={phone.current && mobileTitle ? mobileTitle : title}
  stat={phone.current ? mobileMeta || description : description}
  compactMobile
>
  {#snippet actions()}
    {#if phone.current}
      {@render badge?.()}
      {@render mobileActions?.()}
    {:else}
      {@render desktopActions?.()}
    {/if}
  {/snippet}
</PageHeader>
