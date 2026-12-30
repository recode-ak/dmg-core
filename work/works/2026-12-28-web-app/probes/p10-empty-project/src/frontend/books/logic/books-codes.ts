import { CodeLoader, CodeLoaders } from 'dmg-ui';
import {
  BookCardScreenDef,
  BookListScreenDef,
  BooksUiModuleDef,
} from '../../../platform/ui';
import { BookCardScreenCode } from './library/book-card.scode';
import { BookListScreenCode } from './library/book-list.scode';
// gen:imports

/** Реестр кода модуля `books`. */
export const booksCodes = (): CodeLoaders =>
  CodeLoaders.of(BooksUiModuleDef, [
    CodeLoader.screen(BookListScreenDef, async () => new BookListScreenCode()),
    CodeLoader.screen(BookCardScreenDef, async () => new BookCardScreenCode()),
    // gen:codes
  ]);
