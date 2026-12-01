import {
  toJsonSchema as convert,
  type JsonSchema,
} from '@valibot/to-json-schema';
import type * as v from 'valibot';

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
 * Режим `input` — `transform` (например `F.timestamp`) описывается тем,
 * что схема принимает; уточнения формы снимаются (D-115), остальное
 * непереводимое бросает.
 */
export function toJsonSchema(schema: v.GenericSchema): JsonSchema {
  return convert(schema, {
    typeMode: 'input',
    errorMode: 'throw',
    ignoreActions: [...IGNORED_ACTIONS],
  });
}
