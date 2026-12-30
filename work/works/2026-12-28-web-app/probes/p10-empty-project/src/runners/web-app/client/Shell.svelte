<script lang="ts">
import type {
  ModulePassport,
  ModuleShell,
  PageDrafts,
  ViewSource,
} from 'dmg-ui/web-ui';
import type { LinkState } from '../page-kit/link-press';
import PageFrame from '../page-kit/PageFrame.svelte';
import { SHELL_WORDS } from './shell-texts.const';

const given: {
  shell: ModuleShell<HTMLElement>;
  passports: readonly ModulePassport[];
  drafts: PageDrafts;
  link: ViewSource<LinkState>;
  update(): void;
} = $props();

const menu = $derived(given.passports.flatMap((passport) => passport.menu));
</script>

<PageFrame {...given} words={SHELL_WORDS}>
  {#snippet top(current)}
    <header class="app-top">
      <span class="app-brand"><span>{SHELL_WORDS.name}</span></span>
      <nav class="app-menu" aria-label={SHELL_WORDS.menu}>
        {#each menu as item (item.href)}
          <a
            href={item.href}
            aria-current={item.href === current ? 'page' : undefined}
            >{item.label}</a
          >
        {/each}
      </nav>
      <form method="post" action="/_enter">
        <button type="submit" class="dmg-alt">{SHELL_WORDS.telegram}</button>
      </form>
    </header>
  {/snippet}
</PageFrame>
