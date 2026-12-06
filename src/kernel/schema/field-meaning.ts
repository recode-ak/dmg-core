import type * as v from 'valibot';
import { MEANING_KEYS } from './field-meaning.const';
import type { FieldMeaningJson } from './field-meaning.types';
import { FieldMeaningWriter } from './field-meaning-writer';
import { isPlainObject, type Node, unwrapped } from './schema-nodes';

/**
 * Смысл поля в схеме (D-119), только чтение: слои `pipe` и обёрток от
 * внешнего к внутреннему. Каждый ключ — из самого внешнего слоя, где он
 * есть, в одном `pipe` — из позднего действия; в объект, массив, `variant`
 * чтение не спускается. Запись — `F.*` и `F.meaning`.
 * @see src/kernel/schema/field-meaning.test.ts
 */
export class FieldMeaning {
  private readonly meaning: FieldMeaningJson;

  constructor(schema: v.GenericSchema) {
    this.meaning = FieldMeaning.read(FieldMeaning.layers(schema as Node));
  }

  toJSON(): FieldMeaningJson {
    return { ...this.meaning };
  }

  /** Метаданные слоёв: от внешнего к внутреннему, в `pipe` — с конца. */
  private static layers(schema: Node): readonly Record<string, unknown>[] {
    const layers: Record<string, unknown>[] = [];
    for (let node: Node | undefined = schema; node; node = unwrapped(node)) {
      const pipe = (node.pipe as readonly Node[] | undefined) ?? [];
      for (const item of [...pipe].reverse()) {
        if (item.type === 'metadata' && isPlainObject(item.metadata)) {
          layers.push(item.metadata);
        }
      }
    }
    return layers;
  }

  private static read(
    layers: readonly Record<string, unknown>[],
  ): FieldMeaningJson {
    const label = FieldMeaning.first(
      layers,
      MEANING_KEYS.label,
      FieldMeaningWriter.isText,
    );
    const hint = FieldMeaning.first(
      layers,
      MEANING_KEYS.hint,
      FieldMeaningWriter.isText,
    );
    const example = FieldMeaning.first(
      layers,
      MEANING_KEYS.example,
      FieldMeaningWriter.isExample,
    );
    return {
      ...(label === undefined ? {} : { label }),
      ...(hint === undefined ? {} : { hint }),
      ...(example === undefined ? {} : { example }),
    };
  }

  /** Недопустимое значение слоя пропускается — ключ ищется глубже. */
  private static first<T>(
    layers: readonly Record<string, unknown>[],
    key: string,
    accepts: (value: unknown) => value is T,
  ): T | undefined {
    for (const layer of layers) {
      const value = layer[key];
      if (accepts(value)) return value;
    }
    return undefined;
  }
}
