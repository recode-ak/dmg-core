import type {
  MapApp,
  MapLink,
  MapPart,
  MapUse,
} from '../../../system/system-map.types';
import { addressOf } from '../../lenses/address';
import type { Role } from '../../scene/scene.types';
import { appKey, listed, partKey } from '../../system-box';
import type { SystemIndex } from '../../system-index';
import { pairKey } from '../../system-trace';
import {
  appTies,
  arrows,
  declaredTies,
  hasPage,
  hiddenEnds,
  homeOf,
  neededBy,
  neighbours,
  packageLine,
  pairVersions,
  partial,
  type State,
  shownApps,
  shownLinks,
  versionLine,
} from '../../system-view';
import { type Child, h, prose } from '../dom';
import { Sheet, type SheetEvents } from '../sheet';
import { countsLine, processLine } from './words';

/** Сторона списка: кто обращается или к кому */
type End = 'from' | 'to';

/** Знак стороны — тот же, что на карточке рисунка */
const SIGNS = { from: '→', to: '←' } as const;

const PARTIAL =
  'Показано не всё: есть обращения из фронтенда или выключенных каналов.';

/** Панель справа: то же, что на рисунке, словами и целиком. */
export class SystemPanel {
  private readonly sheet: Sheet;

  constructor(
    private readonly el: HTMLElement,
    private readonly index: SystemIndex,
    events: SheetEvents,
  ) {
    this.sheet = new Sheet(el, events, '← Ко всему серверу');
  }

  show(state: State): void {
    const { select } = state;
    let body = this.overview(state);
    if (select && 'part' in select) {
      body = this.part(select.part, state) ?? body;
    }
    if (select && 'app' in select) body = this.app(select.app, state) ?? body;
    if (select && 'pair' in select) {
      body = this.pair(select.pair, state) ?? body;
    }
    this.sheet.fill(body);
    this.el.querySelector('h2')?.setAttribute('tabindex', '-1');
  }

  private overview({ view, off }: State): Child[] {
    const { map } = this.index;
    const label = (key: string) => this.index.app(key)?.label ?? key;
    return [
      h('h2', {}, 'Весь сервер'),
      map.open &&
        h(
          'p',
          {},
          'Какие приложения работают на этом сервере и как они обращаются друг к другу. Карта собрана из их кода.',
        ),
      h(
        'p',
        { class: 'hint' },
        'Стрелка идёт от того, кто обращается, к тому, к кому. Число — сколько разных действий и событий. Нажми на приложение, модуль или число.',
      ),
      view === 'back' &&
        map.apps.some((app) => app.screens.length > 0) &&
        h(
          'p',
          { class: 'hint' },
          'Здесь считаются только обращения из бэкенда. Обращения из фронтенда — в виде «Бэкенд и фронтенд».',
        ),
      view === 'both' &&
        off.size > 0 &&
        h(
          'p',
          { class: 'hint' },
          'Часть каналов выключена: обращения из них не показаны.',
        ),
      this.divergences(),
      map.order.length > 0 && [
        h('h3', {}, 'Порядок подъёма'),
        h(
          'p',
          { class: 'hint' },
          'Сначала те, от кого зависят другие. Внутри строки — в любом порядке.',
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
        this.sheet.heading('Что неясно', map.notes.length),
        h(
          'ul',
          { class: 'caveats' },
          map.notes.map((note) => h('li', {}, note)),
        ),
      ],
      this.caveats(),
    ].flat();
  }

  private caveats(): Child {
    const { map } = this.index;
    const lines = [
      !map.checked && 'С сервером не сверено: версии взяты из кода.',
      map.links.some((link) => link.byName) &&
        'Чей модуль, к которому обращаются из другого приложения, определено по названию.',
    ].filter((line) => line !== false);
    return (
      lines.length > 0 &&
      h(
        'ul',
        { class: 'caveats' },
        lines.map((line) => h('li', {}, line)),
      )
    );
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
          ...this.sheet.rows(
            own.map((pair) => ({
              key: pairKey(pair.from, pair.to),
              text: this.index.app(pair[end])?.label ?? pair[end],
              note: `разных действий и событий: ${pair.count}`,
            })),
          ),
          own.some(({ from, to }) =>
            partial(this.index.map, state.view, state.off, [from, to]),
          ) && h('p', { class: 'hint' }, PARTIAL),
        ]
      );
    };
    // Каналов несколько — чей раздел, видно и без рисунка.
    const where = (part: MapPart) =>
      app.channels.length > 1 ? this.channelsOf(app, part) : '';
    const parts = (title: string, role: Role, list: readonly MapPart[]) =>
      list.length > 0 && [
        this.sheet.heading(title, list.length, role),
        ...this.sheet.rows(
          list.map((part) => ({
            key: partKey(part.key),
            text: part.label,
            note: where(part),
          })),
        ),
      ];
    const server = [
      ...app.processes.map(({ name, ports }) => processLine(name, ports)),
      ...app.addresses,
    ];
    const link =
      hasPage(this.index.map, app) &&
      this.link(
        `${encodeURIComponent(app.key)}/index.html`,
        'Открыть подробную страницу приложения',
      );
    return [
      this.sheet.back(),
      h('h2', {}, app.label),
      app.about && h('p', {}, prose(app.about)),
      this.version(app),
      app.retiring && h('p', {}, 'Выводится из работы.'),
      link,
      side('from'),
      this.hidden(key, 'from', state),
      side('to'),
      this.hidden(key, 'to', state),
      parts('Бэкенд', 'data', app.modules),
      parts('Фронтенд', 'person', app.screens),
      this.needs(app),
      this.appDeclared(key),
      this.lines(this.index.map.open ? 'Адрес' : 'На сервере', server),
      this.lines('Общие пакеты', (app.packages ?? []).map(packageLine)),
    ].flat(2) as Child[];
  }

  private version(app: MapApp): Child {
    const { checked, open } = this.index.map;
    const line = versionLine(app, checked !== undefined, open);
    return line !== '' && h('p', { class: 'hint' }, line);
  }

  private divergences(): Child[] {
    const divergences = this.index.map.checked?.divergences;
    if (!divergences) return [];
    if (divergences.length === 0) {
      return [h('p', {}, 'Расхождений с сервером нет.')];
    }
    return [
      this.sheet.heading('Расхождения с сервером', divergences.length),
      h(
        'ul',
        { class: 'caveats' },
        divergences.map((line) => h('li', {}, line)),
      ),
    ];
  }

  private lines(title: string, lines: readonly string[]): Child[] {
    if (lines.length === 0) return [];
    return [
      h('h3', {}, title),
      h(
        'ul',
        { class: 'items' },
        lines.map((line) => h('li', {}, line)),
      ),
    ];
  }

  /** Кого ещё задевает приложение: те, кого этот вид не показывает */
  private hidden(key: string, end: End, { view, off }: State): Child[] {
    const { byView, byChannel } = hiddenEnds(
      this.index.map,
      view,
      off,
      key,
      end,
    );
    const from = end === 'from';
    const line = (words: string, list: readonly string[]) =>
      list.length === 0
        ? []
        : [
            h('p', { class: 'hint' }, words),
            ...this.apps(list.flatMap((one) => this.index.app(one) ?? [])),
          ];
    const screens = from
      ? 'Из фронтенда ещё обращаются:'
      : 'Из фронтенда он ещё обращается к:';
    return [
      ...line(screens, byView),
      ...line(
        from
          ? 'В выключенных каналах ещё обращаются:'
          : 'В выключенных каналах он ещё обращается к:',
        byChannel,
      ),
    ];
  }

  private needs(app: MapApp): Child[] {
    const users = neededBy(this.index.map, app.key);
    return [
      ...(app.needs.length > 0
        ? [
            h('h3', {}, 'От чего ещё зависит'),
            h(
              'ul',
              { class: 'items' },
              app.needs.map((need) =>
                h(
                  'li',
                  {},
                  need.key
                    ? this.sheet.press({
                        key: appKey(need.key),
                        text: need.label,
                      })
                    : need.label,
                ),
              ),
            ),
          ]
        : []),
      ...(users.length > 0
        ? [this.sheet.heading('Кому нужен', users.length), ...this.apps(users)]
        : []),
    ];
  }

  private apps(list: readonly MapApp[]): HTMLElement[] {
    return this.sheet.rows(
      list.map((app) => ({ key: appKey(app.key), text: app.label })),
    );
  }

  private channelsOf(app: MapApp, part: MapPart): string {
    return listed(
      app.channels
        .filter((channel) => channel.parts.includes(part.key))
        .map((channel) => channel.label),
    );
  }

  private part(key: string, { view, off }: State): Child[] | undefined {
    const found = this.index.part(key);
    if (!found) return undefined;
    const { app, part, screen } = found;
    const { callers, calls } = neighbours(this.index.map, key);
    const marks = [...callers, ...calls];
    const where = screen ? this.channelsOf(app, part) : '';
    // Кнопки самого мессенджера ни в одном UI-модуле не лежат.
    const itself = app.channels.some(
      (c) => c.key === `${app.key}/${part.node}`,
    );
    const kind = itself ? 'Сам канал' : 'UI-модуль';
    const shown = shownApps(this.index.map, view, off).some((one) =>
      [...one.modules, ...one.screens].includes(part),
    );
    return [
      this.sheet.back(),
      h('h2', {}, part.label),
      h('p', { class: 'hint' }, screen ? `${kind} · ${where}` : 'API-модуль'),
      h(
        'ul',
        { class: 'items' },
        h(
          'li',
          {},
          this.sheet.press({
            key: appKey(app.key),
            text: app.label,
            note: 'приложение',
          }),
        ),
      ),
      !shown &&
        h('p', { class: 'hint' }, 'На рисунке его нет: канал выключен.'),
      part.about && h('p', {}, prose(part.about)),
      h('p', { class: 'hint' }, countsLine(part.counts)),
      marks.some((link) => link.byName) &&
        h(
          'p',
          { class: 'hint' },
          'Связи с другими приложениями найдены по названию модуля.',
        ),
      marks.some((link) => link.anyInstance) &&
        h(
          'p',
          { class: 'hint' },
          'У приложения несколько копий на сервере: какая отвечает, не сказано.',
        ),
      hasPage(this.index.map, app) &&
        this.link(
          `${encodeURIComponent(app.key)}/index.html${addressOf('node', part.node)}`,
          'Открыть на странице приложения',
        ),
      // К UI-модулю обращаются люди, а не части: пустой список не нужен.
      !(screen && callers.length === 0) &&
        this.ends('Кто к нему обращается', callers, 'from'),
      this.ends('К кому обращается он', calls, 'to'),
      this.declared(key),
    ].flat(2) as Child[];
  }

  /** Зависимость записана, а обращений нет: молчать — значит сказать «не связаны» */
  private declared(key: string): Child[] {
    return this.ties(declaredTies(this.index.map, key));
  }

  private appDeclared(key: string): Child[] {
    const { users, bases } = appTies(this.index.map, key);
    return this.ties({
      users: [...new Set(users.map((tie) => tie.from))],
      bases: [...new Set(bases.map((tie) => tie.to))],
    });
  }

  private ties({
    users,
    bases,
  }: {
    readonly users: readonly string[];
    readonly bases: readonly string[];
  }): Child[] {
    const list = (words: string, keys: readonly string[]) =>
      keys.length === 0
        ? []
        : [
            h('h4', {}, words),
            ...this.sheet.rows(
              keys.map((one) => {
                const { app, part } = this.index.part(one) ?? {};
                return {
                  key: partKey(one),
                  text: part?.label ?? one,
                  note: app?.label ?? '',
                };
              }),
            ),
          ];
    if (users.length + bases.length === 0) return [];
    return [
      this.sheet.heading(
        'Зависимость записана, обращений не видно',
        users.length + bases.length,
      ),
      ...list('Опираются на него', users),
      ...list('Он опирается на', bases),
    ];
  }

  /** Соседи части: по приложениям, фронтенд отдельно от бэкенда */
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
      return `${other?.app.label ?? ''} · ${other?.screen ? 'UI-модуль' : 'API-модуль'}`;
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
      this.sheet.back(),
      h('h2', {}, `${source.label} → ${target.label}`),
      h(
        'p',
        { class: 'hint' },
        `«${source.label}» обращается к «${target.label}». Разных действий и событий: ${count}.`,
      ),
      ...this.lines('Версии', pairVersions(this.index.map, from, to)),
      partial(this.index.map, view, off, [from, to]) &&
        h('p', { class: 'hint' }, PARTIAL),
      ...[...Map.groupBy(links, (link) => link.from)].flatMap(
        ([part, list]) => [
          h('h3', {}, this.partRow(part, true)),
          this.links(list, 'to', true),
        ],
      ),
    ];
  }

  /** `whose` — подписать, чья часть: в паре у обеих сторон бывают тёзки */
  private partRow(key: string, whose = false): HTMLElement {
    const found = this.index.part(key);
    const text = found?.part.label ?? key;
    const side = found?.screen ? 'UI-модуль' : 'API-модуль';
    const note = whose && found ? `${side} · ${found.app.label}` : '';
    return this.sheet.press({ key: partKey(key), text, note });
  }

  /** Строки: другая сторона, что именно делается и кто это делает */
  private links(
    links: readonly MapLink[],
    end: End,
    whose = false,
  ): HTMLElement {
    return h(
      'ul',
      { class: 'items' },
      links.map((link) =>
        h(
          'li',
          {},
          this.partRow(link[end], whose),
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

  /** Заголовок стороны: цвет и знак — как у карточек на рисунке */
  private heading(title: string, count: number, end: End): HTMLElement {
    const sign = h('i', { class: 'way' }, SIGNS[end]);
    return h('h3', { class: end }, sign, title, h('b', {}, String(count)));
  }

  private link(href: string, text: string): HTMLElement {
    const a = h('a', {}, text);
    a.setAttribute('href', href);
    return h('div', { class: 'jump' }, a);
  }
}
