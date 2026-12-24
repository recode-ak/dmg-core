import { GenLayout } from '../gen/layout';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { DocsGenError } from '../graph/docs/docs-gen-error';
import { NodeCodeResolver } from '../graph/docs/node-code-resolver';
import { AppGraph } from '../graph/domain/app-graph';
import type { GraphNode } from '../graph/graph.types';
import { GraphError } from '../graph/graph-error';
import { GraphIdResolver } from '../graph/query/graph-id-resolver';
import { GraphQuery } from '../graph/query/graph-query';
import { QueryText } from '../graph/query/query-text';
import { AppFile, AppFileError } from './app-file';
import { AppLoadError, AppLoader } from './app-loader';
import { CodeScan } from './docs/code-scan';
import type { DocsResult } from './docs-command.types';
import type { QueryArgs, QueryName } from './query-command.types';

/** Ошибка ввода запроса: сообщение — пользователю, код 2. */
class QueryArgsError extends Error {}

/**
 * Команды `dmg-core show | who-calls | impact <id> [<файл>] [--json]` (D-123):
 * граф собирается на лету из файла приложения (аргумент или `graph.app`),
 * пути к коду — по раскладке `gen`. Найдено — `out`, код 0; `id` не найден
 * или неоднозначен — код 1; ошибка ввода — `usage: true` (код 2).
 * @see src/cli/query-command.test.ts
 */
export class QueryCommand {
  static readonly NAMES: readonly QueryName[] = ['show', 'who-calls', 'impact'];
  /** Предел строк на группу `show` в тексте; `--json`, `impact`, `who-calls` — без предела. */
  static readonly SHOW_LIMIT = 20;

  constructor(
    private readonly root: string,
    private readonly name: QueryName,
  ) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      return await this.answer(this.parse(argv));
    } catch (error) {
      if (error instanceof QueryArgsError || error instanceof AppFileError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof AppLoadError) {
        return { ok: false, messages: [error.message] };
      }
      if (
        error instanceof ProjectConfigError ||
        error instanceof GraphError ||
        error instanceof DocsGenError
      ) {
        return { ok: false, messages: [`${this.name}: ${error.message}`] };
      }
      throw error;
    }
  }

  // `graph.json` не читается: ответ — по файлу приложения, а не по снимку.
  private async answer(args: QueryArgs): Promise<DocsResult> {
    const config = await ProjectConfig.read(this.root);
    const file = new AppFile(this.name).pick(args.file, config);
    const app = new AppGraph(
      await new AppLoader(this.root, this.name).load(file),
    );
    const graph = app.build();
    const layout =
      config === undefined
        ? new GenLayout({ ...ProjectConfig.genDefaults }, '.')
        : GenLayout.from(config, '.');
    const codePaths = await new CodeScan(this.root).read(layout);
    const text = new QueryText();
    const found = new GraphIdResolver(graph).resolve(args.id);
    if (found.status === 'invalid') {
      throw new QueryArgsError(`${this.name}: ${found.reason}`);
    }
    if (found.status !== 'found') {
      return { ok: false, messages: text.refusal(this.name, args.id, found) };
    }
    const query = new GraphQuery(
      graph,
      NodeCodeResolver.of(app.providers(), codePaths),
    );
    return {
      ok: true,
      messages: [],
      out: this.print(query, found.node, text, args.json),
    };
  }

  private print(
    query: GraphQuery,
    node: GraphNode,
    text: QueryText,
    json: boolean,
  ): string[] {
    if (this.name === 'who-calls') {
      const result = query.whoCalls(node);
      return json ? [JSON.stringify(result)] : text.whoCalls(result);
    }
    if (this.name === 'impact') {
      const result = query.impact(node);
      return json ? [JSON.stringify(result)] : text.impact(result);
    }
    return json
      ? [JSON.stringify(query.show(node))]
      : text.show(query.show(node, { limit: QueryCommand.SHOW_LIMIT }));
  }

  private parse(argv: readonly string[]): QueryArgs {
    const positional: string[] = [];
    let json = false;
    for (const arg of argv) {
      if (arg === '--json') {
        if (json) throw new QueryArgsError(`${this.name}: повтор --json`);
        json = true;
      } else if (arg.startsWith('-')) {
        throw new QueryArgsError(`${this.name}: неизвестный флаг ${arg}`);
      } else if (positional.length === 2) {
        throw new QueryArgsError(`${this.name}: лишний аргумент ${arg}`);
      } else {
        positional.push(arg);
      }
    }
    const [id, file] = positional;
    if (id === undefined) {
      throw new QueryArgsError(`${this.name}: не указан id узла`);
    }
    return file === undefined ? { id, json } : { id, file, json };
  }
}
