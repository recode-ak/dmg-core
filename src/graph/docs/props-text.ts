import type { GraphProps } from '../graph.types';
import type { MarkdownText } from './markdown-text';
import { PolicyText } from './policy-text';
import { SchemaText } from './schema-text';

/**
 * Свойства узла или ребра в Markdown (D-121). Значения по умолчанию —
 * `false`, пустой массив, пустой объект — не пишутся: нет свойства — значит
 * `false` или пусто. Скаляры и массивы скаляров — строки списка, за ними
 * правило политики (по форме значения) одной строкой; схема — по форме корня
 * (`SchemaText`); прочий объект — блок JSON одной строкой в порядке ключей
 * графа. В строку таблицы — скаляры и поля схем `поле: тип`. Ключи `omit`
 * не пишутся нигде: их вывел раздел поставщика.
 * @see src/graph/docs/state-docs.props.test.ts
 */
export class PropsText {
  private readonly props: GraphProps;

  constructor(props: GraphProps, omit: readonly string[] = []) {
    this.props = Object.fromEntries(
      Object.entries(props).filter(
        ([key, value]) => !omit.includes(key) && !PropsText.isDefault(value),
      ),
    );
  }

  /** Раздел страницы на уровне `md`: скаляры, правила, затем схемы и объекты; пусто — нет раздела. */
  lines(md: MarkdownText): string[] {
    const scalars: string[] = [];
    const policies: string[] = [];
    const blocks: string[] = [];
    for (const [key, value] of Object.entries(this.props)) {
      if (PropsText.isScalarLike(value)) {
        const text = PropsText.scalarText(value).replace(/\r?\n/g, '<br>');
        scalars.push(`- \`${key}\`: ${text}`);
        continue;
      }
      const policy = PolicyText.from(value);
      if (policy !== undefined) {
        policies.push(`- \`${key}\`: ${policy.line()}`);
        continue;
      }
      blocks.push(
        '',
        md.deeper().heading(`\`${key}\``),
        '',
        ...(SchemaText.from(value)?.lines() ?? [
          '```json',
          JSON.stringify(value),
          '```',
        ]),
      );
    }
    const items = [...scalars, ...policies];
    if (items.length === 0 && blocks.length === 0) return [];
    return [
      md.heading('Свойства'),
      ...(items.length > 0 ? ['', ...items] : []),
      ...blocks,
    ];
  }

  /**
   * Одна строка: скаляры и поля схем-объектов верхнего уровня; прочие объекты
   * опущены. С `fieldNotes` у полей схем — описания; разделитель полей тогда
   * `; `, потому что в описаниях бывает `, `.
   */
  inline(fieldNotes = false): string {
    return Object.entries(this.props)
      .flatMap(([key, value]) => {
        if (PropsText.isScalarLike(value)) {
          return [`${key}: ${PropsText.scalarText(value)}`];
        }
        const fields = SchemaText.summary(value, fieldNotes);
        if (fields === undefined) return [];
        return [`${key}: { ${fields.join(fieldNotes ? '; ' : ', ')} }`];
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

  // `0`, `''` и `null` несут смысл (ноль, пустая подпись, «нет значения») — пишутся.
  private static isDefault(value: unknown): boolean {
    if (value === false) return true;
    if (Array.isArray(value)) return value.length === 0;
    return (
      typeof value === 'object' &&
      value !== null &&
      Object.keys(value).length === 0
    );
  }

  private static isScalar(value: unknown): boolean {
    return (
      value === null || ['string', 'number', 'boolean'].includes(typeof value)
    );
  }

  private static isScalarLike(value: unknown): boolean {
    return (
      PropsText.isScalar(value) ||
      (Array.isArray(value) && value.every(PropsText.isScalar))
    );
  }

  private static scalarText(value: unknown): string {
    return Array.isArray(value) ? value.map(String).join(', ') : String(value);
  }
}
