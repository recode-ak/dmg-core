import { describe, expect, test } from 'bun:test';
import type {
  MapApp,
  MapLink,
  MapUse,
  SystemMap,
} from '../system/system-map.types';
import {
  arrows,
  boardRows,
  hiddenEnds,
  neededBy,
  neighbours,
  readState,
  settle,
  shownApps,
  stateHash,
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
  notes: [],
};

const none = new Set<string>();
const keys = (view: Parameters<typeof shownApps>[1], off = none) =>
  shownApps(map, view, off).map(({ app, modules, screens }) => [
    app.key,
    [...modules, ...screens].map((one) => one.key),
  ]);

describe('что видно на карте', () => {
  test('«Бэк» — части сервера и все приложения, разделов нет', () => {
    expect(keys('back')).toEqual([
      ['shop', ['shop/orders', 'shop/stock']],
      ['club', ['club/members']],
      ['bus', []],
    ]);
  });

  test('«Фронт» — приложения для людей, частей сервера нет', () => {
    expect(keys('front')).toEqual([['club', ['club/ui/a', 'club/ui/b']]]);
  });

  test('выключенный канал убирает разделы, не бывающие в другом', () => {
    expect(keys('front', new Set(['club/web']))).toEqual([
      ['club', ['club/ui/a']],
    ]);
    expect(keys('front', new Set(['club/web', 'club/bot']))).toEqual([
      ['club', []],
    ]);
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
    expect(arrows(map, 'front', none)).toEqual([]);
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
      const state = { view: 'front' as const, off: new Set(['a/b c']), select };
      expect(readState(stateHash(state))).toEqual(state);
    }
  });

  test('чужой вид — вид по умолчанию', () => {
    expect(readState('#view=x').view).toBe('back');
  });

  test('переход к части меняет вид, только если её в нём не видно', () => {
    expect(viewFor('back', 'shop/orders', map)).toBe('back');
    expect(viewFor('front', 'club/ui/a', map)).toBe('front');
    expect(viewFor('front', 'shop/orders', map)).toBe('both');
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
});

describe('обращения, которых в виде не видно', () => {
  const hidden = (
    view: 'back' | 'front' | 'both',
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

  test('в «Бэке» — те, кто обращается только из экранов', () => {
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

  test('во «Фронте» не видно никого — названы все', () => {
    expect(hidden('front', none)).toEqual({ byView: ['club'], byChannel: [] });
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

  test('снимается во «Фронте» и при выключенных каналах, убравших стрелку', () => {
    expect(settle(map, { view: 'front', off: none, select: pair })).toEqual({
      view: 'front',
      off: none,
    });
    const only: SystemMap = {
      ...map,
      links: [link('club/ui/b', 'shop/stock', 's/take')],
    };
    const off = new Set(['club/web']);

    expect(settle(only, { view: 'both', off, select: pair })).toEqual({
      view: 'both',
      off,
    });
  });

  test('часть и приложение не снимаются', () => {
    const state = { view: 'front' as const, off: none, select: { app: 'bus' } };

    expect(settle(map, state)).toEqual(state);
  });
});
