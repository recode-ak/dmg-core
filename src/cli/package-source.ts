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
    );
  }

  /**
   * Диапазоны внешних зависимостей пакета модуля (`gen.package`) — как у
   * каркаса: dmg-core — версия пакета, valibot — его peer. Нет версии
   * valibot — её нет и здесь: о дефекте поставки сообщает `gen`.
   */
  moduleDependencies(): Record<string, string> {
    const dependencies: Record<string, string> = {
      'dmg-core': `^${this.version}`,
    };
    const valibot = this.peerDependencies.valibot;
    if (valibot !== undefined) dependencies.valibot = valibot;
    return dependencies;
  }
}
