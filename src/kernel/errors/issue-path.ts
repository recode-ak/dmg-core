import * as v from 'valibot';
import { SchemaMark } from '../schema/schema-mark';
import {
  childSchemas,
  type Node,
  OBJECTS,
  TUPLES,
  unwrapped,
} from '../schema/schema-nodes';

const SECRET = new SchemaMark('secret');

/** Виды с вариантами; `intersect` обход меток не разбирает, путь — может. */
const CHOICES = new Set(['variant', 'union', 'intersect']);

/**
 * Путь замечания через точку. Под `F.secret` обрывается перед ключом, которого
 * нет в схеме (D-174): ключ `record` или лишнего поля — это данные. Имена
 * полей и номера элементов остаются — вызвавший видит, что исправить.
 * @see src/kernel/errors/issue-path.test.ts
 */
export class IssuePath {
  private constructor() {}

  static of(schema: v.GenericSchema, issue: v.BaseIssue<unknown>): string {
    const path = v.getDotPath(issue) ?? '';
    if (path === '' || !SECRET.contains(schema)) return path;
    const shown: string[] = [];
    let nodes: readonly Node[] = [schema as Node];
    let closed = false;
    for (const { key } of issue.path ?? []) {
      const name = String(key);
      const layer = nodes.flatMap(IssuePath.layer);
      closed ||= layer.some((node) => SECRET.marked(node));
      const known = layer.some((node) => IssuePath.names(node, name));
      if (!known && (closed || layer.some(IssuePath.keepsSecretKeys))) break;
      shown.push(name);
      nodes = layer.flatMap((node) => IssuePath.child(node, name) ?? []);
    }
    return shown.join('.');
  }

  /** Схема, всё под её обёртками и `pipe` и её варианты. */
  private static layer(this: void, node: Node): readonly Node[] {
    const pipe = node.pipe as readonly Node[] | undefined;
    const inner = pipe
      ? pipe.filter((item) => item.kind === 'schema')
      : CHOICES.has(node.type)
        ? (node.options as readonly Node[])
        : [unwrapped(node) ?? []].flat();
    return [node, ...inner.flatMap(IssuePath.layer)];
  }

  /** Знает ли схема ключ сама: имя поля или номер элемента. */
  private static names(node: Node, key: string): boolean {
    if (OBJECTS.has(node.type))
      return Object.hasOwn(node.entries as object, key);
    return node.type === 'array' || TUPLES.has(node.type);
  }

  /** Метка в ключе `record`; неразбираемый вид — при сомнении да. */
  private static keepsSecretKeys(this: void, node: Node): boolean {
    if (CHOICES.has(node.type)) return false;
    if (node.type === 'record') return SECRET.contains(node.key as Node);
    return childSchemas(node) === undefined;
  }

  private static child(node: Node, key: string): Node | undefined {
    const entries = node.entries as Readonly<Record<string, Node>> | undefined;
    if (entries && Object.hasOwn(entries, key)) return entries[key];
    const items = node.items as readonly Node[] | undefined;
    // `record` хранит схему в `value`, список — в `item`, прочие — в `rest`.
    const other = node.item ?? node.rest;
    return (items?.[Number(key)] ??
      (node.type === 'record' ? node.value : other)) as Node | undefined;
  }
}
