import type * as v from 'valibot';
import {
  childSchemas,
  isMarked,
  isPlainObject,
  type MarkKey,
  type Node,
  objectNode,
  unwrapped,
} from './schema-nodes';

export type { MarkKey };

/** Преобразования, после которых значение той же формы. */
const SAME_SHAPE = new Set(['brand', 'flavor', 'readonly']);

/**
 * Обход метки в схеме по ключу `metadata` (D-116), без списков путей.
 * Неразбираемый вид (`lazy`…) считается помеченным — fail-closed для
 * `sensitive`/`secret`; у `service` `contains` и `at` на нём ненадёжны, точно —
 * `marked`. Экземпляр держать на процесс (константа модуля): кэш живёт в нём.
 */
export class SchemaMark {
  /** Метки `contains` по схеме: схема неизменна — кэш на экземпляр. */
  private readonly found = new WeakMap<object, boolean>();

  constructor(private readonly key: MarkKey) {}

  /** Помечена ли сама схема — без поддерева. */
  marked(schema: v.GenericSchema): boolean {
    return isMarked(schema as Node, this.key);
  }

  /** Есть ли метка в схеме или её поддереве; неразбираемый вид — да. */
  contains(schema: v.GenericSchema): boolean {
    const known = this.found.get(schema);
    if (known !== undefined) return known;
    const found = this.search(schema as Node);
    this.found.set(schema, found);
    return found;
  }

  /**
   * Меняет ли преобразование форму помеченного — тогда значение после разбора
   * маска по схеме не найдёт. Помеченное целиком и без метки — нет;
   * неразбираемый вид без преобразования поверх — тоже нет: маска скрывает его
   * целиком.
   */
  reshaped(schema: v.GenericSchema): boolean {
    const node = schema as Node;
    if (isMarked(node, this.key) || !this.contains(node)) return false;
    let held = false;
    for (const item of (node.pipe as readonly Node[] | undefined) ?? []) {
      if (item.kind === 'schema') {
        held ||= this.contains(item);
      } else if (
        held &&
        (item.kind as string) === 'transformation' &&
        !SAME_SHAPE.has(item.type)
      ) {
        return true;
      }
    }
    return (childSchemas(node) ?? []).some((child) => this.reshaped(child));
  }

  /**
   * Помечено ли поле по пути (строка через точку или список ключей — для
   * ключа с точкой): само, под помеченным или с помеченным в поддереве; у
   * `variant`/`union` — хотя бы в одной ветке. Путь вне схемы — нет.
   */
  at(schema: v.GenericSchema, path: string | readonly string[]): boolean {
    let nodes: readonly v.GenericSchema[] = [schema];
    for (const key of typeof path === 'string' ? path.split('.') : path) {
      const next: v.GenericSchema[] = [];
      for (const node of nodes.flatMap((n) => this.branches(n))) {
        if (!this.isObject(node)) {
          if (this.contains(node)) return true;
          continue;
        }
        const child = this.field(node, key);
        if (child !== undefined) next.push(child);
      }
      nodes = next;
    }
    return nodes.some((node) => this.contains(node));
  }

  /**
   * Ветки схемы под обёртками: у `variant` — по ключу каждого из `values`,
   * не нашлась — все; у `union` — все; иначе — сама схема. Помеченная
   * обёртка ветвей не раскрывает.
   */
  branches(
    schema: v.GenericSchema,
    ...values: readonly unknown[]
  ): readonly v.GenericSchema[] {
    let node = schema as Node;
    for (;;) {
      if (isMarked(node, this.key)) return [node];
      if (node.type === 'variant' || node.type === 'union') break;
      const inner = unwrapped(node);
      if (inner === undefined) return [schema];
      node = inner;
    }
    const options =
      this.chosen(node, values.filter(isPlainObject)) ??
      (node.options as readonly Node[]);
    return [...new Set(options.flatMap((o) => this.branches(o, ...values)))];
  }

  /** Ветки `variant` по значениям; хоть одна не нашлась — `undefined`. */
  private chosen(
    node: Node,
    values: readonly unknown[],
  ): readonly Node[] | undefined {
    if (node.type !== 'variant' || values.length === 0) return undefined;
    const options: Node[] = [];
    for (const value of values) {
      const option = this.variantOption(node, value);
      if (option === undefined) return undefined;
      options.push(option);
    }
    return options;
  }

  /** Объектная схема под обёртками и не помечена целиком. */
  isObject(schema: v.GenericSchema): boolean {
    return (
      objectNode(schema as Node, this.key, (n) => this.contains(n)) !==
      undefined
    );
  }

  /** Схема поля объекта по ключу: из `entries`, иначе `rest`; нет — `undefined`. */
  field(schema: v.GenericSchema, key: string): v.GenericSchema | undefined {
    const node = objectNode(schema as Node, this.key, (n) => this.contains(n));
    if (node === undefined) return undefined;
    const entries = node.entries as Readonly<Record<string, v.GenericSchema>>;
    if (Object.hasOwn(entries, key)) return entries[key];
    return node.rest as v.GenericSchema | undefined;
  }

  /** Ветка `variant` по значению; хоть одна не нашлась — `undefined`. */
  option(schema: v.GenericSchema, value: unknown): v.GenericSchema | undefined {
    return this.variantOption(schema as Node, value);
  }

  private variantOption(node: Node, value: unknown): Node | undefined {
    if (!isPlainObject(value)) return undefined;
    const key = node.key as string;
    for (const option of node.options as readonly Node[]) {
      if (option.type === 'variant') {
        const nested = this.variantOption(option, value);
        if (nested !== undefined) return nested;
        continue;
      }
      const discriminator = this.field(option, key);
      if (discriminator === undefined) continue;
      const parsed = discriminator['~run'](
        { value: value[key] },
        { abortEarly: true },
      );
      if (parsed.issues === undefined) return option;
    }
    return undefined;
  }

  private search(node: Node): boolean {
    if (isMarked(node, this.key)) return true;
    const children = childSchemas(node);
    if (children === undefined) return true;
    return children.some((child) => this.contains(child));
  }
}
