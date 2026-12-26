// Писатель базы вторым процессом: `bun <файл> <база> <имя> <сколько>` — столько
// раз увеличивает версию одной записи вместе с событием.
import { Database, SQLiteError } from 'bun:sqlite';
import { testUuid } from '#core/testing/test-uuid';
import { VersionConflict } from '../uow/repository';
import { SqliteStore } from './sqlite-store';
import { envelope, put, ShopModuleDef } from './sqlite-store.test-kit';

const [path = '', name = '', count = '0'] = process.argv.slice(2);
const store = new SqliteStore({
  path,
  modules: [ShopModuleDef],
  clock: Date.now,
});
const uuid = testUuid(1);

for (let i = 0; i < Number(count); i++) {
  await incremented(`${name}-${i}`);
  // Пауза перемешивает писателей.
  await Bun.sleep(Math.random() * 4);
}

/** Конфликт версии и занятый файл — повтор: не записано ничего. */
async function incremented(eventId: string): Promise<void> {
  for (;;) {
    try {
      const from = version();
      await store.commit([put(uuid, from, from + 1)], [envelope(eventId)]);
      return;
    } catch (error) {
      if (error instanceof VersionConflict) continue;
      if (error instanceof SQLiteError && error.code === 'SQLITE_BUSY')
        continue;
      throw error;
    }
  }
}

function version(): number {
  const db = new Database(path);
  try {
    return (
      db.query<{ version: number }, []>('SELECT version FROM rec').get()
        ?.version ?? 0
    );
  } finally {
    db.close();
  }
}
