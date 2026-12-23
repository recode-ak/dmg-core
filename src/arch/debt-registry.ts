// Разбор реестра долга (D-84, D-111): общий для учёта долга (`DebtChecker`) и
// отступлений от правил слоёв (`DeviationRegistry`). Внутри пакета, не из
// `dmg-core/arch`.
import type { DebtEntry } from './debt-checker.types';

/**
 * Грамматика префикса ID долга — одна на пакет: `DEBT` (пакет) или
 * `<X>-DEBT` (проект `C-DEBT`, чужие реестры `T-DEBT`, `D-DEBT`).
 */
const LETTER = '[A-Z]';
const PREFIX = `(?:${LETTER}-)?DEBT`;
const PREFIX_ONLY = new RegExp(`^${PREFIX}$`);

/** Серия любого вида, в том числе та, что проверка не читает (`PO-DEBT`). */
const SERIES = '(?:[A-ZА-ЯЁ0-9]+-)*DEBT(?:-[A-ZА-ЯЁ]+)*';

const HEADING = /^#{1,3}\s/;
const ID_HEADING = new RegExp(`^###\\s+((${SERIES})-\\d+)\\b`);
const FIELD = /^- \*\*([^*]+):\*\*(.*)$/;
const SUB_ITEM = /^ {2}- (.*)$/;
const FENCE = /^\s*```/;
const TICK = /^`([^`]+)`\s*,?\s*/;
const LAST_ISSUED = /Последний выданный ID/;
/** ID в строке «Последний выданный ID»: префикс и номер. */
const LAST_ID = new RegExp(
  `Последний выданный ID:?\\**:?\\s*\`?(${SERIES})-(\\d+)`,
);

/**
 * Реестр долга одного вида: записи `### <prefix>-<n>` до следующего
 * заголовка вне блоков ```, дубли, чужой префикс, повторы полей, строка
 * «Последний выданный ID». Поле — токены в бэктиках подряд в начале строки
 * поля и пунктов первого уровня под ним до пустой строки.
 */
export class DebtRegistry {
  /**
   * ID любого реестра в тексте; группа 1 — буква префикса `<X>-`. Хвост
   * другой серии (`PO-DEBT-1`) — не ID. Флаг `g`: только `matchAll`.
   */
  static readonly ID_IN_TEXT = new RegExp(
    `(?<![A-Za-z]|[A-ZА-ЯЁ0-9]-)(?:(${LETTER})-)?DEBT-\\d+\\b`,
    'g',
  );

  /**
   * Префикс долга кода по грамматике; иначе исключение `<owner>.idPrefix —
   * …`: с префиксом другой формы заголовки реестра не читаются и записи
   * молча выпадают из сверки.
   */
  static checkPrefix(prefix: string, owner: string): void {
    if (!PREFIX_ONLY.test(prefix)) {
      throw new Error(
        `${owner}.idPrefix — DEBT или одна буква и -DEBT (C-DEBT): ${prefix}`,
      );
    }
  }

  private constructor(
    private readonly prefix: string,
    /** Серии файла, если реестры разных видов лежат в нём вместе. */
    private readonly series: readonly string[],
    private readonly lastIssued: readonly string[],
    readonly entries: ReadonlyMap<string, DebtEntry>,
    private readonly duplicates: readonly string[],
    private readonly foreign: readonly string[],
    private readonly repeated: readonly string[],
  ) {}

  /** `series` — серии, которым место в этом тексте: записи прочих — чужие. */
  static parse(
    md: string,
    prefix: string,
    series: readonly string[] = [prefix],
  ): DebtRegistry {
    const entries = new Map<string, DebtEntry>();
    const duplicates: string[] = [];
    const foreign: string[] = [];
    const repeated: string[] = [];
    const lastIssued: string[] = [];
    let entry: DebtEntry | undefined;
    let field: string[] | undefined;
    let fenced = false;
    for (const line of md.split('\n')) {
      if (FENCE.test(line)) {
        fenced = !fenced;
        continue;
      }
      if (fenced) continue;
      if (LAST_ISSUED.test(line)) lastIssued.push(line);
      if (!line.trim()) {
        field = undefined;
        continue;
      }
      if (HEADING.test(line)) {
        field = undefined;
        entry = undefined;
        const [, id, own] = ID_HEADING.exec(line) ?? [];
        if (id === undefined || own === undefined) continue;
        if (own !== prefix) {
          if (!series.includes(own)) foreign.push(id);
        } else if (entries.has(id)) {
          duplicates.push(id);
        } else {
          entry = { id, fields: new Map() };
          entries.set(id, entry);
        }
        continue;
      }
      if (!entry) continue;
      const f = FIELD.exec(line);
      if (f) {
        const name = f[1] ?? '';
        field = DebtRegistry.leadingTicks(f[2] ?? '');
        // Повтор: значение первого поля остаётся, пункты повтора — в никуда.
        if (entry.fields.has(name))
          repeated.push(`${entry.id}: поле ${name} повторено`);
        else entry.fields.set(name, field);
        continue;
      }
      const item = SUB_ITEM.exec(line);
      if (item && field)
        field.push(...DebtRegistry.leadingTicks(item[1] ?? ''));
    }
    return new DebtRegistry(
      prefix,
      series,
      lastIssued,
      entries,
      duplicates,
      foreign,
      repeated,
    );
  }

  /** Токены в бэктиках подряд в начале текста (через запятую). */
  private static leadingTicks(text: string): string[] {
    const out: string[] = [];
    let rest = text.trimStart();
    for (let m = TICK.exec(rest); m; m = TICK.exec(rest)) {
      out.push(m[1] ?? '');
      rest = rest.slice(m[0].length);
    }
    return out;
  }

  /** Структура: чужой префикс, «Последний выданный ID», дубли, повторы полей. */
  checkHeadings(path: string): string[] {
    const allowed = this.series.map((one) => `${one}-<n>`).join(', ');
    // Серий несколько — реестры в одном файле: называется и раскладка.
    const sections =
      this.series.length > 1
        ? ': каждой серии — свой раздел, образец — node_modules/dmg-core/docs/product/queues.md, «Долг»'
        : '';
    const need = `неверный префикс, нужен ${allowed}${sections}`;
    const out = this.foreign.map((id) => `${path}: заголовок ${id} — ${need}`);
    out.push(...this.checkLastIssued(path, need));
    out.push(...this.duplicates.map((id) => `${id}: дубль записи`));
    out.push(...this.repeated);
    return out;
  }

  /**
   * Строка своей серии не меньше максимального ID. Строка серии, которую
   * проверка не читает (`PO-DEBT`), называется всегда; читаемой чужой —
   * только когда своей нет.
   */
  private checkLastIssued(path: string, need: string): string[] {
    const found = this.lastIssued.flatMap((line) => {
      const [, series, issued] = LAST_ID.exec(line) ?? [];
      return series === undefined ? [] : [{ series, issued: Number(issued) }];
    });
    const wrong = ({ series, issued }: (typeof found)[number]) =>
      `${path}: «Последний выданный ID» ${series}-${issued} — ${need}`;
    const out = found
      .filter(({ series }) => !PREFIX_ONLY.test(series))
      .map(wrong);
    const own = found.find(({ series }) => series === this.prefix);
    if (!own) {
      const other = found.find(({ series }) => !this.series.includes(series));
      if (out.length) return out;
      return [
        other
          ? wrong(other)
          : `${path}: нет строки «Последний выданный ID» серии ${this.prefix}`,
      ];
    }
    const max = Math.max(
      0,
      ...[...this.entries.keys()].map((id) => this.numberOf(id)),
    );
    if (own.issued < max)
      out.push(
        `${path}: «Последний выданный ID» ${this.prefix}-${own.issued} меньше максимального ${this.prefix}-${max}`,
      );
    return out;
  }

  private numberOf(id: string): number {
    return Number(id.slice(this.prefix.length + 1));
  }

  /** Обязательные поля записи и ровно одно из Погашает / Триггер. */
  static checkFields(e: DebtEntry, required: readonly string[]): string[] {
    const out = required
      .filter((name) => !e.fields.has(name))
      .map((name) => `${e.id}: нет поля ${name}`);
    const owner = e.fields.has('Погашает');
    const trigger = e.fields.has('Триггер');
    if (owner && trigger)
      out.push(`${e.id}: оба поля Погашает и Триггер — нужно одно`);
    if (!owner && !trigger) out.push(`${e.id}: нет поля Погашает или Триггер`);
    return out;
  }
}
