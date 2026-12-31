import type { MapApp, MapLink, MapUse } from '../../../system/system-map.types';
import { addressOf } from '../../lenses/address';
import {
  arrows,
  homeOf,
  neighbours,
  type Selection,
  type State,
  shownLinks,
} from '../../system-view';
import { button, type Child, h, prose } from '../dom';
import type { Index } from './model';
import { countsLine } from './words';

export interface PanelEvents {
  select(selection: Selection | undefined): void;
}

/** Сторона списка: кто обращается или к кому */
type End = 'from' | 'to';

/** Панель справа: то же, что на рисунке, словами и целиком. */
export class Panel {
  constructor(
    private readonly el: HTMLElement,
    private readonly index: Index,
    private readonly events: PanelEvents,
  ) {}

  show(state: State): void {
    const { select } = state;
    let body: readonly (Child | readonly Child[])[] = this.overview(state);
    if (select && 'part' in select) body = this.part(select.part) ?? body;
    if (select && 'app' in select) body = this.app(select.app, state) ?? body;
    if (select && 'pair' in select) {
      body = this.pair(select.pair, state) ?? body;
    }
    this.el.replaceChildren(
      ...body.flat().filter((one): one is Node | string => !!one),
    );
    this.el.querySelector('h2')?.setAttribute('tabindex', '-1');
    this.el.scrollTop = 0;
  }

  private overview({ view }: State): Child[] {
    const { map } = this.index;
    const label = (key: string) => this.index.app(key)?.label ?? key;
    return [
      h('h2', {}, 'Кто к кому обращается'),
      h(
        'p',
        { class: 'hint' },
        view === 'front'
          ? 'Здесь разделы экранов по приложениям. Нажми на раздел — увидишь, к чему на сервере он обращается.'
          : 'Стрелка идёт от того, кто обращается, к тому, к кому. Число — сколько разных действий и событий. Нажми на приложение, его часть или число.',
      ),
      view === 'back' &&
        map.apps.some((app) => app.screens.length > 0) &&
        h(
          'p',
          { class: 'hint' },
          'Здесь считаются только обращения с сервера. Обращения из экранов — во «Вместе».',
        ),
      map.order.length > 0 && [
        h('h3', {}, 'Порядок подъёма'),
        h(
          'p',
          { class: 'hint' },
          'Сначала то, без чего другие не работают. Внутри строки — в любом порядке.',
        ),
        h(
          'ol',
          {},
          map.order.map((step) => h('li', {}, step.map(label).join(', '))),
        ),
      ],
      ...map.circles.map((circle) =>
        h('p', {}, `По кругу зависят: ${circle.map(label).join(', ')}`),
      ),
      map.notes.length > 0 && [
        this.heading('Что неясно', map.notes.length),
        h(
          'ul',
          { class: 'caveats' },
          map.notes.map((note) => h('li', {}, note)),
        ),
      ],
      h(
        'ul',
        { class: 'caveats' },
        h('li', {}, 'С сервером не сверено: версии взяты из кода.'),
        map.links.some((link) => link.byName) &&
          h(
            'li',
            {},
            'Чья часть, к которой обращаются из другого приложения, определено по названию.',
          ),
      ),
    ].flat();
  }

  private app(key: string, state: State): Child[] | undefined {
    const app = this.index.app(key);
    if (!app) return undefined;
    const pairs = arrows(this.index.map, state.view, state.off);
    const side = (end: End) => {
      const other = end === 'from' ? 'to' : 'from';
      const own = pairs.filter((pair) => pair[other] === key);
      return (
        own.length > 0 && [
          this.heading(
            end === 'from' ? 'Кто к нему обращается' : 'К кому обращается он',
            own.length,
            end,
          ),
          this.rows(
            own.map((pair) => ({
              label: this.index.app(pair[end])?.label ?? pair[end],
              text: `разных действий и событий: ${pair.count}`,
              press: () => this.events.select({ pair: [pair.from, pair.to] }),
              key: `pair:${pair.from}>${pair.to}`,
            })),
          ),
        ]
      );
    };
    const parts = (title: string, list: MapApp['modules']) =>
      list.length > 0 && [
        this.heading(title, list.length),
        this.rows(
          list.map((part) => ({
            label: part.label,
            press: () => this.events.select({ part: part.key }),
            key: `part:${part.key}`,
          })),
        ),
      ];
    const server = [
      ...app.processes.map(
        ({ name, ports }) =>
          `${name}${ports.length > 0 ? `, порты ${ports.join(', ')}` : ''}`,
      ),
      ...app.addresses,
    ];
    const link =
      app.page &&
      this.link(
        `${encodeURIComponent(app.key)}/index.html`,
        'Открыть подробную страницу приложения',
      );
    return [
      this.back(),
      h('h2', {}, app.label),
      app.about && h('p', {}, prose(app.about)),
      h(
        'p',
        { class: 'hint' },
        app.version
          ? `Версия в коде ${app.version}, с сервером не сверена.`
          : 'Устройство не описано: что внутри, не видно.',
      ),
      app.retiring && h('p', {}, 'Выводится из работы.'),
      link,
      side('from'),
      side('to'),
      parts('Части на сервере', app.modules),
      parts('Разделы экранов', app.screens),
      app.needs.length > 0 && [
        h('h3', {}, 'Без чего не работает'),
        h('p', {}, app.needs.join(', ')),
      ],
      server.length > 0 && [
        h('h3', {}, 'На сервере'),
        h(
          'ul',
          { class: 'items' },
          server.map((line) => h('li', {}, line)),
        ),
      ],
    ].flat(2) as Child[];
  }

  private part(key: string): Child[] | undefined {
    const found = this.index.part(key);
    if (!found) return undefined;
    const { app, part, screen } = found;
    const { callers, calls } = neighbours(this.index.map, key);
    const marks = [...callers, ...calls];
    return [
      this.back(),
      h('h2', {}, part.label),
      h(
        'p',
        { class: 'hint' },
        `${screen ? 'раздел экранов' : 'часть на сервере'} · `,
        button(
          app.label,
          () => this.events.select({ app: app.key }),
          'subject',
        ),
      ),
      part.about && h('p', {}, prose(part.about)),
      h('p', { class: 'hint' }, countsLine(part.counts)),
      marks.some((link) => link.byName) &&
        h(
          'p',
          { class: 'hint' },
          'Связи с другими приложениями найдены по названию части.',
        ),
      marks.some((link) => link.anyInstance) &&
        h(
          'p',
          { class: 'hint' },
          'У приложения несколько копий на сервере: какая отвечает, не сказано.',
        ),
      app.page &&
        this.link(
          `${encodeURIComponent(app.key)}/index.html${addressOf('node', part.node)}`,
          'Открыть на странице приложения',
        ),
      // К разделу экранов обращаются люди, а не части: пустой список не нужен.
      !(screen && callers.length === 0) &&
        this.ends('Кто к нему обращается', callers, 'from'),
      this.ends('К кому обращается он', calls, 'to'),
    ].flat(2) as Child[];
  }

  /** Соседи части: по приложениям, разделы экранов отдельно от частей сервера */
  private ends(title: string, links: readonly MapLink[], end: End): Child[] {
    if (links.length === 0) {
      return end === 'to'
        ? []
        : [
            this.heading(title, 0, end),
            h('p', { class: 'hint' }, 'По коду — никто.'),
          ];
    }
    const block: Child[] = [this.heading(title, links.length, end)];
    const groups = Map.groupBy(links, (link) => {
      const other = this.index.part(link[end]);
      return `${other?.screen ? 'разделы экранов' : 'сервер'} · ${other?.app.label ?? ''}`;
    });
    for (const [name, list] of groups) {
      block.push(h('h4', {}, name), this.links(list, end));
    }
    return block;
  }

  private pair(
    [from, to]: readonly [string, string],
    { view, off }: State,
  ): Child[] | undefined {
    const source = this.index.app(from);
    const target = this.index.app(to);
    if (!source || !target) return undefined;
    const links = shownLinks(this.index.map, view, off).filter(
      (link) => homeOf(link.from) === from && homeOf(link.to) === to,
    );
    const count =
      arrows(this.index.map, view, off).find(
        (one) => one.from === from && one.to === to,
      )?.count ?? 0;
    return [
      this.back(),
      h('h2', {}, `${source.label} → ${target.label}`),
      h(
        'p',
        { class: 'hint' },
        `«${source.label}» обращается к «${target.label}». Разных действий и событий: ${count}.`,
      ),
      ...[...Map.groupBy(links, (link) => link.from)].flatMap(
        ([part, list]) => [
          h('h3', {}, this.partButton(part)),
          this.links(list, 'to'),
        ],
      ),
    ];
  }

  private partButton(key: string): HTMLElement {
    const el = button(this.index.part(key)?.part.label ?? key, () =>
      this.events.select({ part: key }),
    );
    el.dataset.key = `part:${key}`;
    return el;
  }

  /** Строки: другая сторона, что именно делается и кто это делает */
  private links(links: readonly MapLink[], end: End): HTMLElement {
    return h(
      'ul',
      { class: 'items' },
      links.map((link) =>
        h(
          'li',
          {},
          this.partButton(link[end]),
          [...link.uses]
            .sort((a, b) => a.how.localeCompare(b.how, 'ru'))
            .map((use) => this.use(use)),
        ),
      ),
    );
  }

  private use(use: MapUse): HTMLElement {
    const what = `${use.how}: ${use.label}`;
    if (use.by.length === 0) return h('span', { class: 'what' }, what);
    return h(
      'details',
      {},
      h('summary', { class: 'what' }, what),
      use.by.map((caller) =>
        h('span', { class: 'what' }, `${caller.word}: ${caller.label}`),
      ),
    );
  }

  private rows(
    rows: readonly {
      label: string;
      text?: string;
      press: () => void;
      key: string;
    }[],
  ): HTMLElement {
    return h(
      'ul',
      { class: 'items' },
      rows.map((row) => {
        const el = button(row.label, row.press);
        if (row.text) el.append(h('small', {}, row.text));
        el.dataset.key = row.key;
        return h('li', {}, el);
      }),
    );
  }

  private heading(title: string, count: number, end?: End): HTMLElement {
    return h('h3', { class: end }, title, h('b', {}, String(count)));
  }

  private back(): HTMLElement {
    return button(
      '← ко всему серверу',
      () => this.events.select(undefined),
      'back',
    );
  }

  private link(href: string, text: string): HTMLElement {
    const a = h('a', {}, text);
    a.setAttribute('href', href);
    return h('div', { class: 'jump' }, a);
  }
}
