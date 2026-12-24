import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { LaunchPart } from './launch-provider.types';
import type { GenLayoutSettings } from './layout';
import type {
  CallSection,
  DocsExempt,
  DocsLimits,
  DocsSection,
  GraphSection,
  LaunchOwn,
  LaunchSection,
  LayerPlace,
  ProjectSections,
} from './project-config.types';

/** Ошибка конфига проекта: сообщение — пользователю, без стека и «Ошибка:». */
export class ProjectConfigError extends Error {}

type Json = Record<string, unknown>;

/** Прочие ключи верхнего уровня — отказ: опечатка не должна молча оставлять значение по умолчанию. */
const SECTIONS = [
  'providers',
  'layers',
  'gen',
  'docs',
  'graph',
  'call',
  'launch',
];

/** Ключи секции `docs` и её бюджетов (`docs-format.md` § 7). */
const DOCS_FIELDS = ['entries', 'exempt', 'generated', 'limits'];
const DOCS_LIMITS: readonly (keyof DocsLimits)[] = [
  'entry',
  'index',
  'leaf',
  'caption',
];

/** Ключи `gen`, которые понимает `GenLayout`; прочие — отказ, как у секций. */
const GEN_FIELDS = [
  'domain',
  'backend',
  'kernel',
  'domainImport',
  'package',
  'assembly',
  'appDef',
  'packageScripts',
];

/** Переименованные ключи секции `gen` (D-106): ошибка с новым именем, без псевдонима. */
const RENAMED: Readonly<Record<string, string>> = {
  app: 'backend',
  compositionRoot: 'assembly',
};

/** Снятые секции доставки (D-129): присутствие ключа — отказ, в этом порядке. */
const REMOVED = ['skills', 'roles', 'instructions'];

/** Поставщик графа и слоёв, который подключён всегда — в `providers` не перечисляется. */
const CORE = 'dmg-core';

/** Суффикс каталога над пакетом workspaces. */
const SRC = '/src';

/**
 * Конфиг проекта `.dmg/config.json`: форма всех секций, строго на каждом
 * уровне. Снятые секции доставки (D-129) и прежний
 * `dmg-core.json` — отказ с подсказкой, даже рядом с новым.
 * @see src/gen/project-config.test.ts
 */
export class ProjectConfig {
  static readonly dir = '.dmg';
  static readonly file = '.dmg/config.json';
  /** Документ графа `dmg-core graph` без `--out` */
  static readonly graphFile = '.dmg/graph.json';
  /** Страница графа `dmg-core web` без `--out` */
  static readonly webFile = '.dmg/graph.html';
  /** Прежнее имя конфига: переименован в `file`, найден — отказ */
  static readonly legacyFile = 'dmg-core.json';

  /** Раскладка без секции `gen` — профиль `single` (D-106) */
  static readonly genDefaults: GenLayoutSettings = {
    domain: 'src/platform/domain/{m}',
    backend: 'src/backend/{m}',
  };

  /** Поставщики графа и слоёв сверх dmg-core; нет — пусто */
  readonly providers: readonly string[];
  /** Места слоёв поставщиков по имени слоя; шаблоны `{m}` не раскрыты */
  readonly layers: Readonly<Record<string, LayerPlace>>;
  /** Раскладка модулей; нет секции — `genDefaults` */
  readonly gen: GenLayoutSettings;
  /** Дерево документации для `docs --check`; нет — умолчания `DocsSettings` */
  readonly docs?: DocsSection;
  /** Файл приложения для команд графа без аргумента и вход ARC-16 без `graphEntry`; нет — файл только аргументом */
  readonly graph?: GraphSection;
  /** Фабрика приложения и живые каталоги для `dmg-core call`; нет — команда отказывает */
  readonly call?: CallSection;
  /** Свои листы каркаса контура для `dmg-core launch`; нет — все по умолчанию */
  readonly launch?: LaunchSection;

  private constructor(sections: ProjectSections) {
    this.providers = sections.providers;
    this.layers = sections.layers;
    this.gen = sections.gen;
    this.docs = sections.docs;
    this.graph = sections.graph;
    this.call = sections.call;
    this.launch = sections.launch;
  }

  /** Конфиг из корня проекта; нет файла — undefined; бросает `ProjectConfigError` */
  static async read(root: string): Promise<ProjectConfig | undefined> {
    if (await Bun.file(join(root, ProjectConfig.legacyFile)).exists()) {
      ProjectConfig.legacy();
    }
    const text = await readFile(join(root, ProjectConfig.file), 'utf8').catch(
      () => undefined,
    );
    return text === undefined ? undefined : ProjectConfig.fromText(text);
  }

  /** Как `read`, синхронно — для синхронных проверок (`ArchChecker`, D-140) */
  static readSync(root: string): ProjectConfig | undefined {
    if (existsSync(join(root, ProjectConfig.legacyFile))) {
      ProjectConfig.legacy();
    }
    const path = join(root, ProjectConfig.file);
    return existsSync(path)
      ? ProjectConfig.fromText(readFileSync(path, 'utf8'))
      : undefined;
  }

  private static legacy(): never {
    const { file, legacyFile } = ProjectConfig;
    throw new ProjectConfigError(
      `${legacyFile} переименован в ${file} — перенеси файл`,
    );
  }

  private static fromText(text: string): ProjectConfig {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      return ProjectConfig.fail((error as Error).message);
    }
    return ProjectConfig.parse(json);
  }

  /** Разбирает форму конфига; бросает `ProjectConfigError` с полем */
  static parse(json: unknown): ProjectConfig {
    const data = ProjectConfig.object(json, 'конфиг');
    ProjectConfig.removed(data);
    ProjectConfig.known(data, SECTIONS, '');
    return new ProjectConfig({
      gen: ProjectConfig.genSettings(data.gen),
      providers: ProjectConfig.providers(data.providers),
      layers: ProjectConfig.layers(data.layers),
      docs: ProjectConfig.docsSection(data.docs),
      graph: ProjectConfig.graphSection(data.graph),
      call: ProjectConfig.callSection(data.call),
      launch: ProjectConfig.launchSection(data.launch),
    });
  }

  private static providers(json: unknown): readonly string[] {
    if (json === undefined) return [];
    if (
      !Array.isArray(json) ||
      json.some((item) => typeof item !== 'string' || item === '')
    ) {
      return ProjectConfig.fail('providers — массив непустых строк');
    }
    const names = json as string[];
    if (names.includes(CORE)) {
      ProjectConfig.fail(`providers — ${CORE} подключён всегда, не перечисляй`);
    }
    const repeat = names.find((name, i) => names.indexOf(name) !== i);
    if (repeat !== undefined) {
      ProjectConfig.fail(`providers — повтор «${repeat}»`);
    }
    return names;
  }

  private static layers(json: unknown): Record<string, LayerPlace> {
    if (json === undefined) return {};
    const data = ProjectConfig.object(json, 'layers');
    const layers: Record<string, LayerPlace> = {};
    for (const [name, value] of Object.entries(data)) {
      layers[name] = ProjectConfig.place(value, `layers.${name}`);
    }
    return layers;
  }

  /** Место слоя: `package` — только над каталогом на `/src`, `{m}` — парой с `dir` */
  private static place(json: unknown, field: string): LayerPlace {
    const data = ProjectConfig.object(json, field);
    ProjectConfig.known(data, ['dir', 'package'], `${field}.`);
    const { dir, package: name } = data;
    if (typeof dir !== 'string' || dir === '') {
      return ProjectConfig.fail(`${field}.dir — непустой путь каталога`);
    }
    if (name === undefined) return { dir };
    if (typeof name !== 'string' || name === '') {
      return ProjectConfig.fail(`${field}.package — непустое имя пакета`);
    }
    if (!dir.endsWith(SRC)) {
      ProjectConfig.fail(
        `${field}.package — ${field}.dir должен оканчиваться на ${SRC}`,
      );
    }
    if (name.includes('{m}') && !dir.includes('{m}')) {
      ProjectConfig.fail(
        `${field}.package — {m} только при {m} в ${field}.dir`,
      );
    }
    return { dir, package: name };
  }

  /** Снятые секции доставки: одно сообщение со всеми найденными (D-129) */
  private static removed(data: Json): void {
    const found = REMOVED.filter((key) => Object.hasOwn(data, key));
    if (found.length === 0) return;
    const hint =
      'шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md';
    ProjectConfig.fail(
      found.length === 1
        ? `секция ${found[0]} снята (D-129) — удали её; ${hint}`
        : `секции ${found.join(', ')} сняты (D-129) — удали их; ${hint}`,
    );
  }

  /** Секция `gen`: шаблоны с `{m}` поверх значений по умолчанию */
  private static genSettings(json: unknown): GenLayoutSettings {
    if (json === undefined) return { ...ProjectConfig.genDefaults };
    const data = ProjectConfig.object(json, 'gen');
    for (const [old, renamed] of Object.entries(RENAMED)) {
      if (Object.hasOwn(data, old)) {
        ProjectConfig.fail(`gen.${old} переименован в gen.${renamed}`);
      }
    }
    ProjectConfig.known(data, GEN_FIELDS, 'gen.');
    const gen = { ...ProjectConfig.genDefaults };
    for (const key of ['domain', 'backend'] as const) {
      const value = data[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !value.includes('{m}')) {
        ProjectConfig.fail(`gen.${key} — шаблон пути с {m}`);
      }
      gen[key] = value as string;
    }
    if (data.domainImport !== undefined) {
      const value = data.domainImport;
      if (typeof value !== 'string' || !value.includes('{m}')) {
        ProjectConfig.fail('gen.domainImport — шаблон с {m}');
      }
      gen.domainImport = value as string;
    }
    for (const key of ['assembly', 'kernel'] as const) {
      const value = data[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.includes('{m}')) {
        ProjectConfig.fail(`gen.${key} — путь каталога без {m}`);
      }
      gen[key] = value as string;
    }
    if (data.appDef !== undefined) {
      const value = data.appDef;
      if (typeof value !== 'string' || value.includes('{m}')) {
        ProjectConfig.fail('gen.appDef — путь файла без {m}');
      }
      gen.appDef = value as string;
    }
    if (data.package !== undefined) {
      const value = data.package;
      if (typeof value !== 'string' || !value.includes('{m}')) {
        ProjectConfig.fail('gen.package — шаблон имени пакета с {m}');
      }
      if (!gen.backend.endsWith(SRC)) {
        ProjectConfig.fail(
          `gen.package — gen.backend должен оканчиваться на ${SRC}`,
        );
      }
      if (gen.domainImport === undefined) {
        ProjectConfig.fail('gen.package — нужен gen.domainImport');
      }
      gen.package = value as string;
    }
    if (data.packageScripts !== undefined) {
      gen.packageScripts = ProjectConfig.packageScripts(data.packageScripts);
    }
    return gen;
  }

  /** `gen.packageScripts`: имя скрипта → непустая команда (`{m}` — у `GenLayout`) */
  private static packageScripts(json: unknown): Record<string, string> {
    const field = 'gen.packageScripts';
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      return ProjectConfig.fail(`${field} — объект «имя скрипта → команда»`);
    }
    const scripts: Record<string, string> = {};
    for (const [name, command] of Object.entries(json)) {
      if (name === '')
        return ProjectConfig.fail(`${field} — пустое имя скрипта`);
      if (typeof command !== 'string' || command === '') {
        return ProjectConfig.fail(`${field}.${name} — непустая строка команды`);
      }
      scripts[name] = command;
    }
    return scripts;
  }

  /** Секция `docs`: форма и пути внутри корня; умолчания — у `DocsSettings` */
  private static docsSection(json: unknown): DocsSection | undefined {
    if (json === undefined) return undefined;
    const data = ProjectConfig.object(json, 'docs');
    ProjectConfig.known(data, DOCS_FIELDS, 'docs.');
    const docs: {
      entries?: string[];
      exempt?: DocsExempt[];
      generated?: string[];
      limits?: Partial<DocsLimits>;
    } = {};
    if (data.entries !== undefined) {
      if (!Array.isArray(data.entries) || data.entries.length === 0) {
        ProjectConfig.fail('docs.entries — непустой массив путей входов');
      }
      const entries = ProjectConfig.paths(data.entries, 'docs.entries');
      const repeat = entries.findIndex(
        (entry, i) => entries.indexOf(entry) !== i,
      );
      if (repeat !== -1) {
        ProjectConfig.fail(
          `docs.entries[${repeat}] — повтор «${entries[repeat]}»`,
        );
      }
      docs.entries = entries;
    }
    if (data.exempt !== undefined) {
      if (!Array.isArray(data.exempt)) {
        ProjectConfig.fail('docs.exempt — массив исключений { path, reason }');
      }
      docs.exempt = (data.exempt as unknown[]).map((item, i) =>
        ProjectConfig.exempt(item, `docs.exempt[${i}]`),
      );
    }
    if (data.generated !== undefined) {
      if (!Array.isArray(data.generated)) {
        ProjectConfig.fail('docs.generated — массив путей');
      }
      docs.generated = ProjectConfig.paths(data.generated, 'docs.generated');
    }
    if (data.limits !== undefined) {
      const limits = ProjectConfig.object(data.limits, 'docs.limits');
      ProjectConfig.known(limits, [...DOCS_LIMITS], 'docs.limits.');
      const parsed: Record<string, number> = {};
      for (const key of DOCS_LIMITS) {
        const value = limits[key];
        if (value === undefined) continue;
        if (!Number.isInteger(value) || (value as number) <= 0) {
          ProjectConfig.fail(`docs.limits.${key} — целое число больше нуля`);
        }
        parsed[key] = value as number;
      }
      docs.limits = parsed;
    }
    return docs;
  }

  /**
   * Секция `graph` (D-123): `app` обязателен — пустая секция ничего не задаёт.
   * Путь — файл внутри корня в нормальной форме; аргумент команды так не
   * проверяется.
   */
  private static graphSection(json: unknown): GraphSection | undefined {
    if (json === undefined) return undefined;
    const data = ProjectConfig.object(json, 'graph');
    ProjectConfig.known(data, ['app'], 'graph.');
    const { app } = data;
    if (typeof app !== 'string' || app === '') {
      return ProjectConfig.fail('graph.app — непустой путь файла приложения');
    }
    if (app.endsWith('/')) {
      ProjectConfig.fail('graph.app — файл, не каталог (убери «/» в конце)');
    }
    const place = ProjectConfig.pathProblem(app);
    if (place) ProjectConfig.fail(`graph.app — ${place}`);
    return { app };
  }

  /**
   * Секция `call`: `app` — как `graph.app`; `live` обязателен (защита живых
   * данных не выключается пропуском поля) — непустые пути каталогов без
   * повторов: от корня внутри проекта или абсолютные, в нормальной форме, без
   * «/» в конце.
   */
  private static callSection(json: unknown): CallSection | undefined {
    if (json === undefined) return undefined;
    const data = ProjectConfig.object(json, 'call');
    ProjectConfig.known(data, ['app', 'live'], 'call.');
    const { app, live } = data;
    if (typeof app !== 'string' || app === '') {
      return ProjectConfig.fail(
        'call.app — непустой путь файла фабрики приложения',
      );
    }
    if (app.endsWith('/')) {
      ProjectConfig.fail('call.app — файл, не каталог (убери «/» в конце)');
    }
    const place = ProjectConfig.pathProblem(app);
    if (place) ProjectConfig.fail(`call.app — ${place}`);
    if (!Array.isArray(live) || live.length === 0) {
      return ProjectConfig.fail(
        'call.live — непустой массив каталогов живых данных',
      );
    }
    live.forEach((item, i) => {
      if (typeof item !== 'string' || item === '') {
        ProjectConfig.fail(`call.live[${i}] — непустой путь каталога`);
      }
      const bad =
        item.endsWith('/') ||
        (posix.isAbsolute(item)
          ? posix.normalize(item) !== item
          : ProjectConfig.pathProblem(item) !== undefined);
      if (bad) {
        ProjectConfig.fail(
          `call.live[${i}] — путь от корня проекта или абсолютный, в нормальной форме, без «/» в конце`,
        );
      }
      if (live.indexOf(item) !== i) {
        ProjectConfig.fail(`call.live[${i}] — повтор «${item}»`);
      }
    });
    return { app, live: live as string[] };
  }

  /**
   * Секция `launch`: `own` — объявления своих листов; имя листа — один раз,
   * путь — в форме путей `docs.exempt`. Есть ли лист в каталоге, здесь не
   * сверяется: поставщик листа мог быть снят. `done` — метки частей.
   */
  private static launchSection(json: unknown): LaunchSection | undefined {
    if (json === undefined) return undefined;
    const data = ProjectConfig.object(json, 'launch');
    ProjectConfig.known(data, ['own', 'done'], 'launch.');
    const own = ProjectConfig.launchOwn(data.own);
    return data.done === undefined
      ? { own }
      : { own, done: ProjectConfig.done(data.done) };
  }

  /** Метки частей `launch.done`: `project`, `product`, каждая — один раз */
  private static done(json: unknown): LaunchPart[] {
    if (!Array.isArray(json)) {
      return ProjectConfig.fail(
        'launch.done — массив частей: project, product',
      );
    }
    const done: LaunchPart[] = [];
    for (const [i, item] of json.entries()) {
      if (item !== 'project' && item !== 'product') {
        return ProjectConfig.fail(
          `launch.done[${i}] — часть project или product`,
        );
      }
      if (done.includes(item)) {
        ProjectConfig.fail(`launch.done[${i}] — повтор «${item}»`);
      }
      done.push(item);
    }
    return done;
  }

  /** Объявления своих листов `launch.own`; нет — пусто */
  private static launchOwn(json: unknown): LaunchOwn[] {
    if (json === undefined) return [];
    if (!Array.isArray(json)) {
      return ProjectConfig.fail(
        'launch.own — массив объявлений { sheet, path }',
      );
    }
    const own: LaunchOwn[] = [];
    for (const [i, item] of json.entries()) {
      const field = `launch.own[${i}]`;
      const entry = ProjectConfig.own(item, field);
      if (own.some((known) => known.sheet === entry.sheet)) {
        ProjectConfig.fail(`${field}.sheet — повтор «${entry.sheet}»`);
      }
      own.push(entry);
    }
    return own;
  }

  /** Объявление своего листа: имя и путь файла внутри корня */
  private static own(json: unknown, field: string): LaunchOwn {
    const data = ProjectConfig.object(json, field);
    ProjectConfig.known(data, ['sheet', 'path'], `${field}.`);
    const { sheet, path } = data;
    if (typeof sheet !== 'string' || sheet === '') {
      return ProjectConfig.fail(`${field}.sheet — непустое имя листа`);
    }
    if (typeof path !== 'string' || path === '') {
      return ProjectConfig.fail(`${field}.path — путь файла листа`);
    }
    const place = ProjectConfig.pathProblem(path);
    if (place) ProjectConfig.fail(`${field}.path — ${place}`);
    return { sheet, path };
  }

  /** Исключение: путь внутри корня и причина (DOC-05) */
  private static exempt(json: unknown, field: string): DocsExempt {
    const data = ProjectConfig.object(json, field);
    ProjectConfig.known(data, ['path', 'reason'], `${field}.`);
    const { path, reason } = data;
    if (typeof path !== 'string' || path === '') {
      return ProjectConfig.fail(`${field}.path — путь файла или каталога`);
    }
    const place = ProjectConfig.pathProblem(path);
    if (place) ProjectConfig.fail(`${field}.path — ${place} (DOC-05)`);
    if (typeof reason !== 'string' || reason.trim() === '') {
      ProjectConfig.fail(
        `${field}.reason — исключение без причины не принимается (DOC-05)`,
      );
    }
    return { path, reason: reason as string };
  }

  /** Массив непустых путей от корня проекта: не абсолютных, без выхода за корень */
  private static paths(json: unknown[], field: string): string[] {
    json.forEach((item, i) => {
      if (typeof item !== 'string' || item === '') {
        ProjectConfig.fail(`${field}[${i}] — непустой путь`);
      }
      const place = ProjectConfig.pathProblem(item as string);
      if (place) ProjectConfig.fail(`${field}[${i}] — ${place}`);
    });
    return json as string[];
  }

  /**
   * Что не так с путём от корня проекта: абсолютный, выходит за корень или не
   * в нормальной форме (`./`, `//`, `..` внутри) — путь сравнивается с путями
   * обхода как строка. Путь в порядке — undefined.
   */
  static pathProblem(path: string): string | undefined {
    if (posix.isAbsolute(path) || posix.normalize(path).startsWith('..')) {
      return 'путь внутри проекта, от его корня';
    }
    if (path.startsWith('./') || posix.normalize(path) !== path) {
      return `путь в нормальной форме: ${posix.normalize(path)}`;
    }
    return undefined;
  }

  private static object(json: unknown, field: string): Json {
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      return ProjectConfig.fail(`${field} — объект`);
    }
    return json as Json;
  }

  private static known(data: Json, keys: string[], prefix: string): void {
    for (const key of Object.keys(data)) {
      if (!keys.includes(key)) {
        ProjectConfig.fail(`неизвестное поле «${prefix}${key}»`);
      }
    }
  }

  private static fail(message: string): never {
    throw new ProjectConfigError(`${ProjectConfig.file}: ${message}`);
  }
}
