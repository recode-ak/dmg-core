import { LaunchCatalog } from './launch-catalog';
import type { LaunchEntry, LaunchSetting } from './launch-catalog.types';
import { LaunchDoc } from './launch-doc';
import type { LaunchPlanResult, LaunchProject } from './launch-plan.types';

/** Пункт планов: с якорем не планируется целиком */
const PLANS = 'plans';

/** Якоря пункта планов: оглавление планов или своё дополнение листа «Очереди» */
const PLANS_ANCHORS = ['docs/roadmap/index.md', 'docs/product/queues.md'];

/**
 * План каркаса контура по каталогу и состоянию проекта. Исход листа: объявлен
 * в `launch.own` — «по-своему», файл по умолчанию есть — «есть», иначе
 * создаётся. Порядок: якорь планов → исходы → тексты создаваемых файлов →
 * строки `link` в порядке каталога → строки «Впиши». План ничего не пишет.
 * @see src/cli/launch/launch-plan.test.ts
 */
export class LaunchPlan {
  constructor(
    private readonly catalog: LaunchCatalog,
    private readonly project: LaunchProject,
  ) {}

  /** План всех пунктов или только названных в `items` */
  build(items?: readonly string[]): LaunchPlanResult {
    const anchor = PLANS_ANCHORS.find((path) => this.exists(path));
    const chosen = this.catalog
      .sheets()
      .filter((sheet) => items === undefined || items.includes(sheet.item))
      .filter((sheet) => anchor === undefined || sheet.item !== PLANS);
    const own = chosen.filter((sheet) => sheet.own);
    const exists = chosen.filter(
      (sheet) => !sheet.own && this.exists(sheet.path),
    );
    const create = chosen.filter(
      (sheet) => !sheet.own && !this.exists(sheet.path),
    );
    const texts = this.texts(create);
    const all = items === undefined;
    return {
      files: create.map(({ path }) => ({
        path,
        content: texts.get(path) ?? '',
      })),
      create: create.map(LaunchPlan.line),
      exists: exists.map(LaunchPlan.line),
      own: [
        ...own.map(LaunchPlan.line),
        ...(anchor !== undefined && (all || items.includes(PLANS))
          ? [`раскладка планов своя — ${anchor}`]
          : []),
        ...this.catalog
          .unknownOwn()
          .map((name) => `launch.own: неизвестный лист ${name}`),
      ],
      inserts: [
        ...create.flatMap((sheet) => this.insert(sheet, texts)),
        ...(all ? this.settings() : []),
      ],
    };
  }

  private static line(sheet: LaunchEntry): string {
    return `${sheet.name} — ${sheet.path}`;
  }

  private exists(path: string): boolean {
    return this.project.read(path) !== undefined;
  }

  /**
   * Тексты создаваемых файлов: каждый лист каталога, чей `link.from`
   * создаётся, дописывает свою строку, если файл его ещё не называет.
   */
  private texts(create: readonly LaunchEntry[]): Map<string, string> {
    const texts = new Map(create.map(({ path, content }) => [path, content]));
    for (const { path, link } of this.catalog.sheets()) {
      const text = link && texts.get(link.from);
      if (!link || text === undefined) continue;
      const doc = new LaunchDoc(link.from, text);
      if (!doc.names(path))
        texts.set(link.from, doc.with(link.line, link.under));
    }
    return texts;
  }

  /** Строка «Впиши» создаваемого листа: его файл `link.from` этим планом не создаётся */
  private insert(
    { path, link }: LaunchEntry,
    texts: ReadonlyMap<string, string>,
  ): string[] {
    if (!link || texts.has(link.from)) return [];
    const text = this.project.read(link.from);
    if (text === undefined) {
      const owner = this.catalog
        .sheets()
        .find((sheet) => sheet.path === link.from);
      const hint = owner
        ? `сначала пункт ${owner.item}`
        : `создай его со строкой: ${link.line}`;
      return [`${link.from}: файла нет — ${hint}`];
    }
    if (new LaunchDoc(link.from, text).names(path)) return [];
    const place =
      link.under === undefined
        ? link.from
        : `${link.from}, раздел «${link.under}»`;
    return [`${place}: ${link.line}`];
  }

  /** Строки «Впиши» настроек, которые в проекте не заданы */
  private settings(): string[] {
    const [app, ...rest] = this.project.graphs;
    const found = rest.length === 0 ? app : undefined;
    return LaunchCatalog.settings(found)
      .filter((setting) => !this.set(setting))
      .map(({ file, key, value, steps }) =>
        steps
          ? `${file}: в ${key} — шаги ${[value].flat().join(' ')}`
          : `${file}: ${key} = ${JSON.stringify(value)}`,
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
