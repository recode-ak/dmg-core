import * as v from 'valibot';

/**
 * Строгая форма файлов, которые пишут для карты сервера: обход схемы и общие
 * поля манифеста и снимка.
 * @see src/system/server-manifest.test.ts
 */

const NAME = /^[a-z0-9][a-z0-9.-]*$/;
const NOT_BLANK = 'непустая строка';
const PORT_RANGE = 'порт от 1 до 65535';

const filled = (value: string) => value.trim() !== '';
export const flag = v.optional(v.literal(true, 'true или без поля'));
export const text = v.pipe(v.string(NOT_BLANK), v.check(filled, NOT_BLANK));
// Имя становится путём файла и ссылкой страницы.
export const name = v.pipe(
  v.string('имя — строкой'),
  v.check(filled, NOT_BLANK),
  v.regex(NAME, 'имя: строчные латинские буквы, цифры, «-» и «.»'),
);
export const port = v.pipe(
  v.number('порт — число, без кавычек'),
  v.integer('порт — целое число'),
  v.minValue(1, PORT_RANGE),
  v.maxValue(65535, PORT_RANGE),
);

export const sitePath = v.pipe(
  v.string('путь — строкой'),
  v.startsWith('/', 'путь начинается с «/»'),
);

/** Части схемы, по которым идёт обход */
type Schema = v.GenericSchema & {
  readonly entries?: Readonly<Record<string, Schema>>;
  readonly key?: Schema;
  readonly value?: Schema;
  readonly item?: Schema;
  readonly wrapped?: Schema;
  readonly message?: unknown;
};

export type Json = Readonly<Record<string, unknown>>;

/**
 * Обход схемы вместо `v.safeParse` целиком: valibot принимает `[]` за пустой
 * объект, называет только первое лишнее поле и молча выбрасывает из `record`
 * ключи `constructor`, `prototype`, `__proto__`.
 */
export function checkShape(
  schema: Schema,
  value: unknown,
  path: readonly string[],
  errors: string[],
  root: string,
): void {
  const refuse = (reason: string, at: readonly string[] = path) => {
    errors.push(`${at.join('.') || root} — ${reason}`);
  };
  const { entries, key, value: values, item, wrapped } = schema;
  if (wrapped) {
    checkShape(wrapped, value, path, errors, root);
  } else if (item) {
    if (!Array.isArray(value)) {
      refuse(String(schema.message));
      return;
    }
    for (const [index, element] of value.entries()) {
      checkShape(item, element, [...path, String(index)], errors, root);
    }
  } else if (entries || values) {
    if (!isRecord(value)) {
      refuse('ожидался объект');
      return;
    }
    if (entries) {
      checkFields(entries, value, path, errors, root);
    } else if (key && values) {
      for (const [entry, content] of Object.entries(value)) {
        checkShape(key, entry, [...path, entry], errors, root);
        checkShape(values, content, [...path, entry], errors, root);
      }
    }
  } else {
    const result = v.safeParse(schema, value, { abortPipeEarly: true });
    if (!result.success) refuse(result.issues[0].message);
  }
}

/** Поля объекта: обязательные на месте, лишние — все и с подсказкой */
function checkFields(
  entries: Readonly<Record<string, Schema>>,
  value: Json,
  path: readonly string[],
  errors: string[],
  root: string,
): void {
  for (const [field, expected] of Object.entries(entries)) {
    const at = [...path, field];
    if (Object.hasOwn(value, field)) {
      checkShape(expected, value[field], at, errors, root);
    } else if (expected.type !== 'optional') {
      errors.push(`${at.join('.')} — поле обязательно`);
    }
  }
  for (const field of Object.keys(value)) {
    if (Object.hasOwn(entries, field)) continue;
    const hint = lookalike(similar(field, Object.keys(entries)));
    errors.push(`${[...path, field].join('.')} — нет такого поля${hint}`);
  }
}

export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function entriesOf(value: unknown): [string, unknown][] {
  return isRecord(value) ? Object.entries(value) : [];
}

export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function lookalike(hint: string | undefined): string {
  return hint === undefined ? '' : ` — похоже на «${hint}»`;
}

/** Ближайшее из известных слов, не дальше двух правок */
export function similar(
  word: string,
  known: readonly string[],
): string | undefined {
  let best: string | undefined;
  let bestDistance = 3;
  for (const candidate of known) {
    const distance = editDistance(word, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/** Расстояние Левенштейна */
function editDistance(from: string, to: string): number {
  let row = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      const replace = (row[j - 1] ?? 0) + (from[i - 1] === to[j - 1] ? 0 : 1);
      next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, replace);
    }
    row = next;
  }
  return row[to.length] ?? 0;
}
