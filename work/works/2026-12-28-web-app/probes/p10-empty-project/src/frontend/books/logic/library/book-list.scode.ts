import { ok } from 'dmg-core';
import { type ActionSteps, ScreenCode } from 'dmg-ui';
import {
  BookCardScreenDef,
  type BookListScreenDef,
} from '../../../../platform/ui';
import { BOOKS } from './books.const';

type List = typeof BookListScreenDef;

/** Код `bookList`. */
export class BookListScreenCode extends ScreenCode<List> {
  override readonly actions: Partial<ActionSteps<List>> = {
    open: { done: ({ input }) => BookCardScreenDef.at(input) },
  };

  override async load() {
    return ok({ books: BOOKS });
  }
}
