import type { NodeCode } from '../docs/node-code-resolver.types';
import { ExternalModule } from '../external-module';
import type { IdResolution } from './graph-id-resolver.types';
import type {
  EdgeEnd,
  EdgeGroup,
  ImpactResult,
  ImpactRow,
  QueryEdge,
  QueryNode,
  QueryRef,
  SearchResult,
  ShowResult,
  WhoCallsResult,
} from './graph-query.types';

/** Отказ разрешения `id`, который печатается текстом (код 1). */
type Refusal = Extract<IdResolution, { status: 'unknown' | 'ambiguous' }>;

/**
 * Текст запросов к графу (D-123): строки без markdown, порядок — как в
 * результате, без пересортировки. Строка узла — `id`, вид, подпись и хвосты
 * через « · »; путь к коду — в хвосте, причины промаха — только в шапке цели.
 * Последняя строка — граница карты.
 * @see src/graph/query/query-text.test.ts
 */
export class QueryText {
  /** Граница карты (D-123): чего в ответе нет и где это искать. */
  static readonly BOUNDARY =
    'Карта графа: что есть и кто с кем связан. Логики внутри узлов (ветвления, порядок проверок), значений (сроки, лимиты), текстов интерфейса, вызовов вне графа (скрипты) и тестов здесь нет — они в коде, путь — после «Код:» в строке узла.';

  private static readonly DESCRIPTION_LIMIT = 160;

  /** `boundary` — последняя строка ответа. */
  constructor(private readonly boundary: string = QueryText.BOUNDARY) {}

  search({ total, nodes }: SearchResult): string[] {
    if (total === 0) return ['Ничего не нашлось. Возьми другое слово.'];
    const found =
      nodes.length < total
        ? `Найдено — ${total}, показано ${nodes.length}: добавь слово.`
        : `Найдено — ${total}`;
    return this.bounded([
      found,
      ...nodes.map(({ description, ...node }) => {
        const short = this.short(description);
        return `  ${this.ref(node)}${short === '' ? '' : ` · ${short}`}`;
      }),
    ]);
  }

  show(result: ShowResult): string[] {
    const { node, outgoing, incoming } = result;
    const lines = [
      `Узел ${this.ref(node)}`,
      ...this.header(node.code),
      ...(node.description === '' ? [] : [`Описание: ${node.description}`]),
    ];
    lines.push(
      ...this.side('Исходящие связи', outgoing),
      ...this.side('Входящие связи', incoming),
    );
    if (outgoing.length === 0 && incoming.length === 0) {
      lines.push('', 'Связей нет.');
    }
    return this.bounded(lines);
  }

  whoCalls(result: WhoCallsResult): string[] {
    const { target, total, groups } = result;
    const lines = [
      `Кто обращается к ${this.ref(target)}`,
      ...this.header(target.code),
    ];
    if (total === 0) {
      lines.push('Вызывающих нет (по связям графа).');
      return this.bounded(lines);
    }
    lines.push(`Вызывающих — ${total}`, '');
    for (const { edge, callers } of groups) {
      lines.push(
        `${this.edge(edge)} — ${callers.length}`,
        ...callers.map(({ calls, ...caller }) => {
          const called = calls ? [`зовёт ${calls.join(', ')}`] : [];
          return `  ${this.line(caller, ...called)}`;
        }),
      );
    }
    return this.bounded(lines);
  }

  impact(result: ImpactResult): string[] {
    const { target, dependents, launches, totals } = result;
    const lines = [
      `Затронуто изменением ${this.ref(target)}`,
      ...this.header(target.code),
      '',
      ...this.rows('Зависят от узла', target.id, dependents),
      '',
      ...this.rows('Узел запускает', target.id, launches),
    ];
    if (totals.length > 0) {
      lines.push('', 'Итого по видам узлов');
      for (const { kindLabel, dependents, launches } of totals) {
        const parts = [
          ...(dependents > 0 ? [`зависят ${dependents}`] : []),
          ...(launches > 0 ? [`запускает ${launches}`] : []),
        ];
        lines.push(`  ${kindLabel} — ${parts.join(', ')}`);
      }
    }
    return this.bounded(lines);
  }

  /** Отказ `unknown` — ближайшие; `ambiguous` — кандидаты и сколько не показано. */
  refusal(command: string, input: string, refusal: Refusal): string[] {
    if (refusal.status === 'unknown') {
      const { nearest } = refusal;
      if (nearest.length === 0) return [`${command}: нет узла «${input}»`];
      return [
        `${command}: нет узла «${input}»; ближайшие:`,
        ...nearest.map((ref) => `  ${this.ref(ref)}`),
      ];
    }
    const { candidates, more } = refusal;
    return [
      `${command}: «${input}» неоднозначен — ${candidates.length + more} узлов; укажи больше сегментов id или полный id:`,
      ...candidates.map((ref) => `  ${this.ref(ref)}`),
      ...(more > 0 ? [`  … ещё ${more}`] : []),
    ];
  }

  /** Одна строка не длиннее `DESCRIPTION_LIMIT`; суррогатную пару не рвёт. */
  private short(description: string): string {
    const line = description.replace(/\r?\n/g, ' ');
    if (line.length <= QueryText.DESCRIPTION_LIMIT) return line;
    const head = line.slice(0, QueryText.DESCRIPTION_LIMIT);
    return `${head.replace(/[\uD800-\uDBFF]$/, '')}…`;
  }

  private bounded(lines: string[]): string[] {
    return [...lines, '', this.boundary];
  }

  private ref({ id, kindLabel, label, external }: QueryRef): string {
    const tail = external ? ` · ${ExternalModule.LABEL}` : '';
    return `${id} — ${kindLabel} «${label}»${tail}`;
  }

  private edge({ kind, label }: QueryEdge): string {
    return `${label} (${kind})`;
  }

  /** Строка узла: `extra` — хвосты связи до хвоста пути к коду. */
  private line(node: QueryNode, ...extra: string[]): string {
    const code = this.codeTail(node.code);
    return [this.ref(node), ...extra, ...(code ? [code] : [])].join(' · ');
  }

  /** Сторона связей `show`; пустая не печатается. */
  private side(title: string, groups: readonly EdgeGroup[]): string[] {
    if (groups.length === 0) return [];
    return ['', title, ...groups.flatMap((group) => this.group(group))];
  }

  private group({ edge, total, ends, hidden }: EdgeGroup): string[] {
    const shown = hidden > 0 ? `, показано ${ends.length}` : '';
    return [
      `${this.edge(edge)} — ${total}${shown}`,
      ...ends.map((end) => `  ${this.end(end)}`),
      ...(hidden > 0
        ? [`  … ещё ${hidden} (полный список — флаг --json)`]
        : []),
    ];
  }

  private end({ id, node, owner }: EdgeEnd): string {
    const from = owner === undefined ? [] : [`из ${owner.id}`];
    if (node === undefined) {
      return [`${id} — внешняя ссылка`, ...from].join(' · ');
    }
    return this.line(node, ...from);
  }

  /**
   * Группа `impact` по глубинам; «через» — где предшественник не сама цель (с
   * глубины 2 и у потомка внешнего модуля), подъём — «хозяин узла».
   */
  private rows(
    title: string,
    target: string,
    rows: readonly ImpactRow[],
  ): string[] {
    if (rows.length === 0) return [`${title} — нет`];
    const lines = [`${title} — ${rows.length}`];
    let depth = 0;
    for (const { node, depth: at, through, edge } of rows) {
      if (at !== depth) {
        depth = at;
        lines.push(`Глубина ${at}`);
      }
      const link =
        edge === undefined
          ? [`хозяин узла ${through}`]
          : [edge.kind, ...(through === target ? [] : [`через ${through}`])];
      lines.push(`  ${this.line(node, ...link)}`);
    }
    return lines;
  }

  /** «Не ищется» и искомый без путей и причин (`optional`) — без хвоста. */
  private codeTail(code: NodeCode | undefined): string | undefined {
    const paths = this.paths(code);
    return paths === undefined ? undefined : `Код: ${paths}`;
  }

  /** Шапка цели: как хвост строки и причины промаха. */
  private header(code: NodeCode | undefined): string[] {
    const paths = this.paths(code);
    if (code === undefined || paths === undefined) return [];
    const why = code.reasons.length > 0 ? ` — ${code.reasons.join('; ')}` : '';
    return [`Код: ${paths}${why}`];
  }

  /** Пути после «Код:»: найдены, «не найден» или часть с пометкой. */
  private paths(code: NodeCode | undefined): string | undefined {
    if (code === undefined || !code.searched) return undefined;
    const { paths, reasons } = code;
    if (reasons.length === 0) {
      return paths.length === 0 ? undefined : paths.join(', ');
    }
    if (paths.length === 0) return 'не найден';
    return `${paths.join(', ')}; найдены не все`;
  }
}
