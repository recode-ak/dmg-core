import { posix } from 'node:path';
import type { DocReport } from './doc-report';
import type { ProjectEntryInput } from './docs.types';

const AGENTS = 'AGENTS.md';
const CORE = 'node_modules/dmg-core/';
/** Лист входа от корня пакета ядра */
const ENTRY = 'docs/product/entry.md';
/** Вставка кода в строке: содержимое между парными бэктиками */
const CODE_SPAN_RE = /(`+)([^`\n]+?)\1/g;
/** Хвост после пути: якорь `#…` или запрос `?…` */
const TAIL_RE = /[#?].*$/;

/**
 * Вход проекта (DOC-13): файл инструкций `AGENTS.md` называет лист входа
 * основы — ссылкой или путём кодом вне блоков кода; лист существует. У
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
        `вход проекта не ведёт на лист входа: добавь строку маршрута на ${entry}`,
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
    const lines = agents
      .links()
      .filter((link) => posix.normalize(link.target) === entry)
      .map((link) => link.line);
    for (const { text, line, code } of agents.lines()) {
      if (code) continue;
      for (const span of text.matchAll(CODE_SPAN_RE)) {
        const path = (span[2] ?? '').trim().replace(TAIL_RE, '');
        if (posix.normalize(path) === entry) lines.push(line);
      }
    }
    return lines.length === 0 ? undefined : Math.min(...lines);
  }
}
