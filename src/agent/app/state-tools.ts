import { posix } from 'node:path';
import type { CodePaths } from '#core/graph/docs/code-paths';
import { StateDocs } from '#core/graph/docs/state-docs';
import type { GraphApp } from '#core/graph/domain/graph-app.types';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { AgentTool } from './agent-model';
import { MAP_BOUNDARY } from './map-boundary';
import { once } from './once';
import type { ToolCall, ToolResult, ToolSet } from './tool-set';

export type StateToolsDeps<U extends Identified = Identified> = {
  /**
   * Тот же вход, что у `docs gen`: без поставщиков экранов и агента на
   * страницах их нет.
   */
  readonly graph: GraphApp;
  /**
   * Кому открыт набор: он видит устройство всего приложения, и закрытого ему, —
   * операции, права, экраны, поля, тексты отказов и всё, что попало в описания
   * Def, включая секрет.
   */
  readonly open: (caller: Caller<U>) => boolean | Promise<boolean>;
  /** Без них «Код:» на страницах нет. */
  readonly codePaths?: CodePaths;
};

/** Длиннее не ищем. */
const INPUT_LIMIT = 200;
/** Похожих путей в отказе. */
const SIMILAR = 10;
/**
 * Ссылка на `.md` без схемы: подпись (скобки в ней — экранированные или парой),
 * путь и фрагмент.
 */
const LINK =
  /\[((?:\\.|[^[\]\\]|\[[^[\]]*\])*)\]\(([^()\s#:]+\.md)(#[^()\s]*)?\)/g;

const TOOLS: readonly AgentTool[] = [
  {
    name: 'state_index',
    description:
      'Оглавление описания приложения: модули и процессы со ссылками на страницы.',
    input: { type: 'object', properties: {} },
  },
  {
    name: 'state_page',
    description:
      'Страница описания приложения: назначение, связи, кому доступно, поля, отказы.',
    input: {
      type: 'object',
      properties: {
        page: {
          type: 'string',
          description: 'Путь из ссылки или полный id узла',
        },
      },
      required: ['page'],
    },
  },
];

const refused = (text: string): ToolResult => ({ text, refused: true });

/**
 * Набор `state`: страницы состояния приложения из памяти, как их пишет
 * `docs gen`, со ссылками от корня. Строит их первый вызов и помнит до конца
 * процесса.
 * @see src/agent/app/state-tools.test.ts
 */
export class StateTools<U extends Identified = Identified>
  implements ToolSet<U>
{
  readonly name = 'state';
  private readonly state = once(() => {
    const docs = new StateDocs(this.deps.graph, this.deps.codePaths);
    const files = docs.files();
    const paths = new Set(files.map(({ path }) => path));
    return {
      docs,
      pages: new Map(
        files.map(({ path, text }) => [path, this.shown(path, text, paths)]),
      ),
    };
  });

  constructor(private readonly deps: StateToolsDeps<U>) {}

  open(caller: Caller<U>): boolean | Promise<boolean> {
    // Без `open` (мимо типов) набор закрыт.
    return typeof this.deps.open === 'function'
      ? this.deps.open(caller)
      : false;
  }

  tools(): readonly AgentTool[] {
    return TOOLS;
  }

  async call({ tool, input }: ToolCall<U>): Promise<ToolResult> {
    if (tool === 'state_index') return this.page('index.md');
    if (tool !== 'state_page') return refused('Такого инструмента нет.');
    const { page } = (input ?? {}) as { page?: unknown };
    if (typeof page !== 'string' || page === '' || page.length > INPUT_LIMIT) {
      return refused(
        `state_page: нужен page — строка до ${INPUT_LIMIT} знаков.`,
      );
    }
    return this.page(page);
  }

  /** `input` — путь, ссылка с фрагментом или полный `id` узла. */
  private page(input: string): ToolResult {
    const { docs, pages } = this.state();
    const [wanted = ''] = input.split('#', 1);
    const found = pages.get(wanted) ?? pages.get(docs.pathOf(wanted) ?? '');
    if (found !== undefined) return { text: found };
    const lower = wanted.toLowerCase();
    const similar =
      lower === ''
        ? []
        : [...pages.keys()]
            .filter((path) => path.toLowerCase().includes(lower))
            .slice(0, SIMILAR);
    const missing = `state_page: нет страницы «${input}».`;
    return refused(
      similar.length === 0
        ? `${missing} Начни с state_index.`
        : [`${missing} Похожие:`, ...similar.map((p) => `  ${p}`)].join('\n'),
    );
  }

  /**
   * Без маркера, ссылки на страницы — от корня; ссылка из описания, за которой
   * страницы нет, остаётся подписью. Без путей к коду — своя граница.
   */
  private shown(
    path: string,
    text: string,
    paths: ReadonlySet<string>,
  ): string {
    const body = text.replace(`${StateDocs.MARKER}\n\n`, '');
    const bounded =
      this.deps.codePaths === undefined
        ? body.replace(StateDocs.BOUNDARY, MAP_BOUNDARY)
        : body;
    const dir = posix.dirname(path);
    return bounded.replace(
      LINK,
      (_, label: string, link: string, fragment = '') => {
        const target = posix.join(dir, link);
        return paths.has(target) ? `[${label}](${target}${fragment})` : label;
      },
    );
  }
}
