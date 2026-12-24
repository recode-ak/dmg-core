import * as v from 'valibot';
import { FieldMeaning } from '../schema/field-meaning';
import type { FieldMeaningJson } from '../schema/field-meaning.types';
import { FieldMeaningWriter } from '../schema/field-meaning-writer';
import { SchemaMark } from '../schema/schema-mark';

/** Метка персональных данных; экземпляр на процесс — кэш обхода в нём. */
const SENSITIVE = new SchemaMark('sensitive');

/** Признак момента времени в `pipe`: один экземпляр на процесс. */
const MOMENT = v.integer<number>();

/** Узел схемы — `F.timestamp`; вход пакета не отдаёт. */
export function isMoment(node: object): boolean {
  const { pipe } = node as { readonly pipe?: readonly unknown[] };
  return pipe?.includes(MOMENT) === true;
}

/** Момент времени (D-16): целые миллисекунды Unix, не меньше нуля. */
function timestamp(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.number(),
    MOMENT,
    v.minValue(0),
    v.description(`Время ${label}`),
    new FieldMeaningWriter(meaning).action(),
  );
}

/**
 * `v.uuid()`, который отдаёт значение строчными: записи ищут сравнением
 * строк. Не `transform` — тот прячет от JSON Schema описание и смысл внешних
 * слоёв; тип действия и всё, что читает `pipe`, прежние.
 */
function lowerCasedUuid(): v.UuidAction<string, undefined> {
  const action = v.uuid();
  return {
    ...action,
    '~run'(dataset, config) {
      const checked = action['~run'](dataset, config);
      // Негодное остаётся как введено.
      if (checked.typed && action.requirement.test(checked.value)) {
        checked.value = checked.value.toLowerCase();
      }
      return checked;
    },
  };
}

function uuid(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.string(),
    lowerCasedUuid(),
    v.description(`Идентификатор ${label}`),
    new FieldMeaningWriter(meaning).action(),
  );
}

/**
 * `v.isoDate()`, который отвергает и день не из календаря (30 февраля). Тип
 * действия прежний: по нему JSON Schema пишет `format: date`, а форма узнаёт
 * дату.
 */
function calendarDay(): v.IsoDateAction<string, undefined> {
  const action = v.isoDate();
  return {
    ...action,
    '~run'(dataset, config) {
      const checked = action['~run'](dataset, config);
      if (
        checked.typed &&
        action.requirement.test(checked.value) &&
        !inCalendar(checked.value)
      ) {
        v._addIssue(action, 'date', checked, config);
      }
      return checked;
    },
  };
}

/**
 * Разбор переносит 30 февраля на март — число месяца сверяется с поданным;
 * не разобранная движком дата даёт `NaN` и тоже не совпадает.
 */
function inCalendar(day: string): boolean {
  const parsed = new Date(`${day}T00:00:00Z`);
  return parsed.getUTCDate() === Number(day.slice(8));
}

/**
 * Календарный день строкой `ГГГГ-ММ-ДД` (срок, дата рождения): ни часа, ни
 * пояса. Момент — `timestamp`.
 */
function day(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.string(),
    calendarDay(),
    v.description(label),
    new FieldMeaningWriter(meaning).action(),
  );
}

function string(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.string(),
    v.nonEmpty(),
    v.description(label),
    new FieldMeaningWriter(meaning).action(),
  );
}

function int(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.number(),
    v.integer(),
    v.description(label),
    new FieldMeaningWriter(meaning).action(),
  );
}

function boolean(label: string, meaning?: FieldMeaningJson) {
  return v.pipe(
    v.boolean(),
    v.description(label),
    new FieldMeaningWriter(meaning).action(),
  );
}

function picklist<const T extends readonly [string, ...string[]]>(
  options: T,
  label: string,
  meaning?: FieldMeaningJson,
) {
  return v.pipe(
    v.picklist(options),
    v.description(label),
    new FieldMeaningWriter(meaning).action(),
  );
}

/**
 * Ожидаемая версия во входе UC (D-57): версия агрегата, которую видел
 * клиент. Необязательная и без подстановки — не прислана, значит сверки нет.
 */
function expectedVersion(label: string) {
  return v.pipe(
    v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    v.description(`Версия ${label}, которую видел клиент`),
  );
}

/**
 * Пометка персональных данных (D-86): разбор и тип выхода — как у `schema`,
 * в лог операций значение не попадает (`SensitiveMask`). Метка — в схеме,
 * поэтому переживает `v.pick` и перенос поля в другую схему.
 */
function sensitive<S extends v.GenericSchema>(schema: S) {
  refuseExample('F.sensitive', schema);
  return v.pipe(schema, v.metadata({ sensitive: true }));
}

/**
 * Секрет (D-116): значение не показывается никому, включая владельца
 * (пароль, токен, ключ). Маскируется в логе как `F.sensitive`
 * (D-86) — метка несёт оба признака; `F.sensitive` — данные, которые
 * владельцу видеть можно, а в лог — нет.
 */
function secret<S extends v.GenericSchema>(schema: S) {
  refuseExample('F.secret', schema);
  return v.pipe(schema, v.metadata({ sensitive: true, secret: true }));
}

/**
 * Служебное поле (D-125): нужно приложению, предмет не описывает. Разбор и
 * тип выхода — как у `schema`; метка ничего не маскирует, пример допустим.
 * Метка — в схеме, поэтому переживает `v.pick` и перенос поля.
 */
function service<S extends v.GenericSchema>(schema: S) {
  return v.pipe(schema, v.metadata({ service: true }));
}

/**
 * Смысл поля для человека (D-119) на любой схеме: разбор и типы — как у
 * `schema`. Внешний слой уточняет смысл по ключам; ставится до `transform`,
 * иначе JSON Schema его не видит.
 */
function meaning<S extends v.GenericSchema>(
  schema: S,
  value: FieldMeaningJson,
) {
  const action = new FieldMeaningWriter(value).action<v.InferOutput<S>>();
  if (value.example !== undefined && SENSITIVE.contains(schema)) {
    throw new Error(
      'F.meaning: у чувствительного поля или схемы, которую нельзя разобрать (`lazy`), не бывает примера — уберите example',
    );
  }
  return v.pipe(schema, action);
}

/** Пример виден в UI и графе — у чувствительного поля его нет (D-119, D-86). */
function refuseExample(where: string, schema: v.GenericSchema): void {
  if (new FieldMeaning(schema).toJSON().example !== undefined) {
    throw new Error(
      `${where}: у чувствительного поля не бывает примера — уберите example`,
    );
  }
}

/**
 * Базовые поля схем (DOM-11, D-119): описание ставится из метки, смысл для
 * человека — необязательным последним аргументом (кроме `expectedVersion`),
 * на любой схеме — `F.meaning`. `uuid`, `timestamp` и
 * `expectedVersion` принимают метку в родительном падеже: `F.uuid('задачи')`.
 */
export const F = {
  uuid,
  timestamp,
  day,
  string,
  int,
  boolean,
  picklist,
  expectedVersion,
  sensitive,
  secret,
  service,
  meaning,
};

/**
 * Версия entity для оптимистичной блокировки (D-36): растёт с каждой
 * мутацией. Записи до появления поля читаются как версия 0.
 */
function version() {
  return v.pipe(
    v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)), 0),
    v.description('Версия сущности (оптимистичная блокировка)'),
  );
}

/** Поля, общие для всех entity. */
export const BaseEntityFields = {
  uuid: uuid('сущности'),
  createdAt: timestamp('создания'),
  updatedAt: timestamp('изменения'),
  version: version(),
};

/**
 * Копия схемы state: запись старого формата без `updatedAt` читается как
 * `updatedAt = createdAt`. Фолбэк — на уровне схемы, потому что поле соседей
 * не видит; меняется только разбор. Производные схемы его наследуют, схема,
 * собранная заново из `entries`, — теряет.
 * @see src/kernel/fields/fields.test.ts
 */
export function withEntityDefaults<S extends v.GenericSchema>(schema: S): S {
  const original = schema['~run'];
  const derived: S = {
    ...schema,
    '~run'(dataset, config) {
      const value = hasUpdatedAt(this)
        ? fillUpdatedAt(dataset.value)
        : dataset.value;
      return original.call(this, { ...dataset, value }, config);
    },
  };
  return {
    ...derived,
    '~standard': {
      ...schema['~standard'],
      validate: (value: unknown) =>
        derived['~run']({ value }, v.getGlobalConfig()) as ReturnType<
          S['~standard']['validate']
        >,
    },
  };
}

/** Есть ли `updatedAt` среди полей схемы; у схем без `entries` — да. */
function hasUpdatedAt(schema: object): boolean {
  if (!('entries' in schema)) return true;
  const { entries } = schema;
  return (
    typeof entries === 'object' && entries !== null && 'updatedAt' in entries
  );
}

function fillUpdatedAt(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (!('createdAt' in value) || value.createdAt === undefined) return value;
  if ('updatedAt' in value && value.updatedAt !== undefined) return value;
  return { ...value, updatedAt: value.createdAt };
}
