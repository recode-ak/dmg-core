import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { IssuePath } from '#core/kernel/errors/issue-path';
import { IssueText } from '#core/kernel/errors/issue-text';
import { F } from '#core/kernel/fields/fields';
import { SchemaMark } from '#core/kernel/schema/schema-mark';
import { SensitiveMask } from '#core/kernel/schema/sensitive-mask';
import { FieldDiff } from './field-diff';
import { FittingInput } from './fitting-input';

// Корпус форм схем с меткой `F.secret`: обходы меток — маска лога,
// дифф, путь и текст проблемы — читают схему разными путями; правка одного
// обхода уже дважды оставляла дыру в другом. Один сквозной тест: метка есть
// — ни один обход значения не несёт. Новая форма схемы — строка корпуса.
// Текст проблемы — верхний `issue.message`, как его печатают потребители;
// вложенные `issue.issues` (`union`, `variant`) корпус не читает.

/** Секрет в корректном значении: виден был бы в маске и диффе. */
const SEEN = 'ALPHA';
/** Секрет в некорректном значении: виден был бы в тексте проблемы. */
const LEAK = 'BETA';

const Token = F.secret(v.pipe(v.string(), v.regex(/^tok_/)));
const ok = (n: number) => `tok_${SEEN}${n}`;
const bad = `${LEAK}_x`;

const Holder = v.object({ token: Token });
const holder = (secret: string) => ({ token: secret });
const toJson = v.transform((s: string): unknown => JSON.parse(s));

interface Form {
  readonly name: string;
  /** Схема поля `holder` state */
  readonly schema: v.GenericSchema;
  /** Значение поля с секретом — как его видят маска, дифф и разбор */
  readonly value: (secret: string) => unknown;
  /** Путь к секрету от `holder` (через точку), пусто — само поле */
  readonly path: string;
}

const CORPUS: readonly Form[] = [
  { name: 'поле объекта', schema: Holder, value: holder, path: 'token' },
  { name: 'сам секрет', schema: Token, value: (s) => s, path: '' },
  {
    name: 'помечен объект целиком',
    schema: F.secret(v.object({ token: v.pipe(v.string(), v.regex(/^tok_/)) })),
    value: holder,
    path: 'token',
  },
  {
    name: 'optional(объект)',
    schema: v.optional(Holder),
    value: holder,
    path: 'token',
  },
  {
    name: 'nullable(nullish(объект))',
    schema: v.nullable(v.nullish(Holder)),
    value: holder,
    path: 'token',
  },
  {
    name: 'exact_optional и undefinedable у поля',
    schema: v.object({
      token: v.exactOptional(v.undefinedable(Token)),
    }),
    value: holder,
    path: 'token',
  },
  {
    name: 'non_optional(optional(секрет))',
    schema: v.object({ token: v.nonOptional(v.optional(Token)) }),
    value: holder,
    path: 'token',
  },
  {
    name: 'pipe: объект в голове, проверка в хвосте',
    schema: v.pipe(
      Holder,
      v.check(() => true),
    ),
    value: holder,
    path: 'token',
  },
  {
    name: 'pipe: метка в хвостовой схеме без преобразования',
    schema: v.pipe(v.unknown(), Holder),
    value: holder,
    path: 'token',
  },
  {
    name: 'pipe: метка в хвосте после transform',
    schema: v.pipe(v.string(), toJson, Holder),
    value: (s) => JSON.stringify(holder(s)),
    path: 'token',
  },
  {
    name: 'pipe: transform в поддереве головы',
    schema: v.pipe(v.pipe(v.string(), toJson), Holder),
    value: (s) => JSON.stringify(holder(s)),
    path: 'token',
  },
  {
    name: 'optional(pipe с меткой в хвосте)',
    schema: v.optional(v.pipe(v.unknown(), Holder)),
    value: holder,
    path: 'token',
  },
  {
    name: 'variant: метка в ветке',
    schema: v.variant('kind', [
      v.object({ kind: v.literal('a'), token: Token }),
      v.object({ kind: v.literal('b'), note: v.string() }),
    ]),
    value: (s) => ({ kind: 'a', token: s }),
    path: 'token',
  },
  {
    name: 'variant: ветка — pipe с меткой в хвосте',
    schema: v.variant('kind', [
      v.pipe(
        v.object({ kind: v.literal('a'), token: v.string() }),
        v.object({ kind: v.literal('a'), token: Token }),
      ),
      v.object({ kind: v.literal('b'), note: v.string() }),
    ]),
    value: (s) => ({ kind: 'a', token: s }),
    path: 'token',
  },
  {
    name: 'вложенный variant',
    schema: v.variant('kind', [
      v.variant('kind', [v.object({ kind: v.literal('a'), token: Token })]),
      v.object({ kind: v.literal('b'), note: v.string() }),
    ]),
    value: (s) => ({ kind: 'a', token: s }),
    path: 'token',
  },
  {
    name: 'union: метка в ветке',
    schema: v.union([Holder, v.number()]),
    value: holder,
    path: 'token',
  },
  {
    name: 'массив объектов',
    schema: v.array(Holder),
    value: (s) => [holder(s), holder(s)],
    path: '0.token',
  },
  {
    name: 'массив секретов',
    schema: v.array(Token),
    value: (s) => [s, s],
    path: '0',
  },
  {
    name: 'массив pipe с меткой в хвосте',
    schema: v.array(v.pipe(v.unknown(), Holder)),
    value: (s) => [holder(s)],
    path: '0.token',
  },
  {
    name: 'массив variant',
    schema: v.array(
      v.variant('kind', [
        v.object({ kind: v.literal('a'), token: Token }),
        v.object({ kind: v.literal('b'), note: v.string() }),
      ]),
    ),
    value: (s) => [{ kind: 'a', token: s }],
    path: '0.token',
  },
  {
    name: 'record секретов',
    schema: v.record(v.string(), Token),
    value: (s) => ({ a: s, b: s }),
    path: 'a',
  },
  {
    name: 'record объектов',
    schema: v.record(v.string(), Holder),
    value: (s) => ({ a: holder(s) }),
    path: 'a.token',
  },
  {
    name: 'record: секрет в ключе',
    schema: v.record(Token, v.number()),
    value: (s) => ({ [s]: 1 }),
    path: '',
  },
  {
    name: 'record: секрет в ключе и в значении',
    schema: v.record(Token, Holder),
    value: (s) => ({ [s]: holder(s) }),
    path: '',
  },
  {
    name: 'кортеж',
    schema: v.tuple([v.string(), Token]),
    value: (s) => ['x', s],
    path: '1',
  },
  {
    name: 'rest объекта',
    schema: v.objectWithRest({ note: v.string() }, Token),
    value: (s) => ({ note: 'x', extra: s }),
    path: 'extra',
  },
  {
    name: 'loose_object и strict_object',
    schema: v.looseObject({ inner: v.strictObject({ token: Token }) }),
    value: (s) => ({ inner: holder(s) }),
    path: 'inner.token',
  },
  {
    name: 'pipe: массив объектов в хвосте',
    schema: v.pipe(v.unknown(), v.array(Holder)),
    value: (s) => [holder(s)],
    path: '0.token',
  },
  {
    name: 'pipe: объект с transform в хвосте',
    schema: v.pipe(
      Holder,
      v.transform((x) => x),
    ),
    value: holder,
    path: 'token',
  },
  {
    name: 'variant: ветка с transform',
    schema: v.variant('kind', [
      v.pipe(
        v.object({ kind: v.literal('a'), token: Token }),
        v.transform((x) => x),
      ),
      v.object({ kind: v.literal('b'), note: v.string() }),
    ]),
    value: (s) => ({ kind: 'a', token: s }),
    path: 'token',
  },
  {
    name: 'record pipe с меткой в хвосте',
    schema: v.record(v.string(), v.pipe(v.unknown(), Holder)),
    value: (s) => ({ a: holder(s) }),
    path: 'a.token',
  },
  {
    name: 'union в поле объекта',
    schema: v.object({ token: v.union([Token, v.number()]) }),
    value: holder,
    path: 'token',
  },
  {
    name: 'intersect (не разбирается)',
    schema: v.intersect([Holder, v.object({ note: v.optional(v.string()) })]),
    value: holder,
    path: 'token',
  },
  {
    name: 'lazy (не разбирается)',
    schema: v.lazy(() => Holder),
    value: holder,
    path: 'token',
  },
];

const State = (form: Form) =>
  v.object({ title: v.string(), holder: form.schema });

const leaks = (out: unknown, marker: string) =>
  (JSON.stringify(out) ?? '').includes(marker);

describe('секрет на корпусе форм схем: ни один обход значения не несёт', () => {
  for (const form of CORPUS) {
    describe(form.name, () => {
      const state = State(form);
      const before = { title: 'a', holder: form.value(ok(1)) };
      const after = { title: 'b', holder: form.value(ok(2)) };

      test('SensitiveMask.apply', () => {
        const out = new SensitiveMask().apply(state, after);
        expect(leaks(after, SEEN)).toBe(true);
        expect(leaks(out, SEEN)).toBe(false);
      });

      test('FieldDiff: создан и изменён', () => {
        const diff = new FieldDiff(state);
        const created = diff.between(undefined, after);
        const changed = diff.between(before, after);
        // Самопроверка: поле с секретом в диффе есть — проверка не вхолостую.
        for (const out of [created, changed]) {
          expect(out.some((c) => c.path.startsWith('holder'))).toBe(true);
          expect(leaks(out, SEEN)).toBe(false);
        }
      });

      test('SchemaMark.at: путь к секрету закрыт', () => {
        const path = form.path === '' ? 'holder' : `holder.${form.path}`;
        for (const key of ['secret', 'sensitive'] as const) {
          expect(new SchemaMark(key).at(state, path)).toBe(true);
          expect(new SchemaMark(key).at(state, 'holder')).toBe(true);
          expect(new SchemaMark(key).contains(state)).toBe(true);
        }
      });

      test('IssueText.of и IssuePath.of: текст и путь проблемы без значения', () => {
        const input = { title: 'a', holder: form.value(bad) };
        const { issues } = v.safeParse(state, input);
        expect(issues).toBeDefined();
        const all = issues ?? [];
        expect(
          leaks(
            all.map((issue) => issue.message),
            LEAK,
          ),
        ).toBe(true);
        const texts = all.map((issue) => IssueText.of(state, issue));
        expect(leaks(texts, LEAK)).toBe(false);
        const paths = all.map((issue) => IssuePath.of(state, issue));
        expect(leaks(paths, LEAK)).toBe(false);
      });

      test('вход для лога: секрет мимо своего поля и в незнакомом', () => {
        const input = { title: [LEAK], holder: form.value(ok(1)), hold: LEAK };
        const out = new SensitiveMask().apply(
          state,
          FittingInput.of(state, input),
        );
        expect(leaks(out, SEEN)).toBe(false);
        expect(leaks(out, LEAK)).toBe(false);
        // Неразбираемый вид скрывает запись целиком — имён в ней нет.
        if (out === '[redacted]') return;
        expect(Object.keys(out as object)).toEqual(['title', 'holder', 'hold']);
      });
    });
  }
});
