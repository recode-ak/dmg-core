import { describe, expect, test } from 'bun:test';
import type { WebNode } from '../web/graph/web-graph.types';
import { buildSystemMap, type SystemMap } from './system-map';
import {
  graph,
  type Link,
  manifest,
  module,
  node,
} from './system-map.test-kit';

/** Сервис задач: модуль `tasks` с командой, запросом и событием. */
const shop = () =>
  graph(
    'shop',
    'Лавка',
    module('shop', 'tasks', ['take', 'q:list', 'e:taken'], {}, 'Задачи'),
  );

/** Клиент с внешним модулем `tasks` и своим модулем `desk`. */
function club(
  links: readonly Link[] = [['club/desk/plan', 'calls', 'club/tasks/take']],
  external: Parameters<typeof module>[3] = { external: true },
  ops: readonly string[] = ['take', 'q:list', 'e:taken'],
) {
  return graph(
    'club',
    'Клуб',
    [
      ...module('club', 'desk', ['plan'], {}, 'Стол'),
      ...module('club', 'tasks', ops, external, 'Задачи'),
    ],
    links,
  );
}

const APPS = { club: { graph: 'club' }, shop: { graph: 'shop' } };

const between = (map: SystemMap) =>
  map.links.map((link) => `${link.from} > ${link.to}`);

const uses = (map: SystemMap) =>
  map.links.flatMap((link) =>
    link.uses.map((use) => `${use.how}: ${use.label}`),
  );

describe('хозяин внешнего модуля', () => {
  test('без ownerApp находится по имени и помечен так', () => {
    const map = buildSystemMap(manifest(APPS), { club: club(), shop: shop() });
    expect(between(map)).toEqual(['club/desk > shop/tasks']);
    expect(map.links[0]?.byName).toBe(true);
    expect(map.links[0]?.uses).toEqual([
      {
        op: 'tasks/take',
        label: 'take',
        how: 'просит сделать',
        by: [{ label: 'plan', word: 'Действие' }],
      },
    ]);
    expect(map.notes).toEqual([]);
  });

  test('тёзки разного вида обращаются оба, один и тот же — один раз', () => {
    const { nodes, edges, ...rest } = club([
      ['club/desk/plan', 'calls', 'club/tasks/take'],
      ['club/desk/plan', 'calls', 'club/tasks/take'],
      ['club/desk/nightly', 'calls', 'club/tasks/take'],
    ]);
    const nightly = node('job', 'club/desk/nightly', {}, 'plan');
    const map = buildSystemMap(manifest(APPS), {
      club: { ...rest, edges, nodes: [...nodes, nightly] },
      shop: shop(),
    });
    expect(map.links[0]?.uses[0]?.by).toEqual([
      { label: 'plan', word: 'Действие' },
      { label: 'plan', word: 'Программа делает по расписанию' },
    ]);
  });

  test('двойник по имени: хозяин не назван, связь не теряется', () => {
    const twin = graph(
      'twin',
      'Двойник',
      module('twin', 'tasks', ['take', 'q:list', 'e:taken']),
    );
    const map = buildSystemMap(manifest({ ...APPS, twin: { graph: 'twin' } }), {
      club: club(),
      shop: shop(),
      twin,
    });
    expect(between(map)).toEqual(['club/desk > ?/tasks']);
    expect(map.apps.at(-1)?.label).toBe('Хозяин не назван');
    expect(map.apps.find((app) => app.key === '?')?.modules[0]?.label).toBe(
      'Задачи',
    );
    expect(map.notes).toEqual([
      'Клуб → «Задачи»: хозяин не назван — такой модуль есть у нескольких: Лавка, Двойник',
    ]);
  });

  test('из двух тёзок — тот, у кого есть все нужные операции', () => {
    const twin = graph('twin', 'Двойник', module('twin', 'tasks', ['other']));
    const map = buildSystemMap(manifest({ ...APPS, twin: { graph: 'twin' } }), {
      club: club(),
      shop: shop(),
      twin,
    });
    expect(between(map)).toEqual(['club/desk > shop/tasks']);
    expect(map.links[0]?.byName).toBe(true);
  });

  test('ownerApp в свойствах узла сильнее двойника', () => {
    const twin = graph('twin', 'Двойник', module('twin', 'tasks', ['take']));
    const map = buildSystemMap(manifest({ ...APPS, twin: { graph: 'twin' } }), {
      club: club(undefined, { external: true, ownerApp: 'twin' }),
      shop: shop(),
      twin,
    });
    expect(between(map)).toEqual(['club/desk > twin/tasks']);
    expect(map.links[0]?.byName).toBeUndefined();
    expect(map.notes).toEqual([]);
  });

  test('ownerApp, которого нет в манифесте, — хозяин не найден', () => {
    const map = buildSystemMap(manifest(APPS), {
      club: club(undefined, { external: true, ownerApp: 'gone' }),
      shop: shop(),
    });
    expect(between(map)).toEqual(['club/desk > ?/tasks']);
    expect(map.notes).toEqual([
      'Клуб → «Задачи»: хозяин не найден — приложения «gone» нет в манифесте',
    ]);
  });

  test('никто не назван и по имени нет', () => {
    const map = buildSystemMap(manifest({ club: { graph: 'club' } }), {
      club: club(),
    });
    expect(between(map)).toEqual(['club/desk > ?/tasks']);
    expect(map.notes).toEqual([
      'Клуб → «Задачи»: хозяин не назван — такого модуля ни у кого нет',
    ]);
  });

  test('у хозяина нет операции: клиент знает лишнее, связь остаётся', () => {
    const map = buildSystemMap(manifest(APPS), {
      club: club(
        [['club/desk/plan', 'calls', 'club/tasks/drop']],
        { external: true },
        ['drop'],
      ),
      shop: shop(),
    });
    expect(between(map)).toEqual(['club/desk > shop/tasks']);
    expect(map.notes).toEqual([
      'Клуб обращается к «drop» (Задачи), а у приложения Лавка такого нет: клиент знает то, чего в сервисе нет',
    ]);
  });

  test('два экземпляра хозяина: связь к обоим, свои ключи и подписи', () => {
    const map = buildSystemMap(
      manifest({
        ...APPS,
        'shop-2': { app: 'shop', graph: 'shop' },
      }),
      { club: club(), shop: shop(), 'shop-2': shop() },
    );
    expect(between(map)).toEqual([
      'club/desk > shop/tasks',
      'club/desk > shop~2/tasks',
    ]);
    expect(map.links.every((link) => link.anyInstance)).toBe(true);
    expect(map.apps.map((app) => [app.key, app.label])).toEqual([
      ['club', 'Клуб'],
      ['shop', 'Лавка (shop)'],
      ['shop~2', 'Лавка (shop-2)'],
    ]);
  });

  test('хозяин без графа получает часть по описанию клиента', () => {
    const map = buildSystemMap(
      manifest({ club: { graph: 'club' }, shop: { title: 'Лавка' } }),
      { club: club(undefined, { external: true, ownerApp: 'shop' }) },
    );
    expect(between(map)).toEqual(['club/desk > shop/tasks']);
    expect(map.apps[1]?.modules.map((part) => part.label)).toEqual(['Задачи']);
    expect(map.apps[1]?.page).toBe(false);
  });
});

describe('сосед на другом сервере', () => {
  const owned = { external: true, ownerApp: 'mail' };
  const alone = (
    fields: Record<string, unknown> = {},
    links?: readonly Link[],
  ) =>
    buildSystemMap(
      manifest(
        { club: { graph: 'club', ...fields } },
        { mail: 'Почта', other: 'Другое' },
      ),
      { club: club(links, owned) },
    );

  test('приложения нет, имя есть в external: узел за границей сервера', () => {
    const map = alone();

    expect(between(map)).toEqual(['club/desk > mail/tasks']);
    expect(map.apps.slice(1)).toEqual([
      {
        ...{ key: 'mail', label: 'Почта', away: true, page: false },
        modules: [
          {
            ...{ key: 'mail/tasks', node: 'club/tasks' },
            ...{ label: 'Задачи', about: 'Про Задачи' },
          },
        ],
        ...{ screens: [], channels: [] },
        ...{ processes: [], addresses: [], needs: [] },
      },
    ]);
    expect(map.notes).toEqual([]);
    expect(map.links[0]?.byName).toBeUndefined();
    expect(map.links[0]?.anyInstance).toBeUndefined();
    // порядок подъёма — только этого сервера
    expect(map.order).toEqual([['club']]);
  });

  test('зовут двое и разные модули: модули — по одному разу', () => {
    const shared = module('club', 'letters', ['send'], owned, 'Письма');
    const doc = graph(
      'club',
      'Клуб',
      [
        ...module('club', 'desk', ['ask']),
        ...module('club', 'tasks', ['q:list'], owned),
        ...shared,
      ],
      [
        ['club/desk/ask', 'calls', 'club/tasks/list'],
        ['club/desk/ask', 'calls', 'club/letters/send'],
      ],
    );
    const map = buildSystemMap(
      manifest(
        { club: { graph: 'club' }, two: { app: 'club', graph: 'club' } },
        { mail: 'Почта' },
      ),
      { club: doc, two: doc },
    );
    const far = map.apps.find((app) => app.key === 'mail');
    expect(far?.modules.map((part) => part.key)).toEqual([
      'mail/tasks',
      'mail/letters',
    ]);
  });

  test('имя и в needs, и хозяин — один узел, а не два', () => {
    const map = alone({ needs: ['mail', 'other'] });

    expect(map.apps.map((app) => app.key)).toEqual(['club', 'mail']);
    expect(map.apps[0]?.needs).toEqual([
      { key: 'mail', label: 'Почта' },
      { label: 'Другое' },
    ]);
  });

  test('никто не обращается — узла нет, нужда остаётся словами', () => {
    const map = alone({ needs: ['mail'] }, []);

    expect(map.apps.map((app) => app.key)).toEqual(['club']);
    expect(map.apps[0]?.needs).toEqual([{ label: 'Почта' }]);
  });

  test('приложение есть на сервере — external ни при чём', () => {
    const map = buildSystemMap(manifest(APPS, { mail: 'Почта' }), {
      club: club(undefined, { external: true, ownerApp: 'shop' }),
      shop: shop(),
    });

    expect(map.apps.map((app) => app.away)).toEqual([undefined, undefined]);
  });

  test('версия клиента видна, версии сервиса нет — не расхождение', () => {
    const map = buildSystemMap(
      manifest({ club: { graph: 'club' } }, { mail: 'Почта' }),
      { club: club(undefined, owned) },
      {
        at: '2030-01-02T03:04:05Z',
        ...{ processes: {}, ports: [], outside: [], sites: [], watched: [] },
        ...{ versions: {}, packages: {} },
        clients: { club: { mail: 'v1.9.0' } },
      },
    );

    expect(map.apps[0]?.clients).toEqual({ mail: 'v1.9.0' });
    expect(map.apps[1]?.version).toBeUndefined();
    expect(map.checked?.divergences).toEqual([]);
  });
});

describe('что считается обращением', () => {
  const event: Link = ['club/desk/on', 'subscribes', 'club/tasks/taken'];
  const reaction = node('eventReaction', 'club/desk/on');

  test('запрос, подписка и чтение агентом названы своими словами', () => {
    const base = club([
      ['club/desk/plan', 'calls', 'club/tasks/list'],
      event,
      ['club/desk/plan', 'agentReads', 'club/tasks/take'],
    ]);
    const map = buildSystemMap(manifest(APPS), {
      club: { ...base, nodes: [...base.nodes, reaction] },
      shop: shop(),
    });
    expect(uses(map).sort()).toEqual([
      'слушает событие: taken',
      'спрашивает: list',
      'читает для агента: take',
    ]);
  });

  test('не связь: свой модуль, этап пути, публикация, внутренности чужой копии', () => {
    const base = club([
      ['club/desk/plan', 'calls', 'club/desk/plan'],
      ['club/desk/stage', 'performs', 'club/tasks/take'],
      ['club/desk/plan', 'emits', 'club/tasks/taken'],
      ['club/tasks/take', 'calls', 'club/desk/plan'],
    ]);
    const map = buildSystemMap(manifest(APPS), {
      club: {
        ...base,
        nodes: [...base.nodes, node('processStage', 'club/desk/stage')],
      },
      shop: shop(),
    });
    expect(map.links).toEqual([]);
  });
});

describe('экраны', () => {
  const ui = [
    node('uiApp', 'bot', {}, 'Бот'),
    node('uiSet', 'ui'),
    node('uiModule', 'ui/work', {}, 'Работа'),
    node('story', 'ui/work/see'),
    node('screen', 'ui/work/list', {}, 'Список'),
    node('uiModule', 'ui/lost', {}, 'Ничья'),
    node('chatReaction', 'bot/hello', {}, 'Привет'),
  ];
  const base = club([
    ['bot', 'includes', 'ui/work/see'],
    ['ui/work/list', 'reads', 'club/tasks/list'],
    ['bot/hello', 'reads', 'club/tasks/list'],
  ]);
  const map = buildSystemMap(manifest(APPS), {
    club: { ...base, nodes: [...base.nodes, ...ui] },
    shop: shop(),
  });
  const app = map.apps[0];

  test('UI-модуль и сам канал обращаются к серверу', () => {
    expect(between(map).sort()).toEqual([
      'club/ui/bot > shop/tasks',
      'club/ui/ui/work > shop/tasks',
    ]);
  });

  test('разделы разложены по каналам, ничьи — отдельно', () => {
    expect(
      app?.channels.map((channel) => [channel.label, channel.parts]),
    ).toEqual([
      ['Бот', ['club/ui/ui/work', 'club/ui/bot']],
      ['Без канала', ['club/ui/ui/lost']],
    ]);
    expect(app?.screens.map((part) => part.label)).toEqual([
      'Работа',
      'Ничья',
      'Вне UI-модулей',
    ]);
    expect(app?.screens[0]?.node).toBe('ui/work');
    expect(app?.screens[0]?.counts).toEqual({ screens: 1 });
  });
});

describe('приложения', () => {
  test('название, версия, части и их счётчики — из графа', () => {
    const map = buildSystemMap(manifest({ shop: { graph: 'shop' } }), {
      shop: shop(),
    });
    expect(map.apps).toMatchObject([
      {
        key: 'shop',
        label: 'Лавка',
        about: 'Про Лавка',
        version: '1.0.0',
        page: true,
        modules: [
          {
            key: 'shop/tasks',
            node: 'shop/tasks',
            label: 'Задачи',
            counts: { commands: 1, queries: 1, events: 1, jobs: 0 },
          },
        ],
        screens: [],
        channels: [],
      },
    ]);
  });

  test('без графа — узел с названием, процессами, адресами и нуждами', () => {
    const map = buildSystemMap(
      manifest(
        {
          site: {
            title: 'Сайт',
            processes: { web: [80] },
            sites: [{ domain: 'example.com', paths: ['/a/', '/b'] }],
            needs: ['bus', 'mail'],
            retiring: true,
          },
          bus: { title: 'Шина' },
        },
        { mail: 'Почта' },
      ),
      {},
    );
    expect(map.server).toBe('demo');
    expect(map.apps[0]).toEqual({
      key: 'site',
      instance: 'site',
      label: 'Сайт',
      page: false,
      retiring: true,
      modules: [],
      screens: [],
      channels: [],
      processes: [{ name: 'web', ports: [80] }],
      addresses: ['example.com/a/', 'example.com/b'],
      needs: [{ label: 'Шина', key: 'bus' }, { label: 'Почта' }],
    });
  });

  test('порядок подъёма: сначала то, от чего зависят; круг назван', () => {
    const map = buildSystemMap(
      manifest({
        a: { title: 'A', needs: ['b'] },
        b: { title: 'B', needs: ['c'] },
        c: { title: 'C', needs: ['b'] },
        d: { title: 'D' },
      }),
      {},
    );
    expect(map.order).toEqual([['b', 'c', 'd'], ['a']]);
    expect(map.circles).toEqual([['b', 'c']]);
  });

  test('порядок подъёма следует связям графа', () => {
    const map = buildSystemMap(manifest(APPS), { club: club(), shop: shop() });
    expect(map.order).toEqual([['shop'], ['club']]);
    expect(map.circles).toEqual([]);
  });

  test('старый граф без знакомых свойств и с чужими видами не роняет сборку', () => {
    const old = graph(
      'old',
      'Старое',
      [
        node('module', 'old/a'),
        node('gadget', 'old/a/b'),
        node('useCase', 'old/a/c'),
      ],
      [['old/a/b', 'zaps', 'old/a/c']],
    );
    const map = buildSystemMap(manifest({ old: { graph: 'old' } }), { old });
    expect(map.apps[0]?.modules[0]?.counts).toEqual({
      commands: 1,
      queries: 0,
      events: 0,
      jobs: 0,
    });
  });
});

describe('имя и пояснение приложения', () => {
  test('без графа: имя — из title, пояснение — из description; без него пояснения нет', () => {
    const map = buildSystemMap(
      manifest({
        bus: { title: 'Шина', description: 'События между приложениями' },
        site: { title: 'Сайт' },
      }),
      {},
    );

    expect(map.apps.map(({ label, about }) => [label, about])).toEqual([
      ['Шина', 'События между приложениями'],
      ['Сайт', undefined],
    ]);
  });
});

describe('связи и части без повторов', () => {
  const desk = (...parts: WebNode[]) =>
    graph('club', 'Клуб', [
      ...module('club', 'desk', ['plan'], {}, 'Стол'),
      ...parts,
    ]);

  test('обращение к своему соседнему модулю — связь без пометок', () => {
    const base = desk(...module('club', 'notes', ['save']));
    const map = buildSystemMap(manifest({ club: { graph: 'club' } }), {
      club: {
        ...base,
        edges: [
          { from: 'club/desk/plan', kind: 'calls', to: 'club/notes/save' },
        ],
      },
    });

    expect(between(map)).toEqual(['club/desk > club/notes']);
    expect(map.links[0]).not.toHaveProperty('byName');
    expect(map.links[0]).not.toHaveProperty('anyInstance');
  });

  test('единственный хозяин — без пометки об экземплярах; копия чужого не своя часть', () => {
    const map = buildSystemMap(manifest(APPS), { club: club(), shop: shop() });

    expect(map.links[0]).not.toHaveProperty('anyInstance');
    expect(map.apps[0]?.modules.map((part) => part.key)).toEqual(['club/desk']);
  });

  test('чужая копия модуля у третьего приложения не делает его тёзкой', () => {
    const map = buildSystemMap(
      manifest({ ...APPS, other: { graph: 'other' } }),
      {
        club: club(),
        shop: shop(),
        other: graph(
          'other',
          'Другое',
          module('other', 'tasks', ['take'], { external: true }),
        ),
      },
    );

    expect(between(map)).toEqual(['club/desk > shop/tasks']);
    expect(map.notes).toEqual([]);
  });

  test('двое зовут один модуль — часть у хозяина и у безымянного одна', () => {
    for (const instances of [{ shop: { title: 'Лавка' } }, {}]) {
      const map = buildSystemMap(
        manifest({ ...instances, a: { graph: 'a' }, b: { graph: 'b' } }),
        {
          a: club(undefined, { external: true, ownerApp: 'shop' }),
          b: club(undefined, { external: true, ownerApp: 'shop' }),
        },
      );
      const owner = map.apps.find((app) => ['shop', '?'].includes(app.key));

      expect(owner?.modules).toHaveLength(1);
      expect(owner?.page).toBe(false);
    }
  });

  test('обращение к безымянному не ставит его в порядок подъёма', () => {
    const map = buildSystemMap(manifest({ club: { graph: 'club' } }), {
      club: club(),
    });

    expect(map.order).toEqual([['club']]);
  });

  test('операции названы по отдельности, а одинаковый исполнитель — один раз', () => {
    const who = (id: string, kind: string) =>
      node(kind, `club/desk/${id}`, { type: 'command' }, 'делает');
    const base = club([
      ['club/desk/a', 'calls', 'club/tasks/take'],
      ['club/desk/b', 'calls', 'club/tasks/take'],
      ['club/desk/c', 'calls', 'club/tasks/take'],
      ['club/desk/d', 'calls', 'club/tasks/take'],
      ['club/desk/a', 'calls', 'club/tasks/list'],
    ]);
    const map = buildSystemMap(manifest(APPS), {
      club: {
        ...base,
        nodes: [
          ...base.nodes,
          who('a', 'useCase'),
          who('b', 'useCase'),
          who('c', 'job'),
          node('useCase', 'club/desk/d', {}, 'иное'),
        ],
      },
      shop: shop(),
    });
    const [take, list] = map.links[0]?.uses ?? [];

    expect([take?.label, list?.label]).toEqual(['take', 'list']);
    expect(take?.by.map((caller) => caller.label)).toEqual([
      'делает',
      'делает',
      'иное',
    ]);
    expect(list?.by).toHaveLength(1);
  });

  test('счётчики — только своего модуля; у каждого раздела свои экраны', () => {
    const base = graph('shop', 'Лавка', [
      ...module('shop', 'tasks', ['take', 'drop', 'q:list']),
      ...module('shop', 'other', ['x']),
      node('uiModule', 'ui/a'),
      node('screen', 'ui/a/one'),
      node('uiModule', 'ui/b'),
      node('screen', 'ui/b/one'),
      node('screen', 'ui/b/two'),
    ]);
    const map = buildSystemMap(manifest({ shop: { graph: 'shop' } }), {
      shop: base,
    });

    expect(map.apps[0]?.modules[0]?.counts).toMatchObject({
      commands: 2,
      queries: 1,
    });
    expect(map.apps[0]?.screens.map((part) => part.counts?.screens)).toEqual([
      1, 2,
    ]);
  });

  test('вход канала ставит раздел в канал', () => {
    const base = club([['bot', 'entry', 'ui/work/list']]);
    const map = buildSystemMap(manifest({ club: { graph: 'club' } }), {
      club: {
        ...base,
        nodes: [
          ...base.nodes,
          node('uiApp', 'bot'),
          node('uiModule', 'ui/work'),
          node('screen', 'ui/work/list'),
        ],
      },
    });

    expect(map.apps[0]?.channels.map((one) => one.parts)).toEqual([
      ['club/ui/ui/work'],
    ]);
  });

  test('длинный круг зависимостей назван целиком', () => {
    const map = buildSystemMap(
      manifest({
        a: { title: 'A', needs: ['b'] },
        b: { title: 'B', needs: ['c'] },
        c: { title: 'C', needs: ['a'] },
      }),
      {},
    );

    expect(map.circles).toEqual([['a', 'b', 'c']]);
  });
});

describe('зависимости и части вне разделов', () => {
  test('нужный экземпляров несколько — каждый со своим ключом', () => {
    const map = buildSystemMap(
      manifest({
        a: { title: 'A', needs: ['bus'] },
        bus: { title: 'Шина' },
        'bus-2': { app: 'bus', title: 'Шина' },
      }),
      {},
    );

    expect(map.apps[0]?.needs.map((need) => need.key)).toEqual([
      'bus',
      'bus~2',
    ]);
  });

  test('каналов несколько — часть вне разделов называет свой', () => {
    const base = club([['bot/hello', 'reads', 'club/tasks/list']]);
    const map = buildSystemMap(manifest({ club: { graph: 'club' } }), {
      club: {
        ...base,
        nodes: [
          ...base.nodes,
          node('uiApp', 'bot', {}, 'Бот'),
          node('uiApp', 'site', {}, 'Сайт'),
          node('chatReaction', 'bot/hello'),
        ],
      },
    });

    expect(map.apps[0]?.screens.map((part) => part.label)).toEqual([
      'Вне UI-модулей — Бот',
    ]);
  });
});

describe('со снимком сервера', () => {
  const server = () =>
    manifest({
      club: { graph: 'club' },
      'shop-main': { app: 'shop', graph: 'shop', processes: { shop: [] } },
      bus: { title: 'Шина' },
    });
  const graphs = () => ({ club: club(), 'shop-main': shop() });
  const snapshot = {
    at: '2030-01-02T03:04:05Z',
    ...{ processes: {}, ports: [], outside: [], sites: [], watched: [] },
    versions: { 'shop-main': '2.0.0 · 0a1b2c3d', bus: '0a1b2c3d' },
    clients: { club: { 'shop-main': 'v1.9.0' } },
    packages: { club: { 'dmg-core': 'v0.35.0', 'dmg-ui': 'v0.66.0' } },
  };
  const built = () => buildSystemMap(server(), graphs(), snapshot);
  const app = (map: SystemMap, key: string) => {
    const found = map.apps.find((one) => one.key === key);
    if (!found) throw new Error(`Нет приложения ${key}`);
    return found;
  };

  test('без снимка карта не сверена: версия — из графа', () => {
    const map = buildSystemMap(server(), graphs());
    expect(map.checked).toBeUndefined();
    expect(app(map, 'shop').version).toBe('1.0.0');
    expect(app(map, 'club').clients).toBeUndefined();
    expect(app(map, 'club').packages).toBeUndefined();
  });

  test('время сверки и расхождения — от самой сверки', () => {
    expect(built().checked).toEqual({
      at: '2030-01-02T03:04:05Z',
      divergences: [
        'процесс shop (shop-main) — в манифесте есть, на сервере нет',
        'граф shop-main — от версии 1.0.0, на сервере 2.0.0',
      ],
    });
  });

  test('у приложения без графа сравнивать нечего', () => {
    const map = buildSystemMap(server(), graphs(), {
      ...snapshot,
      processes: { shop: true },
      watched: ['shop'],
      versions: { bus: '2.0.0' },
    });
    expect(map.checked?.divergences).toEqual([]);
  });

  test('граф той же версии или номера в снимке нет — строки о графе нет', () => {
    for (const version of ['v1.0.0', '1.0.0 · 0a1b2c3d', '0a1b2c3d']) {
      const map = buildSystemMap(server(), graphs(), {
        ...snapshot,
        processes: { shop: true },
        watched: ['shop'],
        versions: { 'shop-main': version },
      });
      expect(map.checked?.divergences).toEqual([]);
    }
  });

  test('версия — из снимка, не снята — не из графа; без графа тоже', () => {
    const map = built();
    expect(app(map, 'shop').version).toBe('2.0.0 · 0a1b2c3d');
    expect(app(map, 'bus').version).toBe('0a1b2c3d');
    expect(app(map, 'club').version).toBeUndefined();
  });

  test('версии клиентов — по ключу соседа, пакеты — списком', () => {
    const map = built();
    expect(app(map, 'club').clients).toEqual({ shop: 'v1.9.0' });
    expect(app(map, 'club').packages).toEqual([
      { name: 'dmg-core', version: 'v0.35.0' },
      { name: 'dmg-ui', version: 'v0.66.0' },
    ]);
    expect(app(map, 'shop').clients).toBeUndefined();
    expect(app(map, 'shop').packages).toBeUndefined();
  });
});

describe('зависимость записана, а обращений не видно', () => {
  const tied: Link = ['club/desk', 'dependsOn', 'club/tasks'];
  const ties = (...args: Parameters<typeof buildSystemMap>) =>
    buildSystemMap(...args).declared.map(({ from, to }) => `${from} > ${to}`);

  test('внешний модуль — у хозяина по имени и по ownerApp', () => {
    const named = { external: true, ownerApp: 'shop' };
    for (const props of [{ external: true }, named]) {
      const graphs = { club: club([tied], props), shop: shop() };
      expect(ties(manifest(APPS), graphs)).toEqual(['club/desk > shop/tasks']);
    }
  });

  test('обращение есть — второй раз о связи не говорится', () => {
    const calls: Link = ['club/desk/plan', 'calls', 'club/tasks/take'];
    const graphs = { club: club([tied, calls]), shop: shop() };
    expect(ties(manifest(APPS), graphs)).toEqual([]);
  });

  test('свои модули: направление — как записано', () => {
    const own = graph(
      'shop',
      'Лавка',
      [...module('shop', 'a'), ...module('shop', 'b')],
      [['shop/a', 'dependsOn', 'shop/b']],
    );
    expect(ties(manifest({ shop: { graph: 'shop' } }), { shop: own })).toEqual([
      'shop/a > shop/b',
    ]);
  });

  test('тёзок двое: хозяин — тот, кого нашли по обращениям', () => {
    const hall: Link = ['club/hall', 'dependsOn', 'club/tasks'];
    const calls: Link = ['club/desk/plan', 'calls', 'club/tasks/take'];
    const doc = club([hall, calls]);
    const graphs = (ops: readonly string[]) => ({
      club: { ...doc, nodes: [...doc.nodes, ...module('club', 'hall')] },
      shop: shop(),
      yard: graph('yard', 'Двор', module('yard', 'tasks', ops)),
    });
    const three = manifest({ ...APPS, yard: { graph: 'yard' } });
    expect(ties(three, graphs(['other']))).toEqual(['club/hall > shop/tasks']);
    // Хозяин не назван, но модуль на карте стоит — среди «Хозяин не назван».
    expect(ties(three, graphs(['take']))).toEqual(['club/hall > ?/tasks']);
  });

  test('хозяина нет или его модуля на карте нет — молчим', () => {
    const alone = manifest({ club: { graph: 'club' } });
    expect(ties(alone, { club: club([tied]) })).toEqual([]);
    const props = { external: true, ownerApp: 'mail' };
    const mail = manifest({
      club: { graph: 'club' },
      mail: { title: 'Почта' },
    });
    expect(ties(mail, { club: club([tied], props) })).toEqual([]);
    const far = manifest({ club: { graph: 'club' } }, { mail: 'Почта' });
    expect(ties(far, { club: club([tied], props) })).toEqual([]);
  });

  test('модуль дальнего соседа, который уже стоит на карте', () => {
    const props = { external: true, ownerApp: 'mail' };
    const far = manifest({ club: { graph: 'club' } }, { mail: 'Почта' });
    const asks: Link = ['ui/work/list', 'reads', 'club/tasks/list'];
    const doc = club([tied, asks], props);
    const screens = [
      node('uiModule', 'ui/work'),
      node('screen', 'ui/work/list'),
    ];
    const map = { ...doc, nodes: [...doc.nodes, ...screens] };
    expect(ties(far, { club: map })).toEqual(['club/desk > mail/tasks']);
  });

  test('зависимость самой копии чужого модуля — дело хозяина', () => {
    const back: Link = ['club/tasks', 'dependsOn', 'club/desk'];
    const graphs = { club: club([back]), shop: shop() };
    expect(ties(manifest(APPS), graphs)).toEqual([]);
  });
});
