/** Объект JSON без схемы ключей: схема, поле схемы, корень значения свойства. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** Строка таблицы полей: ячейки поля и ячейка колонки «Метка» (D-125). */
export interface FieldRow {
  readonly cells: readonly string[];
  readonly mark: string;
}
