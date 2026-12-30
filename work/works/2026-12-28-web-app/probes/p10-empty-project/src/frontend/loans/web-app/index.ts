import { svelteModule } from 'dmg-ui/web-svelte';
import type { ModuleCode, ModulePages } from 'dmg-ui/web-ui';
import LoansView from './LoansView.svelte';

export const loansModule = (pages: ModulePages): ModuleCode<HTMLElement> =>
  svelteModule(LoansView, { pages });
