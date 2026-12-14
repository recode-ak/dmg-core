import { posix } from 'node:path';
import { ProjectConfig } from '../../gen/project-config';
import type {
  LaunchBase,
  LaunchCatalogOptions,
  LaunchEntry,
  LaunchLink,
  LaunchMention,
  LaunchSetting,
  LaunchSheet,
} from './launch-catalog.types';

/** Отказ каталога листов: сообщение — пользователю, без стека */
export class LaunchCatalogError extends Error {}

/** Пакет ядра: владелец листов ядра и основа по умолчанию */
const CORE = 'dmg-core';

/** Каталог дополнений основы: `{{base}}` действует только под ним */
const PRODUCT = 'docs/product/';

/** Подстановка в тексте заготовки и строке `link` */
const SLOT_RE = /\{\{([^{}]*)\}\}/g;

/** Лист с владельцем и местом у проекта — до подстановок */
type Placed = {
  readonly sheet: LaunchSheet;
  readonly owner: string;
  readonly path: string;
  readonly own: boolean;
};

/**
 * Каталог листов каркаса контура у проекта: листы владельцев в порядке
 * списка, каждый — на своём месте (`launch.own` или путь по умолчанию) и с
 * выполненными подстановками. Чей лист, дальше не различается. Повтор имени,
 * неизвестный лист или подстановка — `LaunchCatalogError`.
 * @see src/cli/launch/launch-catalog.test.ts
 */
export class LaunchCatalog {
  /** Имя проекта без области */
  readonly name: string;
  /** Код серий реестров проекта */
  readonly code: string;
  private readonly base: LaunchBase;
  private readonly entries: readonly LaunchEntry[];
  private readonly unknown: readonly string[];

  constructor(options: LaunchCatalogOptions) {
    this.name = options.name.replace(/^@[^/]+\//, '');
    this.code = LaunchCatalog.code(options.name);
    this.base = options.base ?? (() => CORE);
    const own = new Map(
      (options.own ?? []).map(({ sheet, path }) => [sheet, path]),
    );
    const placed = new Map<string, Placed>();
    for (const { owner, sheets } of options.owned) {
      for (const sheet of sheets) {
        const known = placed.get(sheet.name);
        if (known) {
          throw new LaunchCatalogError(
            `лист «${sheet.name}» объявлен дважды: ${known.owner} и ${owner}`,
          );
        }
        const path = own.get(sheet.name);
        placed.set(sheet.name, {
          sheet,
          owner,
          path: path ?? sheet.path,
          own: path !== undefined,
        });
      }
    }
    this.entries = [...placed.values()].map((item) => this.entry(item, placed));
    this.unknown = [...own.keys()].filter((name) => !placed.has(name));
  }

  /**
   * Код серий реестров из имени проекта: область снимается; у kebab-имени —
   * начальные буквы слов, у одного слова — первые две буквы; только `A–Z`,
   * короче двух букв — добивается `X`.
   */
  static code(name: string): string {
    const words = name
      .replace(/^@[^/]+\//, '')
      .split('-')
      .map((word) => word.toUpperCase().replace(/[^A-Z]/g, ''))
      .filter((word) => word !== '');
    const letters =
      words.length === 1
        ? (words[0] ?? '').slice(0, 2)
        : words.map((word) => word.charAt(0)).join('');
    return letters.padEnd(2, 'X');
  }

  /**
   * Настройки проекта с проверкой документов и снимком состояния в гейте:
   * `app` — файл приложения нового проекта; нет — подсказка вместо пути.
   */
  static settings(app = '<путь к файлу приложения>'): LaunchSetting[] {
    const state = {
      step: 'Каркас',
      risk: 'адрес «что есть сейчас» ведёт в пустоту: состояние не собирается из графа',
    };
    const gate = {
      step: 'Каркас',
      risk: 'битые ссылки и устаревшее состояние гейт не ловит',
    };
    const script = (name: string, value: string): LaunchSetting => ({
      file: 'package.json',
      key: `scripts.${name}`,
      value,
      ...gate,
    });
    return [
      { file: ProjectConfig.file, key: 'graph.app', value: app, ...state },
      {
        file: ProjectConfig.file,
        key: 'docs.generated',
        value: ['docs/state/'],
        ...state,
      },
      script('docs:check', 'dmg-core docs --check'),
      script('docs:gen', 'dmg-core docs gen'),
      script('docs:gen:check', 'dmg-core docs gen --check'),
      {
        file: 'package.json',
        key: 'scripts.check',
        value: ['docs:check', 'docs:gen:check'],
        steps: true,
        ...gate,
      },
    ];
  }

  /** Листы в порядке каталога */
  sheets(): readonly LaunchEntry[] {
    return this.entries;
  }

  /** Пункты `launch --write` в порядке первого листа пункта */
  items(): string[] {
    return [...new Set(this.entries.map((entry) => entry.item))];
  }

  /** Имена `launch.own`, которых нет в каталоге: поставщик листа мог быть снят */
  unknownOwn(): readonly string[] {
    return this.unknown;
  }

  private entry(
    { sheet, owner, path, own }: Placed,
    placed: ReadonlyMap<string, Placed>,
  ): LaunchEntry {
    const render = (text: string, file: string, item?: string) => {
      try {
        return this.render(text, file, placed, item);
      } catch (error) {
        if (!(error instanceof LaunchCatalogError)) throw error;
        throw new LaunchCatalogError(
          `лист «${sheet.name}» (${owner}): ${error.message}`,
        );
      }
    };
    // Файл, где лист назван, — лист каталога: строка встаёт туда, где он лежит.
    const link = (declared: LaunchLink): LaunchLink => {
      const from =
        [...placed.values()].find((item) => item.sheet.path === declared.from)
          ?.path ?? declared.from;
      return { ...declared, from, line: render(declared.line, from) };
    };
    const mention = (declared: LaunchMention): LaunchMention => {
      if (!placed.has(declared.sheet)) {
        throw new LaunchCatalogError(
          `лист «${sheet.name}» (${owner}): mentions называет лист «${declared.sheet}» — такого листа нет`,
        );
      }
      return { ...declared, line: render(declared.line, sheet.path) };
    };
    return {
      ...sheet,
      path,
      own,
      // Заготовка пишется только по умолчанию: свой лист не создаётся.
      content: render(sheet.content, sheet.path, sheet.item),
      ...(sheet.link ? { link: link(sheet.link) } : {}),
      ...(sheet.also ? { also: sheet.also.map(link) } : {}),
      ...(sheet.mentions ? { mentions: sheet.mentions.map(mention) } : {}),
    };
  }

  /**
   * Текст файла `file` с выполненными подстановками. `item` — пункт листа, чей
   * это текст заготовки: в нём `{{sheet:…}}` — только на лист того же пункта
   * (такой лист есть или создаётся вместе с этим, ссылка не повиснет).
   */
  private render(
    text: string,
    file: string,
    placed: ReadonlyMap<string, Placed>,
    item?: string,
  ): string {
    return text.replace(SLOT_RE, (slot, key: string) => {
      if (key === 'name') return this.name;
      if (key === 'code') return this.code;
      if (key === 'base') {
        if (!file.startsWith(PRODUCT)) {
          throw new LaunchCatalogError(
            `подстановка ${slot} — только у листа под ${PRODUCT}`,
          );
        }
        return this.base(file.slice(PRODUCT.length));
      }
      if (!key.startsWith('sheet:')) {
        throw new LaunchCatalogError(`неизвестная подстановка ${slot}`);
      }
      const target = placed.get(key.slice('sheet:'.length));
      if (target === undefined) {
        throw new LaunchCatalogError(`подстановка ${slot} — такого листа нет`);
      }
      if (item !== undefined && target.sheet.item !== item) {
        throw new LaunchCatalogError(
          `подстановка ${slot} в тексте заготовки — лист другого пункта: его называет строка mentions заготовки либо link или also самого листа`,
        );
      }
      return LaunchCatalog.href(file, target.path);
    });
  }

  /** Путь ссылки из файла `from` на файл `to`; оба — от корня проекта */
  private static href(from: string, to: string): string {
    const dir = posix.dirname(from);
    const path = posix.relative(dir, to);
    return dir === '.' || path.startsWith('.') ? path : `./${path}`;
  }
}
