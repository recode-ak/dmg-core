import { readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { applyPlan } from '../../gen/apply';
import { GenError } from '../../gen/cli';
import { ProjectEntry } from '../docs/project-entry';
import type { LaunchCatalog } from '../launch/launch-catalog';
import { LaunchFiles } from '../launch/launch-files';
import { LaunchSources } from '../launch/launch-sources';
import type { PackageSource } from '../package-source';
import { ProviderMissingError } from '../provider-package';
import { ProjectManifest } from './project-manifest';
import { ProjectScaffold } from './project-scaffold';
import type { InitOptions } from './project-scaffold.types';

/** Файл, который каркас сливает с существующим, а не создаёт. */
const MANIFEST = 'package.json';

/** Пакет, от которого зависят пакеты monorepo. */
const DMG_CORE = 'dmg-core';

/**
 * Каркас в каталог проекта (`dmg-core init --profile`): имя, план
 * `ProjectScaffold`, запись `applyPlan` без перезаписи; `package.json`
 * проекта сливается последним. Конфликт, коллизия или поставщик `--provider`
 * не установлен — `GenError` до любой записи. Листы контура ядра и
 * поставщиков ставит план `LaunchPlan` по каталогу `LaunchSources`: что
 * есть — «Есть», своё — «По-своему», строки в существующие файлы — «Впиши».
 * @see src/cli/scaffold/project-init.test.ts
 */
export class ProjectInit {
  /**
   * Подсказка следующего шага после записи каркаса: команды, затем запуск
   * проекта (разработчик) и описание продукта (владелец) — по порядку.
   */
  static readonly next =
    'Дальше: bun install, bun run docs:gen, bun run check; затем:\n  разработчик — скажи агенту «настрой проект» (запуск проекта);\n  после него владелец — скажи агенту «опиши продукт» (описание продукта)';

  /** Строка вывода: `AGENTS.md` проекта уже есть и не тронут. */
  static readonly agentsExists =
    'Есть: AGENTS.md — не тронут; впиши первым абзацем строку маршрута на лист входа node_modules/dmg-core/docs/product/entry.md — её форма в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md';

  /** Индексы работ: у проекта есть — не трогаются. */
  private static readonly kept = ['work/index.md', 'work/archive/index.md'];

  constructor(private readonly pkg: PackageSource) {}

  async run(root: string, options: InitOptions): Promise<string[]> {
    const manifestPath = join(root, MANIFEST);
    const existing = await readFile(manifestPath, 'utf8').catch(
      () => undefined,
    );
    const manifest =
      existing === undefined ? undefined : ProjectManifest.parse(existing);
    const name = options.name ?? manifest?.name() ?? basename(resolve(root));
    const providers = options.providers ?? [];
    const scaffold = new ProjectScaffold({
      profile: options.profile,
      name,
      pkg: this.pkg,
      root,
      project: new LaunchFiles(root).project(),
      providers,
      catalog: await this.catalog(root, name, providers),
    });
    const plan = scaffold.plan();
    const sheets = scaffold.sheets();

    let merged: string | undefined;
    if (manifest !== undefined) {
      const scaffold = plan.files.find((f) => f.path === manifestPath);
      plan.files = plan.files.filter((f) => f !== scaffold);
      merged =
        scaffold && this.merge(scaffold.content, manifest, root, options);
    }

    // Свои файлы проекта — его текст: из плана вон, в выводе строка «Есть».
    const kept: string[] = [...sheets.kept];
    for (const path of ProjectInit.kept) {
      const full = join(root, path);
      if (!(await Bun.file(full).exists())) continue;
      kept.push(path);
      plan.files = plan.files.filter((f) => f.path !== full);
    }

    const write = !options.dryRun;
    const result = applyPlan(plan, { write });
    if (write && merged !== undefined) {
      await writeFile(manifestPath, merged);
    }
    const lines = [`Каркас ${options.profile}: ${name}`];
    const created = write ? 'Создан' : 'Будет создан';
    for (const path of result.written)
      lines.push(`${created}: ${relative(root, path)}`);
    for (const path of kept)
      lines.push(
        path === ProjectEntry.file
          ? ProjectInit.agentsExists
          : `Есть: ${path} — не тронут`,
      );
    for (const line of sheets.own) lines.push(`По-своему: ${line}`);
    for (const line of sheets.inserts) lines.push(`Впиши: ${line}`);
    if (merged !== undefined)
      lines.push(`${write ? 'Дополнен' : 'Будет дополнен'}: ${MANIFEST}`);
    if (!write) lines.push('Это dry-run. Для записи убери --dry-run.');
    return lines;
  }

  /**
   * Каталог листов нового проекта — тот же, что соберёт `launch` по
   * `providers` записанной настройки. Входа поставщика нет — `GenError` своими
   * словами (настройки ещё нет, слова `launch` о ней не годятся): пакет не
   * установлен — о порядке, установлен без входа — «не поставщик».
   */
  private async catalog(
    root: string,
    name: string,
    providers: readonly string[],
  ): Promise<LaunchCatalog> {
    try {
      return await new LaunchSources(root).catalog({ name, providers });
    } catch (error) {
      if (!(error instanceof ProviderMissingError)) throw error;
      const { provider, installed } = error;
      throw new GenError(
        installed
          ? `У пакета «${provider}» нет входа ${provider}/dmg-core — это не поставщик`
          : `Поставщик «${provider}» не установлен: поставь его до init — bun add ${provider}`,
      );
    }
  }

  /**
   * Слияние с `package.json` проекта; `dmg-core` не из реестра — путь от
   * корня проекта, в monorepo ещё `overrides.dmg-core`, иначе `bun install`
   * ищет пакет в реестре.
   * @see docs/guides/project.md
   */
  private merge(
    scaffold: string,
    manifest: ProjectManifest,
    root: string,
    options: InitOptions,
  ): string | undefined {
    const spec = manifest.localSpec(DMG_CORE);
    if (spec === undefined) return manifest.merge(scaffold);
    const base = resolve(root);
    const portable = ProjectManifest.portable(spec, base);
    if (options.profile !== 'monorepo') {
      return manifest.withSpec(DMG_CORE, portable).merge(scaffold);
    }
    this.overridden(manifest, portable, base);
    return manifest.withSpec(DMG_CORE, portable).merge(
      JSON.stringify({
        ...JSON.parse(scaffold),
        overrides: { [DMG_CORE]: portable },
      }),
    );
  }

  /**
   * `overrides.dmg-core` проекта указывает не на тот пакет, что зависимость
   * корня (после приведения к пути от корня), — `GenError` с подсказкой.
   * Тот же файл (старый абсолютный путь) — не конфликт: `withSpec` заменит.
   */
  private overridden(
    manifest: ProjectManifest,
    portable: string,
    root: string,
  ): void {
    const current = manifest.override(DMG_CORE);
    if (current === undefined) return;
    if (ProjectManifest.portable(current, root) === portable) return;
    throw new GenError(
      `package.json проекта расходится с каркасом, ничего не записано:\n  «overrides.${DMG_CORE}»: ${current} — не тот пакет, что в зависимости ${DMG_CORE}; поправь на «${portable}» или удали`,
    );
  }
}
