import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { DocsCatalogOptions } from './docs-catalog.types';
import type { DocsLayout } from './docs-layout';
import { DocsLinks } from './docs-links';
import { MarkdownText } from './markdown-text';
import type { NodeText } from './node-text';

/**
 * Каталог вида на модуль (D-121): узлы вида одной единицы (предок глубины 2)
 * — строками в файле `<единица>/<файл>`, по `id`; файл есть, только если у
 * единицы есть узлы вида. Каталоги домена — события и ошибки: их строки нужны
 * в одном месте, а не на страницах агрегатов; страница модуля даёт счётчик и
 * ссылку на файл, секция корня в `index.md` — оглавление файлов.
 * @see src/graph/docs/docs-catalog.test.ts
 */
export class DocsCatalog {
  // Подпись связи «Перехватывает ошибку» принадлежит `dmg-ui` (`ui-kinds.ts`):
  // ядро её не знает, а легенда без неё бесполезна. Переименуют там —
  // константу правят здесь вручную. Вторая фраза — граф не знает доступности
  // действий, и отказ без перехвата не обязательно дойдёт до человека.
  private static readonly ERROR_LEGEND =
    'Связь «Перехватывает ошибку» — у экрана или действия уведомления свой ответ на этот отказ; без неё человек видит текст ошибки. Граф не знает доступности действий: отказ без перехвата может до человека не дойти — действие скрыто или недоступно (код экрана).';

  static readonly DOMAIN: readonly DocsCatalog[] = [
    new DocsCatalog('event', 'events.md', 'События', { fieldNotes: true }),
    new DocsCatalog('error', 'errors.md', 'Ошибки', {
      fieldNotes: true,
      legend: [DocsCatalog.ERROR_LEGEND],
    }),
  ];

  constructor(
    readonly kind: string,
    readonly file: string,
    private readonly title: string,
    private readonly options: DocsCatalogOptions = {},
  ) {}

  /** Единица узла каталога: предок глубины 2, каталог его файла. */
  static unitOf(id: string): string {
    return GraphId.parse(id).prefix(2).toString();
  }

  pathOf(unit: string): string {
    return `${unit}/${this.file}`;
  }

  /** Единицы с узлами вида, по `id`. */
  units(graph: Graph, layout: DocsLayout): readonly string[] {
    const units = new Set(
      this.all(graph, layout).map((node) => DocsCatalog.unitOf(node.id)),
    );
    return [...units].sort(GraphId.compare);
  }

  /** Узлы вида единицы, по `id`. */
  nodes(graph: Graph, layout: DocsLayout, unit: string): readonly GraphNode[] {
    return this.all(graph, layout).filter(
      (node) => DocsCatalog.unitOf(node.id) === unit,
    );
  }

  /** Текст файла единицы без маркера: заголовок со ссылкой на модуль, легенда, таблица строк. */
  lines(
    graph: Graph,
    layout: DocsLayout,
    text: NodeText,
    unit: string,
  ): string[] {
    const links = new DocsLinks(graph, layout, text, this.pathOf(unit));
    return MarkdownText.blocks([
      [new MarkdownText().heading(`${this.title} — ${links.link(unit)}`)],
      this.options.legend ?? [],
      text.rows(this.nodes(graph, layout, unit), links, {
        fieldNotes: this.options.fieldNotes ?? false,
      }),
    ]);
  }

  /**
   * Раздел «Каталоги» секции корня `root`: строка на единицу корня — ссылка
   * на модуль и на каждый его файл со счётчиком строк. Файлов нет — `[]`.
   */
  static toc(
    graph: Graph,
    layout: DocsLayout,
    root: GraphNode,
    links: DocsLinks,
  ): string[] {
    const files = new Map<string, string[]>();
    for (const catalog of layout.catalogs()) {
      for (const unit of catalog.units(graph, layout)) {
        if (!unit.startsWith(`${root.id}/`)) continue;
        const count = catalog.nodes(graph, layout, unit).length;
        const file = `[${catalog.file}](${links.to(catalog.pathOf(unit))}) ${count}`;
        files.set(unit, [...(files.get(unit) ?? []), file]);
      }
    }
    if (files.size === 0) return [];
    const rows = [...files.keys()]
      .sort(GraphId.compare)
      .map((unit) =>
        MarkdownText.row([
          links.link(unit),
          (files.get(unit) ?? []).join(' · '),
        ]),
      );
    return [
      new MarkdownText(3).heading('Каталоги'),
      '',
      '| Модуль | Файлы |',
      '|---|---|',
      ...rows,
    ];
  }

  private all(graph: Graph, layout: DocsLayout): GraphNode[] {
    return graph.nodes().filter((node) => layout.catalogOf(node) === this);
  }
}
