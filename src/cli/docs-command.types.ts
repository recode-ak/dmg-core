import type { Violation } from '../arch/violation';
import type { CliResult } from './dmg-core-cli';
import type { DocsTreeRead } from './docs/docs.types';

/**
 * Итог `docs`: `messages` — как у остальных команд (ok — stdout, иначе
 * stderr); `out` — строки stdout при любом `ok`, по строке на элемент.
 */
export type DocsResult = CliResult & {
  readonly usage?: true;
  readonly out?: readonly string[];
};

/** Итог проверки документов данными: его печатает `docs --check` и читает `launch --check` */
export type DocsInspection = {
  /** Дерево документов проекта от входов */
  readonly tree: DocsTreeRead;
  /** Нарушения в порядке отчёта */
  readonly violations: readonly Violation[];
  /** Листы `docs/` вне дерева (предупреждение DOC-05) */
  readonly orphans: readonly string[];
};
