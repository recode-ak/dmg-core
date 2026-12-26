# Бриф Ф1в. Репозиторий

## Цель и режим

`SqliteRepository` — основа репозитория агрегата в базе модуля: операция пишет агрегаты и события одной фиксацией, убитый на любом шаге процесс оставляет всё или ничего. `RepoContract` проверяет такой репозиторий тем же вызовом, что и JSON. Критерии 1, 10, 11; закрывает R-133, п. 1.

Режим: `SqliteRepository` — новое поведение, по 1–3 родственных случая. `RepoContract` на `JsonFile` — поведение сохраняется: `src/testing/repo-contract.test.ts` зелёный **без правки прежних строк**, случаи базы дописываются.

## Границы

- **Да:** `src/app/sqlite/` — новый `sqlite-repository.ts`, `sqlite-store.ts`, `index.ts`, тесты и стенды рядом; `src/testing/repo-contract.ts`, `.types.ts`, `.test.ts` и новый файл раскладок рядом; пример: `src/testing/example/backend/todo/infra/task.sqlite-repo.ts` с тестом; `scripts/consumer-e2e.sh`; документы — ниже.
- **Нет:** UoW, порты, `gen`, лента; миграции схемы продукта; сборка примера на базе; гайды и правила о базе (Ф4а).
- **Признак для поиска мест** — «репозиторий бывает только на JSON»: `grep -rniE "RepoContract|json-репозитор|json-repo|массив(ом)? снимков" docs README.md src scripts --include=*.md --include=*.ts --include=*.sh`. Места о выборе хранилища — Ф4а, списком в сдачу.

**Было → станет:** репозиторий в базе у каждого продукта свой, набор знает только JSON → общая основа, набор знает оба вида.

## Что уже есть

- Образец — `/home/nur/dev/gis-expert/polis/backend/app/src/sqlite-repo.ts` и его наследник `backend/artifacts/src/infra/session.sqlite-repo.ts` (только читать). Не берём открытие файла и транзакцию — они у `SqliteStore` — и `INSERT OR IGNORE`.
- `SqliteStore`, `SqliteFile` (Ф1б); `UnitOfWork` узнаёт базу по `store` и `writeOf` (Ф1а); метка нового снимка — `asNewState`; стенды — `sqlite-store.test-kit.ts`, `store-writer.test-kit.ts`.
- **Проба** [probes/repo](../probes/repo/tables.ts), Bun 1.4.4: схема из нескольких команд проходит одним `db.run`, а в `BEGIN` при готовых таблицах чужую запись не ждёт (33 мкс); `INSERT OR IGNORE` глотает и `NOT NULL`, `ON CONFLICT DO NOTHING` — нет; `SIGKILL` при `cache_size = 5` и записях по 300 КБ застаёт файл тронутым, откат верен; без `cache_size` файл до `COMMIT` цел.

## Контракты

`dmg-core/app/sqlite`:

```ts
type SqliteColumns = Readonly<Record<string, SQLQueryBindings>>;
abstract class SqliteRepository<D extends AnyAggregateDef, A extends Aggregate<D>>
  implements StoredRepository<A, SqliteWrite> {
  protected constructor(aggregate: D, store: SqliteStore, schema: string, restore: (state: StateOf<D>) => A);
  findById(uuid: string): Promise<A | undefined>;
  save(ar: A): Promise<never>;
  checkRecords(): Promise<number>;
  protected abstract columns(ar: A): SqliteColumns;
  protected writeBeside(db: Database, ar: A): void;       // по умолчанию ничего
  protected encode(state: StateOf<D>): SQLQueryBindings;  // JSON.stringify
  protected decode(stored: unknown): unknown;             // JSON.parse
  protected found(where: string, ...params: SQLQueryBindings[]): Promise<A[]>;
}
```

- **Таблица** — имя агрегата дословно, в кавычках (`"job-run"`, `"order"`). Её столбцы: `uuid`, `version`, `state` и `columns`. `schema` — команды с `IF NOT EXISTS`, может заводить соседние таблицы.
- **`writeOf`** берёт снимок (через `encode`), `version`, `storedVersion` и `columns` сразу; возвращённую запись можно исполнить несколько раз. Новый — `INSERT … ON CONFLICT DO NOTHING`, загруженный — `UPDATE … WHERE uuid = ? AND version = ?`; строк 0 — `VersionConflict`. Затем `writeBeside`: он исполняется в транзакции, меняет только базу; вернул `Promise` — отказ базы.
- **`save`** — отказ всегда (промис отклонён): `SqliteRepository: <имя> пишет только UoW; в посеве и тестах — store.commit([repo.writeOf(ar)], [])`.
- **`found`** — `SELECT uuid, state FROM <таблица> <where>`. Разбор — `decode`, затем схема `state` агрегата, затем `restore`. Не прочлось: `<label> <uuid> — не прочесть: запись повреждена` или `…: не по схеме — <поля>`; называются только поля схемы, иначе `незнакомое поле`; слов записи и причины нет.
- **`checkRecords`** — читает все записи по одной; ответ — сколько; негодная — то же исключение.
- **Внутренний вход** — в `sqlite-store.ts`, из `index.ts` не экспортируется:

```ts
/** Таблица агрегата в базе; ответ — чтение, где она уже есть. */
function tableIn(store: SqliteStore, table: { aggregate: AnyAggregateDef; schema: string }):
  <T>(empty: T, body: (db: Database) => T) => Promise<T>;
```

- **Заведение таблиц.** Не применённые к соединению схемы база исполняет первыми в транзакции чтения или фиксации (после сверки своей памяти), применёнными считает после `COMMIT`: `ROLLBACK` стирает и таблицу. Файла нет — чтение отвечает `empty` и ничего не создаёт.

### Неверное объявление

| Что | Когда | Отказ |
|---|---|---|
| агрегат модулей базы назван на `dmg_`, в любом регистре | конструктор базы | `SqliteStore: агрегат <имя>: приставка dmg_ — у таблиц базы` |
| агрегат репозитория не из модулей базы (по ссылке) | конструктор репозитория | `SqliteRepository: агрегат <имя> — не из модулей базы` |
| таблица с этим именем уже объявлена другим Def или другой схемой | конструктор репозитория | `SqliteRepository: таблица <имя> уже объявлена иначе` |

Второй репозиторий с тем же Def и схемой — не отказ; `schema` без нужной таблицы — исключение SQLite. Видимых фраз нет.

### `RepoContract`

Типы набора и вызов не меняются. Раскладку набор узнаёт как UoW: у `real(path)` есть `store` и `writeOf` — база, иначе — массив в `JsonFile`. Раскладка — внутренний тип с двумя реализациями, без `bun:sqlite`.

```ts
real: (path) => new TaskSqliteRepo(new SqliteStore({ path, modules: [TodoModuleDef], clock })),
```

| | JSON (как сейчас) | База |
|---|---|---|
| положить сырое | массив в файл | `store.commit([repo.writeOf(<снимок с меткой нового>)], [])` |
| прочесть сырое | текст файла | `findById` новым экземпляром |
| записать агрегат | `save` | `store.commit([repo.writeOf(ar)], [])` |
| С-5 | файл не создан | записи нет: `findById` — `undefined` |
| С-6 | чтение и запись бросают, файл цел | годный снимок с uuid `not-a-uuid`: его чтение бросает, соседняя читается, новая пишется |

Имена С-5 и С-6 — общие.

## Случаи

`src/app/sqlite/sqlite-repository.test.ts` — настоящий UoW, наследник с соседней таблицей (`writeBeside`):

1. Операция с двумя агрегатами и событием: `Ok`, всё в файле; вторая устарела — `VERSION_CONFLICT`, не записано ничего.
2. Обёртка без `store` (`{ aggregate, save }`) — исключение из `save`, в файле ничего.
3. `writeOf` взят, агрегат изменён, потом фиксация — лёг снимок на момент `writeOf` (мутант: снимок внутри записи).
4. Файл занят на `COMMIT` — запись исполнилась больше раза, итог один.
5. Репозиторий над уже открытой базой: чтение пусто, запись проходит; первая фиксация откатилась — следующая проходит (мутант: «применена» до `COMMIT`); таблицы есть, чужая запись держит файл — чтение не ждёт.
6. Файла нет — чтения пусты, `checkRecords` — 0, файла и каталога не появилось.
7. Два экземпляра одной версии — проходит один. `NOT NULL` в столбце — исключение SQLite, а не `VersionConflict`. Занят другой уникальный столбец — `VersionConflict`.
8. `encode`/`decode` со сжатием: слов в байтах файла нет, чтение верное; стёртого поля в файле нет.
9. Не прочесть: повреждена, не по схеме, незнакомое поле — тексты дословно, слов записи нет; соседние читаются; потом фиксация проходит.
10. Имена `order` и `job-run`. Каждая строка «Неверного объявления». Асинхронный `writeBeside` — отказ.
11. `keep: 'forever'`: `eventsOf(uuid)` после срока отдаёт историю агрегата.

`src/app/sqlite/sqlite-repository.kill.test.ts` — процесс с UoW меняет два агрегата по 300 КБ с событиями, `cache_size = 5`, и убивает себя: после `BEGIN`; после первой записи; после второй; после событий; после `COMMIT`, до `Outbox`. Первые четыре — прежнее состояние целиком, пятый — новое; следующая фиксация проходит. На шагах 2–4 байты файла до открытия **изменены**: иначе откат не проверен. Мутант: события второй транзакцией.

`src/testing/repo-contract.test.ts` — дописать: `TaskSqliteRepo` проходит всё; мутанты базы (без сверки версии; новый поверх занятого; потеря поля; `findById` не по uuid; мягкий разбор; неверная выборка) роняют свой сценарий, каждый С-1…С-6 роняется.

`infra/task.sqlite-repo.test.ts` — вызов `RepoContract`; выборки общие с JSON-тестом — в `task.repo.test-kit.ts` рядом с портом.

`e2e`, `smoke.ts`: пакет пишет через `TaskSqliteRepo` задачу с событием и читает; лента остаётся.

**Мутации** — да, файлами по одному: `sqlite-repository.ts`, `sqlite-store.ts`, `repo-contract*.ts`; без стендов. SQL — поломками руками.

## Критерии приёмки

- Случаи зелёные; красный до кода или поломка руками — у каждого.
- `git diff <коммит до фазы> -- src/testing/repo-contract.test.ts` — только добавленные строки.
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0, `browser-build.test.ts` зелёный; после коммита — `flock "$HEAVY_RUN_LOCK" bun run e2e` — код 0 (менеджер).
- Правила: CODE, API-03, DOM-17 (исключение новому файлу — в `biome.json`), TST-03…05, TST-08…10.

## Документы

- `docs/reference/repo-contract.md` — §§ 1–3, 5: две раскладки, вызов для базы. `docs/reference/testing.md` — если говорит «только JSON».
- `README.md` (строка входа), `CHANGELOG.md` — по строке: `SqliteRepository`, `RepoContract` на базе.
- Прочие из `docs:impact` — «не затронут, потому что…». Из `docs/` на `work/` не ссылаться.

## Данные, доступ

Живых данных нет. Состояние в файле — открыто; в исключениях — имя, uuid и поля схемы.

## Комнаты

Реализация — Sonnet medium; ревью отдельно, Opus medium.

## Решено без человека

- `RepoContract` узнаёт базу сам, а не параметрами набора (так было в плане): продукту не писать сырой SQL → переиграть: параметр в `RepoContractKit`.
- Таблица заводится и чтением: новая версия продукта с новой соседней таблицей читает сразу.
- `checkRecords` бросает, а не считает: с нечитаемой записью выкатывать нельзя.

## Вопросы

Нет.
