import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { InputFile, type Parsed } from '../system/input-file';
import { openPart } from '../system/open-part';
import { reconcile } from '../system/reconcile';
import {
  parseServerManifest,
  type ServerManifest,
} from '../system/server-manifest';
import {
  parseServerSnapshot,
  type ServerSnapshot,
} from '../system/server-snapshot';
import { buildSystemMap } from '../system/system-map';
import type { WebDocument } from '../web/graph/web-graph.types';
import { SystemPage } from '../web/system-page';
import { stateHash } from '../web/system-view';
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

/** Флаги сборки: с `--check` не годятся */
const PAGES = ['--graphs', '--out'] as const;
const VALUED = [...PAGES, '--snapshot'] as const;
type Valued = (typeof VALUED)[number];

interface MapArgs {
  readonly file: string;
  readonly snapshot?: string;
  /** Нет — только проверить манифест */
  readonly build?: {
    readonly graphs: string;
    readonly out: string;
    /** Страницы для сети */
    readonly open: boolean;
    /** Страницы приложений рядом с картой */
    readonly pages: boolean;
  };
}

/**
 * Команда `dmg-core map` (D-192, D-193): `--check` проверяет манифест сервера,
 * `--graphs` и `--out` пишут карту и страницы приложений; `--snapshot` сверяет
 * манифест со снимком сервера, `--open` собирает страницы для сети. Проект не
 * загружается — читаются только названные файлы.
 * @see src/cli/main-map.test.ts
 */
export class MapCommand {
  constructor(private readonly root: string) {}

  async run(
    argv: readonly string[],
  ): Promise<CliResult & { readonly usage?: true }> {
    try {
      return await this.execute(this.parse(argv));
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

  private async execute(args: MapArgs): Promise<CliResult> {
    const { file, build } = args;
    const manifest = await this.input(args.file, parseServerManifest);
    const snapshot =
      args.snapshot === undefined
        ? undefined
        : await this.snapshot(args.snapshot, manifest);
    if (build) return done(await this.build(manifest, build, snapshot));
    const count = Object.keys(manifest.instances).length;
    const fine = `${file}: манифест в порядке, экземпляров — ${count}`;
    if (!snapshot) return done(fine);
    const divergences = reconcile(manifest, snapshot);
    if (divergences.length > 0) throw new MapError(divergences);
    return done(`${fine}; расхождений со снимком нет`);
  }

  /** Отказы формы называют файл: у манифеста и снимка поля похожи */
  private snapshot(
    file: string,
    manifest: ServerManifest,
  ): Promise<ServerSnapshot> {
    return this.input(file, (value) => {
      const parsed = parseServerSnapshot(value, manifest);
      return parsed.ok
        ? parsed
        : { ok: false, errors: parsed.errors.map((one) => `${file}: ${one}`) };
    });
  }

  private async input<T>(
    file: string,
    parse: (value: unknown) => Parsed<T>,
  ): Promise<T> {
    const read = await new InputFile(this.root).read(file);
    if (read === undefined) throw new MapError([`map: нет файла ${file}`]);
    const parsed = read.ok ? parse(read.value) : read;
    if (!parsed.ok) throw new MapError(parsed.errors);
    return parsed.value;
  }

  /** Пишет каталог `out` и отвечает, что в нём */
  private async build(
    manifest: ServerManifest,
    { graphs: dir, out, open, pages: full }: NonNullable<MapArgs['build']>,
    snapshot: ServerSnapshot | undefined,
  ): Promise<string> {
    const graphs = await this.graphs(manifest, dir);
    const site = new SiteDir(this.root, out);
    const refusal = await site.refusal();
    if (refusal) throw new MapError([`map: ${refusal}`]);
    const map = buildSystemMap(manifest, graphs, snapshot, {
      retiringLast: open,
    });
    const part = open ? openPart(map, manifest) : map;
    const shown = full ? part : { ...part, pages: false as const };
    const pages = new Map([['index.html', await new SystemPage(shown).html()]]);
    for (const app of full ? map.apps : []) {
      const graph =
        app.instance === undefined ? undefined : graphs[app.instance];
      if (!app.page || !graph || (open && app.retiring)) continue;
      const place = stateHash({
        ...{ view: 'back', off: new Set() },
        select: { app: app.key },
      });
      const page = new WebPage(graph, { open, home: `../index.html${place}` });
      pages.set(`${app.key}/index.html`, await page.html());
    }
    await site.write(pages);
    const { checked } = map;
    const found = checked?.divergences
      ? `, расхождений — ${checked.divergences.length}`
      : '';
    const what = open ? 'сборка для сети — карта' : 'карта';
    const beside = full
      ? ` и страниц приложений — ${pages.size - 1}`
      : ' без страниц приложений';
    return `${out}: ${what}${beside}${found}`;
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
    let open = false;
    let pages = true;
    const values: Partial<Record<Valued, string>> = {};
    for (let index = 0; index < argv.length; index++) {
      const arg = argv[index] as string;
      const flag = VALUED.find((known) => known === arg);
      if (arg === '--check') check = true;
      else if (arg === '--open') open = true;
      else if (arg === '--no-pages') pages = false;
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
    const { '--graphs': graphs, '--out': out, '--snapshot': snapshot } = values;
    const checked = snapshot === undefined ? {} : { snapshot };
    if (check) {
      const extra =
        PAGES.find((flag) => values[flag] !== undefined) ??
        (open ? '--open' : pages ? undefined : '--no-pages');
      if (extra) {
        throw new MapArgsError(
          `map: --check страниц не пишет — убери ${extra}`,
        );
      }
      return { file, ...checked };
    }
    if (graphs === undefined || out === undefined) {
      throw new MapArgsError('map: нужны --graphs и --out');
    }
    if (open && snapshot === undefined) {
      throw new MapArgsError(
        'map: --open без --snapshot — на странице стоит время сверки',
      );
    }
    return { file, ...checked, build: { graphs, out, open, pages } };
  }
}

function done(message: string): CliResult {
  return { ok: true, messages: [message] };
}
