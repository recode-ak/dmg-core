/**
 * Операция над JSON-файлом с файлом исходящих отдельным процессом:
 * `bun stored-outbox.process.test-kit.ts <каталог> <before|after>`. Убивает
 * себя `SIGKILL`: `before` — после записи в JSON, до исходящего; `after` —
 * после исходящего, до `next`. Запись — `recs.json`, исходящие —
 * `outgoing.db`.
 */
import { join } from 'node:path';
import * as v from 'valibot';
import { Aggregate } from '#core/domain/aggregate/aggregate';
import type { StateOf } from '#core/domain/aggregate/aggregate.types';
import { BaseEntityFields } from '#core/kernel/fields/fields';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import type { Outbox } from '../events/outbox';
import { SqliteStore } from '../sqlite/sqlite-store';
import {
  AT,
  ContractEvents,
  ContractModuleDef,
  RecArDef,
  RecEvents,
  ShopModuleDef,
} from '../sqlite/sqlite-store.test-kit';
import { JsonFile } from '../storage/json-file';
import { type StoredRecord, VersionedRepository } from '../uow/repository';
import { UnitOfWork } from '../uow/unit-of-work';
import { route } from './route';
import { StoredOutbox } from './stored-outbox';

class Rec extends Aggregate<typeof RecArDef> {
  static create(uuid: string): Rec {
    return new Rec(RecArDef, {
      ...Rec.newState(uuid, AT),
    } as StateOf<typeof RecArDef>);
  }

  touch(): void {
    this.change(AT + 1, (_, emit) => {
      emit(RecEvents.changed.make({ text: 'задача' }));
      return ok();
    });
  }
}

const Rows = v.array(v.object(BaseEntityFields));

class RecJsonRepo extends VersionedRepository<Rec> {
  readonly aggregate = RecArDef;

  constructor(private readonly file: JsonFile) {
    super();
  }

  async rows() {
    const raw = await this.file.read();
    return raw === undefined ? [] : v.parse(Rows, raw);
  }

  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }

  protected async write(ar: Rec): Promise<void> {
    const { uuid, version } = ar;
    const row = { uuid, version, createdAt: AT, updatedAt: AT };
    await this.file.write([...(await this.rows()), row]);
  }
}

export const openOutgoing = (dir: string) =>
  new SqliteStore({
    path: join(dir, 'outgoing.db'),
    modules: [ShopModuleDef],
    clock: Date.now,
    outgoing: {
      modules: [ContractModuleDef],
      routes: [
        route(ContractEvents.changed, 'all'),
        route(ContractEvents.closed, 'all'),
      ],
    },
  });

export const openRecs = (dir: string) =>
  new RecJsonRepo(new JsonFile(join(dir, 'recs.json')));

/** Одна операция: новая запись `testUuid(n)` с событием. */
export async function operate(dir: string, n: number, outbox: Outbox) {
  const uow = new UnitOfWork({
    module: ShopModuleDef,
    outbox,
    clock: () => AT,
    trace: Trace.fromEvent({ eventId: `e-${n}`, correlationId: `c-${n}` }),
  });
  const rec = Rec.create(testUuid(n));
  rec.touch();
  uow.register(rec, openRecs(dir));
  const done = await uow.commit();
  if (!done.ok) throw new Error(done.error.code);
}

/** Outbox приложения: файл исходящих и шина процесса. */
export const storedOutbox = (
  store: ConstructorParameters<typeof StoredOutbox>[0]['store'],
  next: Outbox = { async put() {} },
) => new StoredOutbox({ store, next, logger: new MemoryLogger() });

const die = async (): Promise<never> => {
  process.kill(process.pid, 'SIGKILL');
  return new Promise<never>(() => {});
};

async function main(dir: string, mode: string) {
  const store = openOutgoing(dir);
  const outbox =
    mode === 'before'
      ? storedOutbox({
          modules: store.modules,
          outgoing: store.outgoing,
          commit: die,
        })
      : storedOutbox(store, { put: die });
  await operate(dir, 1, outbox);
}

if (import.meta.main) {
  const [dir = '', mode = ''] = process.argv.slice(2);
  await main(dir, mode);
}
