/**
 * Ключи смысла в `v.metadata` (D-119): ключ `FieldMeaningJson` → ключ
 * метаданных. `title` и `hint` совпадают с ключами JSON Schema, пример
 * `json-schema.ts` переводит в `examples: [example]`.
 */
export const MEANING_KEYS = {
  label: 'title',
  hint: 'hint',
  example: 'example',
} as const;
