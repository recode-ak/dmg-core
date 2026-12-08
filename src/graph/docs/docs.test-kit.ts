// Помощники тестов генератора состояния: рендер фикстуры и разбор Markdown.
import { dirname, join } from 'node:path/posix';
import { GenLayout } from '../../gen/layout';
import { ProjectConfig } from '../../gen/project-config';
import type { LayerPlace } from '../../gen/project-config.types';
import type { GraphApp } from '../domain/graph-app.types';
import type { CodePaths } from './code-paths';
import { type ShopOptions, shopApp } from './docs.fixture';
import { StateDocs } from './state-docs';

/** Маркер первой строки каждого сгенерированного файла (контракт вывода). */
export const MARKER = '<!-- dmg-core docs gen — не править -->';

/** Маркер дерева, собранного до сокращения формата: такие файлы по-прежнему свои. */
export const LEGACY_MARKER =
  '<!-- Сгенерировано командой dmg-core docs gen из графа приложения — не править. -->';

export type Files = ReadonlyMap<string, string>;

/** Файлы `StateDocs`: путь → текст; `codePaths` — индекс файлов кода, нет — без «Кода». */
export function render(app: GraphApp, codePaths?: CodePaths): Files {
  return new Map(
    new StateDocs(app, codePaths).files().map((f) => [f.path, f.text]),
  );
}

let cached: Files | undefined;

/** Рендер фикстуры по умолчанию; результат детерминирован, кэш безопасен. */
export function shopFiles(): Files {
  cached ??= render(shopApp());
  return cached;
}

export function shopFilesWith(
  options: ShopOptions,
  codePaths?: CodePaths,
): Files {
  return render(shopApp(options), codePaths);
}

/** Раскладка по умолчанию, как у `docs gen` без конфига (`dmg-core-cli.ts`); `layers` — слои поставщиков. */
export function defaultLayout(
  layers: Readonly<Record<string, LayerPlace>> = {},
): GenLayout {
  return new GenLayout({ ...ProjectConfig.genDefaults }, '.', layers);
}

/** Файлы учебного модуля `todo` под раскладкой по умолчанию (образец — `src/testing/example`). */
export const TODO_CODE = {
  moduleDomain: 'src/platform/domain/todo/todo.module.ts',
  moduleBackend: 'src/backend/todo/todo.module.ts',
  arDomain: 'src/platform/domain/todo/task/task.ar.ts',
  ucDomain: 'src/platform/domain/todo/task/uc/create-task.uc.ts',
  ucBackend: 'src/backend/todo/task/uc/create-task.uc.ts',
  erDomain: 'src/platform/domain/todo/task/er/release-removed-user-tasks.er.ts',
  erBackend: 'src/backend/todo/task/er/release-removed-user-tasks.er.ts',
  jobDomain: 'src/platform/domain/todo/task/job/archive-done-tasks.job.ts',
  jobBackend: 'src/backend/todo/task/job/archive-done-tasks.job.ts',
} as const;

/** Строка «Код:» страницы: пути в обратных кавычках через `, `. */
export function codeLine(...paths: readonly string[]): string {
  return `Код: ${paths.map((path) => `\`${path}\``).join(', ')}`;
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

/** Страница узла вида `order` с произвольными свойствами (`shop/food/<name>.md`). */
export function orderPage(
  props: Readonly<Record<string, unknown>>,
  name = 'probe',
): string {
  const files = shopFilesWith({
    extraNodes: [
      {
        kind: 'order',
        id: `shop/food/${name}`,
        label: 'Проба',
        description: 'Заказ для проверки свойств.',
        props,
      },
    ],
  });
  return page(files, `shop/food/${name}.md`);
}

/** Текст от строки-заголовка до следующего заголовка, без пустых краёв; нет заголовка — ошибка. */
export function blockOf(text: string, heading: string): string {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) throw new Error(`Нет заголовка «${heading}»`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6} /.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** Строки-заголовки второго уровня страницы по порядку. */
export function sections(text: string): string[] {
  return text.split('\n').filter((line) => /^## /.test(line));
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

/** Ссылка дерева: файл-источник, путь цели (как написан) и фрагмент. */
export type TreeLink = {
  readonly from: string;
  readonly href: string;
  readonly target: string;
  readonly fragment?: string;
};

/** Целостность ссылок и якорей дерева: разбор `](путь#фрагмент)` и `<a id>` регулярками. */
export class TreeLinks {
  private static readonly LINK = /\]\(([^)\s]+)\)/g;
  private static readonly ANCHOR = /<a id="([^"]*)"><\/a>/g;

  constructor(private readonly files: Files) {}

  /**
   * Якорь строки на странице-хозяине `host`: `id` без префикса «хозяин/»;
   * хозяин — корень (один сегмент), строки `index.md` — полный `id`.
   */
  static rowAnchor(host: string, id: string): string {
    return anchor(host.includes('/') ? id.slice(host.length + 1) : id);
  }

  /** Внутренние ссылки всех файлов; внешние (`http…`) не считаются. */
  links(): TreeLink[] {
    return [...this.files].flatMap(([from, text]) =>
      [...text.matchAll(TreeLinks.LINK)]
        .map((match) => match[1] ?? '')
        .filter((href) => !/^https?:/.test(href))
        .map((href) => {
          const [path = '', fragment] = href.split('#');
          return {
            from,
            href,
            target: join(dirname(from), path),
            ...(fragment === undefined ? {} : { fragment }),
          };
        }),
    );
  }

  /** Якоря файла по порядку появления; нет файла — ошибка. */
  anchorsOf(path: string): string[] {
    return [...page(this.files, path).matchAll(TreeLinks.ANCHOR)].map(
      (match) => match[1] ?? '',
    );
  }

  /** Ссылки, чья цель — файл `path`. */
  linksTo(path: string): TreeLink[] {
    return this.links().filter((link) => link.target === path);
  }

  /** Ссылки без файла цели или без якоря фрагмента в нём. */
  broken(): string[] {
    return this.links()
      .filter((link) => {
        if (!this.files.has(link.target)) return true;
        return (
          link.fragment !== undefined &&
          !this.anchorsOf(link.target).includes(link.fragment)
        );
      })
      .map((link) => `${link.from} → ${link.href}`);
  }

  /** Якоря, повторяющиеся внутри одного файла. */
  duplicates(): string[] {
    return [...this.files.keys()].flatMap((path) => {
      const seen = new Set<string>();
      return this.anchorsOf(path)
        .filter((id) => seen.size === seen.add(id).size)
        .map((id) => `${path}#${id}`);
    });
  }
}
