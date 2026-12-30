import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GenError, PackageDefectError } from '../gen/cli';
import { GenFlags } from '../gen/gen-flags';
import { GenKinds } from '../gen/gen-kinds';
import type { ProvidedKinds } from '../gen/gen-kinds.types';
import { GenLayout } from '../gen/layout';
import { runGen } from '../gen/main';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import type { DocsResult } from './docs-command.types';
import { LaunchCatalogError } from './launch/launch-catalog';
import { LaunchCommand } from './launch-command';
import type { DeclaredSpecs, PackageSource } from './package-source';
import { ProviderError, ProviderPackage } from './provider-package';
import { InitArgs } from './scaffold/init-args';
import { ProjectInit } from './scaffold/project-init';
import { ProjectManifest } from './scaffold/project-manifest';
import type { InitOptions } from './scaffold/project-scaffold.types';

/** Итог команды: ok — команда выполнена */
export interface CliResult {
  ok: boolean;
  messages: string[];
}

/**
 * Итог `launch`: `out` — в stdout при любом итоге, `messages` — в stdout при
 * `ok`, иначе в stderr; `usage` — ошибка ввода, код 2 (отказ без него — код 1).
 */
export type LaunchResult = DocsResult;

/** Конфиг проекта и найденные поставщики */
interface Loaded {
  config: ProjectConfig;
  /** Поставщики `providers` в порядке конфига; их входы не загружены */
  providers: ProviderPackage[];
}

/**
 * Команды пакета в проекте (`USAGE` — в `main.ts`): `init` — конфиг, с
 * `--profile` — каркас `ProjectInit`; `gen` — файлы модуля и виды
 * поставщиков, после записи при заданном `docs.generated` — подсказка
 * пересобрать состояние; `launch` — каркас контура (`LaunchCommand`). Входы
 * поставщиков импортируют `gen`, `launch` и `init` с `--provider`.
 */
export class DmgCoreCli {
  /** Строка вывода `gen` после записи в проекте со снимком состояния (DOC-11) */
  static readonly stale = 'Дальше: bun run docs:gen — состояние изменилось';

  /** Строка вывода `init` без профиля: какую строку маршрута вписать (DOC-13) */
  static readonly entry =
    'Лист входа: node_modules/dmg-core/docs/product/entry.md — впиши строку маршрута первым абзацем файла инструкций агентов проекта; её форма — в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md';

  constructor(private readonly pkg: PackageSource) {}

  /**
   * argv — аргументы после `init`. Конфиг читается до любой записи: старый
   * (D-129) или `dmg-core.json` — отказ, ничего не записано. Без `--profile` —
   * только конфиг с секцией `gen`, с ним — каркас.
   */
  async init(root: string, argv: readonly string[] = []): Promise<CliResult> {
    let args: InitArgs;
    try {
      args = InitArgs.parse(argv);
    } catch (error) {
      return this.failure(error);
    }
    const found = await this.project(root);
    if (typeof found === 'string') return { ok: false, messages: [found] };
    if (args.profile !== undefined)
      return this.scaffold(root, {
        profile: args.profile,
        name: args.name,
        providers: args.providers,
        dryRun: args.dryRun,
      });
    const messages: string[] = [];
    if (found === undefined) {
      await mkdir(join(root, ProjectConfig.dir), { recursive: true });
      await writeFile(
        join(root, ProjectConfig.file),
        `${JSON.stringify({ gen: ProjectConfig.genDefaults }, null, 2)}\n`,
      );
      messages.push(`Создан: ${ProjectConfig.file}`);
    }
    messages.push(DmgCoreCli.entry);
    return { ok: true, messages };
  }

  /**
   * Каркас контура и проверка готовности — команда `launch` как API; argv —
   * аргументы после `launch`.
   */
  launch(root: string, argv: readonly string[] = []): Promise<LaunchResult> {
    return new LaunchCommand(root, this.pkg.root).run(argv);
  }

  /** Каркас (без перезаписи); dry-run — только план */
  private async scaffold(
    root: string,
    options: InitOptions,
  ): Promise<CliResult> {
    let lines: string[];
    try {
      lines = await new ProjectInit(this.pkg).run(root, options);
    } catch (error) {
      return this.failure(error);
    }
    if (options.dryRun) return { ok: true, messages: lines };
    return { ok: true, messages: [...lines, ProjectInit.next] };
  }

  /**
   * Ошибка ввода или коллизия (`GenError`), отказ поставки поставщика или
   * каталога листов — не ok; прочее — дефект
   */
  private failure(error: unknown): CliResult {
    if (error instanceof GenError)
      return { ok: false, messages: [`Ошибка: ${error.message}`] };
    if (error instanceof ProviderError || error instanceof LaunchCatalogError)
      return { ok: false, messages: [error.message] };
    throw error;
  }

  /**
   * Генератор; root — корень проекта, от него пути раскладки; нет конфига —
   * по умолчанию. Каталог видов собирается целиком до разбора команды:
   * сломанный вход или конфликт видов отказывают и своим видам.
   */
  async gen(root: string, argv: readonly string[]): Promise<CliResult> {
    const loaded = await this.load(root);
    if (typeof loaded === 'string') return { ok: false, messages: [loaded] };
    const kinds = await this.kinds(root, loaded?.providers ?? []);
    if (typeof kinds === 'string') return { ok: false, messages: [kinds] };
    const layout =
      loaded === undefined
        ? new GenLayout({ ...ProjectConfig.genDefaults }, root)
        : GenLayout.from(loaded.config, root);
    const result = this.generate(
      argv,
      layout,
      kinds,
      await this.declared(root),
    );
    // Снимок состояния входит в гейт: после записи он отстаёт от графа.
    const stateful = (loaded?.config.docs?.generated ?? []).length > 0;
    if (result.ok && stateful && GenFlags.parse(argv, '').write) {
      result.messages.push(DmgCoreCli.stale);
    }
    return result;
  }

  /**
   * Спецификаторы `dmg-core` и `valibot`, объявленные в `package.json`
   * проекта; нет файла или он битый — пусто: чужой файл `gen` не роняет.
   */
  private async declared(root: string): Promise<DeclaredSpecs> {
    const file = Bun.file(join(root, 'package.json'));
    if (!(await file.exists())) return {};
    let manifest: ProjectManifest;
    try {
      manifest = ProjectManifest.parse(await file.text());
    } catch (error) {
      if (error instanceof GenError) return {};
      throw error;
    }
    return {
      'dmg-core': manifest.spec('dmg-core'),
      valibot: manifest.spec('valibot'),
    };
  }

  /** Виды `gen`: свои и входов поставщиков по порядку; строка — ошибка поставки */
  private async kinds(
    root: string,
    providers: readonly ProviderPackage[],
  ): Promise<GenKinds | string> {
    try {
      const provided: ProvidedKinds[] = [];
      for (const provider of providers) {
        provided.push({
          owner: provider.name,
          docs: provider.docs(root),
          kinds: await provider.kinds(),
        });
      }
      return new GenKinds(provided);
    } catch (error) {
      return this.configError(error);
    }
  }

  private generate(
    argv: readonly string[],
    layout: GenLayout,
    kinds: GenKinds,
    declared: DeclaredSpecs,
  ): CliResult {
    const messages: string[] = [];
    try {
      const code = runGen(
        argv,
        layout,
        (line) => messages.push(line),
        this.pkg.moduleDependencies(declared),
        kinds,
      );
      return { ok: code === 0, messages };
    } catch (error) {
      // Дефект поставки — сообщение без стека (main: stderr, код 1).
      if (!(error instanceof PackageDefectError)) throw error;
      return {
        ok: false,
        messages: [
          `Ошибка поставки dmg-core (переустанови пакет): ${error.message}`,
        ],
      };
    }
  }

  /**
   * Конфиг и найденные поставщики; undefined — файла нет, строка — ошибка
   * конфига или поставщика: отказ до любой записи.
   */
  private async load(root: string): Promise<Loaded | string | undefined> {
    const config = await this.project(root);
    if (config === undefined || typeof config === 'string') return config;
    try {
      return { config, providers: await this.providers(root, config) };
    } catch (error) {
      return this.configError(error);
    }
  }

  /** Поставщики `providers` в порядке конфига; ищутся от root */
  private async providers(
    root: string,
    config: ProjectConfig,
  ): Promise<ProviderPackage[]> {
    const found: ProviderPackage[] = [];
    for (const name of config.providers) {
      found.push(await ProviderPackage.find(name, root));
    }
    return found;
  }

  /** Конфиг проекта; undefined — файла нет, строка — ошибка конфига */
  private async project(
    root: string,
  ): Promise<ProjectConfig | string | undefined> {
    try {
      return await ProjectConfig.read(root);
    } catch (error) {
      return this.configError(error);
    }
  }

  /** `ProjectConfigError`, `ProviderError` — сообщение пользователю; прочее — дефект */
  private configError(error: unknown): string {
    if (error instanceof ProjectConfigError) return error.message;
    if (error instanceof ProviderError) return error.message;
    throw error;
  }
}
