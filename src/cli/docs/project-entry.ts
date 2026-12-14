import { posix } from 'node:path';
import type { DocReport } from './doc-report';
import type { ProjectEntryInput } from './docs.types';
import { PackagePaths } from './package-paths';

/** Файл инструкций проекта в корне: свою форму сверяет DOC-13 */
export const AGENTS = 'AGENTS.md';
const CORE = 'node_modules/dmg-core/';
/** Лист входа от корня пакета ядра */
const ENTRY = 'docs/product/entry.md';

/**
 * Вход проекта (DOC-13): файл инструкций `AGENTS.md` называет лист входа
 * основы — ссылкой или путём кодом вне блоков кода (хвост — якорь, запрос,
 * `:строка` — отбрасывается); лист существует. У
 * продукта и пакета-потомка лист — в установленном ядре (не установлено —
 * существование не проверяется), в репозитории ядра — свой. Нет `AGENTS.md`
 * — молчит.
 * @see src/cli/docs/project-entry.test.ts
 */
export class ProjectEntry {
  constructor(private readonly input: ProjectEntryInput) {}

  report(into: DocReport): void {
    const { agents, core, exists } = this.input;
    if (!agents) return;
    const entry = core ? ENTRY : `${CORE}${ENTRY}`;
    const line = this.namedAt(entry);
    if (line === undefined) {
      into.add(
        'DOC-13',
        AGENTS,
        undefined,
        `вход проекта не ведёт на лист входа: впиши строку маршрута на ${entry} — её форма в разделе «Файл инструкций проекта» листа`,
      );
    } else if (core && !exists(entry)) {
      into.add(
        'DOC-13',
        AGENTS,
        line,
        `листа входа ${entry} нет: создай лист или поправь путь`,
      );
    } else if (!core && exists(CORE) && !exists(entry)) {
      into.add(
        'DOC-13',
        AGENTS,
        line,
        `листа входа ${entry} нет в установленном dmg-core: подними пакет до версии с листом входа`,
      );
    }
  }

  /** Строка первой ссылки или вставки кода с путём листа входа; нет — undefined */
  private namedAt(entry: string): number | undefined {
    const agents = this.input.agents;
    if (!agents) return undefined;
    const named = [
      ...agents.links().map(({ target, line }) => ({ text: target, line })),
      ...agents.codeSpans(),
    ]
      .filter(({ text }) => posix.normalize(PackagePaths.path(text)) === entry)
      .map(({ line }) => line);
    return named.length === 0 ? undefined : Math.min(...named);
  }
}
