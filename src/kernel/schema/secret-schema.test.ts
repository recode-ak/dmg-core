import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { SecretSchema } from './secret-schema';

// Есть ли в схеме `F.secret` на самом деле (R-115): `SchemaMark.contains` на
// неразбираемом виде отвечает «да», а операции без секрета меняться не должны.

const Secret = F.secret(v.string());
const has = (schema: v.GenericSchema) => SecretSchema.of(schema) !== undefined;

const Tree: v.GenericSchema = v.object({
  kids: v.array(v.lazy(() => Tree)),
});
const SecretTree: v.GenericSchema = v.object({
  token: Secret,
  kids: v.array(v.lazy(() => SecretTree)),
});
/** Каждый раз новая схема: обход по ссылке не остановить. */
const endless = (): v.GenericSchema =>
  v.object({ kid: v.optional(v.lazy(endless)) });

describe('SecretSchema.of', () => {
  test.each<[string, v.GenericSchema]>([
    ['сама схема', Secret],
    ['поле', v.object({ a: v.number(), token: Secret })],
    ['rest', v.objectWithRest({}, Secret)],
    ['список, кортеж', v.array(v.tuple([v.number(), Secret]))],
    ['ключ record', v.record(Secret, v.number())],
    ['variant', v.variant('k', [v.object({ k: v.literal(1), t: Secret })])],
    ['хвост pipe', v.pipe(v.unknown(), v.object({ t: Secret }))],
    ['обёртка', v.optional(v.nullable(Secret))],
    ['intersect', v.intersect([v.object({ t: Secret })])],
    ['ключ и значение Map', v.map(v.string(), Secret)],
    ['Set', v.set(Secret)],
    ['lazy', v.lazy(() => Secret)],
    ['рекурсия', SecretTree],
    ['getter бросил — при сомнении да', v.lazy(() => endlessThrow())],
    ['схемы без конца — при сомнении да', endless()],
    [
      'lazy выбирает по поданному — при сомнении да',
      v.lazy((x) => (x === 'files' ? Secret : v.number())),
    ],
  ])('есть: %s', (_name, schema) => {
    expect(has(schema)).toBe(true);
  });

  test.each<[string, v.GenericSchema]>([
    ['F.sensitive', v.object({ a: F.sensitive(v.string()) })],
    ['lazy', Tree],
    ['Map', v.map(v.string(), v.string())],
    ['intersect', v.intersect([v.object({ a: v.string() })])],
    ['своя проверка', v.custom<string>((x) => typeof x === 'string')],
  ])('нет: %s', (_name, schema) => {
    expect(has(schema)).toBe(false);
  });
});

function endlessThrow(): v.GenericSchema {
  throw new Error('нет схемы');
}
