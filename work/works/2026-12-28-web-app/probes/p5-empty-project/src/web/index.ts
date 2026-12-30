import { svelteModule } from 'dmg-ui/web-svelte';
import type { ModuleCode, ModulePages } from 'dmg-ui/web-ui';
import HelloView from './HelloView.svelte';

export const helloModule = (pages: ModulePages): ModuleCode<HTMLElement> =>
  svelteModule(HelloView, { pages });
