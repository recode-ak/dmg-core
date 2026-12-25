import * as v from 'valibot';
import { SchemaMark } from '#core/kernel/schema/schema-mark';
import {
  isPlainObject,
  type Node,
  OBJECTS,
  TUPLES,
  transforms,
  unwrapped,
} from '#core/kernel/schema/schema-nodes';
import { REDACTED } from '#core/kernel/schema/sensitive-mask';

const MARK = new SchemaMark('sensitive');

/** Виды, внутрь которых обход заходит; прочее — лист. */
const SHAPES = new Set([
  ...OBJECTS,
  ...TUPLES,
  'array',
  'record',
  'variant',
  'union',
]);

/**
 * Вход операции с `F.secret` для лога (D-174): значение остаётся, только если
 * поле есть в схеме и оно ему подходит, иначе `'[redacted]'` — туда секрет
 * попадает по ошибке. Имя поля остаётся: по нему находят опечатку. Помеченное
 * не трогает — его скрывает `SensitiveMask` следом.
 * @see src/app/oplog/fitting-input.test.ts
 */
export class FittingInput {
  private constructor() {}

  /** Копия `value`; исходное не меняется, исключений нет. */
  static of(schema: v.GenericSchema, value: unknown): unknown {
    return FittingInput.keep(schema as Node, value);
  }

  private static keep(node: Node, value: unknown): unknown {
    if (value === undefined || value === null) return value;
    if (MARK.marked(node)) return value;
    if (typeof value !== 'object' || !FittingInput.shaped(node)) {
      return FittingInput.fits(node, value) ? value : REDACTED;
    }
    if (node.pipe !== undefined) {
      return FittingInput.stages(node)
        .filter(FittingInput.shaped)
        .reduce(
          (out, stage) => FittingInput.keep(stage, out),
          value as unknown,
        );
    }
    const inner = unwrapped(node);
    if (inner !== undefined) return FittingInput.keep(inner, value);
    if (node.type === 'variant') {
      const options = FittingInput.options(node, value);
      return options.length === 0
        ? REDACTED
        : options.reduce(
            (out, o) => FittingInput.keep(o, out),
            value as unknown,
          );
    }
    if (node.type === 'union') {
      const options = node.options as readonly Node[];
      const option = options.find((o) => FittingInput.fits(o, value));
      return option === undefined ? REDACTED : FittingInput.keep(option, value);
    }
    if (node.type === 'array' || TUPLES.has(node.type)) {
      return FittingInput.list(node, value);
    }
    return FittingInput.object(node, value);
  }

  /** Ветки по ключу; проверка ключа бросила — ветки нет. */
  private static options(node: Node, value: unknown): readonly Node[] {
    try {
      return MARK.options(node, value) as readonly Node[];
    } catch {
      return [];
    }
  }

  private static list(node: Node, value: unknown): unknown {
    if (!Array.isArray(value)) return REDACTED;
    const items = (node.items ?? []) as readonly Node[];
    const rest = (node.item ?? node.rest) as Node | undefined;
    return value.map((item, i) => FittingInput.field(items[i] ?? rest, item));
  }

  /** Объект и `record`; негодный ключ `record` — сам данные: скрыт весь. */
  private static object(node: Node, value: unknown): unknown {
    if (!isPlainObject(value)) return REDACTED;
    const entries = (node.entries ?? {}) as Readonly<Record<string, Node>>;
    const rest = (node.value ?? node.rest) as Node | undefined;
    const key = node.key as Node | undefined;
    const names = Object.keys(value);
    if (key && !names.every((name) => FittingInput.fits(key, name))) {
      return REDACTED;
    }
    return Object.fromEntries(
      names.map((name) => {
        const schema = Object.hasOwn(entries, name) ? entries[name] : rest;
        return [name, FittingInput.field(schema, value[name])];
      }),
    );
  }

  private static field(schema: Node | undefined, value: unknown): unknown {
    return schema === undefined ? REDACTED : FittingInput.keep(schema, value);
  }

  /** Схемы `pipe`, которые видят поданное, — до первого преобразования. */
  private static stages(node: Node): readonly Node[] {
    const seen: Node[] = [];
    for (const item of node.pipe as readonly Node[]) {
      if ((item.kind as string) === 'transformation') break;
      if (item.kind !== 'schema') continue;
      seen.push(item);
      if (transforms(item)) break;
    }
    return seen;
  }

  private static shaped(this: void, node: Node): boolean {
    if (node.pipe !== undefined) {
      return FittingInput.stages(node).some(FittingInput.shaped);
    }
    const inner = unwrapped(node);
    return inner === undefined
      ? SHAPES.has(node.type)
      : FittingInput.shaped(inner);
  }

  /** Проверка автора, которая бросила, — не подошло; текст её не нужен. */
  private static fits(node: Node, value: unknown): boolean {
    try {
      return v.is(node, value);
    } catch {
      return false;
    }
  }
}
