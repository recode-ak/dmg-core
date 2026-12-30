import { ok } from 'dmg-core';
import { ScreenCode } from 'dmg-ui';
import type { BookCardScreenDef } from '../../../../platform/ui';
import { BOOKS } from './books.const';

/** Код `bookCard`. */
export class BookCardScreenCode extends ScreenCode<typeof BookCardScreenDef> {
  override async load() {
    const [{ title, author, where }] = BOOKS as [(typeof BOOKS)[number]];
    return ok({ title, author, where });
  }
}
