// Проба Ф3б: набросок StoredOutbox над настоящим SqliteStore.
// Запуск из корня репо: bun work/works/2026-12-26-scale-bus/probes/stored/outbox.ts
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.env.REPO ?? process.cwd();
const { SqliteStore } = await import(`${root}/src/app/sqlite/sqlite-store.ts`);
const kit = await import(`${root}/src/app/sqlite/sqlite-store.test-kit.ts`);
const { route } = await import(`${root}/src/app/feed/route.ts`);
const { Lock } = await import(`${root}/src/app/uow/lock.ts`);
const { envelope, ShopModuleDef, ContractModuleDef, ContractEvents } = kit;

type Put = { put(e: readonly any[]): Promise<void> };
class Sketch implements Put {
  readonly order = new Lock();
  readonly errors: string[] = [];
  constructor(readonly store: any, readonly next: Put) {}
  async put(events: readonly any[]) {
    const stored = this.store.commit([], events).then(
      () => undefined,
      (e: Error) => e,
    );
    await this.order.run(async () => {
      const error = await stored;
      if (error) this.errors.push(error.message);
      await this.next.put(events);
    });
  }
}

const dir = mkdtempSync(join(tmpdir(), 'stored-'));
const open = (name: string) =>
  new SqliteStore({
    path: join(dir, name),
    modules: [ShopModuleDef],
    clock: Date.now,
    outgoing: {
      modules: [ContractModuleDef],
      routes: [route(ContractEvents.changed, 'all'), route(ContractEvents.closed, 'all')],
    },
  });
const ms = (from: number) => Math.round(performance.now() - from);

try {
  { // 1. Цена одного put
    const box = new Sketch(open('cost.db'), { put: async () => {} });
    await box.put([envelope(1)]);
    const from = performance.now();
    for (let i = 2; i <= 101; i++) await box.put([envelope(i)]);
    console.log('1. 100 put подряд, мс:', ms(from));
  }
  { // 2. Файл занят 3 с: сроки не складываются, next позван по порядку
    const seen: string[] = [];
    const store = open('busy.db');
    const box = new Sketch(store, { put: async (e) => void seen.push(e[0].eventId.slice(-3)) });
    await box.put([envelope(1)]);
    const other = new Database(join(dir, 'busy.db'));
    other.run('BEGIN IMMEDIATE');
    setTimeout(() => other.run('COMMIT'), 3000);
    const from = performance.now();
    await Promise.all([2, 3, 4, 5].map((n) => box.put([envelope(n)])));
    console.log('2. занят 3 с, четыре put, мс:', ms(from), 'next:', seen.join(), 'ошибки:', box.errors);
    await Bun.sleep(1200);
    await box.put([envelope(6)]);
    console.log('   в файле после:', (await store.pending(100)).length);
  }
  { // 3. next ждёт операцию, которая сама кладёт событие
    const store = open('nested.db');
    let depth = 0;
    const box: Sketch = new Sketch(store, {
      put: async () => {
        if (depth++ === 0) await box.put([envelope(2)]);
      },
    });
    const done = await Promise.race([box.put([envelope(1)]).then(() => 'кончился'), Bun.sleep(1000).then(() => 'ВИСИТ')]);
    console.log('3. next ждёт вложенный put:', done);
  }
  { // 4. Та же база, что у репозитория: событие уже в ней
    const store = open('same.db');
    const box = new Sketch(store, { put: async () => {} });
    await store.commit([], [envelope(1)]);
    await box.put([envelope(1)]);
    console.log('4. та же база:', box.errors, 'событий:', (await store.pending(9)).length);
  }
  { // 5. Одно негодное в партии
    const store = open('bad.db');
    const box = new Sketch(store, { put: async () => {} });
    await box.put([envelope(1), { ...envelope(2), payload: { text: 1n } }, envelope(3)]);
    console.log('5. негодное в середине:', box.errors, 'в файле:', (await store.pending(9)).length);
  }
  { // 6. Открыта без outgoing после отдававшей
    await open('memory.db').commit([], [envelope(1)]);
    const bare = new SqliteStore({ path: join(dir, 'memory.db'), modules: [ShopModuleDef], clock: Date.now });
    const box = new Sketch(bare, { put: async () => {} });
    await box.put([envelope(2)]);
    console.log('6. без outgoing:', box.errors);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
