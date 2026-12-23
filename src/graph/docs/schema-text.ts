import { FieldPrint } from './field-print';
import { MarkText } from './mark-text';
import { MarkdownText } from './markdown-text';
import type { FieldRow, JsonObject } from './schema-text.types';

/**
 * Схема JSON в разделе «Свойства» (D-121): корень выбирается по форме —
 * объект с `properties` (таблица полей верхнего уровня), массив, варианты
 * `oneOf`/`anyOf`, словарь по `additionalProperties`; вложенные корни —
 * рекурсивно, каждая форма — свой класс. Поле с полями не раскрывается: его
 * поля — в Def, путь к нему в «Коде:» страницы; у типа — отметка
 * (`FieldPrint`). Корень распознан, только
 * если распознано всё внутри; иначе вывода нет — у вызывающего запасной путь.
 * @see src/graph/docs/schema-text.test.ts
 */
export abstract class SchemaText {
  /** Подписи корня и таблицы, без пустых строк по краям. */
  abstract lines(): string[];

  /**
   * Схема по форме корня; нераспознанное — `undefined`. Корень распознан,
   * только если распознано всё внутри.
   */
  // Варианты рядом со своими `properties` — общие поля плюс варианты: ни
  // таблица, ни варианты по отдельности этого не передают — запасной путь.
  static from(value: unknown): SchemaText | undefined {
    if (!SchemaText.isObject(value)) return undefined;
    const variants = value.oneOf ?? value.anyOf;
    if (Array.isArray(variants)) {
      return 'properties' in value ? undefined : VariantsSchema.of(variants);
    }
    if (SchemaText.hasProperties(value)) return new ObjectSchema(value);
    if (value.type === 'array') return ArraySchema.of(value.items);
    if (value.type === 'object') {
      return MapSchema.of(value.additionalProperties);
    }
    return undefined;
  }

  /**
   * Поля верхнего уровня `поле: тип` — для строки таблицы; с `fieldNotes` —
   * `поле: тип — описание` (поле без описания — без хвоста); отметка
   * вложенных полей — та же, что в таблице. Не объект с
   * полями — `undefined`.
   */
  static summary(value: unknown, fieldNotes = false): string[] | undefined {
    if (!SchemaText.isObjectSchema(value)) return undefined;
    return Object.entries(SchemaText.properties(value)).map(([name, field]) => {
      const type = `${name}: ${SchemaText.typeOf(field)}${new FieldPrint(field).note()}`;
      const note = fieldNotes ? SchemaText.descriptionOf(field) : '';
      return note === '' ? type : `${type} — ${note}`;
    });
  }

  protected static descriptionOf(field: JsonObject): string {
    return typeof field.description === 'string' ? field.description : '';
  }

  protected static properties(
    schema: JsonObject,
  ): Readonly<Record<string, JsonObject>> {
    const found: Record<string, JsonObject> = {};
    const properties = SchemaText.isObject(schema.properties)
      ? schema.properties
      : {};
    for (const [name, field] of Object.entries(properties)) {
      found[name] = SchemaText.isObject(field) ? field : {};
    }
    return found;
  }

  /** Тип поля схемы: `type` (с `format`), `[]` у массива, варианты через `|`. */
  protected static typeOf(field: JsonObject): string {
    const variants = field.anyOf ?? field.oneOf;
    if (Array.isArray(variants)) {
      return variants
        .map((v) => SchemaText.typeOf(SchemaText.isObject(v) ? v : {}))
        .join(' | ');
    }
    if (Array.isArray(field.enum)) {
      return field.enum.map((v) => JSON.stringify(v)).join(' | ');
    }
    if ('const' in field) return JSON.stringify(field.const);
    if (Array.isArray(field.type)) return field.type.join(' | ');
    if (typeof field.type !== 'string') return '—';
    if (SchemaText.isObject(field.items)) {
      return `${SchemaText.typeOf(field.items)}[]`;
    }
    return typeof field.format === 'string'
      ? `${field.type} (${field.format})`
      : field.type;
  }

  protected static isObjectSchema(value: unknown): value is JsonObject {
    return SchemaText.isObject(value) && SchemaText.hasProperties(value);
  }

  protected static hasProperties(schema: JsonObject): boolean {
    return schema.type === 'object' && SchemaText.isObject(schema.properties);
  }

  protected static isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

/**
 * Объект с `properties`: таблица полей верхнего уровня, с метками полей (D-125).
 * Колонка «Метка» — последняя и только при метке хоть у одного поля; служебные
 * поля — второй таблицей под подписью, с той же раскладкой колонок.
 */
class ObjectSchema extends SchemaText {
  private static readonly STRICT_NOTE = 'Незнакомые поля — отказ.';
  private static readonly SERVICE_NOTE =
    'Служебные поля (нужны приложению, предмет не описывают):';

  constructor(private readonly schema: JsonObject) {
    super();
  }

  lines(): string[] {
    const fields = Object.entries(SchemaText.properties(this.schema));
    if (fields.length === 0) {
      return MarkdownText.blocks([['_Полей нет._'], this.strictness()]);
    }
    const main: FieldRow[] = [];
    const service: FieldRow[] = [];
    for (const [name, field] of fields) {
      const marks = new MarkText(field);
      (marks.isService() ? service : main).push({
        cells: this.cells(name, field),
        mark: marks.cell(),
      });
    }
    const marked = service.length > 0 || main.some((row) => row.mark !== '');
    const table = (rows: FieldRow[]) =>
      rows.length === 0 ? [] : ObjectSchema.table(rows, marked);
    const extra = table(service);
    return MarkdownText.blocks([
      table(main),
      extra.length === 0 ? [] : [ObjectSchema.SERVICE_NOTE, '', ...extra],
      this.strictness(),
    ]);
  }

  /**
   * Строка о незнакомых полях — только про саму эту таблицу: вложенную
   * строгость держит отпечаток. `objectWithRest(…, v.never())` отвергает
   * их так же, как `strictObject`.
   */
  private strictness(): string[] {
    const rest = this.schema.additionalProperties;
    const strict = rest === false || ObjectSchema.isNever(rest);
    return strict ? [ObjectSchema.STRICT_NOTE] : [];
  }

  // `v.never()` — пустой `not`; непустой (`v.notValue`) отвергает не всё.
  private static isNever(rest: unknown): boolean {
    if (!SchemaText.isObject(rest) || !SchemaText.isObject(rest.not)) {
      return false;
    }
    return Object.keys(rest.not).length === 0;
  }

  /** Поле, тип, обязательность, описание. */
  private cells(name: string, field: JsonObject): string[] {
    const required = Array.isArray(this.schema.required)
      ? this.schema.required
      : [];
    return [
      `\`${name}\``,
      `${SchemaText.typeOf(field)}${new FieldPrint(field).note()}`,
      required.includes(name) ? 'да' : 'нет',
      SchemaText.descriptionOf(field),
    ];
  }

  private static table(rows: FieldRow[], marked: boolean): string[] {
    if (!marked) {
      return [
        '| Поле | Тип | Обязательное | Описание |',
        '|---|---|---|---|',
        ...rows.map((row) => MarkdownText.row(row.cells)),
      ];
    }
    return [
      '| Поле | Тип | Обязательное | Описание | Метка |',
      '|---|---|---|---|---|',
      ...rows.map((row) => MarkdownText.row([...row.cells, row.mark])),
    ];
  }
}

class ArraySchema extends SchemaText {
  private constructor(private readonly items: SchemaText) {
    super();
  }

  static of(items: unknown): SchemaText | undefined {
    const parsed = SchemaText.from(items);
    return parsed === undefined ? undefined : new ArraySchema(parsed);
  }

  lines(): string[] {
    return ['Массив:', '', ...this.items.lines()];
  }
}

/** `oneOf`/`anyOf`: распознан, только если распознан каждый вариант. */
class VariantsSchema extends SchemaText {
  private constructor(private readonly variants: readonly SchemaText[]) {
    super();
  }

  static of(variants: readonly unknown[]): SchemaText | undefined {
    const parsed: SchemaText[] = [];
    for (const variant of variants) {
      const one = SchemaText.from(variant);
      if (one === undefined) return undefined;
      parsed.push(one);
    }
    return parsed.length === 0 ? undefined : new VariantsSchema(parsed);
  }

  lines(): string[] {
    return MarkdownText.blocks(
      this.variants.map((variant, i) => [
        `Вариант ${i + 1}:`,
        '',
        ...variant.lines(),
      ]),
    );
  }
}

/** Объект с `additionalProperties`-схемой: значение по любому ключу. */
class MapSchema extends SchemaText {
  private constructor(private readonly value: SchemaText) {
    super();
  }

  static of(value: unknown): SchemaText | undefined {
    const parsed = SchemaText.from(value);
    return parsed === undefined ? undefined : new MapSchema(parsed);
  }

  lines(): string[] {
    return ['Словарь по ключу:', '', ...this.value.lines()];
  }
}
