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

describe('SchemaMark(sensitive).reshaped — преобразование меняет форму помеченного', () => {
  const personal = v.object({ nick: F.string('Ник'), phone: Personal });
  const rename = v.transform((raw: unknown) => ({ renamed: raw }));
  const after = <T extends v.GenericSchema>(schema: T) =>
    v.pipe(schema, rename);

  test('transform после объекта с меткой — да', () => {
    expect(sensitive.reshaped(after(personal))).toBe(true);
  });

  test('то же в поле объекта, в списке и в ветке variant — да', () => {
    expect(sensitive.reshaped(v.object({ user: after(personal) }))).toBe(true);
    expect(sensitive.reshaped(v.array(after(personal)))).toBe(true);
    const variant = v.variant('kind', [
      v.object({ kind: v.literal('a'), user: after(personal) }),
      v.object({ kind: v.literal('b') }),
    ]);
    expect(sensitive.reshaped(variant)).toBe(true);
  });

  test('lazy под transform — да: что внутри, не разобрать', () => {
    expect(sensitive.reshaped(after(v.lazy(() => personal)))).toBe(true);
  });

  test('transform помеченного строкового поля — да', () => {
    expect(sensitive.reshaped(v.pipe(Personal, v.trim()))).toBe(true);
  });

  test('без преобразования — нет', () => {
    expect(sensitive.reshaped(personal)).toBe(false);
    expect(sensitive.reshaped(Personal)).toBe(false);
    expect(sensitive.reshaped(v.array(personal))).toBe(false);
  });

  test('проверка и описание после помеченного формы не меняют — нет', () => {
    const schema = v.pipe(
      personal,
      v.check(() => true),
      v.description('Пользователь'),
    );
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('transform соседнего поля — нет: маска справляется', () => {
    const schema = v.object({ nick: after(F.string('Ник')), phone: Personal });
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('transform до помеченной схемы в pipe — нет', () => {
    const schema = v.pipe(
      v.string(),
      v.transform((raw) => ({ renamed: raw })),
      v.object({ renamed: Personal }),
    );
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('помечено целиком снаружи преобразованного — нет', () => {
    expect(sensitive.reshaped(F.sensitive(after(personal)))).toBe(false);
    expect(sensitive.reshaped(v.array(F.secret(after(personal))))).toBe(false);
  });

  test('brand, flavor и readonly формы не меняют — нет', () => {
    expect(sensitive.reshaped(v.pipe(personal, v.brand('User')))).toBe(false);
    expect(sensitive.reshaped(v.pipe(personal, v.flavor('User')))).toBe(false);
    expect(sensitive.reshaped(v.pipe(personal, v.readonly()))).toBe(false);
  });

  test('просто lazy — нет: неразбираемое маска скрывает целиком', () => {
    expect(sensitive.reshaped(v.lazy(() => personal))).toBe(false);
  });

  test('transform без метки под ним — нет', () => {
    expect(sensitive.reshaped(after(v.object({ a: v.string() })))).toBe(false);
  });
});
