import type { JsonObject } from './schema-text.types';

/** Слово метки в порядке показа: секрет, чувствительное, служебное. */
const WORDS = ['секрет', 'чувствительное', 'служебное'] as const;
type MarkWord = (typeof WORDS)[number];

/**
 * Метки поля JSON Schema для колонки «Метка» (D-125): ключи `secret`,
 * `sensitive`, `service` со значением `true` — на поле и внутри (имена в
 * `properties` — не метки). Служебность самого поля в ячейку не идёт.
 * @see src/graph/docs/mark-text.test.ts
 */
export class MarkText {
  /** Поле и, у `X | null`, сама схема `X`: метки обеих — метки поля. */
  private readonly own: readonly JsonObject[];
  /** Узел, чьи дочерние схемы — «внутри». */
  private readonly self: JsonObject;

  constructor(field: JsonObject) {
    const value = MarkText.nonNull(field);
    this.self = value ?? field;
    this.own = value === undefined ? [field] : [field, value];
  }

  /** Собственная метка `service` у поля. */
  isService(): boolean {
    return this.own.some((node) => node.service === true);
  }

  /** Ячейка: собственная метка, затем `внутри: …`; меток нет — пусто. */
  cell(): string {
    const own = MarkText.hidingWord(this.own);
    const inner = new Set<MarkWord>();
    for (const child of MarkText.children(this.self)) {
      MarkText.collect(child, inner);
    }
    const inside = WORDS.filter((word) => inner.has(word));
    const parts: string[] = own === undefined ? [] : [own];
    if (inside.length > 0) parts.push(`внутри: ${inside.join(', ')}`);
    return parts.join('; ');
  }

  /** Скрывающая метка узлов одного поля: секрет поглощает чувствительное. */
  private static hidingWord(
    nodes: readonly JsonObject[],
  ): MarkWord | undefined {
    if (nodes.some((node) => node.secret === true)) return 'секрет';
    if (nodes.some((node) => node.sensitive === true)) return 'чувствительное';
    return undefined;
  }

  private static collect(node: JsonObject, found: Set<MarkWord>): void {
    const own = MarkText.hidingWord([node]);
    if (own !== undefined) found.add(own);
    if (node.service === true) found.add('служебное');
    for (const child of MarkText.children(node)) {
      MarkText.collect(child, found);
    }
  }

  /**
   * Схема `X` у `anyOf`/`oneOf` из `X` и `{ type: 'null' }` (так
   * `toJsonSchema` пишет `nullable`/`nullish`); иначе — `undefined`.
   */
  private static nonNull(field: JsonObject): JsonObject | undefined {
    const variants = field.anyOf ?? field.oneOf;
    if (!Array.isArray(variants) || variants.length !== 2) return undefined;
    const objects = variants.filter(MarkText.isObject);
    const rest = objects.filter((variant) => variant.type !== 'null');
    return objects.length === 2 && rest.length === 1 ? rest[0] : undefined;
  }

  /** Дочерние схемы узла по ключам JSON Schema. */
  private static children(node: JsonObject): JsonObject[] {
    const found: unknown[] = [];
    if (MarkText.isObject(node.properties)) {
      found.push(...Object.values(node.properties));
    }
    for (const key of ['items', 'additionalProperties', 'additionalItems']) {
      const child = node[key];
      if (Array.isArray(child)) found.push(...child);
      else found.push(child);
    }
    for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
      const list = node[key];
      if (Array.isArray(list)) found.push(...list);
    }
    return found.filter(MarkText.isObject);
  }

  private static isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
