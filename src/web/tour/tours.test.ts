import { describe, expect, test } from 'bun:test';
import { audiences, NO_AUDIENCE } from '../graph/audiences';
import { processModel } from '../graph/process-model';
import { WebGraph } from '../graph/web-graph';
import type { NodeProps } from '../graph/web-graph.types';
import { cascadeLens } from '../lenses/cascade-lens';
import { LENSES } from '../lenses/lenses';
import { pathLens } from '../lenses/path-lens';
import { turnsOf } from '../lenses/path-turns';
import { library } from '../library.test-kit';
import type { Scene } from '../scene/scene.types';
import type { Tour, TourStep } from './tour.types';
import { tourOf } from './tours';

const measure = (text: string, px: number): number => text.length * px * 0.45;
const bare = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [{ id: 'a', kind: 'app', label: 'А', description: '', props: {} }],
  edges: [],
});

function sceneOf(g: WebGraph, step: TourStep): Scene {
  const lens = LENSES.find((l) => l.id === step.lens);
  if (!lens) throw new Error(`Нет взгляда ${step.lens}`);
  const ctx = { g, measure, dev: false, expanded: new Set<string>() };
  return lens.build(ctx, step.subject).scene;
}
const named = (name: string) => ({ name, label: name });
const stage = (id: string, props: NodeProps) => ({
  id,
  kind: 'processStage',
  label: id,
  description: '',
  props,
  parent: 'p',
});
/** Путь, где свернуть можно по-всякому: вперёд, назад, на месте, в конец и по итогам вложенного пути. */
const winding = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    {
      id: 'p',
      kind: 'process',
      label: 'Извилистый',
      description: '',
      props: {
        stages: ['a', 'b', 'c', 'd'],
        outcomes: [named('end'), named('gone')],
      },
    },
    stage('p/a', { next: [{ when: 'дальше', to: 'b' }] }),
    stage('p/b', {
      next: [
        { when: 'дальше', to: 'c' },
        { when: 'сначала', to: 'a' },
        { when: 'ещё раз', to: 'b' },
        { when: 'ушёл', outcome: 'gone' },
      ],
      nested: [
        {
          process: 'q',
          outcomes: [
            { name: 'дальше', to: 'c' },
            { name: 'тут же', to: 'b' },
            { name: 'через этап', to: 'd' },
            { name: 'бросил', outcome: 'gone' },
          ],
        },
      ],
    }),
    stage('p/c', { next: [{ when: 'дальше', to: 'd' }] }),
    stage('p/d', {
      next: [
        { when: 'всё', outcome: 'end' },
        { when: 'ушёл', outcome: 'gone' },
      ],
    }),
    {
      id: 'q',
      kind: 'process',
      label: 'Внутренний',
      description: '',
      props: { stages: [], outcomes: [] },
    },
  ],
  edges: [{ from: 'p/b', kind: 'nests', to: 'q' }],
});
/** Путь, с каждого этапа которого уходят в сторону, а оттуда возвращаются. */
const leaving = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    {
      id: 'p',
      kind: 'process',
      label: 'Уходящий',
      description: '',
      props: { stages: ['a', 'b', 'c', 'out'], outcomes: [named('end')] },
    },
    ...['b', 'c', undefined].map((to, i) =>
      stage(`p/${'abc'[i]}`, {
        next: [
          { when: 'ушёл', to: 'out' },
          to ? { when: 'дальше', to } : { when: 'всё', outcome: 'end' },
        ].filter((x) => to || x.outcome),
      }),
    ),
    stage('p/out', {
      next: [
        { when: 'вернулся', to: 'b' },
        { when: 'насовсем', outcome: 'end' },
      ],
    }),
  ],
  edges: [],
});
const step0: TourStep = { lens: 'path', subject: '', title: '', text: '' };
const titles = (tour: Tour): string[] => tour.steps.map((s) => s.title);

describe('показ', () => {
  const g = library();
  const tours = [
    tourOf(g, 'map', ''),
    tourOf(g, 'path', 'lib/way'),
    tourOf(g, 'cascade', 'lib/loan/giveBack'),
    tourOf(g, 'cascade', 'ui/first'),
    tourOf(g, 'cascade', 'lib/loan/watch'),
    tourOf(g, 'cascade', 'lib/loan/loan/returned'),
  ];

  for (const tour of tours) {
    test(`${tour.title}: у каждого шага есть слова, а свет и камера — на том, что есть в сцене`, () => {
      expect(tour.steps.length).toBeGreaterThan(0);
      for (const step of tour.steps) {
        expect(step.title).not.toBe('');
        expect(step.text).not.toMatch(/undefined|«»|^$/);
        const scene = sceneOf(g, step);
        expect(scene.nodes.length).toBeGreaterThan(0);
        const { lit, frame, fresh } = step.shoot?.(scene) ?? {};
        const keys = [...scene.nodes, ...scene.bands].map((x) => x.key);
        const lines = scene.edges.map((e) => e.key);
        if (lit) expect(lit.nodes.size).toBeGreaterThan(0);
        for (const key of lit?.nodes ?? []) expect(keys).toContain(key);
        for (const key of frame ?? []) expect(keys).toContain(key);
        for (const key of fresh ?? []) expect(lines).toContain(key);
      }
    });
  }

  test('одно действие — волнами: нажали, изменилось, случилось, откликнулась, пришло', () => {
    expect(titles(tourOf(g, 'cascade', 'lib/loan/giveBack'))).toEqual([
      'Нажали',
      'Изменилось',
      'Случилось',
      'Программа откликнулась',
      'Людям пришло',
      'Всё вместе',
    ]);
  });

  test('свет нарастает: уже рассказанное не гаснет', () => {
    const { steps } = tourOf(g, 'cascade', 'lib/loan/giveBack');
    let before = new Set<string>();
    for (const step of steps) {
      const lit = step.shoot?.(sceneOf(g, step)).lit;
      if (!lit) continue;
      expect([...before].every((key) => lit.nodes.has(key))).toBe(true);
      before = new Set(lit.nodes);
    }
    expect(before.size).toBeGreaterThan(3);
  });

  test('путь — по шагу на этап в порядке автора, крупно только самый насыщенный', () => {
    const tour = tourOf(g, 'path', 'lib/way');
    expect(titles(tour)).toEqual([
      'Путь читателя',
      '1. Берёт книгу',
      '2. Читает',
      '3. Возвращает',
      '«Возвращает» крупно',
      'Чем кончается',
    ]);
    expect(tour.steps[2]?.text).toContain('Внутри — ещё путь: «Отзыв»');
    expect(tour.next).toMatchObject({
      lens: 'cascade',
      subject: 'lib/loan/giveBack',
    });
  });

  test('число поворотов в словах этапа и на панели — число его фишек на рисунке', () => {
    const counts = (graph: WebGraph, id: string): number[] => {
      const { stages } = processModel(graph, id) ?? { stages: [] };
      const ctx = {
        g: graph,
        measure,
        dev: false,
        expanded: new Set<string>(),
      };
      const { scene, brief } = pathLens.build(ctx, id);
      return stages.map((s) => {
        const drawn = scene.edges.filter(
          (e) => e.from === s.id && e.to.startsWith('exit:'),
        ).length;
        const step = tourOf(graph, 'path', id).steps.find(
          (x) => x.subject === id && x.title.includes(s.label),
        );
        const said = /Отсюда (\d+)/.exec(step?.text ?? '')?.[1] ?? '0';
        const line = brief.sections[0]?.items.find((x) => x.key === s.id);
        expect([s.id, Number(said)]).toEqual([s.id, drawn]);
        expect([s.id, line?.note?.split('; ').length ?? 0]).toEqual([
          s.id,
          drawn,
        ]);
        return drawn;
      });
    };
    expect(counts(winding, 'p')).toEqual([0, 5, 0, 2]);
    expect(counts(g, 'lib/way')).toEqual([0, 0, 2]);
    expect(counts(leaving, 'p')).toEqual([1, 1, 1, 2]);
  });

  test('этап, куда только сворачивают, — в стороне и без номера на рисунке, в панели и в словах', () => {
    const model = processModel(leaving, 'p');
    if (!model) throw new Error('Пути нет');
    const { main, aside } = turnsOf(model);
    expect(main.map((s) => s.id)).toEqual(['p/a', 'p/b', 'p/c']);
    expect(aside.map((s) => s.id)).toEqual(['p/out']);
    const tour = tourOf(leaving, 'path', 'p');
    expect(titles(tour)).toEqual([
      'Уходящий',
      '1. p/a',
      '2. p/b',
      '3. p/c',
      'В стороне — «p/out»',
      'Чем кончается',
    ]);
    const cards = sceneOf(leaving, { ...step0, subject: 'p' }).nodes.filter(
      (n) => n.shape === 'card',
    );
    expect(cards.map((n) => n.mark)).toEqual(['1', '2', '3', undefined]);
    const line = cards.slice(0, 3).map((n) => n.x);
    expect(new Set(line).size).toBe(1);
    expect(cards[3]?.x).toBeGreaterThan(Math.max(...line));
  });

  test('с этапа показывается путь, в который он входит', () => {
    expect(tourOf(g, 'path', 'lib/way/read').title).toBe('Путь: Путь читателя');
  });

  test('взгляд без своего рассказа ведёт обзор; граф из одного узла его не роняет', () => {
    expect(tourOf(g, 'gaps', '').title).toBe('Обзор');
    expect(tourOf(bare, 'map', '').steps).toHaveLength(1);
  });
});

/** Слова о последствиях сверяются с нарисованным и с панелью. */
describe('слова каскада', () => {
  const node = (id: string, kind: string, props: NodeProps = {}) => ({
    id,
    kind,
    label: id,
    description: '',
    props,
    ...(id.includes('/')
      ? { parent: id.split('/').slice(0, -1).join('/') }
      : {}),
  });
  /** Задание, на сообщение которого человек отвечает кнопкой; операция, на которую никто не откликается. */
  const answering = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [
      node('check', 'job', {
        schedule: { kind: 'interval', intervalMs: 60_000 },
      }),
      node('visit', 'aggregate'),
      node('paper', 'aggregate'),
      node('visit/late', 'event'),
      node('note', 'notification'),
      node('note/yes', 'variant'),
      node('agree', 'useCase', { type: 'command', callers: ['user'] }),
      node('join', 'useCase', { type: 'command', callers: ['user'] }),
      node('joined', 'event'),
      ...[1, 2, 3].flatMap((i) => [
        node(`s${i}`, 'screen'),
        node(`s${i}/go`, 'action'),
        node(`s${i}/again`, 'action'),
      ]),
    ],
    edges: [
      ['check', 'touches', 'visit'],
      ['check', 'emits', 'visit/late'],
      ['note', 'notifiedBy', 'visit/late'],
      ['note/yes', 'invokes', 'agree'],
      ['agree', 'touches', 'paper'],
      ['join', 'touches', 'visit'],
      ['join', 'emits', 'joined'],
      ...[1, 2, 3].flatMap((i) => [
        [`s${i}/go`, 'invokes', 'join'],
        [`s${i}/again`, 'invokes', 'join'],
      ]),
    ].map(([from = '', kind = '', to = '']) => ({ from, kind, to })),
  });
  const said = (g: WebGraph, id: string): string =>
    tourOf(g, 'cascade', id)
      .steps.map((s) => `${s.title}: ${s.text}`)
      .join('\n');
  const g = library();

  test('«Всё вместе» считает то же, что нарисовано и сказано на панели', () => {
    for (const [graph, id] of [
      [g, 'lib/loan/giveBack'],
      [answering, 'join'],
    ] as const) {
      const ctx = {
        g: graph,
        measure,
        dev: false,
        expanded: new Set<string>(),
      };
      const { scene, brief } = cascadeLens.build(ctx, id);
      const drawn = (kinds: readonly string[]): number =>
        scene.nodes.filter(
          (n) =>
            (n.wave ?? 0) > 0 && kinds.includes(graph.node(n.key)?.kind ?? ''),
        ).length;
      const all = tourOf(graph, 'cascade', id).steps.at(-1)?.text ?? '';
      const number = (text: string, word: RegExp): number =>
        Number(new RegExp(`(\\d+) ${word.source}`).exec(text)?.[1] ?? 0);
      expect(number(all, /вид/)).toBe(drawn(['aggregate']));
      expect(number(all, /событи/)).toBe(drawn(['event']));
      expect(number(all, /сообщени/)).toBe(drawn(['notification']));
      expect(number(brief.lead, /вид/)).toBe(drawn(['aggregate']));
      expect(number(brief.lead, /сообщени/)).toBe(drawn(['notification']));
      expect(number(brief.lead, /действи/)).toBe(number(all, /действи/));
    }
  });

  test('операция меняет данные и сообщает их событие — сказано, что именно произошло', () => {
    expect(said(g, 'lib/loan/giveBack')).toContain(
      'Сразу изменится «Выдача книги»: книга возвращена.',
    );
  });

  test('задание: просмотр — не изменение, событие — не всегда', () => {
    expect(said(g, 'lib/loan/watch')).not.toMatch(/[Ии]зменится/);
    expect(said(answering, 'check')).toContain(
      'Когда есть что менять, изменится «visit».',
    );
    expect(said(answering, 'check')).toContain(
      'Бывает не всегда: «visit/late»',
    );
  });

  test('нажатие в сообщении — дело человека, а не работа программы', () => {
    const words = said(answering, 'check');
    expect(words).toContain(
      'Человек может ответить: Кнопкой в сообщении: «agree». Тогда изменится и «paper».',
    );
    expect(words).not.toContain('Программа откликнулась');
    expect(words.split('\n').at(-1)).toContain('1 вид данных');
    const ctx = {
      g: answering,
      measure,
      dev: false,
      expanded: new Set<string>(),
    };
    const { brief } = cascadeLens.build(ctx, 'check');
    expect(brief.lead).not.toContain('программа сама');
    expect(brief.sections.map((s) => s.title)).toContain(
      'Что будет, только если он ответит',
    );
  });

  test('место — экран, а не кнопка; без откликов программа сама не действует', () => {
    const words = said(answering, 'join');
    expect(words).toContain('экран «s1» и ещё 2 места.');
    expect(words).toContain('Ничего другого за этим не следует.');
    expect(words).not.toContain('Дальше она действует сама');
  });

  test('нарисовано начало — сказано, сколько из скольких', () => {
    const n = 60;
    const wide = new WebGraph({
      app: { name: 'a', version: '1' },
      providers: [],
      nodes: [
        node('go', 'useCase', { type: 'command', callers: ['user'] }),
        ...Array.from({ length: n }, (_, i) => [
          node(`e${i}`, 'event'),
          node(`r${i}`, 'eventReaction'),
        ]).flat(),
      ],
      edges: Array.from({ length: n }, (_, i) => [
        { from: i ? `r${i - 1}` : 'go', kind: 'emits', to: `e${i}` },
        { from: `r${i}`, kind: 'subscribes', to: `e${i}` },
        { from: `r${i}`, kind: 'subscribes', to: `e${(i * 7) % n}` },
      ]).flat(),
    });
    const ctx = { g: wide, measure, dev: false, expanded: new Set<string>() };
    const { scene, brief } = cascadeLens.build(ctx, 'go');
    const drawn = scene.nodes.filter((x) => (x.wave ?? 0) > 0).length;
    expect(drawn).toBeLessThan(2 * n);
    expect(brief.lead).toContain(`${drawn} последстви`);
    expect(brief.lead).toContain(`из ${2 * n}.`);
    expect(said(wide, 'go')).toContain(`из ${2 * n}.`);
  });
});

describe('слова обзора', () => {
  const people = [
    'Студенту',
    'Ментору',
    'Автору',
    'Гостю',
    'Соседу',
    'Коллеге',
    'Другу',
  ];
  const nodes = [
    { id: 'ui', kind: 'uiModule', label: 'Раздел', description: '', props: {} },
    ...['a', 'b', 'c'].map((id) => ({
      id: `ui/${id}`,
      kind: 'story',
      label: id,
      description: '',
      props: {},
      parent: 'ui',
    })),
    ...people.map((who, i) => ({
      id: `n${i}`,
      kind: 'notification',
      label: `Сообщение ${i}`,
      description: `${who} сообщают новости.`,
      props: {},
    })),
  ];
  const school = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes,
    edges: [{ from: 'ui', kind: 'omits', to: 'ui/c' }],
  });
  const { steps } = tourOf(school, 'map', '');

  test('сценариев столько, сколько включено, остальные названы отдельно', () => {
    const live = sceneOf(school, { ...step0, lens: 'map' }).nodes.filter(
      (n) => school.node(n.key)?.kind === 'story' && !n.loose,
    );
    expect(live).toHaveLength(2);
    expect(steps[0]?.text).toContain(
      '2 сценария (ещё 1 в приложение не включены)',
    );
  });

  test('получатели названы не все — сказано, сколько ещё', () => {
    const text = steps.find((s) => s.lens === 'messages')?.text ?? '';
    const more = Number(/и ещё (\d+) адресат/.exec(text)?.[1]);
    expect(more + 4).toBe(
      audiences(school).filter((a) => a.key !== NO_AUDIENCE).length,
    );
  });

  test('о самых меняемых данных — один шаг, и просмотр в число не входит', () => {
    const about = tourOf(library(), 'map', '').steps.filter(
      (s) => s.lens === 'changes',
    );
    expect(about).toHaveLength(1);
    expect(about[0]?.title).toContain('Больше всего способов изменить');
    expect(about[0]?.text).toContain('Люди — 2 способа');
    expect(about[0]?.text).not.toContain('Программа сама');
  });
});
