// Модуль и записи для тестов `SqliteStore`: репозиторий — свой `SqliteWrite`,
// таблица `rec(uuid, version)` и сверка версии запросом.
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import * as v from 'valibot';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import { VersionConflict } from '../uow/repository';
import type { SqliteWrite } from './sqlite-store';

export const AT = Date.UTC(2026, 11, 26);

export const event = <P extends v.GenericSchema>(
  payload: P,
  exposed = true,
) => ({
  label: 'Событие',
  description: 'Событие склада.',
  exposed,
  payload,
});

export const RecEvents = EventDef.define('shop.rec', {
  changed: event(v.object({ text: F.string('текст') })),
  closed: event(v.object({ text: F.string('текст') })),
  noted: event(v.object({ text: F.string('текст') }), false),
});

export const moduleOf = (
  events: Record<string, EventDef>,
  external = false,
) => {
  const aggregate = AggregateDef.define({
    name: 'rec',
    label: 'Запись',
    description: 'Запись склада.',
    state: v.object({ ...BaseEntityFields }),
    events,
    errors: ErrorDef.define('REC', {}),
  });
  const module = ModuleDef.define({
    name: 'shop',
    label: 'Склад',
    description: 'Модуль склада.',
    external,
    dependsOn: [],
    aggregates: [aggregate],
    useCases: [],
    reactions: [],
    jobs: [],
  });
  return { module, aggregate };
};

export const { module: ShopModuleDef, aggregate: RecArDef } =
  moduleOf(RecEvents);

/** Договор склада у подписчиков: те же имена, свои Def. */
export const ContractEvents = EventDef.define('shop.rec', {
  changed: event(v.object({ text: F.string('текст') })),
  closed: event(v.object({ text: F.string('текст') })),
});

export const { module: ContractModuleDef } = moduleOf(ContractEvents, true);

export const envelope = (
  n: number | string,
  text = 'задача',
  name: string = RecEvents.changed.name,
  aggregate = 1,
  at = AT,
): EventEnvelope =>
  ({
    name,
    payload: { text },
    eventId: typeof n === 'string' ? n : testUuid(n),
    occurredAt: at,
    aggregateId: testUuid(aggregate),
    cause: { kind: 'request', requestId: `r-${n}` },
    correlationId: `c-${n}`,
  }) as EventEnvelope;

/** Модуль с секретом в событии — в базу такое не пишется. */
export const SecretEvents = EventDef.define('shop.rec', {
  changed: event(v.object({ text: F.secret(v.string()) }), false),
});

export const { module: SecretModuleDef } = moduleOf(SecretEvents);

/**
 * Запись версии `to` поверх `from` (`undefined` — новая запись); версия в файле
 * другая — `VersionConflict`.
 */
export const put =
  (uuid: string, from: number | undefined, to: number): SqliteWrite =>
  (db) => {
    db.run(
      'CREATE TABLE IF NOT EXISTS rec (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL)',
    );
    const { changes } =
      from === undefined
        ? db.query('INSERT OR IGNORE INTO rec VALUES (?, ?)').run(uuid, to)
        : db
            .query('UPDATE rec SET version = ? WHERE uuid = ? AND version = ?')
            .run(to, uuid, from);
    if (changes === 0) throw new VersionConflict(RecArDef, uuid);
  };

/** Запрос к файлу мимо базы; файла или таблицы нет — пусто. */
export function rows<T>(path: string, sql: string): T[] {
  if (!existsSync(path)) return [];
  const db = new Database(path);
  try {
    return db.query<T, []>(sql).all();
  } catch (error) {
    if (String(error).includes('no such table')) return [];
    throw error;
  } finally {
    db.close();
  }
}

export const records = (path: string) =>
  rows<{ uuid: string; version: number }>(
    path,
    'SELECT uuid, version FROM rec ORDER BY uuid',
  );

export const eventIds = (path: string) =>
  rows<{ id: string }>(
    path,
    'SELECT event_id AS id FROM dmg_event ORDER BY seq',
  ).map((r) => r.id);
