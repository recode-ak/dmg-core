import { LaunchCatalog } from './launch-catalog';
import type {
  LaunchEntry,
  LaunchPlace,
  LaunchSetting,
} from './launch-catalog.types';
import { LaunchDoc } from './launch-doc';
import type { LaunchPlanResult, LaunchProject } from './launch-plan.types';

/** Строка листа в файле: текст и раздел, в конец которого она встаёт */
type LaunchSpot = { readonly line: string; readonly under?: string };

/** Пункт планов: с якорем не планируется целиком */
export const PLANS_ITEM = 'plans';

/** Листы без пункта планов под якорем и строка «по-своему» о нём; якоря нет — строки нет */
type LaunchAnchored = {
  readonly sheets: readonly LaunchEntry[];
  readonly own?: string;
};

/** Якоря пункта планов: оглавление планов или своё дополнение листа «Очереди» */
const PLANS_ANCHORS = ['docs/roadmap/index.md', 'docs/product/queues.md'];

/**
 * План каркаса контура по каталогу и состоянию проекта. Исход листа: объявлен
 * в `launch.own` — «по-своему», файл по умолчанию есть — «есть», иначе
 * создаётся. Порядок: якорь планов → исходы → тексты создаваемых файлов →
 * строки листов в порядке каталога → строки «Впиши». План ничего не пишет.
 * @see src/cli/launch/launch-plan.test.ts
 */
export class LaunchPlan {
  constructor(
    private readonly catalog: LaunchCatalog,
    private readonly project: LaunchProject,
  ) {}

  /** План всех пунктов или только названных в `items` */
  build(items?: readonly string[]): LaunchPlanResult {
    const wanted = this.catalog
      .sheets()
      .filter((sheet) => items === undefined || items.includes(sheet.item));
    const anchored = this.anchored(wanted);
    const chosen = anchored.sheets;
    const own = chosen.filter((sheet) => sheet.own);
    const exists = chosen.filter((sheet) => !sheet.own && this.kept(sheet));
    const create = chosen.filter((sheet) => !this.kept(sheet));
    const texts = this.texts(create);
    return {
      files: create.map(({ path }) => ({
        path,
        content: texts.get(path) ?? '',
      })),
      create: create.map(LaunchPlan.line),
      exists: exists.map(LaunchPlan.line),
      kept: exists.map((sheet) => sheet.path),
      own: [
        ...own.map((sheet) =>
          this.exists(sheet.path)
            ? LaunchPlan.line(sheet)
            : `${LaunchPlan.line(sheet)} — файла нет`,
        ),
        ...(anchored.own === undefined ? [] : [anchored.own]),
        ...this.catalog
          .unknownOwn()
          .map((name) => `launch.own: неизвестный лист ${name}`),
      ],
      inserts: create.flatMap((sheet) => this.inserts(sheet, texts)),
      settings: items === undefined ? this.settings() : [],
    };
  }

  /**
   * Якорь пункта планов среди листов `wanted` — файл своей раскладки планов.
   * Срабатывает, когда лист пункта был бы создан: рядом со своей раскладкой
   * заготовки не ставятся, пункт целиком идёт «по-своему» одной строкой — и
   * в плане, и в проверке готовности.
   */
  anchored(
    wanted: readonly LaunchEntry[] = this.catalog.sheets(),
  ): LaunchAnchored {
    const anchor = wanted.some(
      (sheet) => sheet.item === PLANS_ITEM && !this.kept(sheet),
    )
      ? PLANS_ANCHORS.find((path) => this.exists(path))
      : undefined;
    if (anchor === undefined) return { sheets: wanted };
    return {
      sheets: wanted.filter((sheet) => sheet.item !== PLANS_ITEM),
      own: `раскладка планов своя — ${anchor}`,
    };
  }

  /** Настройки, которые в проекте не заданы, в порядке каталога настроек */
  unset(): LaunchSetting[] {
    const [app, ...rest] = this.project.graphs;
    const found = rest.length === 0 ? app : undefined;
    return LaunchCatalog.settings(found).filter(
      (setting) => !this.set(setting),
    );
  }

  /** Что вписать в файл настройки: ключ и значение, у шагов гейта — шаги */
  static insert({ key, value, steps }: LaunchSetting): string {
    return steps
      ? `в ${key} — шаги ${[value].flat().join(' ')}`
      : `${key} = ${JSON.stringify(value)}`;
  }

  private static line(sheet: LaunchEntry): string {
    return `${sheet.name} — ${sheet.path}`;
  }

  private exists(path: string): boolean {
    return this.project.read(path) !== undefined;
  }

  /** Лист не создаётся: объявлен своим или лежит по умолчанию */
  private kept(sheet: LaunchEntry): boolean {
    return sheet.own || this.exists(sheet.path);
  }

  /**
   * Тексты создаваемых файлов. Строку даёт только лист, чей файл есть или
   * создаётся этим планом, — ссылка не повиснет. Сначала строки листов,
   * названных в файле (`links`), в порядке каталога; затем строки самого
   * листа о других (`mentions`) по списку. Файл уже ссылается на путь листа —
   * строка не повторяется.
   */
  private texts(create: readonly LaunchEntry[]): Map<string, string> {
    const sheets = this.catalog.sheets();
    const texts = new Map(create.map(({ path, content }) => [path, content]));
    const named = (file: string, sheet: LaunchEntry, spot: LaunchSpot) => {
      const text = texts.get(file);
      if (text === undefined) return;
      if (!this.exists(sheet.path) && !create.includes(sheet)) return;
      const doc = new LaunchDoc(file, text);
      if (!doc.names(sheet.path))
        texts.set(file, doc.with(spot.line, spot.under));
    };
    for (const sheet of sheets) {
      for (const link of sheet.links) named(link.file, sheet, link);
    }
    for (const { path, mentions } of create) {
      for (const mention of mentions) {
        const sheet = sheets.find((item) => item.name === mention.sheet);
        if (sheet) named(path, sheet, mention);
      }
    }
    return texts;
  }

  /**
   * Строки «Впиши» создаваемого листа — по каждому месту `links`, чей файл
   * этим планом не создаётся: файл есть и лист не называет — файл, раздел и
   * строка; файла основного места нет — что сделать сначала.
   */
  private inserts(
    { path, links }: LaunchEntry,
    texts: ReadonlyMap<string, string>,
  ): string[] {
    return links.flatMap((link, index) => {
      if (texts.has(link.file)) return [];
      const text = this.project.read(link.file);
      if (text === undefined) {
        return index === 0 ? [LaunchPlan.absent(link)] : [];
      }
      const doc = new LaunchDoc(link.file, text);
      if (doc.names(path)) return [];
      if (link.under === undefined) return [`${link.file}: ${link.line}`];
      return doc.has(link.under)
        ? [`${link.file}, раздел «${link.under}»: ${link.line}`]
        : [
            `${link.file}: раздела «${link.under}» нет — заведи его со строкой: ${link.line}`,
          ];
    });
  }

  /** Файла основного места нет и он не создаётся: что сделать сначала */
  private static absent({ file, item, own, in: name }: LaunchPlace): string {
    return own
      ? `${file}: файла нет — путь листа ${name} объявлен в launch.own`
      : `${file}: файла нет — сначала пункт ${item}`;
  }

  /** Строки «Впиши» настроек, которые в проекте не заданы */
  private settings(): string[] {
    return this.unset().map(
      (setting) => `${setting.file}: ${LaunchPlan.insert(setting)}`,
    );
  }

  /** Задана ли настройка: ключ есть, а у шагов — команда называет каждый */
  private set({ file, key, value, steps }: LaunchSetting): boolean {
    let found: unknown;
    try {
      found = JSON.parse(this.project.read(file) ?? '{}');
    } catch {
      return false;
    }
    for (const part of key.split('.')) {
      if (typeof found !== 'object' || found === null) return false;
      found = (found as Record<string, unknown>)[part];
    }
    if (!steps) return found !== undefined;
    const named = typeof found === 'string' ? found.split(/\s+/) : [];
    return [value].flat().every((step) => named.includes(step));
  }
}
