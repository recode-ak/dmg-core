import { UiModuleDef } from 'dmg-ui';
import { BookCardScreenDef } from './library/book-card.screen';
import { BookListScreenDef } from './library/book-list.screen';
import { LibraryStoryDef } from './library/library.story';
// gen:imports

/** UI-модуль `books`: его экраны, сторис, уведомления, места и вклады. */
export const BooksUiModuleDef = UiModuleDef.define({
  name: 'books',
  label: 'Книги',
  description: 'Домашние книги: список и карточка.',
  screens: [
    BookListScreenDef,
    BookCardScreenDef,
    // gen:screens
  ],
  stories: [
    LibraryStoryDef,
    // gen:stories
  ],
  notifications: [
    // gen:notifications
  ],
  sockets: [
    // gen:sockets
  ],
  plugs: [
    // gen:plugs
  ],
});
