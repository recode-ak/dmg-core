import { createHash } from 'node:crypto';
import type { JsonObject } from './schema-text.types';

/**
 * Отметка поля с полями внутри (D-121): самих их страница не перечисляет,
 * но отпечаток меняется от любой правки под полем — иначе `docs gen --check`
 * её не видит. Отпечаток — от вложенного: ни слова самого поля (его описание
 * стоит своей колонкой), ни `default` — функцию-умолчание конвертер вычисляет,
 * и отпечаток менялся бы от прогона к прогону.
 * @see src/graph/docs/field-print.test.ts
 */
export class FieldPrint {
  /** Ключи JSON Schema, под которыми лежат вложенные схемы. */
  private static readonly NESTED = [
    'properties',
    'items',
    'additionalItems',
    'additionalProperties',
    'anyOf',
    'oneOf',
    'allOf',
  ];
  private static readonly PRINT = /поля — в Def, отпечаток ([0-9a-f]{4})\)/g;

  constructor(private readonly field: JsonObject) {}

  /** Хвост типа ` (поля — в Def, отпечаток 74b1)`; полей внутри нет — пусто. */
  note(): string {
    const { field } = this;
    if (!FieldPrint.hasFields(field)) return '';
    const inner = Object.fromEntries(
      [...FieldPrint.NESTED, 'required']
        .filter((key) => key in field)
        .map((key) => [key, field[key]]),
    );
    const print = createHash('sha256')
      .update(JSON.stringify(FieldPrint.canonical(inner)))
      .digest('hex')
      .slice(0, 4);
    return ` (поля — в Def, отпечаток ${print})`;
  }

  /**
   * Сменился ли отпечаток между двумя текстами страницы: один пропал, а
   * другой появился. Только новые (первый прогон после подъёма, новое поле)
   * или только убранные — не смена.
   */
  static changed(before: string, after: string): boolean {
    const left = new Map<string, number>();
    for (const [, print = ''] of before.matchAll(FieldPrint.PRINT)) {
      left.set(print, (left.get(print) ?? 0) + 1);
    }
    let added = false;
    for (const [, print = ''] of after.matchAll(FieldPrint.PRINT)) {
      const count = left.get(print) ?? 0;
      if (count === 0) added = true;
      else left.set(print, count - 1);
    }
    return added && [...left.values()].some((count) => count > 0);
  }

  // Объект с `properties` — сама схема или где угодно под ней.
  private static hasFields(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(FieldPrint.hasFields);
    if (typeof value !== 'object') return false;
    const schema = value as JsonObject;
    return (
      typeof schema.properties === 'object' ||
      FieldPrint.NESTED.some((key) => FieldPrint.hasFields(schema[key]))
    );
  }

  /**
   * Ключи и `required` по алфавиту, `default` выброшен. `names` — ключи
   * объекта суть имена полей (`properties`): они не выбрасываются.
   */
  private static canonical(value: unknown, names = false): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => FieldPrint.canonical(item));
    }
    if (typeof value !== 'object' || value === null) return value;
    const schema = value as JsonObject;
    return Object.fromEntries(
      Object.keys(schema)
        .filter((key) => names || key !== 'default')
        .sort()
        .map((key) => {
          const inner = schema[key];
          // Поле по имени `required` — объект, а не список.
          return [
            key,
            key === 'required' && Array.isArray(inner)
              ? [...inner].sort()
              : FieldPrint.canonical(inner, !names && key === 'properties'),
          ];
        }),
    );
  }
}
