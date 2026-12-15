import type { LaunchSheet } from '../../gen/launch-provider.types';
import { isKebab } from '../../gen/naming';
import { ProjectConfig } from '../../gen/project-config';
import { coreStepPart, LAUNCH_PARTS } from './launch-steps';

/** Отказ формы экспорта `launch`: путь поля и что нужно — пользователю, без стека */
export class LaunchExportError extends Error {}

type Json = Record<string, unknown>;

const KEBAB = 'в kebab-case (a-z, 0-9, дефисы)';

/** Известные поля: лишнее — отказ; ослабить позже не ломает, ужесточить — ломает */
const SHEET_KEYS = [
  'name',
  'item',
  'path',
  'content',
  'step',
  'part',
  'required',
  'risk',
  'links',
  'mentions',
];
const LINK_KEYS = ['in', 'under', 'line'];
const MENTION_KEYS = ['sheet', 'under', 'line'];

/**
 * Сверка формы экспорта `launch` входа поставщика — по признакам, как у
 * `gen`: у поставщика своя копия `dmg-core`. Принят — листы возвращаются как
 * есть; иначе `LaunchExportError` с путём поля от `launch`. Лист поставщика —
 * документ `.md` проекта; неизвестное поле — отказ. Что лист называет (имена
 * листов, разделы, подстановки), сверяет каталог: здесь — один лист.
 * @see src/cli/launch/launch-export.test.ts
 */
export class LaunchExport {
  /** Требуемая форма — в отказе, когда `launch` не объект с массивом листов */
  static readonly shape =
    '{ sheets: [{ name, item, path, content, step, part?, required, risk, links?, mentions? }] }';

  constructor(private readonly launch: unknown) {}

  sheets(): readonly LaunchSheet[] {
    const sheets = this.object(this.launch)?.sheets;
    if (!Array.isArray(sheets)) {
      throw new LaunchExportError(`launch: нужен ${LaunchExport.shape}`);
    }
    sheets.forEach((sheet, index) => {
      this.sheet(sheet, `launch.sheets[${index}]`);
    });
    return sheets;
  }

  private sheet(json: unknown, field: string): void {
    const sheet = this.object(json);
    if (!sheet) throw new LaunchExportError(`${field} — объект листа`);
    this.known(sheet, SHEET_KEYS, field, 'листа');
    const { name, item, path, content, required, links, mentions } = sheet;
    if (typeof name !== 'string' || !isKebab(name)) {
      this.fail(`${field}.name — имя листа ${KEBAB}`);
    }
    if (typeof item !== 'string' || !isKebab(item)) {
      this.fail(`${field}.item — имя пункта ${KEBAB}`);
    }
    if (typeof path !== 'string' || path === '' || path.endsWith('/')) {
      this.fail(`${field}.path — путь файла листа`);
    }
    if (path.includes('\\')) {
      this.fail(`${field}.path — разделитель каталогов «/», без «\\»`);
    }
    const place = ProjectConfig.pathProblem(path);
    if (place) this.fail(`${field}.path — ${place}`);
    if (path.split('/').includes('node_modules')) {
      this.fail(`${field}.path — файл проекта, не в node_modules/`);
    }
    if (!path.endsWith('.md')) this.fail(`${field}.path — путь документа .md`);
    if (typeof content !== 'string' || !content.endsWith('\n')) {
      this.fail(`${field}.content — текст, кончается переводом строки`);
    }
    this.text(sheet, 'step', field);
    this.part(sheet, field);
    if (typeof required !== 'boolean') {
      this.fail(`${field}.required — true или false`);
    }
    this.text(sheet, 'risk', field);
    this.links(links, name, `${field}.links`);
    this.mentions(mentions, name, `${field}.mentions`);
  }

  /**
   * Часть проверки: у шага ядра — часть шага (поле не нужно, иное — отказ),
   * у своего шага — обязательна; лист называется в отказе: путь поля — индекс.
   */
  private part(sheet: Json, field: string): void {
    const { name, step, part } = sheet;
    const core = coreStepPart(step as string);
    if (part !== undefined && part !== null) {
      if (!LAUNCH_PARTS.includes(part as never)) {
        this.fail(`${field}.part — ${LAUNCH_PARTS.join(' или ')}`);
      }
      if (core !== undefined && part !== core) {
        this.fail(
          `${field}.part — лист «${name}», шаг «${step}» ядра — часть ${core}`,
        );
      }
    } else if (core === undefined) {
      this.fail(
        `${field}.part — лист «${name}», шаг «${step}» не из ядра: нужна часть ${LAUNCH_PARTS.join(' или ')}`,
      );
    }
  }

  /** Места: у листа одна строка в файле другого листа */
  private links(json: unknown, name: string, field: string): void {
    if (json === undefined) return;
    if (!Array.isArray(json)) {
      this.fail(`${field} — массив мест { in, under?, line }`);
    }
    const seen = new Set<string>();
    for (const [index, item] of json.entries()) {
      const at = `${field}[${index}]`;
      const link = this.object(item);
      if (!link) this.fail(`${at} — место { in, under?, line }`);
      this.known(link, LINK_KEYS, at, 'места');
      const host = link.in;
      if (typeof host !== 'string' || host === '') {
        this.fail(`${at}.in — имя листа каталога`);
      }
      this.line(link, at);
      if (host === name) {
        this.fail(
          `${at}.in — сам лист «${name}»: место строки — файл другого листа`,
        );
      }
      if (seen.has(host)) {
        this.fail(
          `${at}.in — второе место в файле листа «${host}»: у листа одна строка в файле`,
        );
      }
      seen.add(host);
    }
  }

  /** Упоминания: о другом листе — одна строка */
  private mentions(json: unknown, name: string, field: string): void {
    if (json === undefined) return;
    if (!Array.isArray(json)) {
      this.fail(`${field} — массив строк { sheet, under?, line }`);
    }
    const seen = new Set<string>();
    for (const [index, item] of json.entries()) {
      const at = `${field}[${index}]`;
      const mention = this.object(item);
      if (mention) this.known(mention, MENTION_KEYS, at, 'упоминания');
      const about = mention?.sheet;
      if (!mention || typeof about !== 'string' || about === '') {
        this.fail(`${at}.sheet — имя листа каталога`);
      }
      this.line(mention, at);
      if (about === name) {
        this.fail(`${at}.sheet — сам лист «${name}»: строка — о другом листе`);
      }
      if (seen.has(about)) {
        this.fail(
          `${at}.sheet — вторая строка о листе «${about}»: о листе — одна строка`,
        );
      }
      seen.add(about);
    }
  }

  /** Лишнее поле объекта `what` — отказ с путём поля и известными полями */
  private known(
    data: Json,
    keys: readonly string[],
    field: string,
    what: string,
  ): void {
    const extra = Object.keys(data).find((key) => !keys.includes(key));
    if (extra !== undefined) {
      this.fail(
        `${field}.${extra} — неизвестное поле; поля ${what}: ${keys.join(', ')}`,
      );
    }
  }

  /** Строка и раздел места или упоминания */
  private line(data: Json, field: string): void {
    this.text(data, 'line', field);
    if (data.under !== undefined && typeof data.under !== 'string') {
      this.fail(`${field}.under — заголовок раздела строкой`);
    }
  }

  private text(data: Json, key: string, field: string): void {
    const value = data[key];
    if (typeof value !== 'string' || value === '') {
      this.fail(`${field}.${key} — непустая строка`);
    }
  }

  private object(json: unknown): Json | undefined {
    return typeof json === 'object' && json !== null && !Array.isArray(json)
      ? (json as Json)
      : undefined;
  }

  private fail(message: string): never {
    throw new LaunchExportError(message);
  }
}
