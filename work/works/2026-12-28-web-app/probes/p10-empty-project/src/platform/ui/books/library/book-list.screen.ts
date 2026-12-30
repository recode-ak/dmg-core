import { F } from 'dmg-core';
import { type AnyScreenDef, ScreenDef } from 'dmg-ui';
import * as v from 'valibot';
import { BookCardScreenDef } from './book-card.screen';

/** Экран `bookList` модуля `books`. */
export const BookListScreenDef = ScreenDef.define({
  name: 'bookList',
  label: 'Книги',
  description: 'Читатель видит список книг и открывает карточку.',
  reads: [],
  data: v.object({
    books: v.array(
      v.object({
        uuid: v.string(),
        title: v.string(),
        author: v.string(),
        where: v.string(),
      }),
    ),
  }),
  actions: {
    open: {
      label: 'Открыть книгу',
      description: 'Карточка книги из строки списка.',
      input: v.object({ bookId: F.uuid('книги') }),
      row: { list: 'books', key: 'uuid', label: 'title' },
      to: (): readonly AnyScreenDef[] => [BookCardScreenDef],
    },
  },
  exits: {
    done: {
      label: 'Список закрыт',
      description: 'Читатель закончил смотреть список.',
    },
  },
});
