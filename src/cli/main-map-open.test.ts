import { describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { MANIFEST_SHAPE } from '../system/server-manifest';
import { SNAPSHOT_SHAPE } from '../system/server-snapshot';
import { graph, module, node } from '../system/system-map.test-kit';

/**
 * Открытая сборка `dmg-core map … --open`: страницы для сети собраны из
 * названных полей. Всему, чему в сеть нельзя, образец даёт метку
 * `zzleak` либо редкий номер порта.
 */

const MAIN = join(import.meta.dir, 'main.ts');
const MARK = 'zzleak';
const PORTS = [48121, 48122, 48123, 48124, 48125, 48126];

const MANIFEST = {
  name: 'zzleak-server',
  instances: {
    // Снятые стоят первыми: ни номера, ни подписи от них остаться не должно.
    'zzleak-old': {
      graph: 'zzleak-old-repo',
      processes: { 'zzleak-old': [48125] },
      sites: [{ domain: 'zzleak-old.example', paths: ['/'], open: true }],
      retiring: true,
    },
    'zzleak-shop-old': {
      app: 'shop',
      graph: 'zzleak-shop-repo',
      retiring: true,
    },
    'zzleak-shop': {
      app: 'shop',
      graph: 'zzleak-shop-repo',
      processes: { 'zzleak-shop': [48121] },
      sites: [
        { domain: 'open.example', paths: ['/', '/zzleak-api/'], open: true },
        { domain: 'open.example', paths: ['/zzleak-more'], open: true },
        { domain: 'zzleak-closed.example', paths: ['/zzleak-hook'] },
      ],
      needs: ['zzleak-mail'],
    },
    'zzleak-shop-two': {
      app: 'shop',
      graph: 'zzleak-shop-repo',
      processes: { 'zzleak-shop-two': [48126] },
    },
    'zzleak-club': {
      app: 'club',
      graph: 'zzleak-club-repo',
      processes: { 'zzleak-club': [] },
      needs: ['shop', 'bus', 'far'],
    },
    bus: {
      title: 'Шина',
      description: 'Доставляет события',
      processes: { 'zzleak-bus.service': [48122] },
    },
  },
  external: {
    'zzleak-mail': 'zzleak Почта',
    // сосед на другом сервере: имя идёт в сеть из графа, подпись — нет
    far: 'zzleak Дальний',
    'zzleak-far-old': 'zzleak Дальний под снос',
  },
  ports: { '48123': 'zzleak-ssh' },
};

const SNAPSHOT = {
  at: '2030-01-02T03:04:05Z',
  processes: { 'zzleak-shop': false, 'zzleak-extra': true },
  ports: [48121, 48124],
  outside: [48124],
  sites: [{ domain: 'zzleak-extra.example', paths: ['/zzleak-extra'] }],
  watched: ['zzleak-watched'],
  versions: {
    'zzleak-shop': '1.2.0',
    'zzleak-club': '0a1b2c3d',
    bus: 'dmg-core v0.35.0',
    'zzleak-old': 'zzleak v9.9.9',
  },
  clients: {
    'zzleak-club': {
      'zzleak-shop': 'v1.0.0',
      'zzleak-old': 'zzleak v7.7.7',
      far: 'v2.0.0',
    },
  },
  packages: { 'zzleak-shop': { 'zzleak-pkg': 'zzleak v8.8.8' } },
};

/** Всё в образце без метки — то, что в сеть идти может */
const OPEN = new Set([
  ...['shop', 'club', 'bus', 'Шина', 'Доставляет события', 'open.example'],
  ...['2030-01-02T03:04:05Z', '1.2.0', '0a1b2c3d', 'dmg-core v0.35.0'],
  // путь «/» не выдаёт ничего: в сеть идёт только домен
  ...['/', 'v1.0.0', 'far', 'v2.0.0'],
]);

/** Свойства узла, каких страница не читает, и лишнее внутри читаемых */
const HIDDEN = {
  settings: { BOT_TOKEN: 'zzleak-setting' },
  route: '/zzleak-route',
  output: { type: 'object', description: 'zzleak-output' },
};

/** Лишнее в глубине свойств, которые страница читает */
const LOOSE = [
  node('process', 'shop/orders/way', { stages: ['stage'] }),
  node('processStage', 'shop/orders/stage', {
    who: [{ name: 'buyer', label: 'Покупатель', note: 'zzleak-who' }],
    outcomes: [{ name: 'done', label: 'Готово', note: 'zzleak-outcome' }],
    nested: [
      {
        process: 'shop/orders/way',
        outcomes: [{ name: 'done', to: 'next', note: 'zzleak-nested' }],
        note: 'zzleak-nested-way',
      },
    ],
  } as object),
  node('event', 'shop/orders/paid', {
    payload: {
      type: 'object',
      properties: { sum: { description: 'Сумма', default: 'zzleak-sum' } },
    },
  } as object),
  node('action', 'shop/orders/press', { effect: { note: 'zzleak-effect' } }),
];

/** Экраны клуба в одном канале */
const SCREENS = [
  node('uiApp', 'bot', {}, 'Бот'),
  node('uiSet', 'ui'),
  node('uiModule', 'ui/work', {}, 'Работа'),
  node('story', 'ui/work/see'),
  node('screen', 'ui/work/list', {}, 'Список'),
];

function shop() {
  const nodes = module('shop', 'orders', ['place', 'q:get', 'e:placed']);
  const extra = nodes.map((one) => ({
    ...one,
    visible: 'zzleak-visible',
    provider: 'zzleak-provider',
    source: 'zzleak-source',
    props: {
      ...one.props,
      ...HIDDEN,
      ...(one.kind === 'useCase'
        ? {
            callers: ['user'],
            policy: {
              label: 'Покупатель',
              op: 'anyOf',
              denyMessage: 'zzleak-deny',
              rules: [{ label: 'Покупатель', name: 'zzleak-rule' }],
            },
            input: {
              type: 'object',
              properties: {
                item: { description: 'Товар', default: 'zzleak-default' },
              },
            },
          }
        : {}),
    },
  }));
  return graph('shop', 'Магазин', [
    ...extra,
    ...module('shop', 'stock', ['q:left']),
    ...module('shop', 'cellar', ['q:deep']),
    ...LOOSE,
    node('notification', 'shop/orders/done', {
      recipients: { from: 'data', input: { who: 'zzleak-input' } },
      audience: ['Покупателю'],
    } as object),
    node('job', 'shop/orders/sweep', {
      schedule: { kind: 'daily', hour: 3, note: 'zzleak-schedule' },
    } as object),
  ]);
}

function club() {
  return graph(
    'club',
    'Клуб',
    [
      ...module('club', 'members', ['join']),
      ...module('club', 'orders', ['place'], {
        external: true,
        ownerApp: 'shop',
      }),
      ...module('club', 'archive', ['dig'], {
        external: true,
        ownerApp: 'zzleak-old',
      }),
      ...module('club', 'wires', ['ring'], { external: true, ownerApp: 'bus' }),
      ...module('club', 'post', ['send'], { external: true, ownerApp: 'far' }),
      // без `ownerApp`: хозяин по имени — и хозяин неизвестен
      ...module('club', 'stock', ['q:left'], { external: true }),
      ...module('club', 'lost', ['find'], { external: true }),
      ...SCREENS,
    ],
    [
      ['bot', 'includes', 'ui/work/see'],
      ['ui/work/list', 'reads', 'club/stock/left'],
      ['club/members/join', 'calls', 'club/wires/ring'],
      ['club/members/join', 'calls', 'club/post/send'],
      ['club/members/join', 'calls', 'club/lost/find'],
      ['club/members/join', 'calls', 'club/orders/place'],
      ['club/members/join', 'calls', 'club/archive/dig'],
      // только записаны: к живому соседу — на карту, к снятому — нет
      ['club/members', 'dependsOn', 'club/stock'],
      ['club/members', 'dependsOn', 'club/archive'],
    ],
  );
}

/** Документ с лишним на каждом уровне */
function document(doc: ReturnType<typeof graph>): string {
  return JSON.stringify({
    format: 1,
    ...doc,
    app: { ...doc.app, build: 'zzleak-build' },
    providers: [
      {
        name: 'demo',
        version: 'zzleak-provider-version',
        nodeKinds: [
          { kind: 'app', label: 'Приложение', description: '', icon: MARK },
        ],
        edgeKinds: [],
      },
    ],
    externals: ['zzleak/EXTERNAL'],
    secret: 'zzleak-top',
    edges: doc.edges.map((edge) => ({
      ...edge,
      provider: 'zzleak-edge',
      props: { note: 'zzleak-edge-prop' },
    })),
  });
}

const temp = useTempDir('dmg-core-map-open-');
const BUILD = [
  ...['server.json', '--graphs', 'graphs', '--out', 'site'],
  ...['--snapshot', 'snapshot.json'],
];

/** Сборка настоящей командой; отдаёт путь каталога страниц */
function build(...flags: string[]): string {
  const write = (name: string, text: string) =>
    writeFileSync(temp().file(name), text);
  write('server.json', JSON.stringify(MANIFEST));
  write('snapshot.json', JSON.stringify(SNAPSHOT));
  mkdirSync(temp().file('graphs'));
  write('graphs/zzleak-shop.json', document(shop()));
  write('graphs/zzleak-club.json', document(club()));
  write('graphs/zzleak-shop-two.json', document(shop()));
  write('graphs/zzleak-shop-old.json', document(shop()));
  const wires = { external: true, ownerApp: 'bus' };
  const far = { external: true, ownerApp: 'far' };
  const gone = { external: true, ownerApp: 'zzleak-far-old' };
  const live = { external: true, ownerApp: 'shop' };
  const old = graph(
    'zzleak-old',
    'zzleak Старое',
    [
      ...module('zzleak-old', 'archive', ['dig']),
      ...module('zzleak-old', 'wires', ['ring'], wires, 'zzleak Провода'),
      ...module('zzleak-old', 'pigeons', ['fly'], gone, 'zzleak Голуби'),
      // у дальнего соседа, которого зовёт и живой, — свой, никому не видный
      ...module('zzleak-old', 'zzleak-safe', ['open'], far, 'zzleak Сейф'),
      ...module('zzleak-old', 'stock', ['get'], live, 'zzleak Склад'),
    ],
    [
      ['zzleak-old/archive/dig', 'calls', 'zzleak-old/wires/ring'],
      ['zzleak-old/archive/dig', 'calls', 'zzleak-old/pigeons/fly'],
      ['zzleak-old/archive/dig', 'calls', 'zzleak-old/zzleak-safe/open'],
      // снятый записал зависимость от живого: на карту она не идёт
      ['zzleak-old/archive', 'dependsOn', 'zzleak-old/stock'],
    ],
  );
  write('graphs/zzleak-old.json', document(old));
  const proc = Bun.spawnSync(['bun', MAIN, 'map', ...BUILD, ...flags], {
    cwd: temp().path,
  });
  expect(proc.stderr.toString()).toBe('');
  expect(proc.exitCode).toBe(0);
  const open = proc.stdout.toString().includes('сборка для сети');
  expect(open).toBe(flags.includes('--open'));
  return temp().file('site');
}

/** Все записанные файлы, пути от корня каталога */
function files(root: string, at = ''): string[] {
  return readdirSync(join(root, at))
    .flatMap((name) => {
      const path = at ? `${at}/${name}` : name;
      return statSync(join(root, path)).isDirectory()
        ? files(root, path)
        : [path];
    })
    .sort();
}

const read = (site: string, path: string) =>
  readFileSync(join(site, path), 'utf8');

function dataOf(html: string, id: 'system' | 'graph'): unknown {
  const found = new RegExp(
    `<script type="application/json" id="${id}">(.*?)</script>`,
    's',
  ).exec(html);
  return JSON.parse(found?.[1] ?? '');
}

/** Что каждый файл говорит о себе: открытый или нет */
function signs(site: string): (true | undefined)[] {
  return files(site).map((path) => {
    const id = path === 'index.html' ? 'system' : 'graph';
    return (dataOf(read(site, path), id) as { open?: true }).open;
  });
}

/** Пути всех ключей; `records` — где ключи не названы формой, а данные */
function keys(value: unknown, records: readonly string[] = []): string[] {
  const found = new Set<string>();
  const walk = (one: unknown, path: string) => {
    if (Array.isArray(one)) {
      for (const item of one) walk(item, `${path}[]`);
    } else if (typeof one === 'object' && one !== null) {
      for (const [name, inner] of Object.entries(one)) {
        const key = records.includes(path) ? '*' : name;
        const next = path ? `${path}.${key}` : key;
        found.add(next);
        walk(inner, next);
      }
    }
  };
  walk(value, '');
  return [...found].sort();
}

/** Метки и порты, найденные в файле */
function leaks(text: string): (string | number)[] {
  const ports = PORTS.filter((port) =>
    new RegExp(`(?<![\\w.+/])${port}(?![\\w+=])`).test(text),
  );
  return [...(text.match(/[\w .-]*zzleak[\w .-]*/gi) ?? []), ...ports];
}

interface Shape {
  readonly entries?: Readonly<Record<string, Shape>>;
  readonly key?: Shape;
  readonly value?: Shape;
  readonly item?: Shape;
  readonly wrapped?: Shape;
}

/** Идёт по схеме и образцу вместе: незаполненные пути и значения листьев */
function fill(
  shape: Shape,
  sample: unknown,
  path: string,
  out: { readonly empty: string[]; readonly values: unknown[] },
): void {
  if (shape.wrapped) {
    fill(shape.wrapped, sample, path, out);
    return;
  }
  const parts: [Shape, unknown, string][] = [];
  if (shape.entries) {
    for (const [name, inner] of Object.entries(shape.entries)) {
      const own = (sample as Record<string, unknown> | undefined)?.[name];
      parts.push([inner, own, `${path}.${name}`]);
    }
  } else if (shape.item) {
    const list = (sample as unknown[] | undefined) ?? [];
    for (const one of list.length > 0 ? list : [undefined]) {
      parts.push([shape.item, one, `${path}.*`]);
    }
  } else if (shape.key && shape.value) {
    const list = Object.entries((sample as object | undefined) ?? {});
    for (const [name, one] of list.length > 0 ? list : [[]]) {
      parts.push([shape.key, name, `${path}.*~`]);
      parts.push([shape.value, one, `${path}.*`]);
    }
  } else {
    if (sample === undefined) out.empty.push(path);
    else out.values.push(sample);
    return;
  }
  // Поле у одних объектов есть, у других нет: заполнено, если есть хоть где.
  for (const [inner, own, at] of parts) fill(inner, own, at, out);
}

/** Пути, не заполненные нигде в образце */
function unfilled(shape: unknown, sample: unknown) {
  const out = { empty: [] as string[], values: [] as unknown[] };
  fill(shape as Shape, sample, '', out);
  const seen = new Set<string>();
  const paths = (value: unknown, at: Shape, path: string) => {
    if (value === undefined) return;
    if (at.wrapped) {
      paths(value, at.wrapped, path);
    } else if (at.entries) {
      for (const [name, inner] of Object.entries(at.entries)) {
        paths(
          (value as Record<string, unknown>)[name],
          inner,
          `${path}.${name}`,
        );
      }
    } else if (at.item) {
      for (const one of value as unknown[]) paths(one, at.item, `${path}.*`);
    } else if (at.key && at.value) {
      for (const [name, one] of Object.entries(value as object)) {
        paths(name, at.key, `${path}.*~`);
        paths(one, at.value, `${path}.*`);
      }
    } else seen.add(path);
  };
  paths(sample, shape as Shape, '');
  return {
    empty: [...new Set(out.empty)].filter((path) => !seen.has(path)),
    values: out.values,
  };
}

describe('dmg-core map --open', () => {
  test('образец заполняет каждое поле манифеста и снимка, открытое — названо', () => {
    for (const [shape, sample] of [
      [MANIFEST_SHAPE, MANIFEST],
      [SNAPSHOT_SHAPE, SNAPSHOT],
    ] as const) {
      const { empty, values } = unfilled(shape, sample);
      expect(empty).toEqual([]);
      const unmarked = values.filter((value) => {
        if (typeof value === 'boolean') return false;
        const text = String(value);
        return !(
          text.includes(MARK) ||
          OPEN.has(text) ||
          PORTS.includes(Number(value))
        );
      });
      expect(unmarked).toEqual([]);
    }
  });

  test('ни метки, ни порта в готовых файлах; снятое не оставляет следа', () => {
    const site = build('--open');
    for (const path of files(site)) {
      expect([path, leaks(read(site, path))]).toEqual([path, []]);
    }
    const card = JSON.stringify(dataOf(read(site, 'index.html'), 'system'));
    // копия модуля снятого приложения — часть открытого графа соседа, не карты
    expect(card).not.toContain('archive');
    expect(card).not.toContain('dig');
    expect(card.split('open.example')).toHaveLength(2);
    // свой модуль на карте, даже если к нему никто не обращается
    expect(card).toContain('"shop/cellar"');
    expect(card).toContain('dmg-core v0.35.0');
    expect(card).toContain('"wires"');
    // сосед на другом сервере — под именем из графа
    expect(card).toContain('"label":"far"');
    expect(card).toContain('"v2.0.0"');
    expect(card).toContain('Магазин (2)');
    expect(card).not.toContain('shop~3');
    expect(read(site, 'club/index.html')).toContain('club/archive/dig');
  });

  test('каждый файл открытой сборки говорит, что он открытый', () => {
    expect(signs(build('--open'))).toEqual([true, true, true, true]);
  });

  test('без --open те же метки на месте: поиск их видит', () => {
    const site = build();
    const found = leaks(read(site, 'index.html'));
    expect(found).toContain('zzleak-server');
    expect(found).toContain(48121);
    expect(leaks(read(site, 'shop/index.html'))).toContain('zzleak-route');
    expect(files(site)).toContain('zzleak-old/index.html');
    expect([...new Set(signs(site))]).toEqual([undefined]);
  });

  test('состав открытой карты — ровно эти ключи', () => {
    const data = dataOf(read(build('--open'), 'index.html'), 'system') as {
      order: unknown;
      circles: unknown;
      notes: unknown;
      apps: { processes: unknown; needs: unknown }[];
    };
    expect(keys(data, ['apps[].clients'])).toEqual([
      'apps',
      'apps[].about',
      'apps[].addresses',
      'apps[].channels',
      'apps[].channels[].key',
      'apps[].channels[].label',
      'apps[].channels[].parts',
      'apps[].clients',
      'apps[].clients.*',
      'apps[].key',
      'apps[].label',
      'apps[].modules',
      'apps[].modules[].about',
      'apps[].modules[].counts',
      'apps[].modules[].counts.commands',
      'apps[].modules[].counts.events',
      'apps[].modules[].counts.jobs',
      'apps[].modules[].counts.queries',
      'apps[].modules[].key',
      'apps[].modules[].label',
      'apps[].modules[].node',
      'apps[].needs',
      'apps[].page',
      'apps[].processes',
      'apps[].screens',
      'apps[].screens[].about',
      'apps[].screens[].counts',
      'apps[].screens[].counts.screens',
      'apps[].screens[].key',
      'apps[].screens[].label',
      'apps[].screens[].node',
      'apps[].version',
      'checked',
      'checked.at',
      'circles',
      'declared',
      'declared[].from',
      'declared[].to',
      'links',
      'links[].from',
      'links[].to',
      'links[].uses',
      'links[].uses[].by',
      'links[].uses[].by[].label',
      'links[].uses[].by[].word',
      'links[].uses[].how',
      'links[].uses[].label',
      'links[].uses[].op',
      'notes',
      'open',
      'order',
    ]);
    expect([data.order, data.circles, data.notes]).toEqual([[], [], []]);
    expect(data.apps.flatMap((app) => [app.processes, app.needs])).toEqual(
      data.apps.flatMap(() => [[], []]),
    );
  });

  test('состав открытой страницы приложения — ровно эти ключи', () => {
    const data = dataOf(read(build('--open'), 'shop/index.html'), 'graph');
    expect(keys(data)).toEqual([
      'app',
      'app.name',
      'app.version',
      'edges',
      'nodes',
      'nodes[].description',
      'nodes[].id',
      'nodes[].kind',
      'nodes[].label',
      'nodes[].parent',
      'nodes[].props',
      'nodes[].props.audience',
      'nodes[].props.callers',
      'nodes[].props.external',
      'nodes[].props.input',
      'nodes[].props.input.properties',
      'nodes[].props.input.properties.item',
      'nodes[].props.input.properties.item.description',
      'nodes[].props.nested',
      'nodes[].props.nested[].outcomes',
      'nodes[].props.nested[].outcomes[].name',
      'nodes[].props.nested[].outcomes[].to',
      'nodes[].props.nested[].process',
      'nodes[].props.outcomes',
      'nodes[].props.outcomes[].label',
      'nodes[].props.outcomes[].name',
      'nodes[].props.payload',
      'nodes[].props.payload.properties',
      'nodes[].props.payload.properties.sum',
      'nodes[].props.payload.properties.sum.description',
      'nodes[].props.policy',
      'nodes[].props.policy.label',
      'nodes[].props.policy.op',
      'nodes[].props.policy.rules',
      'nodes[].props.policy.rules[].label',
      'nodes[].props.recipients',
      'nodes[].props.recipients.from',
      'nodes[].props.schedule',
      'nodes[].props.schedule.hour',
      'nodes[].props.schedule.kind',
      'nodes[].props.stages',
      'nodes[].props.type',
      'nodes[].props.who',
      'nodes[].props.who[].label',
      'nodes[].props.who[].name',
      'open',
      'providers',
      'providers[].edgeKinds',
      'providers[].name',
      'providers[].nodeKinds',
      'providers[].nodeKinds[].description',
      'providers[].nodeKinds[].kind',
      'providers[].nodeKinds[].label',
    ]);
  });

  test('записаны ровно карта и страницы неснятых приложений', () => {
    expect(files(build('--open'))).toEqual([
      'club/index.html',
      'index.html',
      'shop/index.html',
      'shop~2/index.html',
    ]);
  });

  test('одна карта для сети: страниц нет, приложения описаны как были', () => {
    const site = build('--open', '--no-pages');
    expect(files(site)).toEqual(['index.html']);
    const html = read(site, 'index.html');
    expect(leaks(html)).toEqual([]);
    const { apps, pages } = dataOf(html, 'system') as {
      apps: { key: string; page: boolean }[];
      pages: unknown;
    };
    expect(pages).toBe(false);
    const described = apps.filter(({ page }) => page).map(({ key }) => key);
    expect(described.sort()).toEqual(['club', 'shop', 'shop~2']);
  });
});
