import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { InputFile } from '../system/input-file';
import {
  parseServerManifest,
  type ServerManifest,
} from '../system/server-manifest';
import { buildSystemMap } from '../system/system-map';
import type { WebDocument } from '../web/graph/web-graph.types';
import { SystemPage } from '../web/system-page';
import { WebPage } from '../web/web-page';
import type { CliResult } from './dmg-core-cli';
import { GraphFile } from './graph-file';
import { SiteDir } from './site-dir';

/** Ошибка ввода `map`: сообщение — пользователю, код 2. */
class MapArgsError extends Error {}

/** Отказ сборки: каждая строка — своя причина, код 1. */
class MapError extends Error {
  constructor(readonly reasons: readonly string[]) {
    super(reasons.join('\n'));
  }
}

const VALUED = ['--graphs', '--out'] as const;
type Valued = (typeof VALUED)[number];

interface MapArgs {
  readonly file: string;
  /** Нет — только проверить манифест */
  readonly build?: { readonly graphs: string; readonly out: string };
}

/**
 * Команда `dmg-core map` (D-192, D-193): `--check` проверяет манифест сервера,
 * `--graphs` и `--out` пишут карту и страницы приложений. Проект не
 * загружается — читаются только названные файлы.
 * @see src/cli/main-map.test.ts
 */
export class MapCommand {
  constructor(private readonly root: string) {}

  async run(
    argv: readonly string[],
  ): Promise<CliResult & { readonly usage?: true }> {
    try {
      const { file, build } = this.parse(argv);
      const manifest = await this.manifest(file);
      if (!build) {
        const count = Object.keys(manifest.instances).length;
        return done(`${file}: манифест в порядке, экземпляров — ${count}`);
      }
      const apps = await this.build(manifest, build.graphs, build.out);
      return done(`${build.out}: карта и страниц приложений — ${apps}`);
    } catch (error) {
      if (error instanceof MapArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof MapError) {
        return { ok: false, messages: [...error.reasons] };
      }
      throw error;
    }
  }

  private async manifest(file: string): Promise<ServerManifest> {
    const read = await new InputFile(this.root).read(file);
    if (read === undefined) throw new MapError([`map: нет файла ${file}`]);
    const manifest = read.ok ? parseServerManifest(read.value) : read;
    if (!manifest.ok) throw new MapError(manifest.errors);
    return manifest.value;
  }

  /** Пишет каталог `out` и отвечает, сколько в нём страниц приложений */
  private async build(
    manifest: ServerManifest,
    dir: string,
    out: string,
  ): Promise<number> {
    const graphs = await this.graphs(manifest, dir);
    const site = new SiteDir(this.root, out);
    const refusal = await site.refusal();
    if (refusal) throw new MapError([`map: ${refusal}`]);
    const map = buildSystemMap(manifest, graphs);
    const pages = new Map([['index.html', await new SystemPage(map).html()]]);
    for (const app of map.apps) {
      const graph = graphs[app.instance];
      if (!app.page || !graph) continue;
      pages.set(`${app.key}/index.html`, await new WebPage(graph).html());
    }
    await site.write(pages);
    return pages.size - 1;
  }

  /** Графы экземпляров из `<каталог>/<экземпляр>.json` */
  private async graphs(
    manifest: ServerManifest,
    dir: string,
  ): Promise<Record<string, WebDocument>> {
    const names = await readdir(resolve(this.root, dir)).catch(() => undefined);
    if (!names) throw new MapError([`map: нет каталога ${dir}`]);
    const graphs: Record<string, WebDocument> = {};
    const reasons: string[] = [];
    const file = new GraphFile(this.root);
    const found = new Set(names.filter((name) => name.endsWith('.json')));
    for (const [instance, fields] of Object.entries(manifest.instances)) {
      if (!fields.graph) continue;
      const own = `${instance}.json`;
      const path = join(dir, own);
      if (!found.delete(own)) {
        reasons.push(`map: нет графа ${instance} — ждал ${path}`);
        continue;
      }
      const read = await file.read(path);
      if (!read.ok) {
        reasons.push(`map: ${read.reason}`);
        continue;
      }
      const app = fields.app ?? instance;
      const named = read.graph.app.name;
      if (named !== app) {
        reasons.push(
          `map: в ${own} приложение ${named}, а в манифесте — ${app}; допиши "app": "${named}"`,
        );
        continue;
      }
      graphs[instance] = read.graph;
    }
    for (const name of [...found].sort()) {
      reasons.push(`map: лишний граф ${name}`);
    }
    if (reasons.length > 0) throw new MapError(reasons);
    return graphs;
  }

  private parse(argv: readonly string[]): MapArgs {
    let file: string | undefined;
    let check = false;
    const values: Partial<Record<Valued, string>> = {};
    for (let index = 0; index < argv.length; index++) {
      const arg = argv[index] as string;
      const flag = VALUED.find((known) => known === arg);
      if (arg === '--check') check = true;
      else if (flag) {
        const value = argv[++index];
        if (value === undefined || value.startsWith('-')) {
          throw new MapArgsError(`map: у ${flag} нет значения`);
        }
        if (values[flag] !== undefined) {
          throw new MapArgsError(`map: ${flag} назван дважды`);
        }
        values[flag] = value;
      } else if (arg.startsWith('-')) {
        throw new MapArgsError(`map: неизвестный флаг ${arg}`);
      } else if (file !== undefined) {
        throw new MapArgsError(`map: лишний аргумент ${arg}`);
      } else {
        file = arg;
      }
    }
    if (file === undefined) {
      throw new MapArgsError('map: нужен файл манифеста сервера');
    }
    const { '--graphs': graphs, '--out': out } = values;
    if (check) {
      const extra = VALUED.find((flag) => values[flag] !== undefined);
      if (extra) {
        throw new MapArgsError(
          `map: --check страниц не пишет — убери ${extra}`,
        );
      }
      return { file };
    }
    if (graphs === undefined || out === undefined) {
      throw new MapArgsError('map: нужны --graphs и --out');
    }
    return { file, build: { graphs, out } };
  }
}

function done(message: string): CliResult {
  return { ok: true, messages: [message] };
}
