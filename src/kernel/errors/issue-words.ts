import * as v from 'valibot';

type Issue = v.BaseIssue<unknown>;

const EMPTY = 'Поле не заполнено';
const NO_FIT = 'Значение не подходит';

/** Вид значения по слову valibot: «нужен …» и «подходит …». */
const KINDS = new Map<string, { need: string; fit: string }>([
  ['string', { need: 'Нужен текст', fit: 'текст' }],
  ['number', { need: 'Нужно число', fit: 'число' }],
  [
    'boolean',
    {
      need: 'Нужен ответ да/нет (true, false)',
      fit: 'ответ да/нет (true, false)',
    },
  ],
  ['Object', { need: 'Нужен объект с полями', fit: 'объект с полями' }],
  ['Array', { need: 'Нужен список', fit: 'список' }],
  ['Date', { need: 'Нужна дата', fit: 'дата' }],
]);

/** Проверки, чей текст не зависит от требования схемы. */
const FORMATS = new Map<string, string>([
  ['integer', 'Нужно целое число'],
  ['uuid', 'Нужен идентификатор записи (uuid)'],
  ['email', 'Нужен адрес электронной почты'],
  ['url', 'Нужна ссылка'],
  [
    'iso_timestamp',
    'Нужны день и время с поясом, например 2027-06-01T09:00:00Z',
  ],
]);

const LIMITS = new Map<string, string>([
  ['min_value', 'не меньше'],
  ['max_value', 'не больше'],
  ['gt_value', 'больше'],
  ['lt_value', 'меньше'],
  ['min_length', 'не меньше'],
  ['max_length', 'не больше'],
  ['length', 'ровно'],
]);

const DAY_LIMITS = new Map<string, string>([
  ['min_value', 'не раньше'],
  ['max_value', 'не позже'],
]);

/** Значение литерала в `expected`: строка в кавычках, число, да/нет. */
const LITERAL = /^(?:"(.*)"|(-?\d+(?:\.\d+)?|true|false))$/;

/**
 * Русские слова ядра о проблеме разбора: что подано не так и чего ждёт поле.
 * Из проблемы берутся тип проверки, ожидаемый вид и числовой предел; введённое
 * — только как вид («а не текст») и длина для выбора слов. Закрытому полю
 * литералы и варианты схемы не называются (D-124). Проверку, о которой ядро не
 * знает, чего она ждёт, объясняет только текст автора.
 */
export class IssueWords {
  private constructor() {}

  static of(issue: Issue, closed: boolean): string {
    return issue.kind === 'schema'
      ? IssueWords.schema(issue, closed)
      : IssueWords.check(issue, closed);
  }

  private static schema(issue: Issue, closed: boolean): string {
    const { type, expected, input } = issue;
    // Лишнее поле строгого объекта; сам `v.never` ничего не объясняет.
    if (expected === 'never') {
      return type === 'never' ? NO_FIT : 'Такого поля нет';
    }
    // Пропущенный ключ и `null` у ключа; элемент списка — не «поле», а у
    // различителя `variant` полезнее перечень.
    const missing = input === undefined || input === null;
    if (
      missing &&
      type !== 'variant' &&
      issue.path?.at(-1)?.type === 'object'
    ) {
      return EMPTY;
    }
    return IssueWords.expected(issue, closed);
  }

  /** `expected` вида `string` или `("a" | 2)`: виды либо значения. */
  private static expected(issue: Issue, closed: boolean): string {
    const { expected, input, type } = issue;
    const tokens = (expected?.replace(/^\((.*)\)$/, '$1') ?? '')
      .split(' | ')
      .filter((token) => token !== 'null' && token !== 'undefined');
    const kinds = tokens.flatMap((token) => KINDS.get(token) ?? []);
    const values = tokens.flatMap((token) => {
      const found = LITERAL.exec(token);
      return found ? [found[1] ?? found[2] ?? ''] : [];
    });
    if (tokens.length === 0) return NO_FIT;
    if (values.length === tokens.length) {
      if (closed) return NO_FIT;
      return values.length === 1
        ? `Подходит только значение ${values[0]}`
        : `Нужно одно из значений: ${values.join(', ')}`;
    }
    if (kinds.length !== tokens.length) return NO_FIT;
    // Все варианты объединения ждут вид поданного: «нужен текст, а не текст»
    // ничего не сказало бы.
    if (type === 'union' && tokens.includes(IssueWords.kindOf(input))) {
      return NO_FIT;
    }
    const [only] = kinds;
    if (kinds.length === 1 && only) {
      // Ждали текст и получили не тот текст — это объединение, оно выше.
      return typeof input === 'string' ? `${only.need}, а не текст` : only.need;
    }
    const names = kinds.map((kind) => kind.fit);
    return `Подходит ${names.slice(0, -1).join(', ')} или ${names.at(-1)}`;
  }

  private static check(issue: Issue, closed: boolean): string {
    const { type, input, requirement } = issue;
    if (type === 'iso_date') return IssueWords.day(issue);
    const list = Array.isArray(input);
    // Длину valibot проверяет только у строки и списка.
    if (type === 'non_empty' || (type === 'min_length' && requirement === 1)) {
      return list ? 'Список пуст: нужно хотя бы одно значение' : EMPTY;
    }
    if (type === 'safe_integer') {
      return Number.isInteger(input)
        ? 'Число вне допустимых пределов'
        : 'Нужно целое число';
    }
    const limit = LIMITS.get(type);
    // Предел дня — строка `ГГГГ-ММ-ДД`; закрытому полю он не называется.
    const dayLimit = DAY_LIMITS.get(type);
    if (dayLimit !== undefined && IssueWords.isDay(requirement)) {
      return closed ? NO_FIT : `Нужен день ${dayLimit} ${requirement}`;
    }
    // Предел-дата и прочий нечисловой предел — литерал схемы.
    if (limit === undefined || typeof requirement !== 'number') {
      return FORMATS.get(type) ?? NO_FIT;
    }
    if (type.endsWith('_value')) return `Нужно число ${limit} ${requirement}`;
    const what = list ? 'Значений' : 'Символов';
    return `${what} должно быть ${limit} ${requirement}`;
  }

  /** `v.isoDate()` и `F.day`: пусто, дня нет в календаре, не тот вид. */
  private static day(issue: Issue): string {
    if (issue.input === '') return EMPTY;
    // Вид годен, а проверка не прошла — сверка календаря `F.day`.
    return IssueWords.isDay(issue.input)
      ? 'Такого дня нет в календаре'
      : 'Нужен день в виде ГГГГ-ММ-ДД';
  }

  private static isDay(value: unknown): value is string {
    return typeof value === 'string' && v.ISO_DATE_REGEX.test(value);
  }

  /** Вид поданного словом valibot; `null` и прочее — пустая строка. */
  private static kindOf(input: unknown): string {
    if (Array.isArray(input)) return 'Array';
    if (input instanceof Date) return 'Date';
    if (typeof input === 'object') return input === null ? '' : 'Object';
    return typeof input;
  }
}
