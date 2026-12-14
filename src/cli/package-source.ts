import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Зависимости из package.json: имя → диапазон версий */
export type Dependencies = Readonly<Record<string, string>>;

/** Поля package.json `dmg-core`, которые читает поставка: свой манифест, без проверки */
type CoreManifest = {
  version: string;
  peerDependencies?: Dependencies;
  devDependencies?: Dependencies;
};

const CORE = 'dmg-core';

/** Спецификаторы, объявленные проектом (`ProjectManifest.spec` каркаса): имя → спецификатор */
export type DeclaredSpecs = Readonly<Record<string, string | undefined>>;

/**
 * Что пакет поставляет проекту: версии зависимостей для каркаса и пакетов
 * модулей (`peerDependencies` — зависимости потребителя, `devDependencies` —
 * инструменты его `check`).
 */
export class PackageSource {
  private constructor(
    readonly name: string,
    readonly version: string,
    readonly peerDependencies: Dependencies,
    readonly devDependencies: Dependencies,
    /** Корень пакета: его листы и реестры читает проверка документов */
    readonly root: string,
  ) {}

  /** Поставка `dmg-core` из корня пакета; имя — константой, не из `name` манифеста */
  static async load(root: string): Promise<PackageSource> {
    const manifest = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    ) as CoreManifest;
    return new PackageSource(
      CORE,
      manifest.version,
      manifest.peerDependencies ?? {},
      manifest.devDependencies ?? {},
      root,
    );
  }

  /**
   * Спецификаторы внешних зависимостей пакета модуля: объявленное проектом
   * (`declared`, git-тег) главнее `^<версия>` из npm; иначе — как у каркаса
   * (dmg-core — версия пакета, valibot — его peer, нет — нет и здесь: дефект
   * поставки сообщает `gen`). Путь пересчитывает `gen` от пакета.
   */
  moduleDependencies(declared: DeclaredSpecs = {}): Record<string, string> {
    const own: Record<string, string | undefined> = {
      'dmg-core': `^${this.version}`,
      valibot: this.peerDependencies.valibot,
    };
    const dependencies: Record<string, string> = {};
    for (const [name, fallback] of Object.entries(own)) {
      const version = declared[name] ?? fallback;
      if (version !== undefined) dependencies[name] = version;
    }
    return dependencies;
  }
}
