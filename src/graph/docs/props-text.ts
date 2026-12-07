import type { GraphProps } from '../graph.types';
import { MarkdownText } from './markdown-text';

type Json = Readonly<Record<string, unknown>>;

/**
 * Свойства узла или ребра в Markdown (D-121). Скаляры и массивы скаляров —
 * строки списка; объект JSON Schema (`type: 'object'` с `properties`) —
 * таблица полей с путями до `DEPTH`; прочий объект — блок JSON в порядке
 * ключей графа. В строку таблицы — скаляры и поля схем `поле: тип`.
 * @see src/graph/docs/state-docs.props.test.ts
 */
export class PropsText {
  /** Уровни полей схемы в таблице; глубже — тип без раскрытия. */
  private static readonly DEPTH = 3;

  constructor(private readonly props: GraphProps) {}

  /** Раздел страницы на уровне `md`: скаляры, затем схемы и объекты. */
  lines(md: MarkdownText): string[] {
    const entries = Object.entries(this.props);
    if (entries.length === 0) return [];
    const scalars = entries
      .filter(([, value]) => PropsText.isScalarLike(value))
      .map(
        ([key, value]) =>
          `- \`${key}\`: ${PropsText.scalarText(value).replace(/\r?\n/g, '<br>')}`,
      );
    const nested = entries
      .filter(([, value]) => !PropsText.isScalarLike(value))
      .flatMap(([key, value]) => [
        '',
        md.deeper().heading(`\`${key}\``),
        '',
        ...(PropsText.isSchema(value)
          ? PropsText.table(value)
          : ['```json', JSON.stringify(value, null, 2), '```']),
      ]);
    return [
      md.heading('Свойства'),
      ...(scalars.length > 0 ? ['', ...scalars] : []),
      ...nested,
    ];
  }

  /** Одна строка: скаляры и поля схем верхнего уровня; прочие объекты опущены. */
  inline(): string {
    return Object.entries(this.props)
      .flatMap(([key, value]) => {
        if (PropsText.isScalarLike(value)) {
          return [`${key}: ${PropsText.scalarText(value)}`];
        }
        if (!PropsText.isSchema(value)) return [];
        const fields = Object.entries(PropsText.properties(value)).map(
          ([name, field]) => `${name}: ${PropsText.typeOf(field)}`,
        );
        return [`${key}: { ${fields.join(', ')} }`];
      })
      .join('; ');
  }

  /** Одна строка: только скаляры и массивы скаляров. */
  scalars(): string {
    return Object.entries(this.props)
      .filter(([, value]) => PropsText.isScalarLike(value))
      .map(([key, value]) => `${key}: ${PropsText.scalarText(value)}`)
      .join('; ');
  }

  private static table(schema: Json): string[] {
    const rows = PropsText.fields(schema, '', 1);
    if (rows.length === 0) return ['_Полей нет._'];
    return [
      '| Поле | Тип | Обязательное | Описание |',
      '|---|---|---|---|',
      ...rows.map(MarkdownText.row),
    ];
  }

  private static fields(schema: Json, prefix: string, depth: number) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    return Object.entries(PropsText.properties(schema)).flatMap(
      ([name, field]): string[][] => {
        const path = `${prefix}${name}`;
        const row = [
          `\`${path}\``,
          PropsText.typeOf(field),
          required.includes(name) ? 'да' : 'нет',
          typeof field.description === 'string' ? field.description : '',
        ];
        if (depth >= PropsText.DEPTH) return [row];
        const inner = PropsText.innerSchema(field);
        if (inner === undefined) return [row];
        const next = inner.schema === field ? `${path}.` : `${path}[].`;
        return [row, ...PropsText.fields(inner.schema, next, depth + 1)];
      },
    );
  }

  /** Схема, раскрываемая под полем: объект или элементы массива объектов. */
  private static innerSchema(field: Json): { schema: Json } | undefined {
    const items: unknown = field.items;
    if (PropsText.isSchema(field)) return { schema: field };
    return PropsText.isSchema(items) ? { schema: items } : undefined;
  }

  private static properties(schema: Json): Readonly<Record<string, Json>> {
    const found: Record<string, Json> = {};
    for (const [name, field] of Object.entries(schema.properties as Json)) {
      found[name] = PropsText.isObject(field) ? field : {};
    }
    return found;
  }

  /** Тип поля схемы: `type` (с `format`), `[]` у массива, варианты через `|`. */
  private static typeOf(field: Json): string {
    const variants = field.anyOf ?? field.oneOf;
    if (Array.isArray(variants)) {
      return variants
        .map((v) => PropsText.typeOf(PropsText.isObject(v) ? v : {}))
        .join(' | ');
    }
    if (Array.isArray(field.enum)) {
      return field.enum.map((v) => JSON.stringify(v)).join(' | ');
    }
    if ('const' in field) return JSON.stringify(field.const);
    if (Array.isArray(field.type)) return field.type.join(' | ');
    if (typeof field.type !== 'string') return '—';
    if (PropsText.isObject(field.items)) {
      return `${PropsText.typeOf(field.items)}[]`;
    }
    return typeof field.format === 'string'
      ? `${field.type} (${field.format})`
      : field.type;
  }

  private static isObject(value: unknown): value is Json {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private static isSchema(value: unknown): value is Json {
    return (
      PropsText.isObject(value) &&
      value.type === 'object' &&
      PropsText.isObject(value.properties)
    );
  }

  private static isScalar(value: unknown): boolean {
    return (
      value === null || ['string', 'number', 'boolean'].includes(typeof value)
    );
  }

  /** Скаляр или массив скаляров (пустой массив — тоже). */
  private static isScalarLike(value: unknown): boolean {
    return (
      PropsText.isScalar(value) ||
      (Array.isArray(value) && value.every(PropsText.isScalar))
    );
  }

  private static scalarText(value: unknown): string {
    if (!Array.isArray(value)) return String(value);
    return value.length === 0 ? '[]' : value.map(String).join(', ');
  }
}
