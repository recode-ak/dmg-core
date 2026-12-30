import { ModuleViews } from 'dmg-ui/web-ui';
import {
  BookCardScreenDef,
  BookListScreenDef,
  BooksUiModuleDef,
} from '../../../platform/ui';
import { screenShow } from '../../web-app-kit/screen-views';

export const booksViews = ModuleViews.of(BooksUiModuleDef, [
  screenShow(BookListScreenDef, (data) => ({
    items: {
      list: 'books',
      rows: data.books.map(({ title, author, where }) => ({
        title,
        detail: `${author} · ${where}`,
      })),
      none: 'Книг пока нет',
    },
  })),
  screenShow(BookCardScreenDef, ({ title, author, where }) => ({
    title,
    below: `${author} · ${where}`,
  })),
]);
