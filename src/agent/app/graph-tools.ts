import { AppGraph } from '#core/graph/domain/app-graph';
import type { GraphApp } from '#core/graph/domain/graph-app.types';
import type { GraphNode } from '#core/graph/graph.types';
import { GraphIdResolver } from '#core/graph/query/graph-id-resolver';
import { GraphQuery } from '#core/graph/query/graph-query';
import { GraphSearch } from '#core/graph/query/graph-search';
import { QueryText } from '#core/graph/query/query-text';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { AgentTool } from './agent-model';
import { MAP_BOUNDARY } from './map-boundary';
import type { ToolCall, ToolResult, ToolSet } from './tool-set';

export type GraphToolsDeps<U extends Identified = Identified> = {
  /**
   * Тот же вход, что у `docs gen`: без поставщиков экранов и агента в ответах
   * нет.
   */
  readonly graph: GraphApp;
  /**
   * Кому открыт набор: он видит устройство всего приложения, и закрытого ему, —
   * операции, права, экраны, поля, тексты отказов и всё, что попало в описания
   * Def, включая секрет.
   */
  readonly open: (caller: Caller<U>) => boolean | Promise<boolean>;
};

/** Длиннее не разбираем: поиск узла по такому вводу держит процесс. */
const INPUT_LIMIT = 200;

const ID = {
  type: 'string' as const,
  description:
    'id узла из graph_find, целиком или последние части: todo/listTasks',
};

const byId = (name: string, description: string): AgentTool => ({
  name,
  description,
  input: { type: 'object', properties: { id: ID }, required: ['id'] },
});

const TOOLS: readonly AgentTool[] = [
  {
    name: 'graph_find',
    description:
      'Найти операцию, экран, правило, событие или процесс приложения по словам из названия или описания. Возьми одно-три слова.',
    input: {
      type: 'object',
      properties: {
        words: { type: 'string', description: 'Слова через пробел' },
      },
      required: ['words'],
    },
  },
  byId('graph_show', 'Показать узел карты приложения: что это и с чем связан.'),
  byId(
    'graph_who_calls',
    'Кто обращается к узлу карты: операции, экраны, агент.',
  ),
  byId(
    'graph_impact',
    'Что затронет изменение узла карты: кто от него зависит и что он запускает.',
  ),
];

/** Запросы по готовому графу; `show` без предела — в тексте не будет `--json`. */
const VIEWS: Readonly<
  Record<
    string,
    (query: GraphQuery, text: QueryText, node: GraphNode) => string[]
  >
> = {
  graph_show: (query, text, node) => text.show(query.show(node)),
  graph_who_calls: (query, text, node) => text.whoCalls(query.whoCalls(node)),
  graph_impact: (query, text, node) => text.impact(query.impact(node)),
};

const refused = (text: string): ToolResult => ({ text, refused: true });

/**
 * Набор `graph`: поиск по карте приложения и запросы к её узлам. Граф строит
 * первый вызов и помнит до конца процесса; путей к коду в ответах нет.
 * @see src/agent/app/graph-tools.test.ts
 */
export class GraphTools<U extends Identified = Identified>
  implements ToolSet<U>
{
  readonly name = 'graph';
  private readonly text = new QueryText(MAP_BOUNDARY);
  private built?: {
    readonly resolver: GraphIdResolver;
    readonly search: GraphSearch;
    readonly query: GraphQuery;
  };

  constructor(private readonly deps: GraphToolsDeps<U>) {}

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
    const { words, id } = (input ?? {}) as { words?: unknown; id?: unknown };
    if (tool === 'graph_find') return this.find(words);
    const view = Object.hasOwn(VIEWS, tool) ? VIEWS[tool] : undefined;
    if (view === undefined) return refused('Такого инструмента нет.');
    if (typeof id !== 'string' || id === '' || id.length > INPUT_LIMIT) {
      return refused(`${tool}: нужен id — строка до ${INPUT_LIMIT} знаков.`);
    }
    const { resolver, query } = this.graph();
    const found = resolver.resolve(id);
    if (found.status === 'invalid') {
      return refused(`${tool}: ${found.reason}. Найди id через graph_find.`);
    }
    if (found.status !== 'found') {
      return refused(this.text.refusal(tool, id, found).join('\n'));
    }
    return { text: view(query, this.text, found.node).join('\n') };
  }

  private find(words: unknown): ToolResult {
    if (typeof words !== 'string' || !/[\p{L}\p{N}]/u.test(words)) {
      return refused('graph_find: назови хотя бы одно слово.');
    }
    if (words.length > INPUT_LIMIT) {
      return refused(
        `graph_find: нужны words — строка до ${INPUT_LIMIT} знаков.`,
      );
    }
    return {
      text: this.text.search(this.graph().search.find(words)).join('\n'),
    };
  }

  private graph() {
    if (this.built === undefined) {
      const graph = new AppGraph(this.deps.graph).build();
      this.built = {
        resolver: new GraphIdResolver(graph),
        search: new GraphSearch(graph),
        query: new GraphQuery(graph),
      };
    }
    return this.built;
  }
}
