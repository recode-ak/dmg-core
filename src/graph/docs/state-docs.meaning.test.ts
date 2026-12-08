import { describe, expect, test } from 'bun:test';
import { AppGraph } from '../domain/app-graph';
import type { GraphNode } from '../graph.types';
import { shopApp } from './docs.fixture';
import { shopFiles } from './docs.test-kit';

type Json = Readonly<Record<string, unknown>>;

const graph = new AppGraph(shopApp()).build();

/** Текст всего дерева так, как его читает человек: `\|`, `\[`, `\]` и `<br>` возвращены в исходные символы. */
const text = [...shopFiles().values()]
  .join('\n')
  .replaceAll('<br>', '\n')
  .replace(/\\([|[\]])/g, '$1');

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Схемы верхнего уровня узла: значения свойств — объект JSON Schema с `properties`. */
function topSchemas(node: GraphNode): Json[] {
  return Object.values(node.props).filter(
    (value): value is Json =>
      isObject(value) && value.type === 'object' && isObject(value.properties),
  );
}

/** У узла своя страница или секция корня: `id` в строке шапки «Вид: …»; строка таблицы шапки не имеет. */
const hasPage = (node: GraphNode): boolean =>
  text
    .split('\n')
    .some(
      (line) => line.startsWith('Вид:') && line.includes(`id: \`${node.id}\``),
    );

/**
 * Инвариант смысла: сокращение формата не убирает подписи и описания
 * узлов, описания полей верхнего уровня и подписи видов рёбер.
 * Не проверяются: описания вложенных полей (они в Def) и отказы листьев `anyOf`
 * (пользователю не уходят).
 */
describe('StateDocs: смысл страниц сохраняется', () => {
  test('подпись и непустое описание каждого узла графа есть в дереве', () => {
    expect(graph.nodes().length).toBeGreaterThan(30);
    for (const node of graph.nodes()) {
      expect(text, node.id).toContain(node.label);
      if (node.description.trim() !== '') {
        expect(text, node.id).toContain(node.description);
      }
    }
  });

  test('описание каждого поля верхнего уровня каждой схемы страницы есть в дереве', () => {
    let checked = 0;
    for (const node of graph.nodes().filter(hasPage)) {
      for (const schema of topSchemas(node)) {
        for (const [name, field] of Object.entries(schema.properties as Json)) {
          const description = isObject(field) ? field.description : undefined;
          if (typeof description !== 'string' || description === '') continue;
          expect(text, `${node.id}.${name}`).toContain(description);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  // Узлы-строки каталогов: `payload` события и данные ошибки — «поле: тип — описание».
  test('описание каждого поля верхнего уровня payload событий и ошибок есть в дереве', () => {
    let checked = 0;
    const rows = graph
      .nodes()
      .filter((node) => node.kind === 'event' || node.kind === 'error');
    for (const node of rows) {
      for (const schema of topSchemas(node)) {
        for (const [name, field] of Object.entries(schema.properties as Json)) {
          const description = isObject(field) ? field.description : undefined;
          if (typeof description !== 'string' || description === '') continue;
          expect(text, `${node.id}.${name}`).toContain(description);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  test('подпись вида каждого ребра графа есть в дереве', () => {
    const labels = new Map(
      graph.providers.flatMap((p) => p.edgeKinds.map((k) => [k.kind, k.label])),
    );
    const kinds = new Set(graph.edges().map((edge) => edge.kind));
    expect(kinds.size).toBeGreaterThan(5);
    for (const kind of kinds) {
      const label = labels.get(kind);
      expect(label, kind).toBeDefined();
      // строка связи со стрелкой — в разделе «Связи» или в ячейке таблицы
      const shown = ['→', '←'].some((arrow) =>
        text.includes(`${arrow} ${label}:`),
      );
      expect(shown, kind).toBe(true);
    }
  });
});
