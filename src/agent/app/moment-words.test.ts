import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '#core/kernel/fields/fields';
import { toJsonSchema } from '#core/kernel/schema/json-schema';
import { MomentWords } from './moment-words';

/** 13 декабря 2026 г., 00:30 в Алматы — 12-го в 19:30 по UTC. */
const AT = Date.UTC(2026, 11, 12, 19, 30);
const ALMATY = 'вс, 13 декабря 2026 г. в 00:30';
const words = (schema: v.GenericSchema, value: unknown) =>
  new MomentWords('Asia/Almaty').apply(schema, value);
const at = () => F.timestamp('занятия');

describe('MomentWords: момент словами', () => {
  test('поле F.timestamp — день недели, дата и время в поясе', () => {
    expect(words(at(), AT)).toBe(ALMATY);
  });

  test('Москва — другой день и час', () => {
    expect(new MomentWords('Europe/Moscow').apply(at(), AT)).toBe(
      'сб, 12 декабря 2026 г. в 22:30',
    );
  });

  test('ровно полночь — 00:00 нового дня', () => {
    expect(words(at(), Date.UTC(2026, 11, 12, 19))).toBe(
      'вс, 13 декабря 2026 г. в 00:00',
    );
  });

  test('F.day, F.int и v.number — как есть', () => {
    const schema = v.object({
      day: F.day('день'),
      steps: F.int('шаги'),
      plain: v.number(),
    });
    const value = { day: '2026-12-13', steps: 40, plain: AT };
    expect(words(schema, value)).toEqual(value);
  });

  test('обёртки, pick, partial и внешний pipe признак сохраняют', () => {
    const schema = v.object({
      opt: v.optional(at()),
      nul: v.nullable(at()),
      def: v.optional(at(), 0),
      more: v.pipe(at(), v.description('ещё')),
      marked: F.meaning(at(), { hint: 'когда' }),
    });
    const value = { opt: AT, nul: AT, def: AT, more: AT, marked: AT };
    const all = {
      opt: ALMATY,
      nul: ALMATY,
      def: ALMATY,
      more: ALMATY,
      marked: ALMATY,
    };
    expect(words(schema, value)).toEqual(all);
    expect(words(v.partial(schema), value)).toEqual(all);
    expect(words(v.pick(schema, ['nul']), { nul: AT })).toEqual({
      nul: ALMATY,
    });
    expect(words(schema, { nul: null })).toEqual({ nul: null });
  });

  test('JSON Schema поля прежняя', () => {
    expect(toJsonSchema(at())).toEqual(
      toJsonSchema(
        v.pipe(
          v.number(),
          v.integer(),
          v.minValue(0),
          v.description('Время занятия'),
        ),
      ),
    );
  });

  test('объект, rest, массив, кортеж и значения record', () => {
    const schema = v.object({
      rest: v.objectWithRest({ day: F.day('день') }, at()),
      list: v.array(v.object({ at: at(), n: v.number() })),
      tuple: v.tuple([at(), v.number()]),
      tail: v.tupleWithRest([v.number()], at()),
      byName: v.record(v.string(), at()),
    });
    expect(
      words(schema, {
        rest: { day: '2026-12-13', last: AT },
        list: [{ at: AT, n: AT }],
        tuple: [AT, AT],
        tail: [AT, AT],
        byName: { a: AT },
      }),
    ).toEqual({
      rest: { day: '2026-12-13', last: ALMATY },
      list: [{ at: ALMATY, n: AT }],
      tuple: [ALMATY, AT],
      tail: [AT, ALMATY],
      byName: { a: ALMATY },
    });
  });

  test('variant и union — первая ветка, которой значение подходит', () => {
    const variant = v.variant('kind', [
      v.object({ kind: v.literal('moment'), at: at() }),
      v.object({ kind: v.literal('number'), at: v.number() }),
    ]);
    expect(words(variant, { kind: 'moment', at: AT })).toEqual({
      kind: 'moment',
      at: ALMATY,
    });
    expect(words(variant, { kind: 'number', at: AT })).toEqual({
      kind: 'number',
      at: AT,
    });
    expect(words(v.union([v.string(), at()]), AT)).toBe(ALMATY);
    expect(words(v.union([v.number(), at()]), AT)).toBe(AT);
    expect(words(v.union([v.string(), at()]), true)).toBe(true);
  });

  test('pipe — до первого transform', () => {
    const iso = v.pipe(
      at(),
      v.transform((ms) => new Date(ms).toISOString()),
    );
    expect(words(iso, AT)).toBe(ALMATY);
    const renamed = v.pipe(
      v.object({ from: at() }),
      v.transform(({ from }) => ({ since: from })),
      v.object({ since: at() }),
    );
    expect(words(renamed, { since: AT })).toEqual({ since: AT });
    const checked = v.pipe(
      v.object({ from: at() }),
      v.check(() => true),
    );
    expect(words(checked, { from: AT })).toEqual({ from: ALMATY });
    const inner = v.pipe(
      v.object({
        a: v.pipe(
          v.string(),
          v.transform((s) => s.length),
        ),
      }),
      v.object({ a: at() }),
    );
    expect(words(inner, { a: AT })).toEqual({ a: AT });
  });

  test('pipe — момент в следующей схеме, не только в первой', () => {
    const schema = v.pipe(v.looseObject({}), v.object({ at: at() }));
    expect(words(schema, { at: AT })).toEqual({ at: ALMATY });
  });

  test('не объект там, где объект или record, — как есть', () => {
    for (const schema of [v.object({ 0: at() }), v.record(v.string(), at())]) {
      expect(words(schema, 'ab')).toBe('ab');
      expect(words(schema, [AT])).toEqual([AT]);
    }
  });

  test('lazy и intersect — как есть', () => {
    expect(
      words(
        v.lazy(() => at()),
        AT,
      ),
    ).toBe(AT);
    const both = v.intersect([v.object({ at: at() }), v.object({})]);
    expect(words(both, { at: AT })).toEqual({ at: AT });
  });

  test('ключи вне схемы и значение не того вида — как есть', () => {
    const schema = v.object({ at: at(), list: v.array(at()) });
    expect(words(schema, { extra: AT, list: 'нет', at: 'вчера' })).toEqual({
      extra: AT,
      list: 'нет',
      at: 'вчера',
    });
    expect(words(schema, null)).toBeNull();
  });

  test('число вне пределов Date — как есть', () => {
    // Сам предел — ещё момент.
    expect(typeof words(at(), 8.64e15)).toBe('string');
    expect(words(at(), 8.64e15 + 1)).toBe(8.64e15 + 1);
    expect(words(at(), -8.64e15 - 1)).toBe(-8.64e15 - 1);
    expect(words(at(), Number.NaN)).toBeNaN();
    expect(words(at(), Number.POSITIVE_INFINITY)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  test('исходное значение не меняется', () => {
    const value = { list: [{ at: AT }] };
    words(v.object({ list: v.array(v.object({ at: at() })) }), value);
    expect(value).toEqual({ list: [{ at: AT }] });
  });
});
