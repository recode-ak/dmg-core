/** Пример значения поля: скаляр, дата — строкой показа (DOM-12). */
export type FieldExample = string | number | boolean;

/**
 * Смысл поля для человека (D-119): подпись, подсказка, пример. Один тип
 * для записи (`F.*`, `F.meaning`) и чтения (`FieldMeaning`); ключи — только
 * заданные.
 */
export type FieldMeaningJson = {
  readonly label?: string;
  readonly hint?: string;
  readonly example?: FieldExample;
};

/** Смысл в `v.metadata`: имена ключей — `MEANING_KEYS`. */
export type FieldMeaningMetadata = {
  readonly title?: string;
  readonly hint?: string;
  readonly example?: FieldExample;
};
