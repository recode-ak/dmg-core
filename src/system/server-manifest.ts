import * as v from 'valibot';
import type { Parsed } from './input-file';
import {
  checkShape,
  entriesOf,
  flag,
  isRecord,
  type Json,
  listOf,
  lookalike,
  name,
  port,
  similar,
  sitePath,
  text,
} from './shape';

/** Каталог страниц приложения рядом с этим файлом не создать */
const MAP_FILE = 'index.html';

const portKey = v.pipe(
  v.string(),
  v.check(
    (key) => /^[1-9]\d{0,4}$/.test(key) && Number(key) <= 65535,
    'номер порта — от 1 до 65535',
  ),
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

/** Схема файла; открыта тесту, что образец заполняет каждое поле */
export const MANIFEST_SHAPE = v.strictObject({
  name,
  instances: v.record(name, instance),
  external: v.optional(v.record(name, text)),
  ports: v.optional(v.record(portKey, text)),
});

/** Манифест сервера: что на нём стоит (D-192) */
export type ServerManifest = v.InferOutput<typeof MANIFEST_SHAPE>;

/**
 * Значение из файла — манифест или все отказы сразу: сначала форма, затем
 * согласованность имён, портов и адресов.
 * @see src/system/server-manifest.test.ts
 */
export function parseServerManifest(value: unknown): Parsed<ServerManifest> {
  const errors: string[] = [];
  checkShape(MANIFEST_SHAPE, value, [], errors, 'манифест');
  if (isRecord(value)) checkRules(value, errors);
  // Ошибок нет — значение прошло схему, а преобразований в ней нет.
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: value as ServerManifest };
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
  const names = new Set(instances.map(({ key }) => key));
  for (const [external] of entriesOf(root.external)) {
    if (apps.has(external)) {
      errors.push(`external.${external} — так уже зовут приложение`);
    } else if (names.has(external)) {
      errors.push(`external.${external} — так уже зовут экземпляр`);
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
