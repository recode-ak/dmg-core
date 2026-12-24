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
   * маска по схеме не найдёт: преобразование или схема с ним после помеченного
   * в `pipe`, преобразованный ключ `variant`. Помеченное целиком и без метки —
   * нет; неразбираемый вид без преобразования поверх — тоже нет: маска
   * скрывает его целиком.
   */
  reshaped(schema: v.GenericSchema): boolean {
    const node = schema as Node;
    if (isMarked(node, this.key) || !this.contains(node)) return false;
    let held = false;
    for (const item of (node.pipe as readonly Node[] | undefined) ?? []) {
      if (item.kind === 'schema') {
        // Хвостовая схема с преобразованием внутри меняет уже помеченное.
        if (held && this.changes(item)) return true;
        held ||= this.contains(item);
      } else if (held && this.reshaping(item)) {
        return true;
      }
    }
    if (node.type === 'variant' && this.keysChange(node)) return true;
    return (childSchemas(node) ?? []).some((child) => this.reshaped(child));
  }

  private reshaping(item: Node): boolean {
    return (
      (item.kind as string) === 'transformation' && !SAME_SHAPE.has(item.type)
    );
  }

  /** Есть ли в схеме преобразование формы; неразбираемый вид — да. */
  private changes(node: Node): boolean {
    const pipe = node.pipe as readonly Node[] | undefined;
    if (pipe?.some((item) => this.reshaping(item))) return true;
    const children = childSchemas(node);
    return (
      children === undefined || children.some((child) => this.changes(child))
    );
  }

  /**
   * Преобразован ли ключ `variant`, свой или вложенного: маска выбирает ветку
   * по значению ключа после разбора и ошибётся веткой.
   */
  private keysChange(node: Node, keys = [node.key as string]): boolean {
    return (node.options as readonly Node[]).some((option) => {
      if (option.type === 'variant') {
        return this.keysChange(option, [...keys, option.key as string]);
      }
      const entries = option.entries as Readonly<Record<string, Node>>;
      return keys.some((key) => {
        const entry = entries[key];
        return entry !== undefined && this.changes(entry);
      });
    });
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

  /** Ветки `variant` по значениям; хоть для одного нет ни одной — `undefined`. */
  private chosen(
    node: Node,
    values: readonly unknown[],
  ): readonly Node[] | undefined {
    if (node.type !== 'variant' || values.length === 0) return undefined;
    const options: Node[] = [];
    for (const value of values) {
      const found = this.candidates(node, value);
      if (found.length === 0) return undefined;
      options.push(...found);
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

  /**
   * Первая ветка `variant`, чьи ключи подходят значению; нет — `undefined`.
   * Подойти могут несколько — все даёт `options`.
   */
  option(schema: v.GenericSchema, value: unknown): v.GenericSchema | undefined {
    return this.candidates(schema as Node, value)[0];
  }

  /**
   * Все ветки `variant`, чьи ключи подходят значению: разбор берёт первую, у
   * которой сошлась вся схема, по значению это не видно.
   */
  options(schema: v.GenericSchema, value: unknown): readonly v.GenericSchema[] {
    return this.candidates(schema as Node, value);
  }

  /** `keys` — ключи всех `variant` по пути: ветка отвечает каждому. */
  private candidates(
    node: Node,
    value: unknown,
    keys = [node.key as string],
  ): readonly Node[] {
    if (!isPlainObject(value)) return [];
    return (node.options as readonly Node[]).flatMap((option) => {
      if (option.type === 'variant') {
        const nested = this.candidates(option, value, [
          ...keys,
          option.key as string,
        ]);
        // Помеченный целиком вложенный `variant` скрывает и свои ветки.
        return nested.length > 0 && isMarked(option, this.key)
          ? [option]
          : nested;
      }
      // `entries`, а не `field`: у помеченной целиком ветки ключи те же.
      const entries = option.entries as Readonly<Record<string, Node>>;
      return keys.every((key) => this.accepts(entries[key], value, key))
        ? [option]
        : [];
    });
  }

  /** Подходит ли ключу ветки значение; отсутствие — как у `v.variant`. */
  private accepts(
    entry: Node | undefined,
    value: Record<string, unknown>,
    key: string,
  ): boolean {
    if (entry === undefined) return false;
    // `exactOptional` не принимает `undefined`, а отсутствие `v.variant`
    // принимает; `optional` и `nullish` принимают и то и другое.
    if (!(key in value) && entry.type === 'exact_optional') return true;
    return (
      entry['~run']({ value: value[key] }, { abortEarly: true }).issues ===
      undefined
    );
  }

  private search(node: Node): boolean {
    if (isMarked(node, this.key)) return true;
    const children = childSchemas(node);
    if (children === undefined) return true;
    return children.some((child) => this.contains(child));
  }
}
