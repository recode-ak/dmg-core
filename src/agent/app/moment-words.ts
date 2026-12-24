import * as v from 'valibot';
import { isMoment } from '#core/kernel/fields/fields';
import {
  isPlainObject,
  type Node,
  OBJECTS,
  TUPLES,
  transforms,
  unwrapped,
} from '#core/kernel/schema/schema-nodes';

/** Дальше этого `Date` моментов не бывает. */
const DATE_LIMIT = 8.64e15;

/**
 * Моменты времени словами в поясе спросившего — модель миллисекунды не
 * читает: копия значения, где число поля `F.timestamp` заменено на
 * `вс, 13 декабря 2026 г. в 00:30`; остальное — как есть. У `pipe` — по
 * схемам до первого `transform`; `lazy` и `intersect` не разбираются.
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
    if (isMoment(node)) return this.moment(value);
    const pipe = node.pipe as readonly Node[] | undefined;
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

  /** После преобразования значение другой формы — схемы хвоста не про него. */
  private walkPipe(pipe: readonly Node[], value: unknown): unknown {
    let out = value;
    for (const item of pipe) {
      if ((item.kind as string) === 'transformation') break;
      if (item.kind !== 'schema') continue;
      out = this.walk(item, out);
      if (transforms(item)) break;
    }
    return out;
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
    const option = (node.options as readonly Node[]).find((o) =>
      v.is(o, value),
    );
    return option === undefined ? value : this.walk(option, value);
  }
}
