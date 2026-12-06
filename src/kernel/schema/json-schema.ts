import {
  toJsonSchema as convert,
  type JsonSchema,
  type OverrideActionContext,
} from '@valibot/to-json-schema';
import type * as v from 'valibot';
import { MEANING_KEYS } from './field-meaning.const';
import { FieldMeaningWriter } from './field-meaning-writer';

export type { JsonSchema };

/**
 * Уточнения формы входа (D-115): `check`, `partial_check`, `raw_check` и
 * `check_items` — в том числе под `v.forward` — форму не описывают и в
 * JSON Schema не попадают, проверку делает сервер разбором схемы.
 * `check_items` — уточнение того же рода, включён ради единообразия.
 */
const IGNORED_ACTIONS = [
  'check',
  'partial_check',
  'raw_check',
  'check_items',
] as const;

/**
 * JSON Schema входа (MAN-03): основа OPTIONS и MCP.
 * Режим `input` — схема с `transform` (например `v.pipe(v.string(),
 * v.transform(Number))`) описывается тем, что принимает; уточнения формы
 * снимаются (D-115), остальное непереводимое бросает.
 */
export function toJsonSchema(schema: v.GenericSchema): JsonSchema {
  return convert(schema, {
    typeMode: 'input',
    errorMode: 'throw',
    ignoreActions: [...IGNORED_ACTIONS],
    overrideAction: examplesOfOne,
  });
}

/**
 * Пример смысла поля (D-119) — `examples` из одного значения: конвертер
 * переносит ключ `example` как есть, а внешний слой должен заменить пример
 * внутреннего, не дописать. Прочие действия — обычным путём.
 */
function examplesOfOne({
  valibotAction,
  jsonSchema,
}: OverrideActionContext): JsonSchema | undefined {
  const example = FieldMeaningWriter.exampleIn(valibotAction);
  if (example === undefined) return undefined;
  Reflect.deleteProperty(jsonSchema, MEANING_KEYS.example);
  jsonSchema.examples = [example];
  return jsonSchema;
}
