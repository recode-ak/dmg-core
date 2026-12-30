import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import type { GenProviderKind } from '../gen/gen-provider.types';
import type { LaunchSheet } from '../gen/launch-provider.types';
import { isKebab } from '../gen/naming';
import { ProjectConfig } from '../gen/project-config';
import { LaunchExport, LaunchExportError } from './launch/launch-export';

/** Ошибка поставщика из `providers` — сообщение пользователю, без стека */
export class ProviderError extends Error {
  /** Ошибка в поставке пакета name */
  static supply(name: string, detail: string): ProviderError {
    return new ProviderError(`Ошибка поставки ${name}: ${detail}`);
  }
}

/**
 * У пакета `provider` из `providers` нет входа `<имя>/dmg-core` от корня
 * проекта; `installed` — сам пакет в `node_modules` есть (он не поставщик).
 */
export class ProviderMissingError extends ProviderError {
  constructor(
    readonly provider: string,
    readonly installed: boolean,
  ) {
    super(
      `${ProjectConfig.file}: providers — пакет «${provider}» не найден от корня проекта (нет входа ${provider}/dmg-core)`,
    );
  }
}

/** Поля package.json, по которым узнаётся корень поставщика */
type Manifest = { name?: unknown };

/** Экспорт входа до проверки формы */
type Entry = { gen?: unknown; launch?: unknown };

/**
 * Установленный пакет-поставщик: корень и вход `<имя>/dmg-core`. Поиск
 * (`find`) идёт через вход без загрузки его кода; `kinds()` и `sheets()`
 * загружают вход — код поставщика исполняется только его импортом.
 */
export class ProviderPackage {
  private constructor(
    readonly name: string,
    readonly root: string,
    readonly entry: string,
  ) {}

  /** Вход — `Bun.resolveSync`; корень — ближайший над входом package.json с этим name */
  static async find(
    name: string,
    projectRoot: string,
  ): Promise<ProviderPackage> {
    const entry = ProviderPackage.entry(name, resolve(projectRoot));
    for (let dir = dirname(entry); ; dir = dirname(dir)) {
      if ((await ProviderPackage.manifest(dir))?.name === name) {
        return new ProviderPackage(name, dir, entry);
      }
      if (dirname(dir) === dir) break;
    }
    throw ProviderError.supply(
      name,
      `над входом ${name}/dmg-core нет package.json с name «${name}»`,
    );
  }

  private static entry(name: string, projectRoot: string): string {
    try {
      return Bun.resolveSync(`${name}/dmg-core`, projectRoot);
    } catch {
      throw new ProviderMissingError(
        name,
        ProviderPackage.installed(name, projectRoot),
      );
    }
  }

  /** Пакет лежит в `node_modules` корня проекта или каталога над ним */
  private static installed(name: string, projectRoot: string): boolean {
    for (let dir = projectRoot; ; dir = dirname(dir)) {
      if (existsSync(join(dir, 'node_modules', name, 'package.json'))) {
        return true;
      }
      if (dirname(dir) === dir) return false;
    }
  }

  /**
   * Вход в документы пакета — `llms.txt`, путь от корня проекта: через
   * `node_modules/<имя>`, как его называют листы ядра, иначе — где пакет лежит
   * на деле (поставщик — пакет workspaces). Файла нет — undefined.
   */
  docs(projectRoot: string): string | undefined {
    const file = 'llms.txt';
    const linked = join('node_modules', this.name, file);
    if (existsSync(join(projectRoot, linked))) return linked;
    const real = join(this.root, file);
    return existsSync(real) ? relative(resolve(projectRoot), real) : undefined;
  }

  /**
   * Виды `gen` входа; нет экспорта `gen` — видов нет. Форма — по признакам,
   * а не `instanceof`: вход импортирует свою копию `dmg-core`.
   */
  async kinds(): Promise<readonly GenProviderKind[]> {
    const { gen } = await this.load();
    if (gen === undefined) return [];
    const kinds = (gen as { kinds?: unknown } | null)?.kinds;
    if (!Array.isArray(kinds) || !kinds.every(ProviderPackage.isKind)) {
      throw ProviderError.supply(
        this.name,
        `вход ${this.name}/dmg-core — gen: нужен { kinds: [{ name, usage, plan }] }`,
      );
    }
    const names = new Set<string>();
    for (const { name } of kinds) {
      if (!isKebab(name)) {
        throw ProviderError.supply(
          this.name,
          `вид «${name}» — имя в kebab-case (a-z, 0-9, дефисы)`,
        );
      }
      if (names.has(name)) {
        throw ProviderError.supply(this.name, `вид «${name}» объявлен дважды`);
      }
      names.add(name);
    }
    return kinds;
  }

  /**
   * Листы каркаса контура входа (экспорт `launch`) в порядке списка; нет
   * экспорта — листов нет. Данные, не код: форму сверяет `LaunchExport`.
   */
  async sheets(): Promise<readonly LaunchSheet[]> {
    const { launch } = await this.load();
    if (launch === undefined) return [];
    try {
      return new LaunchExport(launch).sheets();
    } catch (error) {
      if (!(error instanceof LaunchExportError)) throw error;
      throw ProviderError.supply(
        this.name,
        `вход ${this.name}/dmg-core — ${error.message}`,
      );
    }
  }

  private async load(): Promise<Entry> {
    try {
      return await import(this.entry);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw ProviderError.supply(
        this.name,
        `вход ${this.name}/dmg-core не загружается — ${reason}`,
      );
    }
  }

  private static isKind(kind: unknown): kind is GenProviderKind {
    const { name, usage, plan } = (kind ?? {}) as Record<string, unknown>;
    return (
      typeof name === 'string' &&
      typeof usage === 'string' &&
      typeof plan === 'function'
    );
  }

  /** package.json каталога; нет или не JSON — undefined (ищем выше) */
  private static async manifest(dir: string): Promise<Manifest | undefined> {
    try {
      return JSON.parse(
        await readFile(join(dir, 'package.json'), 'utf8'),
      ) as Manifest;
    } catch {
      return undefined;
    }
  }
}
