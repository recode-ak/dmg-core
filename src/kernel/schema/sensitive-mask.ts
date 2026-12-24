import type * as v from 'valibot';
import { SchemaMark } from './schema-mark';
import {
  isPlainObject,
  type Node,
  OBJECTS,
  TUPLES,
  transforms,
  unwrapped,
} from './schema-nodes';

/** Чем заменяется помеченное значение в логе операций. */
export const REDACTED = '[redacted]';

/** Обход метки на процесс: кэш `contains` живёт в экземпляре. */
const MARK = new SchemaMark('sensitive');

/** Элемент `pipe`: схема, проверка, преобразование или метаданные. */
type PipeItem = Readonly<Record<string, unknown>> & { readonly kind: string };

/** Схема, которую обход не разбирает, а в ней может быть помеченное. */
class UnsupportedSchema extends Error {
  constructor(type: string) {
    super(`вид схемы ${type} не разбирается`);
    this.name = 'UnsupportedSchema';
  }
}

/**
 * Маскирование полей, помеченных `F.sensitive` и `F.secret`, для лога
 * операций (D-86): копия значения с `'[redacted]'` вместо помеченных листов,
 * остальное и ключи вне схемы — как есть. Значение берётся «как пришло», без
 * разбора: у `pipe` маска — по схемам до первого `transform`, метка в схеме
 * после него — значение целиком `'[redacted]'`. Неразбираемый вид (`lazy` и
 * т. п.) — тоже целиком и `warn`. Обход метки — `SchemaMark`.
 * @see src/kernel/schema/sensitive-mask.test.ts
 */
export class SensitiveMask {
  constructor(private readonly warn?: (message: string) => void) {}

  /** Копия `value` с замаскированными полями; исходное не меняется. */
  apply(schema: v.GenericSchema, value: unknown): unknown {
    try {
      return this.mask(schema as Node, value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.warn?.(`Маскирование: ${reason} — значение скрыто целиком`);
      return REDACTED;
    }
  }

  /** Есть ли пометка в схеме или её поддереве; неразбираемый вид — да. */
  containsSensitive(schema: v.GenericSchema): boolean {
    return MARK.contains(schema);
  }

  /**
   * Чувствительно ли поле по пути (строка через точку или список ключей):
   * само, под помеченным или с помеченным в поддереве; у `variant`/`union` —
   * хотя бы в одной ветке. Путь вне схемы — нет.
   */
  isSensitive(
    schema: v.GenericSchema,
    path: string | readonly string[],
  ): boolean {
    return MARK.at(schema, path);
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
    return MARK.branches(schema, ...values);
  }

  /** Объектная схема под обёртками и не помечена целиком. */
  isObject(schema: v.GenericSchema): boolean {
    return MARK.isObject(schema);
  }

  /** Схема поля объекта по ключу: из `entries`, иначе `rest`; нет — `undefined`. */
  field(schema: v.GenericSchema, key: string): v.GenericSchema | undefined {
    return MARK.field(schema, key);
  }

  private mask(node: Node, value: unknown): unknown {
    if (MARK.marked(node)) return REDACTED;
    if (!MARK.contains(node)) return value;
    const pipe = node.pipe as readonly PipeItem[] | undefined;
    if (pipe !== undefined) return this.maskPipe(pipe, value);
    const inner = unwrapped(node);
    if (inner !== undefined) return this.mask(inner, value);
    if (OBJECTS.has(node.type)) return this.maskObject(node, value);
    if (node.type === 'array') return this.maskArray(node, value);
    if (TUPLES.has(node.type)) return this.maskTuple(node, value);
    if (node.type === 'record') return this.maskRecord(node, value);
    if (node.type === 'variant') return this.maskVariant(node, value);
    // Ветку union по значению «как пришло» не выбрать: пометка хотя бы в
    // одной ветке скрывает значение целиком.
    if (node.type === 'union') return REDACTED;
    throw new UnsupportedSchema(node.type);
  }

  /**
   * Схемы `pipe` до первого преобразования (элементом или в поддереве
   * схемы) проверяют одно значение — маска по каждой подряд. Метка в схеме
   * после него описывает форму выхода, а значение «как пришло»: скрыто целиком.
   */
  private maskPipe(pipe: readonly PipeItem[], value: unknown): unknown {
    let out = value;
    let transformed = false;
    for (const item of pipe) {
      if (item.kind === 'transformation') transformed = true;
      if (item.kind !== 'schema') continue;
      const schema = item as Node;
      if (transformed) {
        if (MARK.contains(schema)) return REDACTED;
        continue;
      }
      out = this.mask(schema, out);
      transformed = transforms(schema);
    }
    return out;
  }

  private maskObject(node: Node, value: unknown): unknown {
    if (!isPlainObject(value)) return value;
    const entries = node.entries as Readonly<Record<string, Node>>;
    const rest = node.rest as Node | undefined;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      const schema = Object.hasOwn(entries, key) ? entries[key] : rest;
      out[key] = schema === undefined ? field : this.mask(schema, field);
    }
    return out;
  }

  private maskArray(node: Node, value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    const item = node.item as Node;
    return value.map((element) => this.mask(item, element));
  }

  private maskTuple(node: Node, value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    const items = node.items as readonly Node[];
    const rest = node.rest as Node | undefined;
    return value.map((element, i) => {
      const schema = items[i] ?? rest;
      return schema === undefined ? element : this.mask(schema, element);
    });
  }

  /** Метка в схеме ключа — ключи несут значение: скрыто целиком. */
  private maskRecord(node: Node, value: unknown): unknown {
    if (MARK.contains(node.key as Node)) return REDACTED;
    if (!isPlainObject(value)) return value;
    const schema = node.value as Node;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      out[key] = this.mask(schema, field);
    }
    return out;
  }

  /**
   * Ветки — по ключу варианта; не нашлась — значение скрыто целиком. Подходят
   * несколько — маска каждой подряд.
   */
  private maskVariant(node: Node, value: unknown): unknown {
    const options = MARK.options(node, value);
    if (options.length === 0) return REDACTED;
    return options.reduce(
      (out, option) => this.mask(option as Node, out),
      value,
    );
  }
}
