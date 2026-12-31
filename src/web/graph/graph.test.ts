import { describe, expect, test } from 'bun:test';
import { library } from '../library.test-kit';
import { audiences, NO_AUDIENCE } from './audiences';
import { cascade } from './cascade';
import { changers } from './changers';
import { entries, isPressed, operationsOfStory } from './entries';
import { gaps } from './gaps';
import { moduleLinks } from './module-links';
import { neighbours } from './neighbours';
import { placesOf, processModel } from './process-model';
import { search } from './search';
import { freeGroups, stateMachine } from './state-machine';
import { WebGraph } from './web-graph';

const g = library();
const BACK = 'lib/loan/giveBack';

describe('кто вызывает операцию', () => {
  const [screen, plug] = entries(g, BACK);

  test('кнопка общего экрана ведёт к каждой сторис и помечена общей', () => {
    expect(screen?.via).toBe('screen');
    expect(screen?.stories.map((s) => [s.story.id, s.shared])).toEqual([
      ['ui/first', true],
      ['ui/second', true],
    ]);
  });

  test('кнопка дела находит сторис через место на экране', () => {
    expect(plug?.via).toBe('plug');
    expect(plug?.stories.map((s) => [s.story.id, s.shared])).toEqual([
      ['ui/third', false],
    ]);
    expect(operationsOfStory(g, 'ui/third').map((op) => op.id)).toEqual([BACK]);
  });
});

describe('что будет, если', () => {
  const { waves, links, truncated } = cascade(g, BACK);

  test('волны идут через событие, реакцию и вызванную команду', () => {
    expect(waves.get('lib/loan/loan/returned')).toBe(1);
    expect(waves.get('lib/stock/putBack')).toBe(2);
    expect(waves.get('ui/thanks')).toBe(2);
    expect(waves.get('lib/stock/move')).toBe(3);
    expect(waves.get('lib/stock/shelf')).toBe(4);
    expect(truncated).toBe(false);
  });

  test('чтение последствием не считается', () => {
    expect(waves.has('lib/loan/list')).toBe(false);
  });

  test('назад — кнопки и сторис', () => {
    expect(waves.get('ui/shared/back')).toBe(-1);
    expect(waves.get('ui/first')).toBe(-2);
  });

  test('обрезка по глубине видна', () => {
    const short = cascade(g, BACK, { depth: 2 });
    expect(short.truncated).toBe(true);
    expect(short.waves.has('lib/stock/move')).toBe(false);
  });

  test('задание просматривает данные — связь мягкая, изменение не утверждается', () => {
    expect(links.find((l) => l.to === 'lib/loan/loan')?.soft).toBe(false);
    expect(cascade(g, 'lib/loan/watch').links[0]?.soft).toBe(true);
  });
});

describe('кто меняет', () => {
  test('люди и программа разделены, запрос не меняет', () => {
    const { people, program, viewers } = changers(g, 'lib/loan/loan');
    expect(people.map((c) => c.operation.id)).toEqual([
      BACK,
      'lib/loan/hidden',
    ]);
    expect(program).toEqual([]);
    expect(viewers.map((c) => [c.operation.id, c.mode])).toEqual([
      ['lib/loan/watch', 'scans'],
    ]);
  });

  test('команда, которую зовёт только реакция, — без человека', () => {
    const { people, program } = changers(g, 'lib/stock/shelf');
    expect(people).toEqual([]);
    expect(program[0]?.calledBy.map((n) => n.id)).toEqual([
      'lib/stock/putBack',
    ]);
  });
});

/** Две операции сообщают об одном событии; одну из них запускает поступок человека в мессенджере. */
const twoCauses = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: (
    [
      ['close', 'useCase'],
      ['leave', 'useCase'],
      ['left', 'event'],
      ['full', 'event'],
      ['reply', 'eventReaction'],
      ['seat', 'aggregate'],
      ['ui', 'uiSet'],
      ['ui/left', 'chatSignal', 'ui'],
    ] as const
  ).map(([id, kind, parent]) => ({
    id,
    kind,
    label: id,
    description: '',
    ...(parent ? { parent } : {}),
    props: kind === 'useCase' ? { type: 'command', callers: ['system'] } : {},
  })),
  edges: [
    { kind: 'emits', from: 'close', to: 'left' },
    { kind: 'emits', from: 'close', to: 'full' },
    { kind: 'emits', from: 'leave', to: 'left' },
    { kind: 'subscribes', from: 'reply', to: 'left' },
    { kind: 'touches', from: 'leave', to: 'seat' },
    { kind: 'invokes', from: 'ui/left', to: 'leave' },
  ],
});

describe('бывает не всегда', () => {
  const softOf = (root: string) =>
    cascade(twoCauses, root).links.map((l) => [l.from, l.to, l.soft ?? false]);

  test('одно из нескольких событий и событие с другой причиной — мягкие связи', () => {
    expect(softOf('close')).toEqual([
      ['close', 'left', true],
      ['close', 'full', true],
      ['left', 'reply', true],
    ]);
    const { otherCauses } = cascade(twoCauses, 'close');
    expect(otherCauses.get('left')?.map((n) => n.id)).toEqual(['leave']);
  });

  test('вызовов объявлено несколько — какой будет, не сказано; один — точно', () => {
    const op = (id: string) => ({
      ...{ id, kind: 'useCase', label: id, description: '' },
      props: { type: 'command' },
    });
    const call = (from: string, to: string) => ({ kind: 'calls', from, to });
    const g = new WebGraph({
      app: { name: 'a', version: '1' },
      providers: [],
      nodes: ['one', 'many', 'a', 'b'].map(op),
      edges: [call('one', 'a'), call('many', 'a'), call('many', 'b')],
    });
    const soft = (root: string) =>
      cascade(g, root).links.map((l) => [l.from, l.to, l.soft]);
    expect(soft('one')).toEqual([['one', 'a', false]]);
    expect(soft('many')).toEqual([
      ['many', 'a', true],
      ['many', 'b', true],
    ]);
    expect(soft('a')).toEqual([
      ['one', 'a', false],
      ['many', 'a', true],
    ]);
  });

  test('спросили о самом событии — отклик на него не под сомнением', () => {
    const links = cascade(twoCauses, 'left').links;
    expect(links.find((l) => l.to === 'reply')?.soft ?? false).toBe(false);
  });

  test('поступок в мессенджере — человек, хотя операцию зовёт программа', () => {
    const { people, program } = changers(twoCauses, 'seat');
    expect(people.map((c) => c.operation.id)).toEqual(['leave']);
    expect(program).toEqual([]);
  });
});

test('получатели читаются из описаний: перечисление, середина фразы, общий чат', () => {
  const who = Object.fromEntries(
    audiences(g).map((a) => [a.label, a.notifications.map((n) => n.id)]),
  );
  expect(who).toEqual({
    Хранителю: ['ui/desk', 'ui/digest', 'ui/keeper'],
    Читателю: ['ui/thanks', 'ui/desk'],
    'В общий чат': ['ui/board'],
  });
  expect(who[NO_AUDIENCE]).toBeUndefined();
});

test('путь: порядок автора, исходы и переходы вложенного процесса', () => {
  const model = processModel(g, 'lib/way');
  expect(model?.stages.map((s) => s.label)).toEqual([
    'Берёт книгу',
    'Читает',
    'Возвращает',
  ]);
  expect(
    model?.transitions.map((t) => [t.when, t.to ?? t.outcome, t.nested?.id]),
  ).toEqual([
    ['взял', 'lib/way/read', undefined],
    ['дочитал', 'lib/way/back', undefined],
    ['Сказал', 'lib/way/back', 'lib/talk'],
    ['вернул', 'done', undefined],
    ['берёт ещё', 'lib/way/take', undefined],
  ]);
  expect(placesOf(g, BACK).map((p) => p.stage.label)).toEqual(['Возвращает']);
});

test('состояния: одинаковые концы — одна линия с двумя именами', () => {
  const loan = g.node('lib/loan/loan');
  const { statuses, moves } = loan
    ? stateMachine(loan)
    : { statuses: [], moves: [] };
  expect(statuses.map((s) => s.label)).toEqual([
    'На руках',
    'Просрочена',
    'Возвращена',
  ]);
  expect(moves.find((m) => m.from === 'late')?.names).toEqual([
    'close',
    'lose',
  ]);
});

test('операцию, открытую агенту, человеку есть чем запустить', () => {
  const read = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [],
    edges: [{ kind: 'agentReads', from: 'a/ask', to: 'a/get' }],
  });
  expect(isPressed(read, 'a/get')).toBe(true);
});

test('связи модулей: объявленные отдельно от настоящих', () => {
  expect(
    moduleLinks(g).map((l) => [
      l.from,
      l.to,
      l.declared,
      l.via.map((v) => v.kind),
    ]),
  ).toEqual([
    ['lib/stock', 'lib/loan', false, ['subscribes', 'calls']],
    ['lib/loan', 'lib/stock', true, []],
  ]);
});

test('обрывы: событие без отклика, операция без кнопки', () => {
  const found = Object.fromEntries(
    gaps(g).map((x) => [x.key, x.nodes.map((n) => n.id)]),
  );
  expect(found.silent).toEqual(['lib/loan/loan/ignored']);
  expect(found.unreachable).toEqual(['lib/loan/hidden']);
});

test('соседи показывают и внешние концы', () => {
  const fails = neighbours(g, BACK).find((x) => x.kind === 'failsWith');
  expect(fails?.nodes[0]).toMatchObject({
    kind: 'external',
    label: 'NOT_FOUND',
  });
});

test('поиск: часть id, другое окончание слова, лишнее слово не находит', () => {
  expect(search(g.nodes, 'giveB')[0]?.id).toBe(BACK);
  expect(search(g.nodes, 'вернул книги').map((n) => n.id)).toContain(BACK);
  expect(search(g.nodes, 'вернуть жираф')).toEqual([]);
});

test('поиск: название с другим окончанием выше совпадения в описании', () => {
  const at = (id: string, label: string, description: string) => ({
    id,
    kind: 'useCase',
    label,
    description,
    props: {},
  });
  const nodes = [
    at('a', 'Сводка', 'Напоминает о заявках'),
    at('b', 'Принять заявку', ''),
  ];
  const found = search(nodes, 'заявках', (n) => n.description);
  expect(found[0]?.id).toBe('b');
});

test('состояния, между которыми ходят свободно, — одна группа; пара — нет', () => {
  const both = (a: string, b: string) => [
    { from: a, to: b, names: [] },
    { from: b, to: a, names: [] },
  ];
  const groups = freeGroups({
    statuses: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, label: name })),
    moves: [
      ...both('b', 'c'),
      ...both('c', 'd'),
      ...both('b', 'd'),
      ...both('a', 'e'),
      { from: 'a', to: 'b', names: [] },
    ],
  });
  expect(groups).toEqual([['b', 'c', 'd']]);
});
