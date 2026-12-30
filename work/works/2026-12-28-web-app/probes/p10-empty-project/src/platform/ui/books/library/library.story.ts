import { StoryDef } from 'dmg-ui';
import { BookCardScreenDef } from './book-card.screen';
import { BookListScreenDef } from './book-list.screen';
// gen:imports

/** Сторис `library` модуля `books`. */
export const LibraryStoryDef = StoryDef.define({
  name: 'library',
  label: 'Библиотека',
  description: 'Читатель смотрит список.',
  callers: ['user', 'guest'],
  goal: 'чтобы найти нужное',
  start: BookListScreenDef,
  screens: [
    BookListScreenDef,
    BookCardScreenDef,
    // gen:screens
  ],
  outcomes: {
    done: {
      label: 'Список закрыт',
      description: 'Читатель закончил смотреть.',
      exits: [BookListScreenDef.exits.done],
    },
  },
});
