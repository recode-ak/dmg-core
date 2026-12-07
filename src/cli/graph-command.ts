import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { ProjectConfig } from '../gen/project-config';
import { AppGraph } from '../graph/domain/app-graph';
import { GraphError } from '../graph/graph-error';
import { AppLoadError, AppLoader } from './app-loader';
import type { CliResult } from './dmg-core-cli';

/** Разобранные аргументы `graph`. */
type GraphArgs = { readonly file: string; readonly out: string };

/** Ошибка ввода `graph`: сообщение — пользователю, код 2. */
class GraphArgsError extends Error {}

/**
 * Команда `dmg-core graph <файл> [--out <путь>]` (D-96): документ графа
 * приложения формата 1 — в `.dmg/graph.json` корня проекта или в `--out`. Файл —
 * `export default` вида `GraphApp`; версия приложения — из `package.json`
 * корня. Ошибка ввода — `usage: true` (код 2 и `USAGE` у вызывающего).
 * @see src/cli/main-graph.test.ts
 */
export class GraphCommand {
  private readonly loader: AppLoader;

  constructor(private readonly root: string) {
    this.loader = new AppLoader(root, 'graph');
  }

  async run(
    argv: readonly string[],
  ): Promise<CliResult & { readonly usage?: true }> {
    try {
      const args = this.parse(argv);
      const app = await this.loader.load(args.file);
      const document = new AppGraph(app).document(await this.loader.version());
      const out = resolve(this.root, args.out);
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, document.serialize());
      const { nodes, edges, externals } = document.toJSON();
      const counts = `узлов — ${nodes.length}, рёбер — ${edges.length}, внешних ссылок — ${externals.length}`;
      return { ok: true, messages: [`Записан: ${args.out} (${counts})`] };
    } catch (error) {
      if (error instanceof GraphArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof AppLoadError) {
        return { ok: false, messages: [error.message] };
      }
      if (error instanceof GraphError) {
        return { ok: false, messages: [`graph: ${error.message}`] };
      }
      throw error;
    }
  }

  private parse(argv: readonly string[]): GraphArgs {
    let file: string | undefined;
    let out: string = ProjectConfig.graphFile;
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] ?? '';
      if (arg === '--out') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('-')) {
          throw new GraphArgsError('graph: у флага --out нет значения');
        }
        out = value;
      } else if (arg.startsWith('-')) {
        throw new GraphArgsError(`graph: неизвестный флаг ${arg}`);
      } else if (file !== undefined) {
        throw new GraphArgsError(`graph: лишний аргумент ${arg}`);
      } else {
        file = arg;
      }
    }
    if (file === undefined) {
      throw new GraphArgsError('graph: не указан файл приложения');
    }
    return { file, out };
  }
}
