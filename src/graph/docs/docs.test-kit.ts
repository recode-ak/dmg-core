// Помощники тестов генератора состояния: рендер фикстуры и разбор Markdown.
import type { GraphApp } from '../domain/graph-app.types';
import type { GraphNode } from '../graph.types';
import { type ShopOptions, shopApp } from './docs.fixture';
import { StateDocs } from './state-docs';

/** Маркер первой строки каждого сгенерированного файла (контракт брифа, п. 16). */
export const MARKER =
  '<!-- Сгенерировано командой dmg-core docs gen из графа приложения — не править. -->';

export type Files = ReadonlyMap<string, string>;

/** Файлы `StateDocs`: путь → текст. */
export function render(
  app: GraphApp,
  sourceOf?: (node: GraphNode) => string | undefined,
): Files {
  return new Map(
    new StateDocs(app, sourceOf).files().map((f) => [f.path, f.text]),
  );
}

let cached: Files | undefined;

/** Рендер фикстуры по умолчанию; результат детерминирован, кэш безопасен. */
export function shopFiles(): Files {
  cached ??= render(shopApp());
  return cached;
}

export function shopFilesWith(options: ShopOptions): Files {
  return render(shopApp(options));
}

/** Текст файла; нет файла — ошибка с путём. */
export function page(files: Files, path: string): string {
  const text = files.get(path);
  if (text === undefined) throw new Error(`Нет файла ${path}`);
  return text;
}

export function anchor(id: string): string {
  return `<a id="${id}"></a>`;
}

/** Ссылка Markdown на `target` (путь с фрагментом); префикс `./` допустим. */
export function linkTo(target: string): RegExp {
  const escaped = target.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`\\((?:\\./)?${escaped}\\)`);
}

/** Первая строка с подстрокой; нет строки — ошибка. */
export function lineWith(text: string, needle: string): string {
  const found = text.split('\n').find((line) => line.includes(needle));
  if (found === undefined) throw new Error(`Нет строки с «${needle}»`);
  return found;
}

/** Строка таблицы с подстрокой. */
export function rowWith(text: string, needle: string): string {
  const found = text
    .split('\n')
    .find((line) => line.startsWith('|') && line.includes(needle));
  if (found === undefined) throw new Error(`Нет строки таблицы с «${needle}»`);
  return found;
}

/** Ячейки строки таблицы без крайних `|`; экранированный `\|` — не разделитель. */
export function cellsOf(row: string): string[] {
  return row
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.trim());
}

/** Позиция первого вхождения; нет — ошибка (иначе сравнение порядка врёт). */
export function at(text: string, needle: string | RegExp): number {
  const index =
    typeof needle === 'string' ? text.indexOf(needle) : text.search(needle);
  if (index < 0) throw new Error(`Нет вхождения ${String(needle)}`);
  return index;
}
