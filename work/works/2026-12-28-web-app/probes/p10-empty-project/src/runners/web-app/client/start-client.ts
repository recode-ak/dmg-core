import { PageBrowserDrafts, PageBrowserHistory } from 'dmg-ui/web-ui';
import { mount } from 'svelte';
import { LibraryUiSetDef } from '../../../platform/ui';
import { libraryWebPlacements } from '../library-web.placements';
import { libraryWebRoutes } from '../library-web.routes';
import { LibraryWebUiAppDef } from '../library-web.ui-app';
import { moduleEntries } from '../page-kit/module-entries';
import { openPage, type PageEnv, startPage } from '../page-kit/page-start';
import Shell from './Shell.svelte';
import { SHELL_WORDS } from './shell-texts.const';
import { WEB_APP_MODULES } from './web-app-modules';

/** Страница без входа: человека различает только пропуск в cookie. */
export const startClient = (env: PageEnv): Promise<void> =>
  startPage(env, {
    words: SHELL_WORDS,
    // Пропуск просит страница, а не её HTML: запрос отсюда несёт cookie всегда.
    admit: async () => {
      const { ok } = await env.browser.fetch('/_guest', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
      });
      // Без пропуска соединяться нечем: слова и «Повторить», а не пустая страница.
      if (!ok) throw new Error('пропуск не выдан');
    },
    load: async () => (await import('../web-app-codes')).libraryWebCodes(),
    ready: async (end, codes, reconnector, link) => {
      const drafts = {
        store: new PageBrowserDrafts(env.browser),
        owner: () => 'local',
      };
      const page = openPage(env, {
        link,
        app: LibraryWebUiAppDef,
        routes: libraryWebRoutes,
        placements: libraryWebPlacements,
        end,
        codes,
        history: new PageBrowserHistory(env.browser),
        notes: async () =>
          (await import('../web-app-notes')).webAppNotes(LibraryWebUiAppDef),
        entries: (client, passports, fault) =>
          moduleEntries({
            set: LibraryUiSetDef,
            modules: WEB_APP_MODULES,
            client,
            passports,
            drafts,
            fault,
          }),
      });
      const { client, shell, passports, boot } = page;
      reconnector.follow(end, (next) => client.attach(next));
      env.root.replaceChildren();
      mount(Shell, {
        target: env.root,
        props: {
          shell,
          passports,
          drafts,
          link: page.link,
          update: () => env.reload(),
        },
      });
      await boot();
    },
  });
