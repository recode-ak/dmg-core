import { F } from 'dmg-core';
import { ScreenDef } from 'dmg-ui';
import * as v from 'valibot';

/** Экран `bookCard` модуля `books`. */
export const BookCardScreenDef = ScreenDef.define({
  name: 'bookCard',
  label: 'Карточка книги',
  description: 'Читатель видит сведения о книге.',
  reads: [],
  data: v.object({ title: v.string(), author: v.string(), where: v.string() }),
  params: v.strictObject({ bookId: F.uuid('книги') }),
});
