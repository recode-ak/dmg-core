import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { AppGraph } from '../graph/domain/app-graph';
import { GraphError } from '../graph/graph-error';
import type { WebDocument } from '../web/graph/web-graph.types';
import { WebPage } from '../web/web-page';
import { AppFile, AppFileError } from './app-file';
import { AppLoadError, AppLoader } from './app-loader';
import type { CliResult } from './dmg-core-cli';

/** Разобранные аргументы `web`; ни `file`, ни `from` — берётся `graph.app`. */
interface WebArgs {
  readonly file: string | undefined;
  readonly from: string | undefined;
  readonly out: string;
}

/** Ошибка ввода `web`: сообщение — пользователю, код 2. */
class WebArgsError extends Error {}

/** Документ `--from` не читается: сообщение — пользователю, код 1. */
class WebSourceError extends Error {}

/** Формат документа, который понимает страница. */
const FORMAT = 1;

/**
 * Команда `dmg-core web [<файл>] [--from <graph.json>] [--out <путь>]`: граф
 * приложения одной HTML-страницей — в `.dmg/graph.html` или в `--out`. Граф
 * собирается, как у `graph`, или берётся готовым из `--from`.
 * @see src/cli/main-web.test.ts
 */
export class WebCommand {
  private readonly loader: AppLoader;

  constructor(private readonly root: string) {
    this.loader = new AppLoader(root, 'web');
  }

  async run(
    argv: readonly string[],
  ): Promise<CliResult & { readonly usage?: true }> {
    try {
      const args = this.parse(argv);
      const graph =
        args.from === undefined
          ? await this.build(args.file)
          : await this.read(args.from);
      const html = await new WebPage(graph).html();
      const out = resolve(this.root, args.out);
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, html);
      const size = Math.round(Buffer.byteLength(html) / 1024);
      const counts = `узлов — ${graph.nodes.length}, рёбер — ${graph.edges.length}, ${size} КБ`;
      return {
        ok: true,
        messages: [`Записан: ${args.out} (${counts}) — открой в браузере`],
      };
    } catch (error) {
      if (error instanceof WebArgsError || error instanceof AppFileError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof AppLoadError || error instanceof WebSourceError) {
        return { ok: false, messages: [error.message] };
      }
      if (error instanceof GraphError || error instanceof ProjectConfigError) {
        return { ok: false, messages: [`web: ${error.message}`] };
      }
      throw error;
    }
  }

  private async build(file: string | undefined): Promise<WebDocument> {
    // С аргументом конфиг не читается — как у `graph`.
    const config =
      file === undefined ? await ProjectConfig.read(this.root) : undefined;
    const app = await this.loader.load(new AppFile('web').pick(file, config));
    const document = new AppGraph(app).document(await this.loader.version());
    return JSON.parse(document.serialize());
  }

  private async read(from: string): Promise<WebDocument> {
    const path = resolve(this.root, from);
    const text = await readFile(path, 'utf8').catch(() => undefined);
    if (text === undefined) {
      throw new WebSourceError(`web: нет файла ${from}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new WebSourceError(`web: ${from} — не JSON`);
    }
    if (!isGraph(json)) {
      throw new WebSourceError(
        `web: ${from} — не документ графа формата ${FORMAT}; собери его dmg-core graph`,
      );
    }
    return json;
  }

  private parse(argv: readonly string[]): WebArgs {
    let file: string | undefined;
    let from: string | undefined;
    let out: string = ProjectConfig.webFile;
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] ?? '';
      if (arg === '--out' || arg === '--from') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('-')) {
          throw new WebArgsError(`web: у флага ${arg} нет значения`);
        }
        if (arg === '--out') out = value;
        else from = value;
      } else if (arg.startsWith('-')) {
        throw new WebArgsError(`web: неизвестный флаг ${arg}`);
      } else if (file !== undefined) {
        throw new WebArgsError(`web: лишний аргумент ${arg}`);
      } else {
        file = arg;
      }
    }
    if (file !== undefined && from !== undefined) {
      throw new WebArgsError(
        'web: файл приложения и --from вместе — оставь одно',
      );
    }
    return { file, from, out };
  }
}

function isGraph(json: unknown): json is WebDocument {
  return (
    typeof json === 'object' &&
    json !== null &&
    'format' in json &&
    json.format === FORMAT &&
    'nodes' in json &&
    Array.isArray(json.nodes) &&
    'edges' in json &&
    Array.isArray(json.edges) &&
    'providers' in json &&
    Array.isArray(json.providers)
  );
}
