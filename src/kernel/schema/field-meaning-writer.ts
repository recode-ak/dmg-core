import * as v from 'valibot';
import { MEANING_KEYS } from './field-meaning.const';
import type {
  FieldExample,
  FieldMeaningJson,
  FieldMeaningMetadata,
} from './field-meaning.types';
import { isPlainObject } from './schema-nodes';

/**
 * Запись смысла поля в `v.metadata` (D-119) и допустимые значения смысла.
 * Вход пакета класс не отдаёт: писать смысл можно только через `F.*` и
 * `F.meaning`, где проверяется запрет примера у чувствительного поля.
 * Неверный смысл бросает при создании.
 */
export class FieldMeaningWriter {
  private readonly metadata: FieldMeaningMetadata;

  /** Без смысла — пустые метаданные: тип `F.*` не зависит от аргумента. */
  constructor(meaning?: FieldMeaningJson) {
    this.metadata =
      meaning === undefined ? {} : FieldMeaningWriter.checked(meaning);
  }

  action<TInput>(): v.MetadataAction<TInput, FieldMeaningMetadata> {
    return v.metadata<TInput, FieldMeaningMetadata>(this.metadata);
  }

  static exampleIn(action: unknown): FieldExample | undefined {
    if (!isPlainObject(action) || action.type !== 'metadata') return undefined;
    const { metadata } = action;
    if (!isPlainObject(metadata)) return undefined;
    const example = metadata[MEANING_KEYS.example];
    return FieldMeaningWriter.isExample(example) ? example : undefined;
  }

  static isText(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
  }

  /** Строка — непустая, число — конечное (DOM-12: дата — строкой показа). */
  static isExample(value: unknown): value is FieldExample {
    if (typeof value === 'string') return FieldMeaningWriter.isText(value);
    if (typeof value === 'number') return Number.isFinite(value);
    return typeof value === 'boolean';
  }

  private static checked(meaning: FieldMeaningJson): FieldMeaningMetadata {
    const { label, hint, example } = meaning;
    if (label === undefined && hint === undefined && example === undefined) {
      throw new Error('Смысл поля пуст: задайте label, hint или example');
    }
    if (label !== undefined && !FieldMeaningWriter.isText(label)) {
      throw new Error('Смысл поля: label пуст или из пробелов');
    }
    if (hint !== undefined && !FieldMeaningWriter.isText(hint)) {
      throw new Error('Смысл поля: hint пуст или из пробелов');
    }
    if (example !== undefined && !FieldMeaningWriter.isExample(example)) {
      throw new Error(
        'Смысл поля: example — непустая строка, конечное число или логическое',
      );
    }
    return {
      ...(label === undefined ? {} : { [MEANING_KEYS.label]: label }),
      ...(hint === undefined ? {} : { [MEANING_KEYS.hint]: hint }),
      ...(example === undefined ? {} : { [MEANING_KEYS.example]: example }),
    };
  }
}
