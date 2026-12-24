import { describe, expect, test } from 'bun:test';
import type { Graph } from '../graph';
import type { GraphNodeInput } from '../graph.types';
import { GraphBuilder } from '../graph-builder';
import { GraphSearch } from './graph-search';
import { QueryText } from './query-text';

const node = (
  id: string,
  label: string,
  description = '',
  kind = 'uc',
): GraphNodeInput => ({ kind, id, label, description });

function graphOf(...nodes: GraphNodeInput[]): Graph {
  return new GraphBuilder()
    .add({
      name: 'search-toy',
      version: '1',
      kinds: () => ({
        nodes: [
          { kind: 'area', label: 'Область', description: '-' },
          { kind: 'uc', label: 'Операция', description: '-' },
        ],
        edges: [],
      }),
      contribute: () => ({
        nodes: [node('app', 'Приложение', '', 'area'), ...nodes],
        edges: [],
      }),
    })
    .build();
}

const graph = graphOf(
  node('app/completeTask', 'Завершить задачу', 'Отмечает дело выполненным.'),
  node('app/enrollStudent', 'Зачислить ученика', 'Запись на поток курса.'),
  node('app/listStreams', 'Потоки', 'Все потоки и запись на них.'),
  node('app/elka', 'Ёлка', 'Наряжает ёлку к празднику.'),
);
const search = new GraphSearch(graph);
const ids = (words: string, limit?: number) =>
  search.find(words, limit).nodes.map(({ id }) => id);

describe('GraphSearch: по каким словам находится', () => {
  test.each([
    ['подпись', 'зачислить', ['app/enrollStudent']],
    ['описание', 'выполненным', ['app/completeTask']],
    ['id, без учёта регистра', 'ENROLLstudent', ['app/enrollStudent']],
    ['другая форма длинного слова', 'зачисление', []],
    ['другая форма: 2 буквы', 'учениками', ['app/enrollStudent']],
    ['другая форма: 1 буква у 4–5', 'ёлки', ['app/elka']],
    ['ё как е', 'елка', ['app/elka']],
    ['подпись вида', 'операция зачислить', ['app/enrollStudent']],
    ['одно из двух не нашлось', 'зачислить самолёт', []],
    ['знаки между словами', ' «Зачислить», ученика! ', ['app/enrollStudent']],
  ])('%s', (_, words, expected) => {
    expect(ids(words)).toEqual(expected);
  });

  test.each(['', '  ', '— ! _ -'])('без слова «%s» — пусто', (words) => {
    expect(search.find(words)).toEqual({ total: 0, nodes: [] });
  });

  test('латинское слово не укорачивается', () => {
    expect(ids('completeTaskX')).toEqual([]);
  });

  test('узел ответа — ссылка и описание', () => {
    expect(search.find('зачислить').nodes).toEqual([
      {
        id: 'app/enrollStudent',
        kind: 'uc',
        kindLabel: 'Операция',
        label: 'Зачислить ученика',
        description: 'Запись на поток курса.',
      },
    ]);
  });
});

describe('GraphSearch: сколько букв отбрасывается', () => {
  const found = (label: string, word: string) =>
    new GraphSearch(graphOf(node('app/x', label))).find(word).total;

  test.each([
    ['3 буквы — целиком', 'Ко', 'код', 0],
    ['4 буквы — одна', 'Дел', 'дело', 1],
    ['4 буквы — не две', 'Де', 'дело', 0],
    ['5 букв — одна', 'Пото', 'поток', 1],
    ['5 букв — не две', 'Пот', 'поток', 0],
    ['6 букв — две', 'Запи', 'запись', 1],
    ['6 букв — не три', 'Зап', 'запись', 0],
  ])('%s', (_, label, word, total) => {
    expect(found(label, word)).toBe(total);
  });
});

describe('GraphSearch: порядок и предел', () => {
  const ordered = graphOf(
    node('app/a', 'Первый', 'поток и запись'),
    node('app/b', 'Поток', 'запись'),
    node('app/c', 'Запись на поток'),
    node('app/stream', 'Третий', 'поток, запись'),
    node('app/d', 'Запись', 'поток'),
  );

  test('раньше — где больше слов в подписи или конце id; дальше — порядок графа', () => {
    expect(
      new GraphSearch(ordered).find('запись поток').nodes.map((n) => n.id),
    ).toEqual(['app/c', 'app/b', 'app/d', 'app/a', 'app/stream']);
  });

  test('последний сегмент id весит как подпись, прочие сегменты — нет', () => {
    const tail = graphOf(
      node('app/flow', 'Область', '', 'area'),
      node('app/flow/x', 'Икс'),
      node('app/z-flow', 'Зет'),
    );
    expect(new GraphSearch(tail).find('flow').nodes.map((n) => n.id)).toEqual([
      'app/flow',
      'app/z-flow',
      'app/flow/x',
    ]);
  });

  const many = (count: number) =>
    new GraphSearch(
      graphOf(
        ...Array.from({ length: count }, (_, i) =>
          node(`app/n${String(i).padStart(2, '0')}`, 'Узел', 'поток'),
        ),
      ),
    );

  test.each([
    [20, 20],
    [21, 20],
  ])('узлов %i — показано %i', (count, shown) => {
    const found = many(count).find('поток');
    expect(found.total).toBe(count);
    expect(found.nodes).toHaveLength(shown);
  });

  test('свой предел', () => {
    expect(many(3).find('поток', 2).nodes).toHaveLength(2);
  });
});

describe('QueryText.search', () => {
  const text = new QueryText('Граница.');
  const line = 'app/enrollStudent — Операция «Зачислить ученика»';

  test('всё показано', () => {
    expect(text.search(search.find('зачислить'))).toEqual([
      'Найдено — 1',
      `  ${line} · Запись на поток курса.`,
      '',
      'Граница.',
    ]);
  });

  test('показано не всё', () => {
    const lines = text.search(search.find('поток', 1));
    expect(lines[0]).toBe('Найдено — 2, показано 1: добавь слово.');
    expect(lines).toHaveLength(4);
  });

  test('пусто — без границы', () => {
    expect(text.search(search.find('самолёт'))).toEqual([
      'Ничего не нашлось. Возьми другое слово.',
    ]);
  });

  const described = (description: string) =>
    text.search({
      total: 1,
      nodes: [
        { id: 'a', kind: 'uc', kindLabel: 'UC', label: 'А', description },
      ],
    })[1];

  test.each([
    ['без описания — без хвоста', '', '  a — UC «А»'],
    [
      'переводы строк — пробел',
      'раз\nдва\r\nтри',
      '  a — UC «А» · раз два три',
    ],
    [
      '160 знаков целиком',
      'я'.repeat(160),
      `  a — UC «А» · ${'я'.repeat(160)}`,
    ],
    ['161 — обрезано', 'я'.repeat(161), `  a — UC «А» · ${'я'.repeat(160)}…`],
    [
      'пару на границе не рвёт',
      `${'я'.repeat(159)}😀`,
      `  a — UC «А» · ${'я'.repeat(159)}…`,
    ],
  ])('%s', (_, description, expected) => {
    expect(described(description)).toBe(expected);
  });
});
