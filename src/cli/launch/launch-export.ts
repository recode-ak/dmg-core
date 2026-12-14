import type { LaunchSheet } from '../../gen/launch-provider.types';
import { isKebab } from '../../gen/naming';
import { ProjectConfig } from '../../gen/project-config';

/** Отказ формы экспорта `launch`: путь поля и что нужно — пользователю, без стека */
export class LaunchExportError extends Error {}

type Json = Record<string, unknown>;

const KEBAB = 'в kebab-case (a-z, 0-9, дефисы)';

/**
 * Сверка формы экспорта `launch` входа поставщика — по признакам, как у
 * `gen`: у поставщика своя копия `dmg-core`. Принят — листы возвращаются как
 * есть; иначе `LaunchExportError` с путём поля от `launch`. Что лист называет
 * (имена листов, разделы, подстановки), сверяет каталог: здесь — один лист.
 * @see src/cli/launch/launch-export.test.ts
 */
export class LaunchExport {
  /** Требуемая форма — в отказе, когда `launch` не объект с массивом листов */
  static readonly shape =
    '{ sheets: [{ name, item, path, content, step, required, risk, links?, mentions? }] }';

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
    const place = ProjectConfig.pathProblem(path);
    if (place) this.fail(`${field}.path — ${place}`);
    if (typeof content !== 'string' || !content.endsWith('\n')) {
      this.fail(`${field}.content — текст, кончается переводом строки`);
    }
    this.text(sheet, 'step', field);
    if (typeof required !== 'boolean') {
      this.fail(`${field}.required — true или false`);
    }
    this.text(sheet, 'risk', field);
    this.links(links, name, `${field}.links`);
    this.mentions(mentions, `${field}.mentions`);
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

  private mentions(json: unknown, field: string): void {
    if (json === undefined) return;
    if (!Array.isArray(json)) {
      this.fail(`${field} — массив строк { sheet, under?, line }`);
    }
    for (const [index, item] of json.entries()) {
      const at = `${field}[${index}]`;
      const mention = this.object(item);
      if (typeof mention?.sheet !== 'string' || mention.sheet === '') {
        this.fail(`${at}.sheet — имя листа каталога`);
      }
      this.line(mention, at);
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
