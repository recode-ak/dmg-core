import { svelteModule } from 'dmg-ui/web-svelte';
import type { ModuleCode, ModulePages } from 'dmg-ui/web-ui';
import BooksView from './BooksView.svelte';

export const booksModule = (pages: ModulePages): ModuleCode<HTMLElement> =>
  svelteModule(BooksView, { pages });
