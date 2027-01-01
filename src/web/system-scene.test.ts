import { describe, expect, test } from 'bun:test';
import type { MapApp, MapLink, SystemMap } from '../system/system-map.types';
import { type Area, boundsOf, LEAST, TIGHT } from './scene/camera';
import type { Band, Scene, SceneNode } from './scene/scene.types';
import { SUB } from './scene/text';
import { traceOf } from './scene/trace';
import { systemScene } from './system-scene';
import { keyOf, selectionOf } from './system-trace';
import type { State } from './system-view';

const part = (key: string) => ({ key, node: key, label: key, about: '' });
const app = (key: string, fields: Partial<MapApp> = {}): MapApp => ({
  ...{ key, instance: key, label: key, page: true, modules: [], screens: [] },
  ...{ channels: [], processes: [], addresses: [], needs: [] },
  ...fields,
});
const link = (from: string, to: string, ...ops: string[]): MapLink => ({
  from,
  to,
  uses: ops.map((op) => ({ op, label: op, how: 'спрашивает', by: [] })),
});
const club = app('club', {
  version: '1.2.0',
  modules: [part('club/members'), part('club/visits')],
  screens: ['a', 'b', 'c'].map((one) => part(`club/ui/${one}`)),
  channels: [
    { key: 'club/bot', label: 'Бот', parts: ['club/ui/a', 'club/ui/b'] },
    { key: 'club/web', label: 'Сайт', parts: ['club/ui/a', 'club/ui/c'] },
  ],
});
const map: SystemMap = {
  server: 'demo',
  apps: [
    app('shop', {
      modules: [part('shop/orders'), part('shop/stock')],
      needs: [{ label: 'bus', key: 'bus' }],
    }),
    club,
    app('bus', { page: false }),
    app('old', { page: false, retiring: true }),
  ],
  links: [
    link('club/members', 'shop/orders', 'place', 'get'),
    link('club/ui/a', 'shop/orders', 'place'),
    link('club/ui/a', 'club/members', 'me'),
    link('club/ui/c', 'shop/stock', 'take'),
    link('shop/orders', 'shop/stock', 'take'),
  ],
  ...{ order: [], circles: [], declared: [], notes: [] },
};
const measure = (text: string, px: number) => text.length * px * 0.5;
const wide = { w: 1100, h: 760 };
const draw = (
  view: State['view'],
  { off = [] as string[], room = wide, of = map } = {},
): Scene => systemScene(of, { view, off: new Set(off) }, measure, room);
const node = (scene: Scene, key: string) => {
  const found = scene.nodes.find((one) => one.key === key);
  if (!found) throw new Error(`Нет узла ${key}`);
  return found;
};
const band = (scene: Scene, key: string) => {
  const found = scene.bands.find((one) => one.key === key);
  if (!found) throw new Error(`Нет рамки ${key}`);
  return found;
};
const within = (n: SceneNode, b: Band) =>
  n.x - n.w / 2 >= b.x &&
  n.x + n.w / 2 <= b.x + b.w &&
  n.y - n.h / 2 >= b.y &&
  n.y + n.h / 2 <= b.y + b.h;
/** Заголовок области → карточки в ней. */
const areas = (scene: Scene, key: string) =>
  scene.bands
    .filter((one) => one.key.startsWith(`${key}:`))
    .map((one) => [
      one.title,
      scene.nodes.filter((n) => within(n, one)).map((n) => n.title),
    ]);

describe('рамка приложения', () => {
  test('сосед на другом сервере помечен так, а не «устройство не описано»', () => {
    const far = app('mail', {
      page: false,
      away: true,
      modules: [part('mail/send')],
    });
    const of: SystemMap = {
      ...map,
      apps: [...map.apps, far],
      links: [...map.links, link('club/members', 'mail/send', 'send')],
      checked: { at: '2030-01-02T03:04:05Z' },
    };
    for (const view of ['back', 'both'] as const) {
      expect(band(draw(view, { of }), 'app:mail').note).toBe(
        'на другом сервере',
      );
    }
  });

  test('имя и версия — на рамке, все части — внутри неё', () => {
    const scene = draw('back');
    const frame = band(scene, 'app:club');
    expect(frame).toMatchObject({
      title: 'club',
      note: 'версия 1.2.0',
      main: true,
    });
    for (const key of ['part:club/members', 'part:club/visits']) {
      expect(within(node(scene, key), frame)).toBe(true);
    }
    expect(within(node(scene, 'part:shop/orders'), frame)).toBe(false);
  });

  test('в «Бэкенде» областей нет: делить нечего', () => {
    const scene = draw('back');
    expect(areas(scene, 'app:club')).toEqual([]);
    expect(scene.nodes.some(({ key }) => key.includes('/ui/'))).toBe(false);
  });

  test('бэкенд и фронтенд — своя роль и значок, фронтенд не пунктирный', () => {
    const scene = draw('both');
    const screen = node(scene, 'part:club/ui/a');
    expect([screen.role, screen.glyph]).toEqual(['person', 'screen']);
    expect(screen.loose).toBeUndefined();
    const own = node(scene, 'part:club/members');
    expect([own.role, own.glyph]).toEqual(['data', 'module']);
  });

  test('каналов несколько — группы внутри «Фронтенда», общий раздел один раз', () => {
    expect(areas(draw('both'), 'app:club')).toEqual([
      ['Фронтенд', ['club/ui/b', 'club/ui/c', 'club/ui/a']],
      ['Бот', ['club/ui/b']],
      ['Сайт', ['club/ui/c']],
      ['Бот и Сайт', ['club/ui/a']],
      ['Бэкенд', ['club/members', 'club/visits']],
    ]);
  });

  test('канал остался один — его имя в заголовке области', () => {
    const scene = draw('both', { off: ['club/web'] });
    expect(areas(scene, 'app:club')).toEqual([
      ['Фронтенд · Бот', ['club/ui/a', 'club/ui/b']],
      ['Бэкенд', ['club/members', 'club/visits']],
    ]);
  });

  test('выключены все каналы — области «Фронтенд» нет', () => {
    const scene = draw('both', { off: ['club/web', 'club/bot'] });
    expect(areas(scene, 'app:club').map(([title]) => title)).toEqual([
      'Бэкенд',
    ]);
  });

  test('карточки не перекрывают друг друга', () => {
    const { nodes } = draw('both');
    const clashes = nodes.flatMap((a, i) =>
      nodes
        .slice(i + 1)
        .filter(
          (b) =>
            Math.abs(a.x - b.x) < (a.w + b.w) / 2 &&
            Math.abs(a.y - b.y) < (a.h + b.h) / 2,
        )
        .map((b) => [a.key, b.key]),
    );
    expect(clashes).toEqual([]);
  });

  describe('отступы', () => {
    const sides = (inner: Area, outer: Area) => ({
      left: inner.x - outer.x,
      right: outer.x + outer.w - inner.x - inner.w,
      bottom: outer.y + outer.h - inner.y - inner.h,
      top: inner.y - outer.y,
    });
    const box = ({ x, y, w, h }: SceneNode) => ({
      ...{ x: x - w / 2, y: y - h / 2 },
      ...{ w, h },
    });
    const scene = draw('both');
    const [front, bot, web, both, back] = [
      ...['app:club:0', 'app:club:0:0', 'app:club:0:1', 'app:club:0:2'],
      'app:club:1',
    ].map((key) => band(scene, key)) as [Band, Band, Band, Band, Band];

    test('области в рамке и группы в области — с равными полями', () => {
      const frame = band(scene, 'app:club');
      for (const [inner, outer] of [
        [front, frame],
        [back, frame],
        [bot, front],
        [web, front],
        [both, front],
      ] as const) {
        const { left, right } = sides(inner, outer);
        expect(left).toBeGreaterThan(0);
        expect(right).toBeCloseTo(left, 5);
      }
      expect(sides(back, frame).bottom).toBeCloseTo(sides(back, frame).left, 5);
    });

    test('карточки не касаются краёв, поле снизу — как сбоку', () => {
      for (const [key, area] of [
        ['part:club/ui/b', bot],
        ['part:club/ui/c', web],
        ['part:club/ui/a', both],
        ['part:club/members', back],
        ['part:club/visits', back],
      ] as const) {
        const { left, right } = sides(box(node(scene, key)), area);
        expect(Math.min(left, right)).toBeGreaterThan(5);
      }
      const { left, bottom } = sides(box(node(scene, 'part:club/ui/b')), bot);
      expect(bottom).toBeCloseTo(left, 5);
    });

    test('заголовку области столько же места, сколько заголовку группы', () => {
      const card = box(node(scene, 'part:club/ui/b'));
      expect(sides(bot, front).top).toBeCloseTo(sides(card, bot).top, 5);
    });

    test('длинные имена каналов помещаются', () => {
      const long = 'Очень длинное имя канала, которое шире любой карточки';
      const channels = club.channels.map((one) => ({ ...one, label: long }));
      const of = { ...map, apps: [app('shop'), { ...club, channels }] };
      const drawn = draw('both', { of: { ...of, links: [] } });
      const { title, w } = band(drawn, 'app:club:0:2');
      expect(title).toContain(' и ');
      expect(measure(title, 15) + 28).toBeLessThanOrEqual(w);
    });
  });

  test('модулей нет — нет и области «Бэкенд»', () => {
    const of = { ...map, apps: [{ ...club, modules: [] }], links: [] };
    const titles = areas(draw('both', { of }), 'app:club').map(([one]) => one);
    expect(titles).toEqual(['Фронтенд', 'Бот', 'Сайт', 'Бот и Сайт']);
  });

  test('частей много — сеткой, а не столбцом и не строкой', () => {
    const modules = Array.from({ length: 12 }, (_, i) => part(`big/${i}`));
    const of = { ...map, apps: [app('big', { modules })], links: [] };
    const { nodes } = draw('back', { of });
    const cols = new Set(nodes.map((one) => one.x)).size;
    expect(cols).toBeGreaterThan(1);
    expect(cols).toBeLessThan(6);
  });

  test('версия и «выводится из работы» — через точку', () => {
    const of = {
      ...map,
      apps: [{ ...club, retiring: true as const }],
      links: [],
    };
    expect(band(draw('back', { of }), 'app:club').note).toBe(
      'версия 1.2.0 · выводится из работы',
    );
  });

  test('после сверки без графа — версия вместо «устройство не описано»', () => {
    // Подписи карточки две строки: обе пометки вытеснили бы остальное.
    const of = {
      ...map,
      apps: [app('old', { page: false, retiring: true, version: '0a1b2c3d' })],
      links: [],
      checked: { at: '2030-01-02T03:04:05Z', divergences: [] },
    };
    const card = node(draw('back', { of: of as SystemMap }), 'app:old');
    expect(card.sub).toBe('версия 0a1b2c3d · выводится из работы');
    expect(card.loose).toBeTrue();
  });

  test('после сверки у приложения без версии — «версия не снята»', () => {
    const lost = app('?', { page: false, modules: [part('?/lost')] });
    const of = {
      ...map,
      apps: [{ ...club, version: undefined }, app('bus'), lost],
      links: [],
      checked: { at: '2030-01-02T03:04:05Z', divergences: [] },
    };
    const scene = draw('back', { of: of as SystemMap });
    expect(band(scene, 'app:club').note).toBe('версия не снята');
    expect(node(scene, 'app:bus').sub).toBe('версия не снята');
    expect(band(scene, 'app:?').note).toBe('устройство не описано');
  });

  test('в открытой сборке «версия не снята» не пишется', () => {
    const of: SystemMap = {
      ...map,
      open: true,
      apps: [{ ...club, version: undefined }, app('bus')],
      links: [],
      checked: { at: '2030-01-02T03:04:05Z' },
    };
    const scene = draw('back', { of });
    expect(band(scene, 'app:club').note).toBe('');
    expect(node(scene, 'app:bus').sub).toBe('');
  });

  test('шире карточка только у того, на ком есть пояснение', () => {
    const scene = draw('back');
    expect(node(scene, 'app:bus').w).toBeGreaterThan(node(scene, 'app:old').w);
  });

  test('без графа — пунктирная карточка «устройство не описано»', () => {
    expect(node(draw('back'), 'app:old')).toMatchObject({
      loose: true,
      sub: 'устройство не описано · выводится из работы',
    });
  });
});

describe('связи приложений', () => {
  test('линия — между рамками, число — её подпись и ручка', () => {
    for (const [view, count] of [
      ['back', '2'],
      ['both', '3'],
    ] as const) {
      const scene = draw(view);
      const key = 'pair:club>shop';
      expect(node(scene, key).title).toBe(count);
      expect(scene.edges.map(({ from, to, grip }) => [from, to, grip])).toEqual(
        [
          ['app:club', key, key],
          [key, 'app:shop', key],
        ],
      );
    }
  });

  test('связанное только зависимостью и несвязанное — полосами под рисунком', () => {
    const scene = draw('back');
    const needed = band(scene, 'row:needed');
    expect(within(node(scene, 'app:bus'), needed)).toBe(true);
    expect(node(scene, 'app:bus').sub).toContain('от него зависят: shop');
    expect(within(node(scene, 'app:old'), band(scene, 'row:alone'))).toBe(true);
    const frame = band(scene, 'app:club');
    expect(needed.y).toBeGreaterThan(frame.y + frame.h);
  });

  test('рамки не налезают друг на друга, линия входит в грань своей', () => {
    for (const room of [wide, { w: 420, h: 1400 }]) {
      const scene = draw('both', { room });
      const [a, b] = [band(scene, 'app:club'), band(scene, 'app:shop')];
      const apart =
        a.x + a.w < b.x ||
        b.x + b.w < a.x ||
        a.y + a.h < b.y ||
        b.y + b.h < a.y;
      expect(apart).toBe(true);
      for (const { from, to, points } of scene.edges) {
        for (const [key, at] of [
          [from, points?.[0]],
          [to, points?.at(-1)],
        ] as const) {
          if (!key.startsWith('app:') || !at) continue;
          const { x, y, w, h } = band(scene, key);
          const [dx, dy] = [at[0] - x, at[1] - y];
          const off = Math.min(...[dx, w - dx, dy, h - dy].map(Math.abs));
          expect(off).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  test('полоса подписана, лишнее в ней переносится, а не вылезает', () => {
    const lone = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((one) =>
      app(`lone-${one}`, { page: false }),
    );
    const scene = draw('back', {
      of: { ...map, apps: [...map.apps, ...lone] },
    });
    const row = band(scene, 'row:alone');
    expect(row.title).toBe('С другими здесь не связаны');
    expect(band(scene, 'row:needed').title).toBe(
      'Обращений здесь не видно, но зависимость записана',
    );
    const cards = lone.map((one) => node(scene, `app:${one.key}`));
    expect(cards.every((one) => within(one, row))).toBe(true);
    const lines = new Set(cards.map((one) => one.y - one.h / 2));
    expect(lines.size).toBeGreaterThan(1);
    expect(lines.size).toBeLessThan(cards.length);
  });

  test('без линий, но сам от кого-то зависит — это сказано на карточке', () => {
    const needy = app('needy', {
      page: false,
      needs: [{ label: 'bus', key: 'bus' }],
    });
    const scene = draw('back', { of: { ...map, apps: [...map.apps, needy] } });
    expect(node(scene, 'app:needy').sub).toBe(
      'устройство не описано · зависит от: bus',
    );
  });

  test('связей нет вовсе — рисуются одни полосы', () => {
    const scene = draw('back', { of: { ...map, links: [] } });
    expect(scene.edges).toEqual([]);
    const alone = band(scene, 'row:alone');
    expect(within(node(scene, 'part:club/members'), alone)).toBe(true);
  });
});

describe('рисунок и место под него', () => {
  const size = (scene: Scene) => {
    const box = boundsOf(scene);
    if (!box) throw new Error('Пустая сцена');
    return box;
  };

  test('место есть — помещается целиком и читается', () => {
    const { w, h } = size(draw('both'));
    expect(Math.min(wide.w / w, wide.h / h) * SUB).toBeGreaterThan(TIGHT);
  });

  test('раскладка — под своё место: чужая в нём не крупнее', () => {
    const rooms = [
      { w: 1800, h: 420 },
      { w: 1100, h: 760 },
      { w: 700, h: 700 },
      { w: 480, h: 1400 },
    ];
    const boxes = rooms.map((room) => size(draw('both', { room })));
    expect(new Set(boxes.map(({ w, h }) => `${w}x${h}`)).size).toBeGreaterThan(
      1,
    );
    for (const [i, room] of rooms.entries()) {
      const scales = boxes.map(({ w, h }) => Math.min(room.w / w, room.h / h));
      expect(scales[i]).toBe(Math.max(...scales));
    }
  });

  test('узко — по ширине помещается всё, двигать только вниз', () => {
    const room = { w: 420, h: 300 };
    const { w } = size(draw('both', { room }));
    expect((w * LEAST) / SUB).toBeLessThanOrEqual(room.w);
  });

  test('открывается с карточки у левого верхнего угла', () => {
    const scene = draw('both', { room: { w: 300, h: 200 } });
    const first = node(scene, scene.focus ?? '');
    for (const one of scene.nodes) {
      expect(one.x + one.y).toBeGreaterThanOrEqual(first.x + first.y);
    }
  });
});

describe('что светится вместе с выбранным', () => {
  const lit = (scene: Scene, key: string) => {
    const trace = traceOf(scene, key);
    return {
      ways: Object.fromEntries(trace?.ways ?? []),
      nodes: [...(trace?.nodes ?? [])].toSorted(),
      edges: [...(trace?.edges ?? [])].toSorted(),
    };
  };
  const pair = ['pair:club>shop:from', 'pair:club>shop:to'];

  test('часть: кто обращается и к кому, и изнутри приложения', () => {
    const { ways, nodes, edges } = lit(draw('both'), 'part:shop/orders');
    expect(ways).toEqual({
      'part:club/members': 'in',
      'part:club/ui/a': 'in',
      'part:shop/stock': 'out',
    });
    expect(nodes).toEqual([
      'pair:club>shop',
      'part:club/members',
      'part:club/ui/a',
      'part:shop/orders',
      'part:shop/stock',
    ]);
    expect(edges).toEqual(pair);
  });

  test('записанная зависимость не гаснет, но знака обращения у неё нет', () => {
    const declared = [{ from: 'club/members', to: 'shop/stock' }];
    const scene = systemScene(
      { ...map, links: [], declared },
      { view: 'back', off: new Set() },
      measure,
      { w: 1200, h: 800 },
    );
    for (const key of ['part:club/members', 'part:shop/stock']) {
      const { ways, nodes, edges } = lit(scene, key);
      expect(nodes).toEqual(['part:club/members', 'part:shop/stock']);
      expect([ways, edges]).toEqual([{}, []]);
    }
  });

  test('приложения связаны только записью модуля: светятся оба, стоят среди связанных', () => {
    const apps = map.apps.map((one) => ({ ...one, needs: [] }));
    const declared = [
      { from: 'club/members', to: 'shop/stock' },
      { from: 'club/members', to: 'shop/orders' },
    ];
    const scene = draw('back', { of: { ...map, apps, links: [], declared } });
    const { ways, nodes, edges } = lit(scene, 'app:club');
    expect(nodes).toEqual([
      ...['app:club', 'app:shop', 'part:club/members', 'part:club/visits'],
      ...['part:shop/orders', 'part:shop/stock'],
    ]);
    expect([ways, edges]).toEqual([{}, []]);
    expect(lit(scene, 'app:shop').nodes).toContain('part:club/members');
    expect(
      within(node(scene, 'part:shop/stock'), band(scene, 'row:needed')),
    ).toBe(true);
  });

  test('связь внутри приложения линий между приложениями не зажигает', () => {
    const { ways, edges } = lit(
      draw('both', {
        of: { ...map, links: [link('club/ui/a', 'club/members', 'me')] },
      }),
      'part:club/ui/a',
    );
    expect(ways).toEqual({ 'part:club/members': 'out' });
    expect(edges).toEqual([]);
  });

  test('взаимное обращение — оба направления', () => {
    const back = link('shop/orders', 'club/members', 'ask');
    const mutual = { ...map, links: [...map.links, back] };
    const { ways } = lit(draw('back', { of: mutual }), 'part:shop/orders');
    expect(ways['part:club/members']).toBe('both');
  });

  test('раздел выключенного канала среди соседей не светится', () => {
    const scene = draw('both', { off: ['club/web', 'club/bot'] });
    expect(lit(scene, 'part:shop/orders').ways).toEqual({
      'part:club/members': 'in',
      'part:shop/stock': 'out',
    });
  });

  test('приложение: свои части, чужие соседи и записанная зависимость', () => {
    const { ways, nodes, edges } = lit(draw('back'), 'app:shop');
    expect(ways).toEqual({ 'part:club/members': 'in' });
    expect(nodes).toEqual([
      'app:bus',
      'app:shop',
      'pair:club>shop',
      'part:club/members',
      'part:shop/orders',
      'part:shop/stock',
    ]);
    expect(edges).toEqual(pair);
  });

  test('приложение, которое обращается само: свои части без знаков', () => {
    const twice = [
      ...map.links,
      link('club/visits', 'shop/orders', 'get'),
      link('shop/stock', 'bus/x', 'send'),
    ];
    const apps = map.apps.map((one) =>
      one.key === 'bus' ? { ...one, modules: [part('bus/x')] } : one,
    );
    const scene = draw('back', { of: { ...map, apps, links: twice } });
    const { ways, nodes, edges } = lit(scene, 'app:club');
    // Два обращения к одной части — всё ещё одно направление.
    expect(ways).toEqual({ 'part:shop/orders': 'out' });
    expect(nodes).toEqual([
      'app:club',
      'pair:club>shop',
      'part:club/members',
      'part:club/visits',
      'part:shop/orders',
    ]);
    expect(edges).toEqual(pair);
    // Пара светит только свои части, а не всё, к чему обращается первый.
    expect(lit(scene, 'pair:shop>bus').nodes).toEqual([
      'pair:shop>bus',
      'part:bus/x',
      'part:shop/stock',
    ]);
  });

  test('приложение без линий светит тех, кто записал, что зависит от него', () => {
    const { ways, nodes, edges } = lit(draw('back'), 'app:bus');
    expect(nodes).toEqual([
      'app:bus',
      'app:shop',
      'part:shop/orders',
      'part:shop/stock',
    ]);
    expect([ways, edges]).toEqual([{}, []]);
  });

  describe('соседа вид не показывает — светится его рамка с пометкой', () => {
    // Клуб обращается к складу только из экрана `c`, а он есть лишь на сайте.
    const of = {
      ...map,
      links: [
        link('club/ui/c', 'shop/stock', 'take'),
        link('shop/orders', 'club/members', 'ask'),
      ],
    };
    const mark = (
      view: State['view'],
      key: string,
      off: string[] = [],
    ): unknown[] => {
      const trace = traceOf(draw(view, { of, off }), key);
      const [, , id = ''] = key.split(/(:)/);
      const other = id.startsWith('shop') ? 'app:club' : 'app:shop';
      return [
        trace?.nodes.has(other),
        trace?.ways?.get(other),
        trace?.notes?.get(other),
      ];
    };

    test('приложение и часть, в обе стороны', () => {
      const from = [true, 'in', '→ из фронтенда'];
      expect(mark('back', 'app:shop')).toEqual(from);
      expect(mark('back', 'part:shop/stock')).toEqual(from);
      expect(mark('back', 'app:club')).toEqual([
        ...[true, 'out', '← из фронтенда'],
      ]);
    });

    test('канал выключен', () => {
      const off = [true, 'in', '→ канал выключен'];
      expect(mark('both', 'app:shop', ['club/web'])).toEqual(off);
      expect(mark('both', 'part:shop/stock', ['club/web'])).toEqual(off);
    });

    test('сосед виден — пометки нет', () => {
      expect(mark('both', 'app:shop').slice(1)).toEqual([undefined, undefined]);
      expect(mark('back', 'part:shop/orders')).toEqual([
        ...[false, undefined, undefined],
      ]);
    });

    test('своя рамка не помечается', () => {
      const own = { ...map, links: [link('club/ui/a', 'club/members', 'me')] };
      const trace = traceOf(draw('back', { of: own }), 'part:club/members');
      expect([...(trace?.notes ?? [])]).toEqual([]);
    });

    test('пометка помещается в узкую рамку', () => {
      const label = 'Длинное имя приложения';
      const one = app('one', { label, modules: [part('one/a')] });
      const { w } = band(
        draw('back', { of: { ...map, apps: [one] } }),
        'app:one',
      );
      const text = measure(label, 15) + 12 + measure('→ канал выключен', 14);
      expect(w).toBeGreaterThanOrEqual(text + 2 * 14);
    });
  });

  test('число на линии: части обоих приложений, занятые в этой паре', () => {
    const { nodes, edges } = lit(draw('back'), 'pair:club>shop');
    expect(nodes).toEqual([
      'pair:club>shop',
      'part:club/members',
      'part:shop/orders',
    ]);
    expect(edges).toEqual(pair);
  });

  test('пара: обращения того же приложения к третьему в неё не входят', () => {
    const apps = map.apps.map((one) =>
      one.key === 'bus' ? { ...one, modules: [part('bus/x')] } : one,
    );
    const links = [...map.links, link('club/visits', 'bus/x', 'send')];
    const { nodes } = lit(
      draw('back', { of: { ...map, apps, links } }),
      'pair:club>shop',
    );
    expect(nodes).toEqual([
      'pair:club>shop',
      'part:club/members',
      'part:shop/orders',
    ]);
  });

  test('ключ рисунка и выбранное переводятся друг в друга', () => {
    for (const select of [
      { part: 'club/ui/a' },
      { app: 'shop~2' },
      { pair: ['club', 'shop'] as const },
    ]) {
      expect(selectionOf(keyOf(select))).toEqual(select);
    }
    expect(selectionOf('row:alone')).toBeUndefined();
  });
});
