import { describe, expect, it, spyOn } from 'bun:test';
import { GraphId } from '../graph-id';
import { GraphIdResolver } from './graph-id-resolver';
import { exampleGraph, HUB_SIZE, queryGraph } from './query.fixture';

const resolver = () => new GraphIdResolver(queryGraph());

const ambiguous = (input: string) => {
  const found = resolver().resolve(input);
  if (found.status !== 'ambiguous') {
    throw new Error(`Ожидалось ambiguous, получено ${found.status}`);
  }
  return found;
};

const unknown = (input: string) => {
  const found = resolver().resolve(input);
  if (found.status !== 'unknown') {
    throw new Error(`Ожидалось unknown, получено ${found.status}`);
  }
  return found;
};

describe('GraphIdResolver: найден', () => {
  it('полный id — found, match full', () => {
    const found = resolver().resolve('core/svc');
    expect(found).toMatchObject({
      status: 'found',
      match: 'full',
      node: { id: 'core/svc', kind: 'unit' },
    });
  });

  it('хвост из одного сегмента — единственный узел, match tail', () => {
    expect(resolver().resolve('leaf')).toMatchObject({
      status: 'found',
      match: 'tail',
      node: { id: 'misc/solo/leaf' },
    });
  });

  it('хвост из двух сегментов выбирает среди одинаковых последних', () => {
    expect(resolver().resolve('n05/next')).toMatchObject({
      status: 'found',
      match: 'tail',
      node: { id: 'hub/n05/next' },
    });
  });

  it('полный id побеждает хвост другого узла', () => {
    expect(resolver().resolve('stream')).toMatchObject({
      status: 'found',
      match: 'full',
      node: { id: 'stream' },
    });
    expect(resolver().resolve('stream/stream')).toMatchObject({
      status: 'found',
      match: 'full',
      node: { id: 'stream/stream' },
    });
  });
});

describe('GraphIdResolver: неоднозначный хвост', () => {
  it('покажет первые 10 по GraphId.compare и сколько не показано', () => {
    const found = ambiguous('next');
    const ids = found.candidates.map((candidate) => candidate.id);
    expect(ids).toHaveLength(10);
    expect(ids).toEqual([...ids].sort(GraphId.compare));
    expect(ids[0]).toBe('hub/n01/next');
    expect(ids[9]).toBe('hub/n10/next');
    expect(found.more).toBe(HUB_SIZE - 10);
  });

  it('кандидат — id, kind, kindLabel и label; кандидатов меньше предела — more 0', () => {
    const found = ambiguous('part');
    expect(found.candidates).toEqual([
      {
        id: 'misc/left/part',
        kind: 'unit',
        kindLabel: 'Единица',
        label: 'Узел misc/left/part',
      },
      {
        id: 'misc/right/part',
        kind: 'unit',
        kindLabel: 'Единица',
        label: 'Узел misc/right/part',
      },
    ]);
    expect(found.more).toBe(0);
  });
});

describe('GraphIdResolver: неизвестный id', () => {
  it('подстрока раньше расстояния, внутри яруса — расстояние, затем порядок id', () => {
    // `alph` входит в `alphz` (расстояние 1) и `alph-long` (5) — ярус 0;
    // `aloh` — только Левенштейн 1, ярус 1, хотя по id идёт раньше обоих.
    expect(unknown('alph').nearest.map((n) => n.id)).toEqual([
      'names/alphz',
      'names/alph-long',
      'names/aloh',
    ]);
  });

  it('ближайших не больше пяти, поля как у кандидата', () => {
    const { nearest } = unknown('nex');
    expect(nearest).toHaveLength(5);
    expect(nearest.map((n) => n.id)).toEqual([
      'hub/n01/next',
      'hub/n02/next',
      'hub/n03/next',
      'hub/n04/next',
      'hub/n05/next',
    ]);
    expect(nearest[0]).toEqual({
      id: 'hub/n01/next',
      kind: 'unit',
      kindLabel: 'Единица',
      label: 'Узел hub/n01/next',
    });
  });

  it('регистр значим: «Leaf» неизвестен, но ближайший — узел `leaf`', () => {
    expect(unknown('Leaf').nearest[0]?.id).toBe('misc/solo/leaf');
    expect(unknown('NEXT').nearest[0]?.id).toBe('hub/n01/next');
  });

  it('ближайшие ищутся по последним k сегментам ввода', () => {
    expect(unknown('Solo/Leaf').nearest.map((n) => n.id)).toEqual([
      'misc/solo/leaf',
    ]);
  });

  it('опечатка в полном id: ближайший — сам узел, предков короче ввода в списке нет', () => {
    const found = new GraphIdResolver(exampleGraph()).resolve(
      'example/todo/createTsk',
    );
    if (found.status !== 'unknown') throw new Error(found.status);
    const ids = found.nearest.map((n) => n.id);
    expect(ids[0]).toBe('example/todo/createTask');
    expect(ids).not.toContain('example');
    expect(ids).not.toContain('example/todo');
  });

  it('внешний id — не узел: unknown', () => {
    expect(unknown('vendor/outside').nearest).toEqual([]);
  });
});

describe('GraphIdResolver: невалидный ввод', () => {
  it.each([
    ['пустой ввод', ''],
    ['пустой сегмент (//)', 'core//svc'],
    ['пробел в сегменте', 'core svc'],
  ])('%s — invalid с причиной', (_name, input) => {
    const found = resolver().resolve(input);
    expect(found.status).toBe('invalid');
    if (found.status === 'invalid')
      expect(found.reason.length).toBeGreaterThan(0);
  });
});

describe('GraphIdResolver: расстояние на длинном вводе', () => {
  const distance = () => spyOn(GraphIdResolver as never, 'distance');

  it('разница длин больше предела — не считается', () => {
    const spy = distance();
    try {
      expect(unknown('a'.repeat(200)).nearest).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('опечатка — считается и находится', () => {
    const spy = distance();
    try {
      expect(unknown('names/alpha').nearest.map((ref) => ref.id)).toContain(
        'names/alphz',
      );
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('ввод целиком содержит id — он в ближайших при любой разнице длин', () => {
    const input = `${'a'.repeat(50)}svc${'a'.repeat(50)}`;
    expect(unknown(input).nearest.map((ref) => ref.id)).toContain('core/svc');
  });
});
