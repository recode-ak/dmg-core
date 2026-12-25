import type * as v from 'valibot';
import { isPlainObject, type Node } from './schema-nodes';

/** Больше схем подряд из `lazy` — они создаются заново без конца. */
const LAZY_LIMIT = 100;

/**
 * Схема, в которой `F.secret` есть на самом деле (D-174). `SchemaMark` на виде,
 * которого не разбирает (`lazy`, `map`), отвечает «да» — для маски это верно,
 * а здесь лишило бы подробностей операции без секрета. Обход раскрывает любой
 * вид; не раскрылось — при сомнении секрет есть.
 * @see src/kernel/schema/secret-schema.test.ts
 */
export class SecretSchema {
  private static readonly known = new WeakMap<object, SecretSchema>();
  private readonly texts = new Set<string>();
  private readonly seen = new Set<object>();
  private found = false;
  private opened = 0;

  private constructor(schema: object) {
    this.visit(schema);
    this.seen.clear();
  }

  /** `undefined` — секрета в схеме нет. */
  static of(schema: v.GenericSchema): SecretSchema | undefined {
    let known = SecretSchema.known.get(schema);
    if (known === undefined) {
      known = new SecretSchema(schema);
      SecretSchema.known.set(schema, known);
    }
    return known.found ? known : undefined;
  }

  /**
   * Записан ли текст в схеме готовой строкой: такая введённого не несёт.
   * Текст из функции или `rawCheck` — нет: по нему самому этого не узнать.
   */
  hasText(text: string): boolean {
    return this.texts.has(text);
  }

  /**
   * Схема под `lazy`; не раскрылась — `undefined`. Функция с параметром
   * выбирает её по поданному — заранее не видно, что она вернёт.
   */
  static opened(node: Node): Node | undefined {
    const getter = node.getter as (input: unknown) => Node;
    if (getter.length > 0) return undefined;
    try {
      return getter(undefined);
    } catch {
      return undefined;
    }
  }

  private visit(item: object): void {
    if (this.seen.has(item)) return;
    this.seen.add(item);
    const node = item as Node;
    if (typeof node.message === 'string') this.texts.add(node.message);
    if (node.type === 'metadata') {
      this.found ||= (node.metadata as { secret?: unknown }).secret === true;
      return;
    }
    if (node.type === 'lazy') {
      this.opened += 1;
      const inner =
        this.opened > LAZY_LIMIT ? undefined : SecretSchema.opened(node);
      if (inner === undefined) this.found = true;
      else this.visit(inner);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === '~standard') continue;
      const parts = key === 'entries' ? Object.values(value as object) : value;
      for (const part of Array.isArray(parts) ? parts : [parts]) {
        if (isPart(part)) this.visit(part);
      }
    }
  }
}

/** Схема или элемент `pipe`: у всех в valibot есть вид и тип. */
function isPart(value: unknown): value is Node {
  return (
    isPlainObject(value) &&
    typeof value.kind === 'string' &&
    typeof value.type === 'string'
  );
}
