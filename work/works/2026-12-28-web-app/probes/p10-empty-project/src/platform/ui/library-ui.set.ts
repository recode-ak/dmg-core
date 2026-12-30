import { UiSetDef } from 'dmg-ui';
import { LibraryAppDef } from '../domain/library.app';
import { BooksUiModuleDef } from './books/books.ui-module';
import { LoansUiModuleDef } from './loans/loans.ui-module';

export const LibraryUiSetDef = UiSetDef.define({
  name: 'libraryUi',
  label: 'UI библиотеки',
  description: 'UI-модули библиотеки.',
  app: LibraryAppDef,
  modules: [BooksUiModuleDef, LoansUiModuleDef],
});
