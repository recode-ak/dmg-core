import * as v from 'valibot';
import { isMoment } from '#core/kernel/fields/fields';
import { SchemaMark } from '#core/kernel/schema/schema-mark';
import {
  isPlainObject,
  type Node,
  OBJECTS,
  reshapes,
  reshaping,
  TUPLES,
  unwrapped,
} from '#core/kernel/schema/schema-nodes';

/** Ветки `variant` по ключу; метка тут ни при чём — берётся любой обход. */
const BRANCHES = new SchemaMark('sensitive');

/** Дальше этого `Date` моментов не бывает. */
const DATE_LIMIT = 8.64e15;

/**
 * Моменты времени словами в поясе спросившего — модель миллисекунды не
 * читает: копия значения, где число поля `F.timestamp` заменено на
 * `вс, 13 декабря 2026 г. в 00:30`; остальное — как есть. Значение уже
 * разобрано: `pipe` с преобразованием, меняющим значение, не переводится ни
 * сам, ни поля под ним. Ветка `variant` — по ключу, `union` — по `v.is`;
 * `lazy` и `intersect` не разбираются.
 * @see src/agent/app/moment-words.test.ts
 */
export class MomentWords {
  private readonly format: Intl.DateTimeFormat;

  constructor(timeZone: string) {
    this.format = new Intl.DateTimeFormat('ru-RU', {
      weekday: 'short',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
    });
  }

  /** Исходное не меняется. */
  apply(schema: v.GenericSchema, value: unknown): unknown {
    return this.walk(schema as Node, value);
  }

  private walk(node: Node, value: unknown): unknown {
    const pipe = node.pipe as readonly Node[] | undefined;
    if (pipe?.some(reshaping)) return value;
    if (isMoment(node)) return this.moment(value);
    if (pipe !== undefined) return this.walkPipe(pipe, value);
    const inner = unwrapped(node);
    if (inner !== undefined) return this.walk(inner, value);
    if (OBJECTS.has(node.type)) return this.walkObject(node, value);
    if (node.type === 'array') return this.walkArray(node, value);
    if (TUPLES.has(node.type)) return this.walkTuple(node, value);
    if (node.type === 'record') return this.walkRecord(node, value);
    if (node.type === 'variant' || node.type === 'union') {
      return this.walkOption(node, value);
    }
    return value;
  }

  private moment(value: unknown): unknown {
    return typeof value === 'number' && Math.abs(value) <= DATE_LIMIT
      ? this.format.format(value)
      : value;
  }

  /**
   * Значение после преобразования другой формы, чем говорит схема до него:
   * число дней не момент, хоть и было им.
   */
  private walkPipe(pipe: readonly Node[], value: unknown): unknown {
    const schemas = pipe.filter((item) => (item.kind as string) === 'schema');
    const [head, ...tail] = schemas as [Node, ...Node[]];
    if (tail.some(reshapes)) return value;
    // Преобразование внутри первой схемы хвосту значение меняет, ей самой —
    // только своё поле.
    return (reshapes(head) ? [head] : schemas).reduce(
      (out, schema) => this.walk(schema, out),
      value,
    );
  }

  private walkObject(node: Node, value: unknown): unknown {
    if (!isPlainObject(value)) return value;
    const entries = node.entries as Readonly<Record<string, Node>>;
    const rest = node.rest as Node | undefined;
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => {
        const schema = Object.hasOwn(entries, key) ? entries[key] : rest;
        return [key, schema === undefined ? field : this.walk(schema, field)];
      }),
    );
  }

  private walkArray(node: Node, value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    return value.map((element) => this.walk(node.item as Node, element));
  }

  private walkTuple(node: Node, value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    const items = node.items as readonly Node[];
    const rest = node.rest as Node | undefined;
    return value.map((element, i) => {
      const schema = items[i] ?? rest;
      return schema === undefined ? element : this.walk(schema, element);
    });
  }

  private walkRecord(node: Node, value: unknown): unknown {
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => [
        key,
        this.walk(node.value as Node, field),
      ]),
    );
  }

  private walkOption(node: Node, value: unknown): unknown {
    const options = (
      node.type === 'variant'
        ? BRANCHES.options(node, value)
        : (node.options as readonly Node[])
    ) as readonly Node[];
    // Один ключ у нескольких веток `variant` и `union` — подошедшая по схеме.
    const option =
      node.type === 'variant' && options.length === 1
        ? options[0]
        : options.find((o) => v.is(o, value));
    return option === undefined ? value : this.walk(option, value);
  }
}
