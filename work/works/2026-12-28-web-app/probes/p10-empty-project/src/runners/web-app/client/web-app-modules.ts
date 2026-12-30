import { BooksUiModuleDef, LoansUiModuleDef } from '../../../platform/ui';
import type { ModuleSource } from '../page-kit/module-entries';

/** Код раздела — отдельным куском: `import()` с буквальным путём. */
export const WEB_APP_MODULES: readonly ModuleSource[] = [
  [
    BooksUiModuleDef,
    async (pages) =>
      (await import('../../../frontend/books/web-app')).booksModule(pages),
  ],
  [
    LoansUiModuleDef,
    async (pages) =>
      (await import('../../../frontend/loans/web-app')).loansModule(pages),
  ],
];
