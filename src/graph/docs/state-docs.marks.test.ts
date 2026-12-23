import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../../kernel/fields/fields';
import { toJsonSchema } from '../../kernel/schema/json-schema';
import { blockOf, orderPage } from './docs.test-kit';

// Страница узла показывает три метки (D-125). Детали таблицы — в
// `schema-text.test.ts`; здесь — один снимок блока «Свойства» целиком.

describe('StateDocs: метки полей в свойствах узла', () => {
  const fields = () =>
    toJsonSchema(
      v.object({
        title: F.sensitive(F.string('Название')),
        token: F.secret(F.string('Токен')),
        sessions: v.optional(
          v.array(v.object({ sent: F.service(F.int('Отправлено')) })),
        ),
        sent: F.service(F.int('Отправлено напоминаний')),
      }),
    );

  test('таблица с колонкой «Метка» и подраздел служебных полей', () => {
    const block = blockOf(orderPage({ fields: fields() }), '### `fields`');
    expect(block.replace(/отпечаток [0-9a-f]{4}/, 'отпечаток ####')).toBe(
      [
        '| Поле | Тип | Обязательное | Описание | Метка |',
        '|---|---|---|---|---|',
        '| `title` | string | да | Название | чувствительное |',
        '| `token` | string | да | Токен | секрет |',
        '| `sessions` | object[] (поля — в Def, отпечаток ####) | нет |  | внутри: служебное |',
        '',
        'Служебные поля (нужны приложению, предмет не описывают):',
        '',
        '| Поле | Тип | Обязательное | Описание | Метка |',
        '|---|---|---|---|---|',
        '| `sent` | integer | да | Отправлено напоминаний |  |',
      ].join('\n'),
    );
  });
});
