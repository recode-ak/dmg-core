import { posix } from 'node:path';
import type {
  LaunchLink,
  LaunchMention,
  LaunchPart,
  LaunchSheet,
} from '../../gen/launch-provider.types';
import { ProjectConfig } from '../../gen/project-config';
import type { LaunchOwn } from '../../gen/project-config.types';
import { MarkdownDoc } from '../docs/markdown-doc';
import { PRODUCT_DIR } from '../docs/nearest-base';
import { ProjectEntry } from '../docs/project-entry';
import type {
  LaunchBase,
  LaunchCatalogOptions,
  LaunchEntry,
  LaunchPlace,
  LaunchSetting,
} from './launch-catalog.types';
import { coreStepPart, LAUNCH_PARTS } from './launch-steps';

/** Отказ каталога листов: сообщение — пользователю, без стека */
export class LaunchCatalogError extends Error {}

/**
 * Подстановка — `{{слово}}` и `{{слово:имя}}` без пробелов, всегда и везде,
 * в блоке кода тоже; прочее с `{{` остаётся текстом — шаблон в примере кода
 * заготовки пишется с пробелами: `{{ name }}`.
 */
const SLOT_RE = /\{\{([a-z]+)(?::([a-z0-9-]+))?\}\}/g;

/** Лист с владельцем и местом у проекта — до подстановок */
type Placed = {
  readonly sheet: LaunchSheet;
  readonly owner: string;
  readonly part: LaunchPart;
  readonly path: string;
  readonly own: boolean;
};

/** Какой лист строка или текст вправе назвать через `{{sheet:…}}`; нельзя — причина */
type SheetGuard = (target: LaunchSheet) => string | undefined;

/**
 * Каталог листов каркаса контура у проекта: листы владельцев в порядке
 * списка, каждый — на своём месте (`launch.own` или путь по умолчанию) и с
 * выполненными подстановками. Чей лист, дальше не различается. Повтор имени,
 * или пути, неизвестный лист, раздел или подстановка — `LaunchCatalogError`.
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
  private readonly fixed: readonly LaunchOwn[];

  constructor(options: LaunchCatalogOptions) {
    this.name = options.name.replace(/^@[^/]+\//, '');
    this.code = LaunchCatalog.code(options.name);
    this.base = options.base ?? (() => LaunchCatalog.core);
    const own = new Map(
      (options.own ?? []).map(({ sheet, path }) => [sheet, path]),
    );
    const placed = new Map<string, Placed>();
    const paths = new Map<string, string>();
    const fixed: LaunchOwn[] = [];
    const titled = (name: string, owner: string) => `«${name}» (${owner})`;
    // Свой шаг поставщика: первая часть и чей лист её назвал — для отказа.
    const steps = new Map<string, { part: LaunchPart; by: string }>();
    for (const { owner, sheets } of options.owned) {
      for (const sheet of sheets) {
        const known = placed.get(sheet.name);
        if (known) {
          throw new LaunchCatalogError(
            `лист «${sheet.name}» объявлен дважды: ${known.owner} и ${owner}`,
          );
        }
        const twin = paths.get(sheet.path);
        if (twin !== undefined) {
          throw new LaunchCatalogError(
            `путь ${sheet.path} у двух листов: ${twin} и ${titled(sheet.name, owner)}`,
          );
        }
        paths.set(sheet.path, titled(sheet.name, owner));
        const part = coreStepPart(sheet.step) ?? sheet.part;
        if (part === undefined) {
          throw new LaunchCatalogError(
            `лист «${sheet.name}» (${owner}): шаг «${sheet.step}» не из ядра — нужна часть ${LAUNCH_PARTS.join(' или ')}`,
          );
        }
        const step = steps.get(sheet.step);
        if (step && step.part !== part) {
          throw new LaunchCatalogError(
            `шаг «${sheet.step}»: часть ${step.part} у ${step.by} и ${part} у ${titled(sheet.name, owner)}`,
          );
        }
        steps.set(sheet.step, { part, by: titled(sheet.name, owner) });
        // Файл инструкций проекта один: объявление своего пути не действует.
        const declared = own.get(sheet.name);
        const pinned = sheet.path === ProjectEntry.file;
        const path = pinned ? undefined : declared;
        if (pinned && declared !== undefined) {
          fixed.push({ sheet: sheet.name, path: declared });
        }
        placed.set(sheet.name, {
          sheet,
          owner,
          part,
          path: path ?? sheet.path,
          own: path !== undefined,
        });
      }
    }
    const contents = new Map(
      [...placed.values()].map((item) => [
        item.sheet.name,
        this.content(item, placed),
      ]),
    );
    this.entries = [...placed.values()].map((item) =>
      this.entry(item, placed, contents),
    );
    this.unknown = [...own.keys()].filter((name) => !placed.has(name));
    this.fixed = fixed;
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

  /** Пакет ядра: владелец листов ядра и основа заготовки по умолчанию */
  static readonly core = 'dmg-core';

  /** Каталог состояния из графа у нового проекта */
  static readonly state = 'docs/state/';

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
        value: [LaunchCatalog.state],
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

  /**
   * Объявления `launch.own`, которые не действуют: файл инструкций своим не
   * объявляется — его место одно, и строка маршрута сверяется только там.
   */
  fixedOwn(): readonly LaunchOwn[] {
    return this.fixed;
  }

  /** Имена `launch.own`, которых нет в каталоге: поставщик листа мог быть снят */
  unknownOwn(): readonly string[] {
    return this.unknown;
  }

  /** Отказ с именем листа и владельца */
  private static refuse({ sheet, owner }: Placed, reason: string) {
    return new LaunchCatalogError(`лист «${sheet.name}» (${owner}): ${reason}`);
  }

  /** Текст листа `item` для файла `file` с подстановками; отказ называет лист */
  private rendered(
    item: Placed,
    text: string,
    file: string,
    placed: ReadonlyMap<string, Placed>,
    guard: SheetGuard,
  ): string {
    try {
      return this.render(text, file, placed, guard);
    } catch (error) {
      if (!(error instanceof LaunchCatalogError)) throw error;
      throw LaunchCatalog.refuse(item, error.message);
    }
  }

  /** Что вправе назвать текст заготовки листа `sheet`: лист своего пункта */
  private static own(sheet: LaunchSheet): SheetGuard {
    return (target) =>
      target.item === sheet.item
        ? undefined
        : 'в тексте заготовки — лист другого пункта: его называет строка mentions заготовки либо links самого листа';
  }

  /** Текст заготовки: пишется только по умолчанию — свой лист не создаётся */
  private content(item: Placed, placed: ReadonlyMap<string, Placed>): string {
    const { sheet } = item;
    return this.rendered(
      item,
      sheet.content,
      sheet.path,
      placed,
      LaunchCatalog.own(sheet),
    );
  }

  /** `contents` — тексты заготовок всех листов после подстановок, по имени */
  private entry(
    item: Placed,
    placed: ReadonlyMap<string, Placed>,
    contents: ReadonlyMap<string, string>,
  ): LaunchEntry {
    const { sheet, path, own } = item;
    const refuse = (reason: string) => LaunchCatalog.refuse(item, reason);
    // Раздел проходит те же подстановки, что текст заготовки листа `host`,
    // и сверяется с её заголовками после них — с текстом, в который строка
    // встаёт. Возвращается раздел с выполненными подстановками.
    const section = (field: string, host: LaunchSheet, raw?: string) => {
      if (raw === undefined) return {};
      const under = this.rendered(
        item,
        raw,
        host.path,
        placed,
        LaunchCatalog.own(host),
      );
      const text = contents.get(host.name) ?? '';
      const headings = new MarkdownDoc(host.path, text).headings();
      if (headings.some((heading) => heading.text === under)) return { under };
      throw refuse(
        `${field}: в заготовке листа «${host.name}» нет раздела «${under}»`,
      );
    };
    const link = (declared: LaunchLink): LaunchPlace => {
      const host = placed.get(declared.in);
      if (host === undefined) {
        throw refuse(`links называет лист «${declared.in}» — такого листа нет`);
      }
      const under = section('links', host.sheet, declared.under);
      const line = this.rendered(
        item,
        declared.line,
        host.path,
        placed,
        (target) =>
          target.name === sheet.name
            ? undefined
            : `в строке links — только сам лист «${sheet.name}»`,
      );
      return {
        ...declared,
        ...under,
        line,
        file: host.path,
        item: host.sheet.item,
        own: host.own,
      };
    };
    const mention = (declared: LaunchMention): LaunchMention => {
      if (!placed.has(declared.sheet)) {
        throw refuse(
          `mentions называет лист «${declared.sheet}» — такого листа нет`,
        );
      }
      const under = section('mentions', sheet, declared.under);
      const line = this.rendered(
        item,
        declared.line,
        sheet.path,
        placed,
        (target) =>
          target.name === declared.sheet
            ? undefined
            : `в строке mentions — только лист «${declared.sheet}»`,
      );
      return { ...declared, ...under, line };
    };
    return {
      ...sheet,
      part: item.part,
      path,
      own,
      byDefault: sheet.path,
      content: contents.get(sheet.name) ?? '',
      links: (sheet.links ?? []).map(link),
      mentions: (sheet.mentions ?? []).map(mention),
    };
  }

  /**
   * Текст файла `file` с выполненными подстановками; `guard` — какой лист
   * текст вправе назвать через `{{sheet:…}}`.
   */
  private render(
    text: string,
    file: string,
    placed: ReadonlyMap<string, Placed>,
    guard: SheetGuard,
  ): string {
    return text.replace(SLOT_RE, (slot, word: string, name?: string) => {
      if (name === undefined) {
        if (word === 'name') return this.name;
        if (word === 'code') return this.code;
        if (word === 'base') {
          if (!file.startsWith(PRODUCT_DIR)) {
            throw new LaunchCatalogError(
              `подстановка ${slot} — только у листа под ${PRODUCT_DIR}`,
            );
          }
          return this.base(file.slice(PRODUCT_DIR.length));
        }
      }
      if (word !== 'sheet' || name === undefined) {
        throw new LaunchCatalogError(`неизвестная подстановка ${slot}`);
      }
      const target = placed.get(name);
      if (target === undefined) {
        throw new LaunchCatalogError(`подстановка ${slot} — такого листа нет`);
      }
      const reason = guard(target.sheet);
      if (reason !== undefined) {
        throw new LaunchCatalogError(`подстановка ${slot} ${reason}`);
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
