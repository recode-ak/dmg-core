import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import * as v from 'valibot';
import { F } from '../../kernel/fields/fields';
import { toJsonSchema } from '../../kernel/schema/json-schema';
import { FieldPrint } from './field-print';

/** Отметка поля `x` настоящей схемы — тем же путём, что печать. */
function note(field: v.GenericSchema): string {
  const json = toJsonSchema(v.object({ x: field }));
  const properties = json.properties as Record<string, object>;
  return new FieldPrint(properties.x as Record<string, unknown>).note();
}

const item = (entries: v.ObjectEntries) =>
  v.pipe(v.array(v.strictObject(entries)), v.description('Позиции'));
const BASE = { id: F.uuid('записи'), count: F.int('Число') };

describe('FieldPrint.note: у каких полей отметка', () => {
  const inner = v.object({ a: F.string('А') });

  test.each<[string, v.GenericSchema]>([
    ['объект', inner],
    ['пустой объект', v.object({})],
    ['массив объектов', v.array(inner)],
    ['массив массивов объектов', v.array(v.array(inner))],
    ['объект или null', v.nullable(inner)],
    [
      'массив вариантов',
      v.array(v.union([inner, v.object({ b: F.int('Б') })])),
    ],
    ['кортеж', v.tuple([F.string('А'), inner])],
    ['хвост кортежа', v.tupleWithRest([F.string('А')], inner)],
    ['словарь', v.record(v.string(), inner)],
    ['словарь массивов', v.record(v.string(), v.array(inner))],
    ['пересечение', v.intersect([inner, v.object({ b: F.int('Б') })])],
  ])('%s — есть', (_name, field) => {
    expect(note(field)).toMatch(/^ \(поля — в Def, отпечаток [0-9a-f]{4}\)$/);
  });

  test.each<[string, v.GenericSchema]>([
    ['строка', F.string('А')],
    ['массив строк', v.array(F.string('А'))],
    ['строка или null', v.nullable(F.string('А'))],
    ['кортеж скаляров', v.tuple([F.string('А'), F.int('Б')])],
    ['словарь скаляров', v.record(v.string(), F.int('Б'))],
    ['выбор из значений', F.picklist(['a', 'b'], 'А')],
  ])('%s — нет', (_name, field) => {
    expect(note(field)).toBe('');
  });
});

describe('FieldPrint.note: отпечаток', () => {
  const base = note(item(BASE));

  test.each<[string, v.GenericSchema]>([
    ['поле добавлено', item({ ...BASE, note: F.string('Заметка') })],
    ['поле удалено', item({ id: BASE.id })],
    ['сменён тип', item({ ...BASE, count: F.string('Число') })],
    ['необязательное', item({ ...BASE, count: v.optional(BASE.count) })],
    ['сменено описание', item({ ...BASE, count: F.int('Количество') })],
    [
      'снята строгость',
      v.pipe(v.array(v.object(BASE)), v.description('Позиции')),
    ],
  ])('%s — другой', (_name, field) => {
    expect(note(field)).not.toBe(base);
  });

  test('порядок полей в Def не важен', () => {
    expect(note(item({ count: BASE.count, id: BASE.id }))).toBe(base);
  });

  test('обязательность поля самого объекта — другой', () => {
    const at = (count: v.GenericSchema) => v.object({ id: BASE.id, count });
    expect(note(at(v.optional(BASE.count)))).not.toBe(note(at(BASE.count)));
  });

  test('порядок полей внутри вариантов и кортежа не важен', () => {
    const one = v.object({ a: F.string('А'), b: F.int('Б') });
    const two = v.object({ b: F.int('Б'), a: F.string('А') });
    expect(note(v.union([two, v.object({})]))).toBe(
      note(v.union([one, v.object({})])),
    );
    expect(note(v.tuple([two]))).toBe(note(v.tuple([one])));
  });

  test('порядок элементов кортежа — часть формы', () => {
    const one = v.object({ a: F.string('А') });
    const two = v.object({ b: F.int('Б') });
    expect(note(v.tuple([two, one]))).not.toBe(note(v.tuple([one, two])));
  });

  test('поле по имени properties — поле: его умолчание тоже не входит', () => {
    let now = 0;
    const field = v.object({
      properties: v.optional(F.int('Миг'), () => ++now),
    });
    expect(note(field)).toBe(note(field));
  });

  test('описание самого поля не входит: оно в своей колонке', () => {
    const renamed = v.pipe(
      v.array(v.strictObject(BASE)),
      v.description('Другое'),
    );
    expect(note(renamed)).toBe(base);
  });

  test('вычисляемое умолчание не входит — иначе каждый прогон другой', () => {
    let now = 0;
    const field = v.object({ at: v.optional(F.int('Миг'), () => ++now) });
    expect(note(field)).toBe(note(field));
    expect(now).toBeGreaterThan(1);
  });

  test('вычисляемое умолчание элемента списка — тоже вне отпечатка', () => {
    let now = 0;
    const field = v.object({
      marks: v.array(v.optional(F.int('Миг'), () => ++now)),
    });
    expect(note(field)).toBe(note(field));
  });

  test('поле по имени default и required — обычные поля', () => {
    const named = (label: string) =>
      v.object({ default: F.string(label), required: F.int('Б') });
    expect(note(named('А'))).not.toBe(note(named('В')));
  });

  test('значение — от формы схемы, а не от прогона', () => {
    expect(base).toBe(' (поля — в Def, отпечаток 5661)');
  });

  test('в другом процессе — то же', () => {
    const script = `
      import * as v from 'valibot';
      import { F } from '${join(import.meta.dir, '../../kernel/fields/fields')}';
      import { toJsonSchema } from '${join(import.meta.dir, '../../kernel/schema/json-schema')}';
      import { FieldPrint } from '${join(import.meta.dir, 'field-print')}';
      const field = v.pipe(v.array(v.strictObject({ count: F.int('Число'), id: F.uuid('записи') })), v.description('Позиции'));
      console.log(new FieldPrint(toJsonSchema(v.object({ x: field })).properties.x).note());
    `;
    const run = Bun.spawnSync([process.execPath, '-e', script], {
      cwd: import.meta.dir,
    });
    expect(run.stdout.toString()).toBe(`${base}\n`);
  });
});

describe('FieldPrint.changed: сменился ли отпечаток страницы', () => {
  const mark = (hash: string) => `(поля — в Def, отпечаток ${hash})`;
  const page = (...hashes: string[]) =>
    hashes.map((hash) => `| a | object ${mark(hash)} |`).join('\n');

  test.each<[string, string, string]>([
    ['один заменён', page('1111', '2222'), page('1111', '3333')],
    ['один из двух одинаковых', page('1111', '1111'), page('1111', '2222')],
    [
      'два в одной строке',
      `a: object ${mark('1111')}, b: object ${mark('2222')}`,
      `a: object ${mark('1111')}, b: object ${mark('4444')}`,
    ],
  ])('%s — да', (_name, before, after) => {
    expect(FieldPrint.changed(before, after)).toBe(true);
  });

  test.each<[string, string, string]>([
    ['тот же', page('1111'), `${page('1111')}\nтекст`],
    ['только добавлен', page('1111'), page('1111', '2222')],
    ['только убран', page('1111', '2222'), page('1111')],
    ['переставлены', page('1111', '2222'), page('2222', '1111')],
    [
      'страница прежнего выпуска — без отпечатков',
      'object (поля — в Def)',
      page('1111'),
    ],
  ])('%s — нет', (_name, before, after) => {
    expect(FieldPrint.changed(before, after)).toBe(false);
  });
});
