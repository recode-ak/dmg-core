<script lang="ts">
import type { ModuleViewProps } from 'dmg-ui/web-svelte';
import type { ModulePages } from 'dmg-ui/web-ui';
import ScreenView from '../kit/web-app-kit/ScreenView.svelte';
import { drawsOf } from '../kit/web-app-kit/screen-views';
import Badge from './Badge.svelte';
import { helloViews } from './hello-views';

const { pages, given }: ModuleViewProps & { pages: ModulePages } = $props();
</script>

<ScreenView page={pages.of(given)} draws={drawsOf(helloViews)} />
<Badge count={1} />
