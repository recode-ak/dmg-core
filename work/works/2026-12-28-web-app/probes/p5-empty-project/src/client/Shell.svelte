<script lang="ts">
import { ModulePlace } from 'dmg-ui/web-svelte';
import type { ModuleShell } from 'dmg-ui/web-ui';
import { tick } from 'svelte';
import { closeToMain, retryToHeading } from './shell-focus';

const { shell }: { shell: ModuleShell<HTMLElement> } = $props();

// svelte-ignore state_referenced_locally
let bars = $state.raw(shell.bars());
// svelte-ignore state_referenced_locally
let notice = $state.raw(shell.notice());

/** Кадр после отрисовки: фокус после «Повторить» ждёт заголовок. */
const frame = async () => {
  await tick();
  await new Promise(requestAnimationFrame);
};

$effect(() =>
  shell.watch((next) => {
    bars = next;
  }),
);
$effect(() =>
  shell.watchNotice((next) => {
    notice = next;
  }),
);
</script>

<div class="app">
  {#if notice.link === 'offline'}<p class="dmg-strip">Нет связи</p>{/if}
  {#if notice.link === 'signed-out'}<p class="dmg-strip">Вход кончился</p>{/if}
  {#each bars as bar (bar.region)}
    {@const place = bar.place}
    <div data-region={bar.region} hidden={place.kind === 'closed'}>
      {#if bar.closable && bar.open}
        <button
          type="button"
          class="dmg-alt"
          onclick={(event) =>
            closeToMain(shell, bar.region, event.currentTarget, tick)}
          >Закрыть</button
        >
      {/if}
      <!-- Место модуля не снимается из разметки: прячется. -->
      <div hidden={place.kind !== 'shown'}>
        <ModulePlace
          connect={(slot) => shell.connect(bar.region, slot)}
          go={shell.follow}
          faults={shell.fault}
        />
      </div>
      {#if place.kind === 'loading' || place.kind === 'waiting'}
        <p role="status">Загружаем</p>
      {:else if place.kind === 'signIn'}
        <h1 class="dmg-say" tabindex="-1">Нужен вход</h1>
      {:else if place.kind === 'failed'}
        <h1 class="dmg-say" tabindex="-1">Не открылось</h1>
        <button
          type="button"
          class="dmg-go"
          onclick={(event) =>
            retryToHeading(shell, bar.region, event.currentTarget, frame)}
          >Повторить</button
        >
      {:else if place.kind === 'absent'}
        <h1 class="dmg-say" tabindex="-1">Такой страницы нет</h1>
      {:else if place.kind === 'refused'}
        <h1 class="dmg-say" tabindex="-1">{place.text}</h1>
        {#if place.note !== undefined}<p role="status">{place.note}</p>{/if}
        {#if place.retry}
          <button
            type="button"
            class="dmg-go"
            onclick={(event) =>
              retryToHeading(shell, bar.region, event.currentTarget, frame)}
            >Повторить</button
          >
        {/if}
      {/if}
    </div>
  {/each}
</div>
