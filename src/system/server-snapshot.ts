import * as v from 'valibot';
import type { Parsed } from './input-file';
import type { ServerManifest } from './server-manifest';
import {
  checkShape,
  entriesOf,
  isRecord,
  lookalike,
  name,
  port,
  similar,
  sitePath,
  text,
} from './shape';

/**
 * Всё, чем может быть версия. Прочее — отказ: строка из `package.json` вида
 * `git+ssh://…` или ошибка git с путём ушла бы на страницу.
 */
const VERSION =
  /^(v?\d+\.\d+\.\d+|[0-9a-f]{7,12}|\d+\.\d+\.\d+ · [0-9a-f]{7,12}|[a-z][a-z0-9-]* v\d+\.\d+\.\d+)$/;
const VERSION_RULE =
  'версия: «0.29.0», «v0.26.0», короткий SHA, «0.29.0 · 9833670e» или «dmg-core v0.34.0»';
// Момент, а не день: он стоит на странице и идёт в сеть.
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const DATE_RULE = 'дата ISO: «2030-01-02T03:04:05Z»';

const version = v.pipe(v.string(VERSION_RULE), v.regex(VERSION, VERSION_RULE));
const ports = v.array(port, 'ожидался список');
// Имя процесса — как на сервере: лишний там зовут как угодно, и это
// расхождение, а не негодный файл.
const versions = v.record(name, version);

/** Схема файла; открыта тесту, что образец заполняет каждое поле */
export const SNAPSHOT_SHAPE = v.strictObject({
  at: v.pipe(
    v.string(DATE_RULE),
    v.regex(MOMENT, DATE_RULE),
    v.check((at) => !Number.isNaN(Date.parse(at)), DATE_RULE),
  ),
  processes: v.record(text, v.boolean('true или false')),
  ports,
  outside: ports,
  sites: v.array(
    v.strictObject({
      domain: text,
      paths: v.array(sitePath, 'ожидался список путей'),
    }),
    'ожидался список',
  ),
  watched: v.array(text, 'ожидался список'),
  versions,
  clients: v.record(name, versions),
  packages: v.record(name, versions),
});

/** Снимок сервера: что на нём есть на самом деле; пишет его скрипт проекта */
export type ServerSnapshot = v.InferOutput<typeof SNAPSHOT_SHAPE>;

/**
 * Значение из файла — снимок или все отказы сразу: форма, затем порты и имена
 * экземпляров по манифесту.
 * @see src/system/server-snapshot.test.ts
 */
export function parseServerSnapshot(
  value: unknown,
  manifest: ServerManifest,
): Parsed<ServerSnapshot> {
  const errors: string[] = [];
  checkShape(SNAPSHOT_SHAPE, value, [], errors, 'снимок');
  if (isRecord(value)) {
    checkOutside(value.ports, value.outside, errors);
    checkInstances(value, manifest, errors);
  }
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: value as ServerSnapshot };
}

/** Открытое наружу — часть слушающих */
function checkOutside(
  listened: unknown,
  outside: unknown,
  errors: string[],
): void {
  if (!Array.isArray(listened) || !Array.isArray(outside)) return;
  for (const [index, number] of outside.entries()) {
    if (typeof number === 'number' && !listened.includes(number)) {
      errors.push(`outside.${index} — порта ${number} нет в ports`);
    }
  }
}

/**
 * Версии, клиенты и пакеты называют только экземпляры манифеста; соседом
 * клиента бывает и имя из `external` — он на другом сервере.
 */
function checkInstances(
  root: Readonly<Record<string, unknown>>,
  manifest: ServerManifest,
  errors: string[],
): void {
  const instances = Object.keys(manifest.instances);
  const neighbours = [...instances, ...Object.keys(manifest.external ?? {})];
  const check = (path: string, record: unknown, known = instances) => {
    for (const [instance] of entriesOf(record)) {
      if (known.includes(instance)) continue;
      const hint = lookalike(similar(instance, known));
      errors.push(
        `${path}.${instance} — такого экземпляра нет в манифесте${hint}`,
      );
    }
  };
  check('versions', root.versions);
  check('clients', root.clients);
  for (const [client, named] of entriesOf(root.clients)) {
    check(`clients.${client}`, named, neighbours);
  }
  check('packages', root.packages);
}
