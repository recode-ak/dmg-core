<script lang="ts">
import type { ModuleViewProps } from 'dmg-ui/web-svelte';
import type { ModulePages } from 'dmg-ui/web-ui';
import ScreenView from '../../web-app-kit/ScreenView.svelte';
import { drawsOf } from '../../web-app-kit/screen-views';
import { loansViews } from './loans-lines';

const { pages, given }: ModuleViewProps & { pages: ModulePages } = $props();
</script>

<ScreenView page={pages.of(given)} draws={drawsOf(loansViews)} />
