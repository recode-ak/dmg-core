import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { SchemaMark } from './schema-mark';

// Ключ метки различает `F.sensitive` и `F.secret` (D-116). Сам обход
// держит `sensitive-mask.test.ts`.

const secret = new SchemaMark('secret');
const sensitive = new SchemaMark('sensitive');
const service = new SchemaMark('service');

const Secret = F.secret(F.string('Пароль'));
const Personal = F.sensitive(F.string('Телефон'));

describe('SchemaMark(secret).contains', () => {
  test('F.secret и под обёрткой — да', () => {
    expect(secret.contains(Secret)).toBe(true);
    expect(secret.contains(v.optional(Secret))).toBe(true);
  });

  test('F.sensitive и обычное поле — нет', () => {
    expect(secret.contains(Personal)).toBe(false);
    expect(secret.contains(F.string('Ник'))).toBe(false);
  });

  test('схема в хвосте pipe — метка в ней тоже найдена (fail-closed)', () => {
    const tail = (token: v.GenericSchema<string>) =>
      v.pipe(
        v.string(),
        v.transform((raw) => ({ token: raw })),
        v.object({ token }),
      );
    expect(secret.contains(tail(F.secret(v.string())))).toBe(true);
    expect(secret.contains(tail(v.string()))).toBe(false);
  });
});

describe('SchemaMark(sensitive).contains', () => {
  test('F.sensitive и F.secret — да', () => {
    expect(sensitive.contains(Personal)).toBe(true);
    expect(sensitive.contains(Secret)).toBe(true);
  });
});

describe('SchemaMark.at', () => {
  const schema = v.object({
    nick: F.string('Ник'),
    code: Secret,
    phone: Personal,
  });

  test('поле объекта по пути — по ключу метки', () => {
    expect(secret.at(schema, 'code')).toBe(true);
    expect(secret.at(schema, 'nick')).toBe(false);
    expect(secret.at(schema, 'phone')).toBe(false);
    expect(sensitive.at(schema, 'code')).toBe(true);
    expect(sensitive.at(schema, 'phone')).toBe(true);
    expect(sensitive.at(schema, 'nick')).toBe(false);
  });

  test('путь списком ключей: точка в ключе — часть имени', () => {
    const dotted = v.object({ 'u.p': Secret });
    expect(secret.at(dotted, ['u.p'])).toBe(true);
    expect(secret.at(dotted, ['u', 'p'])).toBe(false);
    // Строка, как и прежде, делится по точке.
    expect(secret.at(dotted, 'u.p')).toBe(false);
  });

  test('объект pipe с меткой в хвостовой схеме — поле под ним закрыто', () => {
    const Form = v.object({
      card: v.pipe(
        v.object({ token: v.string() }),
        v.object({ token: F.secret(v.string()) }),
      ),
    });
    expect(new SchemaMark('secret').at(Form, 'card.token')).toBe(true);
  });
});

describe('SchemaMark — разбор схемы по ключу', () => {
  test('помеченная обёртка не объект и ветвей не раскрывает по своему ключу, по чужому — объект', () => {
    const marked = F.secret(v.object({ a: v.string() }));
    expect(secret.isObject(marked)).toBe(false);
    expect(secret.branches(marked)).toEqual([marked]);
    const personal = F.sensitive(v.object({ a: v.string() }));
    expect(secret.isObject(personal)).toBe(true);
  });
});

describe('SchemaMark(service) (D-125)', () => {
  const Counter = () => F.service(F.int('Счётчик'));

  test('marked: служебное — да; sensitive и обычное поле — нет', () => {
    expect(service.marked(Counter())).toBe(true);
    expect(service.marked(Personal)).toBe(false);
    expect(service.marked(F.int('Число'))).toBe(false);
  });

  test('at: поле объекта по пути', () => {
    const schema = v.object({ n: Counter(), nick: F.string('Ник') });
    expect(service.at(schema, 'n')).toBe(true);
    expect(service.at(schema, 'nick')).toBe(false);
  });
});
