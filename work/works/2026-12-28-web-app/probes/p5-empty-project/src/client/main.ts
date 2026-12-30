import {
  ModulePassports,
  ModuleShell,
  PageBrowserDrafts,
  PageBrowserHistory,
  PageBrowserSocket,
  PageClient,
  PageReconnector,
  PageSystemClock,
} from 'dmg-ui/web-ui';
import { mount } from 'svelte';
import { TrialUiAppDef, trialRoutes } from '../platform/app';
import { trialEntries } from './entries';
import { LinkClick } from './link-click';
import { guardPresses } from './press-guard';
import Shell from './Shell.svelte';
import { faultLine } from './shell-focus';
import { themeSource } from './theme-source';
import { startWebApp } from './web-app-start';

const fault = (module?: string) => console.error(faultLine(module));

// До каркаса и модулей: их обработчики лишнего нажатия не увидят.
guardPresses(window);
const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
const reconnector = new PageReconnector({
  sockets: () =>
    new PageBrowserSocket(new WebSocket(`${scheme}://${location.host}/_socket`)),
  clock: new PageSystemClock(),
});
window.addEventListener('pagehide', () => reconnector.close());
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

void startWebApp({
  connect: () => reconnector.connect(),
  load: async () => (await import('../logic/codes')).trialCodes(),
  failed: () => {
    reconnector.close();
    document.body.textContent = 'Не запустилось. Обнови страницу.';
  },
  ready: async (end, codes) => {
    const client = new PageClient({
      app: TrialUiAppDef,
      codes,
      routes: trialRoutes,
      end,
      observer: { record: () => {} },
      faults: () => fault(),
      history: new PageBrowserHistory(window),
    });
    reconnector.follow(end, (next) => client.attach(next));
    // Владелец черновиков: у пробы один человек.
    const drafts = {
      store: new PageBrowserDrafts(window),
      owner: () => 'guest',
    };
    const passports = ModulePassports.of(TrialUiAppDef, trialRoutes);
    const shell = new ModuleShell<HTMLElement>({
      app: TrialUiAppDef,
      routes: trialRoutes,
      client,
      entries: trialEntries(client, passports, fault, drafts),
      now: Date.now,
      theme: themeSource(window),
      fault,
    });
    document.body.replaceChildren();
    mount(Shell, { target: document.body, props: { shell } });
    window.addEventListener('click', (event) => {
      const anchor =
        event.target instanceof Element ? event.target.closest('a') : null;
      if (anchor === null) return;
      const path = LinkClick.target(
        {
          href: anchor.getAttribute('href') ?? undefined,
          button: event.button,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          defaultPrevented: event.defaultPrevented,
          target: anchor.getAttribute('target') ?? undefined,
          download: anchor.hasAttribute('download'),
        },
        location.origin,
      );
      if (path === undefined) return;
      event.preventDefault();
      void shell.follow(path);
    });
    await client.boot().catch(() => fault());
  },
});
