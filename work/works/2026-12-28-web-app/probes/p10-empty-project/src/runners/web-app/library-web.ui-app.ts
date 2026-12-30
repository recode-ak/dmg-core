import { UiAppDef } from 'dmg-ui';
import { PAGE_CHANNEL } from 'dmg-ui/web-ui';
import {
  BookListScreenDef,
  LendingStoryDef,
  LibraryStoryDef,
  LibraryUiSetDef,
  LoanListScreenDef,
} from '../../platform/ui';

export const LibraryWebUiAppDef = UiAppDef.define({
  name: 'libraryWeb',
  label: 'Библиотека',
  description: 'Домашняя библиотека в браузере.',
  set: LibraryUiSetDef,
  channel: PAGE_CHANNEL,
  stories: [LibraryStoryDef, LendingStoryDef],
  notifications: [],
  entries: {
    start: {
      label: 'Книги',
      description: 'Список книг.',
      address: BookListScreenDef.at({}),
    },
    loans: {
      label: 'На руках',
      description: 'Кто что взял.',
      address: LoanListScreenDef.at({}),
    },
  },
});
