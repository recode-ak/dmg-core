import { expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import { cascadeLens } from './cascade-lens';

/** Действие `go`, которое объявило вызовы `calls` и события `emits`. */
const briefOf = (calls: string[], emits: string[] = []) => {
  const g = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: ['go', ...calls, ...emits].map((id) => ({
      id,
      kind: emits.includes(id) ? 'event' : 'useCase',
      label: id,
      description: '',
      props: emits.includes(id) ? {} : { type: 'command' },
    })),
    edges: [
      ...calls.map((to) => ({ kind: 'calls', from: 'go', to })),
      ...emits.map((to) => ({ kind: 'emits', from: 'go', to })),
    ],
  });
  const ctx = {
    g,
    measure: (text: string, px: number) => text.length * px * 0.45,
    dev: false,
    expanded: new Set<string>(),
  };
  const { lead, sections } = cascadeLens.build(ctx, 'go').brief;
  return [lead, ...sections.map((s) => s.title)].join('\n');
};

test('вызов один — программа его сделает', () => {
  expect(briefOf(['a'])).toContain('рограмма сама сделает 1 действие');
  expect(briefOf(['a'])).toContain('Программа сделает сама');
});

test('вызовов объявлено несколько — только может сделать', () => {
  expect(briefOf(['a', 'b'])).toContain(
    'рограмма сама может сделать 2 действия',
  );
  expect(briefOf(['a', 'b'])).toContain('Программа может сделать сама');
});

test('под вопросом только события — вызов остаётся точным', () => {
  expect(briefOf(['a'], ['x', 'y'])).toContain('Программа сделает сама');
});
