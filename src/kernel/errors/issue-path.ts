import * as v from 'valibot';
import { SchemaMark } from '../schema/schema-mark';
import { type Node, OBJECTS, TUPLES, unwrapped } from '../schema/schema-nodes';
import { SecretSchema } from '../schema/secret-schema';

const SECRET = new SchemaMark('secret');

/** Виды с вариантами. */
const CHOICES = new Set(['variant', 'union', 'intersect']);

/** Виды, где ключ — данные, а не имя из схемы. */
const KEYED = new Set(['record', 'map']);

/**
 * Путь замечания через точку. В схеме с `F.secret` обрывается перед ключом из
 * данных (D-174): под меткой это любой, которого нет в схеме, вне её — негодный
 * ключ `record` или `Map`. Имена полей и номера элементов остаются — вызвавший видит, что
 * исправить.
 * @see src/kernel/errors/issue-path.test.ts
 */
export class IssuePath {
  private constructor() {}

  static of(schema: v.GenericSchema, issue: v.BaseIssue<unknown>): string {
    const path = v.getDotPath(issue);
    if (path === null || !SecretSchema.of(schema)) return path ?? '';
    const shown: string[] = [];
    let nodes: readonly Node[] = [schema as Node];
    let closed = false;
    for (const { key, origin } of issue.path ?? []) {
      const name = String(key);
      const layer = nodes.flatMap(IssuePath.layer);
      closed ||= layer.some((node) => SECRET.marked(node));
      const known = layer.some((node) => IssuePath.names(node, key));
      const hides = layer.some(
        (node) =>
          IssuePath.keepsSecretKeys(node) ||
          (KEYED.has(node.type) && origin === 'key'),
      );
      if (!known && (closed || hides)) break;
      shown.push(name);
      nodes = layer.flatMap((node) => IssuePath.child(node, name) ?? []);
    }
    return shown.join('.');
  }

  /** Схема, всё под её обёртками, `pipe` и `lazy` и её варианты. */
  private static layer(this: void, node: Node): readonly Node[] {
    return [node, ...IssuePath.inner(node).flatMap(IssuePath.layer)];
  }

  private static inner(node: Node): readonly Node[] {
    const pipe = node.pipe as readonly Node[] | undefined;
    if (pipe) return pipe.filter((item) => item.kind === 'schema');
    if (CHOICES.has(node.type)) return node.options as readonly Node[];
    const inner =
      node.type === 'lazy' ? SecretSchema.opened(node) : unwrapped(node);
    return inner === undefined ? [] : [inner];
  }

  /**
   * Знает ли схема ключ сама: имя поля или номер элемента. Номер — число: у
   * `record` рядом в `union` ключ — строка.
   */
  private static names(node: Node, key: unknown): boolean {
    if (OBJECTS.has(node.type)) {
      return Object.hasOwn(node.entries as object, String(key));
    }
    return (
      typeof key === 'number' &&
      (node.type === 'array' || TUPLES.has(node.type))
    );
  }

  /** Метка в ключе `record` или `Map`; `lazy` не раскрылся — при сомнении да. */
  private static keepsSecretKeys(this: void, node: Node): boolean {
    if (node.type === 'lazy') return SecretSchema.opened(node) === undefined;
    if (!KEYED.has(node.type)) return false;
    return SecretSchema.of(node.key as Node) !== undefined;
  }

  private static child(node: Node, key: string): Node | undefined {
    const entries = node.entries as Readonly<Record<string, Node>> | undefined;
    if (entries && Object.hasOwn(entries, key)) return entries[key];
    const items = node.items as readonly Node[] | undefined;
    // Список хранит схему в `item`, `record` и `Map` — в `value`, прочие — в `rest`.
    const other = node.item ?? node.value ?? node.rest;
    return (items?.[Number(key)] ?? other) as Node | undefined;
  }
}
