import { describe, expect, test } from 'bun:test';
import type {
  MapApp,
  MapLink,
  MapUse,
  SystemMap,
} from '../system/system-map.types';
import {
  appTies,
  arrows,
  boardRows,
  channelGroups,
  checkedLine,
  declaredTies,
  hasPage,
  hiddenEnds,
  neededBy,
  neighbours,
  packageLine,
  pairVersions,
  partial,
  readState,
  settle,
  shownApps,
  stateHash,
  undescribed,
  versionLine,
  versionNote,
  viewFor,
} from './system-view';

const part = (key: string) => ({ key, node: key, label: key, about: '' });

function app(key: string, fields: Partial<MapApp> = {}): MapApp {
  return {
    key,
    instance: key,
    label: key,
    page: true,
    modules: [],
    screens: [],
    channels: [],
    processes: [],
    addresses: [],
    needs: [],
    ...fields,
  };
}

const use = (op: string): MapUse => ({
  op,
  label: op,
  how: 'просит сделать',
  by: [],
});

const link = (from: string, to: string, ...ops: string[]): MapLink => ({
  from,
  to,
  uses: ops.map(use),
});

const map: SystemMap = {
  server: 'demo',
  apps: [
    app('shop', { modules: [part('shop/orders'), part('shop/stock')] }),
    app('club', {
      modules: [part('club/members')],
      screens: [part('club/ui/a'), part('club/ui/b')],
      channels: [
        { key: 'club/bot', label: 'Бот', parts: ['club/ui/a'] },
        { key: 'club/web', label: 'Сайт', parts: ['club/ui/a', 'club/ui/b'] },
      ],
    }),
    app('bus', { page: false }),
  ],
  links: [
    link('club/members', 'shop/orders', 'o/place', 'o/get'),
    link('club/members', 'shop/stock', 's/get'),
    link('club/ui/a', 'shop/orders', 'o/place'),
    link('club/ui/b', 'shop/stock', 's/take'),
    link('shop/orders', 'shop/stock', 's/take'),
  ],
  order: [['shop', 'bus'], ['club']],
  circles: [],
  declared: [],
  notes: [],
};

const none = new Set<string>();
const keys = (view: Parameters<typeof shownApps>[1], off = none) =>
  shownApps(map, view, off).map(({ app, modules, screens }) => [
    app.key,
    [...modules, ...screens].map((one) => one.key),
  ]);

describe('что видно на карте', () => {
  test('«Бэкенд» — части на сервере и все приложения, фронтенда нет', () => {
    expect(keys('back')).toEqual([
      ['shop', ['shop/orders', 'shop/stock']],
      ['club', ['club/members']],
      ['bus', []],
    ]);
  });

  test('«Бэкенд и фронтенд» — те же приложения вместе с UI-модулями', () => {
    expect(keys('both')).toEqual([
      ['shop', ['shop/orders', 'shop/stock']],
      ['club', ['club/members', 'club/ui/a', 'club/ui/b']],
      ['bus', []],
    ]);
  });

  test('выключенный канал убирает разделы, не бывающие в другом', () => {
    const club = (off: Set<string>) =>
      keys('both', off).find(([key]) => key === 'club')?.[1];

    expect(club(new Set(['club/web']))).toEqual(['club/members', 'club/ui/a']);
    expect(club(new Set(['club/web', 'club/bot']))).toEqual(['club/members']);
  });

  test('число на стрелке — разные действия между приложениями', () => {
    expect(arrows(map, 'back', none)).toEqual([
      { from: 'club', to: 'shop', count: 3 },
    ]);
    expect(arrows(map, 'both', none)).toEqual([
      { from: 'club', to: 'shop', count: 4 },
    ]);
    expect(arrows(map, 'both', new Set(['club/web']))).toEqual([
      { from: 'club', to: 'shop', count: 3 },
    ]);
  });

  test('пары приложений — каждая своей стрелкой', () => {
    const more = {
      ...map,
      links: [...map.links, link('club/members', 'bus/x', 'b')],
    };

    expect(arrows(more, 'back', none).map(({ to }) => to)).toEqual(['shop']);
    expect(
      arrows(
        {
          ...more,
          apps: more.apps.map((one) =>
            one.key === 'bus' ? { ...one, modules: [part('bus/x')] } : one,
          ),
        },
        'back',
        none,
      ).map(({ to, count }) => [to, count]),
    ).toEqual([
      ['shop', 3],
      ['bus', 1],
    ]);
  });

  test('соседи части: кто зовёт и кого зовёт, и изнутри приложения', () => {
    const { callers, calls } = neighbours(map, 'shop/orders');
    expect(callers.map((one) => one.from)).toEqual([
      'club/members',
      'club/ui/a',
    ]);
    expect(calls.map((one) => one.to)).toEqual(['shop/stock']);
  });
});

describe('UI-модули по каналам', () => {
  /** Раздел → каналы, в которых он есть; пустая строка — ни в одном */
  const front = (labels: string, screens: Record<string, string>) => {
    const parts = (has: (channels: string) => boolean) =>
      Object.keys(screens).filter((key) => has(screens[key] ?? ''));
    const own = [...labels].map((label) => ({
      key: `club/${label}`,
      label,
      parts: parts((channels) => channels.includes(label)),
    }));
    const lost = parts((channels) => channels === '');
    return app('club', {
      screens: Object.keys(screens).map(part),
      channels: [
        ...own,
        ...(lost.length > 0
          ? [{ key: 'club/-', label: 'Без канала', parts: lost }]
          : []),
      ],
    });
  };
  const groups = (one: MapApp, ...off: string[]) =>
    channelGroups(one, new Set(off)).map(({ channels, parts }) => [
      channels.join(' + '),
      parts.map(({ key }) => key).join(' '),
    ]);

  test('канал один — группа одна и названа им', () => {
    expect(groups(front('Б', { a: 'Б', b: 'Б' }))).toEqual([['Б', 'a b']]);
  });

  test('общий раздел стоит один раз, в группе обоих каналов', () => {
    expect(groups(front('БС', { a: 'БС', b: 'Б', c: 'С' }))).toEqual([
      ['Б', 'b'],
      ['С', 'c'],
      ['Б + С', 'a'],
    ]);
  });

  test('три канала: сначала разделы одного, потом общие — двух и всех', () => {
    const club = front('БСП', { a: 'БСП', b: 'СП', c: 'П', d: 'Б', e: 'БС' });

    expect(groups(club)).toEqual([
      ['Б', 'd'],
      ['П', 'c'],
      ['Б + С', 'e'],
      ['С + П', 'b'],
      ['Б + С + П', 'a'],
    ]);
  });

  test('порядок общих групп — по каналам, а не по разделам', () => {
    const pairs = { a: 'БС', b: 'БП', c: 'СП' };
    const wanted = [
      ['Б + С', 'a'],
      ['Б + П', 'b'],
      ['С + П', 'c'],
    ];
    for (const order of ['abc', 'acb', 'bac', 'bca', 'cab', 'cba']) {
      const parts = [...order].map((key) => [
        key,
        pairs[key as keyof typeof pairs],
      ]);
      expect(groups(front('БСП', Object.fromEntries(parts)))).toEqual(wanted);
    }
  });

  test('каналов больше десяти', () => {
    expect(groups(front('АБВГДЕЖЗИКЛ', { a: 'Л', b: 'БЛ' }))).toEqual([
      ['Л', 'a'],
      ['Б + Л', 'b'],
    ]);
  });

  test('раздел без канала — последней группой', () => {
    expect(groups(front('БС', { a: '', b: 'БС', c: 'С' }))).toEqual([
      ['С', 'c'],
      ['Б + С', 'b'],
      ['Без канала', 'a'],
    ]);
  });

  test('выключенный канал: общий раздел остаётся в группе включённых', () => {
    const club = front('БС', { a: 'БС', b: 'Б', c: 'С', d: '' });

    expect(groups(club, 'club/С')).toEqual([
      ['Б', 'a b'],
      ['Без канала', 'd'],
    ]);
    expect(groups(club, 'club/Б', 'club/С', 'club/-')).toEqual([]);
  });
});

describe('состояние в адресе', () => {
  test('по умолчанию — пустой адрес', () => {
    expect(readState('')).toEqual({ view: 'back', off: new Set() });
    expect(stateHash({ view: 'back', off: new Set() })).toBe('');
  });

  test('вид, выбранное и выключенные каналы переживают адрес', () => {
    for (const select of [
      { part: 'club/ui/u7/a b' },
      { app: 'shop~2' },
      { pair: ['club', 'shop'] as const },
    ]) {
      const state = { view: 'both' as const, off: new Set(['a/b c']), select };
      expect(readState(stateHash(state))).toEqual(state);
    }
  });

  test('чужой вид — вид по умолчанию', () => {
    expect(readState('#view=x').view).toBe('back');
    expect(readState('#view=front').view).toBe('back');
  });

  test('переход к части меняет вид, только если её в нём не видно', () => {
    expect(viewFor('back', 'shop/orders', map)).toBe('back');
    expect(viewFor('both', 'shop/orders', map)).toBe('both');
    expect(viewFor('back', 'club/ui/a', map)).toBe('both');
  });
});

describe('зависимости из манифеста', () => {
  const needy: SystemMap = {
    ...map,
    apps: [
      ...map.apps.map((one) =>
        one.key === 'shop'
          ? { ...one, needs: [{ label: 'Шина', key: 'bus' }] }
          : one,
      ),
      app('site'),
      app('cron', { needs: [{ label: 'Почта' }] }),
    ],
  };

  test('кому нужен — все, кто назвал его', () => {
    expect(neededBy(needy, 'bus').map((one) => one.key)).toEqual(['shop']);
    expect(neededBy(needy, 'site')).toEqual([]);
  });

  test('ряды рисунка: со стрелками, связанные только зависимостью, остальные', () => {
    const rows = boardRows(needy, 'back', none);

    expect(
      [rows.linked, rows.needed, rows.alone].map((row) =>
        row.map(({ app }) => app.key),
      ),
    ).toEqual([['shop', 'club'], ['bus'], ['site', 'cron']]);
  });

  test('связаны только записью модуля — оба среди связанных', () => {
    const declared = [{ from: 'club/members', to: 'shop/stock' }];
    const rows = boardRows({ ...map, links: [], declared }, 'back', none);

    expect(
      [rows.linked, rows.needed, rows.alone].map((row) =>
        row.map(({ app }) => app.key),
      ),
    ).toEqual([[], ['shop', 'club'], ['bus']]);
  });
});

describe('обращения, которых в виде не видно', () => {
  const hidden = (
    view: 'back' | 'both',
    off: ReadonlySet<string>,
    key = 'shop',
    end: 'from' | 'to' = 'from',
  ) => hiddenEnds(map, view, off, key, end);
  const onlyScreens: SystemMap = {
    ...map,
    links: [
      link('club/members', 'bus/x', 'a'),
      link('club/ui/b', 'shop/stock', 's/take'),
    ],
    apps: map.apps.map((one) =>
      one.key === 'bus' ? { ...one, modules: [part('bus/x')] } : one,
    ),
  };

  test('в «Бэкенде» — те, кто обращается только из экранов', () => {
    expect(hiddenEnds(onlyScreens, 'back', none, 'shop', 'from')).toEqual({
      byView: ['club'],
      byChannel: [],
    });
    expect(hiddenEnds(onlyScreens, 'back', none, 'club', 'to')).toEqual({
      byView: ['shop'],
      byChannel: [],
    });
  });

  test('названный среди видимых не повторяется', () => {
    expect(hidden('back', none)).toEqual({ byView: [], byChannel: [] });
    expect(hidden('both', none)).toEqual({ byView: [], byChannel: [] });
  });

  test('выключенный канал называется отдельно', () => {
    const off = new Set(['club/web']);

    expect(hiddenEnds(onlyScreens, 'both', off, 'shop', 'from')).toEqual({
      byView: [],
      byChannel: ['club'],
    });
    expect(hiddenEnds(onlyScreens, 'back', off, 'shop', 'from')).toEqual({
      byView: [],
      byChannel: ['club'],
    });
  });
});

describe('выбранная пара, которой в виде нет', () => {
  const pair = { pair: ['club', 'shop'] as const };

  test('остаётся, пока есть стрелка', () => {
    const state = { view: 'both' as const, off: none, select: pair };

    expect(settle(map, state)).toEqual(state);
  });

  test('снимается, когда стрелку убрал вид или выключенный канал', () => {
    const only: SystemMap = {
      ...map,
      links: [link('club/ui/b', 'shop/stock', 's/take')],
    };
    const off = new Set(['club/web']);

    expect(settle(only, { view: 'back', off: none, select: pair })).toEqual({
      view: 'back',
      off: none,
    });
    expect(settle(only, { view: 'both', off, select: pair })).toEqual({
      view: 'both',
      off,
    });
  });

  test('часть и приложение не снимаются', () => {
    const state = { view: 'both' as const, off: none, select: { app: 'bus' } };

    expect(settle(map, state)).toEqual(state);
  });
});

describe('сверка на странице', () => {
  const checked = { at: '2030-01-02T03:04:05+03:00', divergences: [] };
  const of = (apps: MapApp[], seen = true): SystemMap => ({
    server: 'demo',
    apps,
    links: [],
    ...{ order: [], circles: [], declared: [], notes: [] },
    ...(seen ? { checked } : {}),
  });
  const shop = app('shop', { label: 'Лавка', version: '2.0.0 · 0a1b2c3d' });
  const club = app('club', { label: 'Клуб', clients: { shop: 'v1.9.0' } });

  test('время сверки — по часам читающего', () => {
    expect(checkedLine(checked.at, 'UTC')).toBe('сверено 02.01.2030, 00:04');
    expect(checkedLine(checked.at, 'Asia/Almaty')).toBe(
      'сверено 02.01.2030, 05:04',
    );
  });

  test('пара: версия сервиса и версия клиента у обращающегося', () => {
    expect(pairVersions(of([club, shop]), 'club', 'shop')).toEqual([
      'Версия «Лавка» на сервере: 2.0.0 · 0a1b2c3d',
      'Версия клиента у «Клуб»: v1.9.0',
      'Номера могут не совпадать: клиент и сервис обновляют отдельно.',
    ]);
  });

  test('не снята — так и сказано', () => {
    expect(pairVersions(of([club, shop]), 'shop', 'club')).toEqual([
      'Версия «Клуб» на сервере не снята',
      'Версия клиента у «Лавка» не снята',
    ]);
  });

  test('без сверки и у «хозяин не назван» о версиях пары молчим', () => {
    expect(pairVersions(of([club, shop], false), 'club', 'shop')).toEqual([]);
    const lost = app('?', { page: false });
    expect(pairVersions(of([club, lost]), 'club', '?')).toEqual([]);
  });

  test('в открытой сборке о неснятом и несверенном молчим', () => {
    const map = { ...of([club, shop]), open: true as const };
    expect(pairVersions(map, 'club', 'shop')).toHaveLength(3);
    expect(pairVersions(map, 'shop', 'club')).toEqual([]);
    expect(versionLine(shop, true, true)).toBe('Версия 2.0.0 · 0a1b2c3d.');
    expect(versionLine(club, true, true)).toBe('');
    expect(versionLine(app('bus', { page: false }), true, true)).toBe(
      'Устройство не описано: что внутри, не видно.',
    );
  });

  test('строка версии приложения', () => {
    const bare = app('bus', { page: false });
    const hidden = 'Устройство не описано: что внутри, не видно.';
    expect(versionLine(shop, true)).toBe('Версия на сервере 2.0.0 · 0a1b2c3d.');
    expect(versionLine(shop, false)).toBe(
      'Версия в коде 2.0.0 · 0a1b2c3d, с сервером не сверена.',
    );
    expect(versionLine(club, true)).toBe('Версия на сервере не снята.');
    expect(versionLine(bare, false)).toBe(hidden);
    expect(versionLine(bare, true)).toBe(
      `Версия на сервере не снята. ${hidden}`,
    );
    expect(versionLine(app('?', { page: false }), true)).toBe(hidden);
  });

  test('общий пакет: имя и версия, имя не повторяется', () => {
    expect(packageLine({ name: 'dmg-ui', version: 'v0.66.0' })).toBe(
      'dmg-ui v0.66.0',
    );
    expect(packageLine({ name: 'dmg-core', version: 'dmg-core v0.34.0' })).toBe(
      'dmg-core v0.34.0',
    );
    expect(packageLine({ name: 'dmg-ui', version: '0a1b2c3d' })).toBe(
      'dmg-ui 0a1b2c3d',
    );
  });
});

describe('сосед на другом сервере', () => {
  const far = app('mail', { page: false, away: true });
  const server: SystemMap = {
    ...map,
    apps: [app('club', { clients: { mail: '1.0.0' } }), far],
    checked: { at: '2030-01-02T03:04:05Z', divergences: [] },
  };

  test('версии сервиса нет и не ждут: сказано, где он', () => {
    expect(versionNote(far, true)).toBeUndefined();
    expect(versionLine(far, true)).toBe(
      'Стоит на другом сервере: видно только то, к чему обращаются отсюда.',
    );
    expect(pairVersions(server, 'club', 'mail')).toEqual([
      'Версия клиента у «club»: 1.0.0',
    ]);
  });

  test('легенде «устройство не описано» он не повод', () => {
    expect(undescribed(server)).toBe(false);
    expect(undescribed(map)).toBe(true);
  });
});

describe('чего вид не говорит', () => {
  test('обращения из фронтенда или выключенного канала — «показано не всё»', () => {
    const pair = ['club', 'shop'] as const;
    expect(partial(map, 'back', none, pair)).toBe(true);
    expect(partial(map, 'both', none, pair)).toBe(false);
    expect(partial(map, 'both', new Set(['club/web']), pair)).toBe(true);
    expect(partial(map, 'back', none, ['shop', 'club'])).toBe(false);
  });

  test('«показано не всё» — об этой паре, а не о соседней с тем же концом', () => {
    const links = [
      link('club/members', 'shop/orders', 'o/get'),
      link('club/ui/a', 'bus/post', 'p/send'),
      link('shop/orders', 'bus/post', 'p/send'),
    ];
    const bus = app('bus', { modules: [part('bus/post')] });
    const apps = [...map.apps.filter(({ key }) => key !== 'bus'), bus];
    const three = { ...map, apps, links };
    expect(partial(three, 'back', none, ['club', 'bus'])).toBe(true);
    expect(partial(three, 'back', none, ['club', 'shop'])).toBe(false);
    expect(partial(three, 'back', none, ['shop', 'bus'])).toBe(false);
  });

  test('бэкенд и фронтенд зовут одно действие — всё равно «показано не всё»', () => {
    const links = [
      link('club/members', 'shop/orders', 'o/place'),
      link('club/ui/a', 'shop/orders', 'o/place'),
    ];
    const same = { ...map, links };
    const pair = ['club', 'shop'] as const;
    expect(partial(same, 'back', none, pair)).toBe(true);
    expect(partial(same, 'both', none, pair)).toBe(false);
  });

  test('записанные зависимости приложения — только с чужими модулями', () => {
    const inner = { from: 'shop/stock', to: 'shop/orders' };
    const outer = { from: 'shop/orders', to: 'club/members' };
    const tied = { ...map, declared: [inner, outer] };
    const ends = { shop: [[], [outer]], club: [[outer], []], bus: [[], []] };
    for (const [key, [users, bases]] of Object.entries(ends)) {
      expect(appTies(tied, key)).toEqual({ users, bases } as never);
    }
  });

  test('страниц рядом нет — ссылок на них нет, приложение описано', () => {
    const [shop, , bus] = map.apps as [MapApp, MapApp, MapApp];
    expect([hasPage(map, shop), hasPage(map, bus)]).toEqual([true, false]);
    const alone: SystemMap = { ...map, pages: false };
    expect(hasPage(alone, shop)).toBe(false);
    expect(versionLine(shop, false, true)).toBe('');
  });

  test('записанные зависимости части — в обе стороны', () => {
    const tied = {
      ...map,
      declared: [
        { from: 'shop/stock', to: 'shop/orders' },
        { from: 'shop/orders', to: 'club/members' },
      ],
    };
    expect(declaredTies(tied, 'shop/orders')).toEqual({
      users: ['shop/stock'],
      bases: ['club/members'],
    });
  });

  test('номера клиента и сервиса разные — сказано, что так бывает', () => {
    const lines = (client: string, version = 'v1.2.0') => {
      const shop = app('shop', { version });
      const club = app('club', { clients: { shop: client } });
      const checked = { at: '2030-01-02T03:04:05Z' };
      const one = { ...map, apps: [shop, club], checked };
      return pairVersions(one, 'club', 'shop');
    };
    expect(lines('v1.3.0').at(-1)).toBe(
      'Номера могут не совпадать: клиент и сервис обновляют отдельно.',
    );
    expect(lines('1.2.0')).toHaveLength(2);
    expect(lines('v1.2.0', '1.2.0 · 0a1b2c3d')).toHaveLength(2);
  });
});
