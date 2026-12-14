import type { LaunchOwn } from '../../gen/project-config.types';
import { MarkdownDoc } from '../docs/markdown-doc';
import { NearestBase } from '../docs/nearest-base';
import { ProviderPackage } from '../provider-package';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchBase, LaunchOwned } from './launch-catalog.types';
import { LaunchFiles } from './launch-files';
import { LAUNCH_TEMPLATES } from './launch-templates';

/** Чей каталог собирается: проект, его поставщики и свои листы */
type LaunchSourcesOptions = {
  /** Имя проекта, как в `package.json` */
  readonly name: string;
  /** Поставщики в порядке `providers` настройки */
  readonly providers: readonly string[];
  /** Свои листы продукта (`launch.own`); нет — все по умолчанию */
  readonly own?: readonly LaunchOwn[];
};

/**
 * Каталог листов проекта на диске — один для `launch` и каркаса `init`: листы
 * ядра, за ними листы поставщиков (экспорт `launch` их входов), «Основа»
 * заготовок — на ближайший пакет. Поставщик не найден или его вход не той
 * формы — `ProviderError`, конфликт листов — `LaunchCatalogError`.
 * @see src/cli/main-launch.test.ts
 * @see src/cli/scaffold/project-init.test.ts
 */
export class LaunchSources {
  private readonly files: LaunchFiles;

  /** `root` — корень проекта: от него ищутся поставщики и листы пакетов */
  constructor(private readonly root: string) {
    this.files = new LaunchFiles(root);
  }

  /** Каталог листов одного ядра — проект без поставщиков и своих листов */
  static core(name: string): LaunchCatalog {
    return new LaunchCatalog({ name, owned: [LAUNCH_TEMPLATES] });
  }

  async catalog(options: LaunchSourcesOptions): Promise<LaunchCatalog> {
    const { name, providers, own } = options;
    return new LaunchCatalog({
      name,
      owned: [LAUNCH_TEMPLATES, ...(await this.provided(providers))],
      own,
      base: this.base(providers),
    });
  }

  /** Листы поставщиков в порядке `providers`: их входы импортируются, данные экспорта — без исполнения */
  private async provided(providers: readonly string[]): Promise<LaunchOwned[]> {
    const owned: LaunchOwned[] = [];
    for (const name of providers) {
      const provider = await ProviderPackage.find(name, this.root);
      owned.push({ owner: name, sheets: await provider.sheets() });
    }
    return owned;
  }

  /**
   * Пакет ближайшей основы листа — правило DOC-10 (`NearestBase`) по файлам
   * `node_modules` проекта; верхних несколько — первый по `providers`, листа
   * нет ни у кого — ядро.
   */
  private base(providers: readonly string[]): LaunchBase {
    const nearest = new NearestBase({
      docs: [],
      providers,
      exists: (path) => this.files.read(path) !== undefined,
      read: (path) => {
        const text = this.files.read(path);
        return text === undefined ? undefined : new MarkdownDoc(path, text);
      },
    });
    return (path) => nearest.bases(path)[0] ?? LaunchCatalog.core;
  }
}
