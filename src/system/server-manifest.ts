import * as v from 'valibot';
import type { Parsed } from './input-file';

const NAME = /^[a-z0-9][a-z0-9.-]*$/;
/** Каталог страниц приложения рядом с этим файлом не создать */
const MAP_FILE = 'index.html';
const NOT_BLANK = 'непустая строка';
const PORT_RANGE = 'порт от 1 до 65535';

const filled = (value: string) => value.trim() !== '';
const flag = v.optional(v.literal(true, 'true или без поля'));
const text = v.pipe(v.string(NOT_BLANK), v.check(filled, NOT_BLANK));
// Имя становится путём файла и ссылкой страницы.
const name = v.pipe(
  v.string('имя — строкой'),
  v.check(filled, NOT_BLANK),
  v.regex(NAME, 'имя: строчные латинские буквы, цифры, «-» и «.»'),
);
const port = v.pipe(
  v.number('порт — число, без кавычек'),
  v.integer('порт — целое число'),
  v.minValue(1, PORT_RANGE),
  v.maxValue(65535, PORT_RANGE),
);
const portKey = v.pipe(
  v.string(),
  v.check(
    (key) => /^[1-9]\d{0,4}$/.test(key) && Number(key) <= 65535,
    'номер порта — от 1 до 65535',
  ),
);
const sitePath = v.pipe(
  v.string('путь — строкой'),
  v.startsWith('/', 'путь начинается с «/»'),
);

const site = v.strictObject({
  domain: name,
  paths: v.array(sitePath, 'ожидался список путей'),
  open: flag,
});

const instance = v.strictObject({
  app: v.optional(name),
  title: v.optional(text),
  description: v.optional(text),
  graph: v.optional(name),
  processes: v.optional(
    v.record(name, v.array(port, 'список портов; портов нет — []')),
  ),
  sites: v.optional(v.array(site, 'ожидался список')),
  needs: v.optional(v.array(name, 'ожидался список')),
  retiring: flag,
});

const manifest = v.strictObject({
  name,
  instances: v.record(name, instance),
  external: v.optional(v.record(name, text)),
  ports: v.optional(v.record(portKey, text)),
});

/** Манифест сервера: что на нём стоит (D-192) */
export type ServerManifest = v.InferOutput<typeof manifest>;

/**
 * Значение из файла — манифест или все отказы сразу: сначала форма, затем
 * согласованность имён, портов и адресов.
 * @see src/system/server-manifest.test.ts
 */
export function parseServerManifest(value: unknown): Parsed<ServerManifest> {
  const errors: string[] = [];
  checkShape(manifest, value, [], errors);
  if (isRecord(value)) checkRules(value, errors);
  // Ошибок нет — значение прошло схему, а преобразований в ней нет.
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: value as ServerManifest };
}

/** Части схемы, по которым идёт обход */
type Schema = v.GenericSchema & {
  readonly entries?: Readonly<Record<string, Schema>>;
  readonly key?: Schema;
  readonly value?: Schema;
  readonly item?: Schema;
  readonly wrapped?: Schema;
  readonly message?: unknown;
};

type Json = Readonly<Record<string, unknown>>;

/**
 * Обход схемы вместо `v.safeParse` целиком: valibot принимает `[]` за пустой
 * объект, называет только первое лишнее поле и молча выбрасывает из `record`
 * ключи `constructor`, `prototype`, `__proto__`.
 */
function checkShape(
  schema: Schema,
  value: unknown,
  path: readonly string[],
  errors: string[],
): void {
  const refuse = (reason: string, at: readonly string[] = path) => {
    errors.push(`${at.join('.') || 'манифест'} — ${reason}`);
  };
  const { entries, key, value: values, item, wrapped } = schema;
  if (wrapped) {
    checkShape(wrapped, value, path, errors);
  } else if (item) {
    if (!Array.isArray(value)) {
      refuse(String(schema.message));
      return;
    }
    for (const [index, element] of value.entries()) {
      checkShape(item, element, [...path, String(index)], errors);
    }
  } else if (entries || values) {
    if (!isRecord(value)) {
      refuse('ожидался объект');
      return;
    }
    if (entries) {
      checkFields(entries, value, path, errors);
    } else if (key && values) {
      for (const [entry, content] of Object.entries(value)) {
        checkShape(key, entry, [...path, entry], errors);
        checkShape(values, content, [...path, entry], errors);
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
): void {
  for (const [field, expected] of Object.entries(entries)) {
    const at = [...path, field];
    if (Object.hasOwn(value, field)) {
      checkShape(expected, value[field], at, errors);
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

interface Instance {
  readonly key: string;
  readonly app: string;
  readonly at: string;
  readonly fields: Json;
  /** `false` — вместо объекта записано другое, и это уже названо */
  readonly written: boolean;
}

/**
 * Читает и негодное по форме значение: берёт только то, что вышло нужного
 * типа, чтобы один промах не давал второго отказа.
 */
function checkRules(root: Json, errors: string[]): void {
  const instances: Instance[] = entriesOf(root.instances).map(([key, raw]) => {
    const written = isRecord(raw);
    const fields = written ? raw : {};
    const app = typeof fields.app === 'string' ? fields.app : key;
    return { key, app, at: `instances.${key}`, fields, written };
  });
  if (isRecord(root.instances) && instances.length === 0) {
    errors.push('instances — нет ни одного экземпляра');
  }
  const apps = new Set(instances.map(({ app }) => app));
  for (const [external] of entriesOf(root.external)) {
    if (apps.has(external)) {
      errors.push(`external.${external} — так уже зовут приложение`);
    }
  }
  checkNames(instances, errors);
  checkTaken(root, instances, errors);
  checkNeeds(root, instances, apps, errors);
}

/** Имя приложения и название: откуда берётся и чему мешает */
function checkNames(instances: readonly Instance[], errors: string[]): void {
  for (const { app, at, fields, written } of instances) {
    if (app === MAP_FILE) {
      const field = fields.app === MAP_FILE ? `${at}.app` : at;
      errors.push(`${field} — «${MAP_FILE}» занято файлом карты`);
    }
    if (Object.hasOwn(fields, 'graph') && Object.hasOwn(fields, 'title')) {
      errors.push(
        `${at}.title — лишнее: у приложения с графом название берётся из графа`,
      );
    }
    if (
      Object.hasOwn(fields, 'graph') &&
      Object.hasOwn(fields, 'description')
    ) {
      errors.push(
        `${at}.description — лишнее: у приложения с графом пояснение берётся из графа`,
      );
    }
    // Одно из полей есть — точно или с опечаткой, а опечатка уже названа.
    const sourced = Object.keys(fields).some(
      (field) => similar(field, ['graph', 'title']) !== undefined,
    );
    if (written && !sourced) {
      errors.push(`${at}.title — нужно: графа нет, название взять неоткуда`);
    }
  }
}

/** Порт, процесс и адрес на сервере — по одному хозяину */
function checkTaken(
  root: Json,
  instances: readonly Instance[],
  errors: string[],
): void {
  const ports = new Map<number, string>(
    entriesOf(root.ports).map(([number, label]) => [
      Number(number),
      String(label),
    ]),
  );
  const processes = new Map<string, string>();
  const addresses = new Map<string, string>();
  for (const { key, at, fields } of instances) {
    for (const [process, list] of entriesOf(fields.processes)) {
      const where = `${at}.processes.${process}`;
      const owner = processes.get(process);
      if (owner !== undefined) {
        errors.push(`${where} — процесс уже записан у «${owner}»`);
      }
      processes.set(process, key);
      for (const number of listOf(list)) {
        if (typeof number !== 'number') continue;
        const holder = ports.get(number);
        if (holder !== undefined) {
          errors.push(`${where} — порт ${number} уже занят: ${holder}`);
        }
        ports.set(number, key);
      }
    }
    for (const entry of listOf(fields.sites)) {
      if (!isRecord(entry) || typeof entry.domain !== 'string') continue;
      for (const path of listOf(entry.paths)) {
        if (typeof path !== 'string') continue;
        const address = entry.domain + path;
        const owner = addresses.get(address);
        if (owner !== undefined) {
          errors.push(`${at}.sites — ${address} уже записан у «${owner}»`);
        }
        addresses.set(address, key);
      }
    }
  }
}

/** `needs` называет приложение или чужую службу, не себя и по разу */
function checkNeeds(
  root: Json,
  instances: readonly Instance[],
  apps: ReadonlySet<string>,
  errors: string[],
): void {
  // Негодный `external` уже назван: без него промахом выглядело бы всё.
  const known = root.external === undefined || isRecord(root.external);
  const targets = new Set([
    ...apps,
    ...entriesOf(root.external).map(([external]) => external),
  ]);
  for (const { app, at, fields } of instances) {
    const seen = new Set<string>();
    for (const need of listOf(fields.needs)) {
      if (typeof need !== 'string') continue;
      if (seen.has(need)) errors.push(`${at}.needs — повтор «${need}»`);
      else if (need === app) {
        errors.push(`${at}.needs — приложение нужно само себе`);
      } else if (known && !targets.has(need)) {
        const named = instances.find(({ key }) => key === need);
        const hint = named
          ? ` — приложение зовут «${named.app}»`
          : lookalike(similar(need, [...targets]));
        errors.push(
          `${at}.needs — «${need}» нет ни среди приложений, ни в external${hint}`,
        );
      }
      seen.add(need);
    }
  }
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function entriesOf(value: unknown): [string, unknown][] {
  return isRecord(value) ? Object.entries(value) : [];
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function lookalike(hint: string | undefined): string {
  return hint === undefined ? '' : ` — похоже на «${hint}»`;
}

/** Ближайшее из известных слов, не дальше двух правок */
function similar(word: string, known: readonly string[]): string | undefined {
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
