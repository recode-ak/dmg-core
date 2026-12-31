---
covers:
  - src/app/sqlite/sqlite-store.ts
  - src/app/sqlite/sqlite-repository.ts
  - src/app/sqlite/sqlite-file.ts
  - src/app/uow/unit-of-work.ts
  - src/testing/example/backend/todo/infra/task.sqlite-repo.ts
verified: 88e33c2c
---

# База модуля

**Назначение:** как положить записи модуля и события о них в SQLite: выбор, сборка, репозиторий, тесты, выкатка и бэкап.

---

## 1. База или JSON

| Нужно | Бери |
|---|---|
| событие вместе с записью, несколько процессов над данными, история событий | базу (`SqliteStore`) |
| править записи руками, простоту | JSON-репозиторий ([repo.md](./repo.md)) |

Агрегаты модуля лежат в одной базе; агрегаты одной операции — из одной базы или все без неё, иначе исключение при регистрации. Событие JSON-модуля соседям отдаёт `StoredOutbox` и может потерять ([external-events-publish.md](./external-events-publish.md) §3).

## 2. Сборка

```ts
import { join } from 'node:path';
import { SqliteStore } from 'dmg-core/app/sqlite';

const store = new SqliteStore({
  path: join(dataDir, 'todo.db'), // файл и каталог появятся при первой записи
  modules: [TodoModuleDef], // чьи агрегаты и события
  clock,
  // outgoing: { modules, routes } — отдавать соседям
  // keep: 'forever' — события не стираются, таблица — история
});
const tasks = new TaskSqliteRepo(store); // фабрика модуля получает репозиторий
```

- `Outbox` приложения зовётся после фиксации: его сбой — `error` в лог, а не отказ операции.
- `F.secret` в любом событии модуля — отказ сборки: таблица хранит все события. Агрегат с именем на `dmg_` — тоже отказ.
- Без `outgoing` все события сразу `own`; включил — наружу идёт записанное с этого момента. База помнит `outgoing` и `keep`: открытая без них — отказ (перестать отдавать — `outgoing: { modules: [], routes: [] }`). Всем процессам — одно объявление: стоит новой версии с `outgoing` или `keep` открыть базу, хотя бы на чтение, и прежняя откажет.
- **Первое открытие базы пишет в неё, даже чтение:** заводит таблицы `dmg_meta` и `dmg_event`, поэтому ему нужен замок записи. Прежний код продукта такую базу читает и пишет.
- Занятый файл ждём до 2 с — короче, чем клиент ждёт ответа (3 с), — затем исключение SQLite `database is locked`. Не настраивается.
- Стёртое из записи затирается и в файле (`secure_delete`), **если его журнал не WAL** (D-179). Но при перестройке страницы изредка остаётся обрывок — до `VACUUM`: «в файле не найти» не обещай; кому нельзя и обрывка — `VACUUM` при остановленном процессе (D-191). Режим журнала живёт в самом файле, пакет его не меняет: базу, лежащую в WAL, сперва переведи при остановленном процессе — `PRAGMA journal_mode = DELETE`. Слова в полях событий остаются в `dmg_event` до срока, с `keep` — всегда.
- `path: ':memory:'` — база в памяти, для стендов.

## 3. Репозиторий

Образец — [task.sqlite-repo.ts](../../src/testing/example/backend/todo/infra/task.sqlite-repo.ts): таблица с именем агрегата, `uuid`, `version`, `state` и столбцы-ключи; `super(Def, store, schema, restore)`. `gen aggregate` создаёт JSON-репозиторий: репозиторий в базе и его тест пиши по образцу, порт и фейк — прежние.

```ts
import { type SqliteColumns, SqliteRepository, type SqliteStore } from 'dmg-core/app/sqlite';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS "task" (
    uuid TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    owner TEXT NOT NULL,
    assignee TEXT,
    state TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS task_owner ON "task" (owner);
`;

class OwnedTaskRepo extends SqliteRepository<typeof TaskArDef, TaskAr> {
  constructor(store: SqliteStore) {
    super(TaskArDef, store, SCHEMA, TaskAr.restore);
  }

  async findActiveByOwner(ownerId: string): Promise<TaskAr[]> {
    const owned = await this.found('WHERE owner = ? ORDER BY rowid', ownerId);
    return owned.filter((task) => task.isActive()); // признак — вопросом Ar
  }

  /** Страница списка и сколько у владельца всего. */
  async pageByOwner(ownerId: string, limit: number, offset: number) {
    const page = await this.foundReadable(
      'WHERE owner = ? ORDER BY rowid LIMIT ? OFFSET ?',
      ownerId,
      limit,
      offset,
    );
    const [row] = await this.rows<{ n: number }>(
      'SELECT count(*) AS n FROM "task" WHERE owner = ?',
      ownerId,
    );
    return { ...page, total: row?.n ?? 0 }; // базы ещё нет — строк нет
  }

  protected columns(ar: TaskAr): SqliteColumns {
    return { owner: ar.ownerId, assignee: ar.assigneeId ?? null };
  }
}
```

- В запросе — только ключи, признак — вопросом Ar (D-87). Версию сверяет сам запрос: не та, занят `uuid` или уникальный столбец — `VERSION_CONFLICT`.
- **`found` или `foundReadable`.** `found` на негодной записи бросает — там, где без неё отвечать нельзя. Заданию и списку — `foundReadable(where, …)` → `{ readable, broken }`: порт отдаёт обе части, негодные (тип `BrokenRecord` из `dmg-core/app/sqlite`: `uuid` и `reason` — текст исключения `found`, без слов записи) в лог пишет задание или операция — у репозитория лога нет. Сбой базы — исключение в обоих (D-190).
- **`rows<R>(sql, …)`** — свой запрос целиком: счёт, столбцы, соседние таблицы; без агрегатов и без замка записи. `R` — твоё слово, строки не сверяются. Условие — по тем же ключам (D-87). Пишущий запрос SQLite отвергает (`attempt to write a readonly database`); `PRAGMA` настроек соединения и `COMMIT` этим не остановить — их тут не пиши. Страница — `LIMIT ? OFFSET ?` в `found` и `foundReadable`; два чтения — две транзакции, между ними запись могла измениться.
- `writeBeside(db, ar)` пишет соседние таблицы в той же транзакции: синхронно, только в базу, может исполниться повторно.
- `state` по умолчанию — JSON в `TEXT`. Сжатие — столбец `state BLOB` и два метода; `decode` получает то, что лежит в столбце:

```ts
import type { StateOf } from 'dmg-core';

protected override encode(state: StateOf<typeof TaskArDef>) {
  return Bun.zstdCompressSync(JSON.stringify(state));
}

protected override decode(stored: unknown): unknown {
  return JSON.parse(Bun.zstdDecompressSync(stored as Uint8Array<ArrayBuffer>).toString());
}
```

- `save` бросает: пишет только `UoW`. Посев и тесты — `await repo.store.commit([repo.writeOf(ar)], [])`: записи и конверты событий; версия не та — исключение `VersionConflict`, не записано ничего.
- **Своя таблица продукта уже лежит в SQLite** — подхватится как есть, `SCHEMA` прежняя, если:
  - зовётся именем агрегата, а `uuid` — `PRIMARY KEY` или `UNIQUE`: иначе занятый uuid ляжет второй строкой, без `VersionConflict`;
  - `version` в столбце равна версии внутри `state`: иначе каждая запись — `VersionConflict`;
  - прочие обязательные столбцы отдаёт `columns()`: иначе упадёт вставка новой; пробная запись лежащей (§5) этого не поймает — запиши и новую;
  - журнал — не WAL (§2).
- Ищешь по тексту через `MATCH` (FTS5) — слово запроса попадает в текст исключения: в лог его не пиши.
- Схема — только `IF NOT EXISTS`: лежащую таблицу она не меняет. Негодная схема одного репозитория роняет чтения и записи всей базы модуля. Новый столбец — свой скрипт при остановленном процессе: `ALTER TABLE … ADD COLUMN` и заполнение из `state`. Без него откажет каждая запись этого агрегата.

## 4. Тесты

`RepoContract` с `real`, где репозиторий над `SqliteStore` на временном пути ([repo-contract.md](../reference/repo-contract.md)); образец — [task.sqlite-repo.test.ts](../../src/testing/example/backend/todo/infra/task.sqlite-repo.test.ts). Набор не видит соседних таблиц: на `writeBeside` — свой тест (после фиксации строка соседа верна, при `VERSION_CONFLICT` не изменилась).

## 5. Выкатка

Читает ли новая версия лежащее — до переключения, **на копии** (§6): открытие пишет в базу (§2), а версия с новым `outgoing` или `keep` остановила бы прежнюю.

```ts
const records = await tasks.checkRecords(); // сколько прочитано; базы нет — 0; негодная — исключение с uuid и полем, без слов
const { checked, broken } = await store.checkEvents(); // старое событие не по схеме — в `broken`, выкатку не останавливает
```

Столбцов проверки не сверяют — на копии сделай и пробную запись любой лежащей: `await store.commit([tasks.writeOf(ar)], [])` (взять её — выборкой репозитория). Каждая проверка — одной транзакцией: на живой базе (объявление прежнее, тихий час) стоят процесс и записи соседей.

**Откат** на версию без `outgoing` базу не откроет: дай прежней версии `outgoing: { modules: [], routes: [] }`; `keep` не снимается, его нужно оставить.

История агрегата — `store.eventsOf(uuid)`.

## 6. Бэкап

`VACUUM INTO`, а не `cp`:

```sh
bun -e 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1], { readonly: true }); db.run("PRAGMA busy_timeout = 10000"); db.run("VACUUM INTO ?", [process.argv[2]])' <база> <копия>
```

- Копия — в каталог, закрытый от чужих (права файла 644); прежнюю убери заранее: поверх готовой — код 1.
- Пока идёт копия, запись ждёт конца, а база ждёт 2 с и отказывает. Маленькую базу копируй на ходу (30 МБ — около 0,1 с), большую — в тихий час (150 МиБ на занятом диске — 14 с).
- Код 1 «attempt to write a readonly database» — процесс упал посреди записи: подними его и повтори, `<база>-journal` не удаляй.
- Восстановление: процесс остановлен, файл заменён, оставшийся рядом `<база>-journal` убран **до запуска** — иначе SQLite молча вернёт прежние данные. Ждущие `new` уйдут снова, шина отсеет повторы.
- `outgoing.db` и `feed.db` в бэкап не нужны: их потерю поднимает сверка читателя; закладки читателя (`feed/`) копируй вместе с данными.
