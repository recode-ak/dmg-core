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

## Сдача

**Статус:** готово.

**Сделано:**

- `src/app/sqlite/sqlite-repository.ts` (новый) — `SqliteRepository`, `SqliteColumns`; экспорт — `src/app/sqlite/index.ts`.
- `src/app/sqlite/sqlite-store.ts` — внутренний `tableIn` (из входа пакета не экспортируется), заведение таблиц в транзакции чтения и фиксации, «применена» после `COMMIT`; отказ агрегату с приставкой `dmg_`.
- `src/testing/repo-contract.ts` — раскладка по репозиторию; `repo-contract.layouts.ts` (новый) — массив в `JsonFile` и база, без `bun:sqlite`; в `repo-contract.types.ts` — два комментария.
- Пример: `infra/task.sqlite-repo.ts` с тестом (во вход `todo/index.ts` не добавлен: он потянул бы `bun:sqlite` в `dmg-core/testing/example`); `task/task.repo.test-kit.ts` — данные выборок, общие с JSON-тестом.
- Тесты: `sqlite-repository.test.ts`, стенд `sqlite-repository.test-kit.ts`, `sqlite-repository.kill.test.ts` с писателем `sqlite-repository.kill.test-kit.ts`; дописан `repo-contract.test.ts`.
- `scripts/consumer-e2e.sh` — `smoke.ts` пишет задачу с событием через `TaskSqliteRepo` и читает её.
- Документы: `docs/reference/repo-contract.md`, строка `docs/reference/index.md`, `README.md`, `CHANGELOG.md`.
- `biome.json` — см. «Отступления».

**Отступления:**

- Ритм: случаи 1–3 — красные до кода (нет модуля); 4–11 дописаны группами после кода случаев 1–3 и были зелёными сразу — проверены поломками руками.
- `A extends Aggregate<D, unknown>`, а не `Aggregate<D>`: агрегат со своей формой `view()` под `Aggregate<D>` не подходит (проверено `tsc`, TS2719).
- `biome.json`: кроме DOM-17 (`sqlite-repository.ts`, `repo-contract.layouts.ts`), в секцию TST-07 примера добавлено `!**/*.test-kit.ts` — названный брифом `task.repo.test-kit.ts` берёт `dmg-core/testing`; карта проекта (`src/cli/scaffold/lint-map.ts:12`) тест-киты уже исключает.
- «Не по схеме» называет поля и у `state` из вариантов (`v.variant`): по всем вариантам.
- `repo-contract.md`: сверх брифа — про `#`-поля в С-6 и уникальные столбцы у образца.
- `docs/reference/index.md` говорил «тест JSON-репозитория» — поправлен (в брифе не назван).
- Сверх случаев: столбец с именем-словом SQL; состояние вариантами; запись «не объект»; мутанты базы Б-7…Б-9; «только `store` или только `writeOf` — массив».

**Проверки:**

- `bun test <файл> --timeout 30000`: `sqlite-repository.test.ts` — 29 pass; `sqlite-repository.kill.test.ts` — 5; `task.sqlite-repo.test.ts` — 15; `task.json-repo.test.ts` — 16; `repo-contract.test.ts` — 35; везде 0 fail.
- `bun test src/app/sqlite src/testing src/app/browser-build.test.ts src/app/uow src/arch --timeout 30000` — 1259 pass, 0 fail.
- `bun run lint` — код 0; `bun run tslint` — код 0; `bun run docs:check` — нарушений нет.
- `git diff 64ee9eb --numstat -- src/testing/repo-contract.test.ts` — только добавленные строки (0 удалённых).
- `smoke.ts` из `consumer-e2e.sh` прогнан отдельно на пакете по ссылке из временного каталога — прошёл; это не e2e: установка из tarball не проверялась.
- `flock "$HEAVY_RUN_LOCK" bun run check` (менеджер) — код 0, 6500 pass, 0 fail, 34 с.
- bun run e2e — код 0 на `f3679f3` (менеджер).

**Красные до кода:** 1–3 (нет `sqlite-repository`), SIGKILL — нет (зелёный сразу), `task.sqlite-repo.test.ts` (нет модуля, затем 10 fail: набор писал JSON в файл базы).

**Зелёные сразу — поломки руками:**

| Поломка | Упало |
|---|---|
| `UPDATE` без сверки версии | два экземпляра; два агрегата |
| `INSERT OR IGNORE` | `NOT NULL` в столбце |
| снимок берётся внутри записи | `writeOf` берёт снимок сразу |
| результат `writeBeside` не возвращён | асинхронный `writeBeside` |
| `save` проходит молча | обёртка без `store` |
| причина разбора в `cause` | запись повреждена |
| таблица без кавычек | `order`, `job-run` |
| столбцы без кавычек | столбец с именем-словом SQL |
| поля вариантов не называются | состояние вариантами |
| `checkRecords` не разбирает | четыре случая «не прочесть» |
| без сверки «из модулей базы» | агрегат не из модулей |
| схема «применена» до `COMMIT` | первая фиксация откатилась |
| схема не исполняется при фиксации | 21 тест |
| чтение берёт замок на запись | чтение не ждёт |
| чтение создаёт файл | файла нет |
| фиксация без сверки памяти | два случая `sqlite-store.test.ts` |
| `dmg_` с учётом регистра | `DMG_Extra` |
| объявление сверяется только по Def / только по схеме; повтор — всегда отказ | таблица уже объявлена |
| события второй транзакцией | убит после событий |
| писатель без `cache_size` (проверка самого теста) | убит после первой, второй записи и после событий: файл не тронут |
| набор не узнаёт базу | `TaskSqliteRepo` и мутанты базы |
| пример: обратный порядок; участник — только владелец; без `assignee IS NOT NULL`; `assignee` не пишется | выборки С-7 |

**Места правки:** `grep -rniE "RepoContract|json-репозитор|json-repo|массив(ом)? снимков" docs README.md src scripts --include=*.md --include=*.ts --include=*.sh`. Исправлены `docs/reference/repo-contract.md`, `docs/reference/index.md`, комментарии `repo-contract*.ts`. Оставлены: о выборе хранилища (Ф4а) — `docs/guides/repo.md`, `docs/guides/project.md:90`, `docs/reference/naming.md:94`, `docs/reference/gen.md:27`, `docs/reference/rules.md:63,117` (перечень имён репозиториев: `*.sqlite-repo.ts` покрыт `*-repo.ts`), `docs/concepts/aggregate-lifecycle.md:55`, `docs/concepts/rule-placement.md:61`; верны и так — `docs/reference/testing.md`, `docs/guides/job.md`, `docs/guides/use-case.md`, `docs/decisions.md`, `docs/roadmap/discussion.md`; `src/gen/**`, `src/cli/scaffold/**`, тесты — о заготовках JSON.

**Документы (`bun run docs:impact`):**

- docs/reference/repo-contract.md — обновлён.
- docs/reference/testing.md — не затронут, потому что строка «Репозиторий» называет `RepoContract` без раскладки; «поведение `JsonFile`» остаётся верным для JSON.
- docs/guides/external-events.md — не затронут, потому что он о ленте, она не менялась.
- docs/guides/layer-code.md, docs/guides/layer-review.md — не затронуты, потому что говорят о репозиториях вообще; выбор хранилища — Ф4а.
- docs/concepts/reading-a-module.md — не затронут, потому что репозитории пример по-прежнему держит в `infra/`.

**Крайние случаи:** по «Случаям» и таблице «Неверное объявление» — все. Не проверено: репозиторий над `:memory:`. **Лишние тесты:** нет.

**Мутации** (`mutate --base 64ee9eb`, по файлу за прогон, отчёты — `/tmp/claude-1000/s/817864292906/scratchpad/mut-*.md`):

| Файл | Мутантов / убито / выжило / отсеяно типами | Время |
|---|---|---|
| `sqlite-repository.ts` | 26 / 22 / 1 / 1, не разобрано 2 | 37 с |
| `sqlite-store.ts` | 14 / 14 / 0 / 0 | 55 с |
| `repo-contract.ts` | 65 / 48 / 15 / 2 | 794 с |
| `repo-contract.layouts.ts` | 19 / 12 / 3 / 4; повтор после тестов — 15 / 0 / 4 | 35 с |
| `repo-contract.types.ts` | 0 | 2 с |

**Пробелы:**

| Выживший | Итог |
|---|---|
| `sqlite-repository.ts`: снят `new Set` у полей вариантов | по делу: случай с общим полем `createdAt` |
| `repo-contract.ts`: убраны сверки «соседняя на месте» (С-4), «соседняя читается», «новая пишется» (С-6) | по делу: Б-7…Б-9; `repo-contract.ts` целиком не перемутирован — три строки сняты руками, по 1 fail |
| `repo-contract.ts:150`: убрана сверка «файл не изменён» С-6 на JSON | шум: ветка прежняя, мутанта на неё не было и до фазы |
| `repo-contract.ts`: 11 замен версий записей и номера `testUuid` | шум: любое из значений даёт тот же исход |
| `repo-contract.layouts.ts`: `store` \|\| `writeOf` и снятые операнды (3) | по делу: «только `store` / только `writeOf` — массив»; повтор — 0 выживших |

**Сомнения:**

- `writeBeside` получает живой агрегат: изменённый между `writeOf` и фиксацией, он даст соседним таблицам новое, а `state` — прежнее. `UoW` зовёт их подряд. Альтернатива — отдавать копию из снимка (`restore`): согласованно, цена — разбор на каждую запись.
- «Занят другой уникальный столбец — `VersionConflict`» выполняется у новой записи. У `UPDATE` это исключение SQLite (как в образце polis). Альтернатива — `UPDATE OR IGNORE`: глотает и `NOT NULL`.
- Негодная `schema` одного репозитория роняет все чтения и фиксации этого экземпляра базы, пока не исправлена.
- `checkRecords` читает в одной транзакции: на большой таблице запись других процессов ждёт дольше 2 с и отказывает (то же у `checkEvents`).
- С-6 на базе строит битый агрегат через `Object.create`: агрегат с `#`-полями даст `TypeError` в наборе. Ещё ему нужно, чтобы таблица и `writeBeside` продукта приняли uuid `not-a-uuid`.
- С-4 и С-6 кладут несколько записей из одного `sample`: уникальный столбец с одним значением на всех (у polis — `UNIQUE (person, agent, name)`) даст `VersionConflict`, пока образец не выводит его из uuid.

**Ошибка брифа:** «годный снимок с uuid `not-a-uuid`» через `restore` не строится — состояние сверяет база агрегата; набор подменяет uuid и `snapshot()` готового агрегата.

**Хвосты:** `biome.json` пакета расходится с картой проекта (`lint-map.ts`) в исключении тест-китов — поправлена только секция TST-07 примера.

**После ревью** ([отчёт](../reviews/1v-repository.md)) — правил менеджер:

- Возражение 1: `UPDATE`, занявший чужой уникальный столбец, — `VersionConflict`, как и новая запись; ловится только код `SQLITE_CONSTRAINT_UNIQUE` самого запроса. Случай красный до кода; `UNIQUE` в соседней таблице остаётся исключением — проверено поломкой руками.
- Замечание 1: `restore` бросил — `не восстановить (<имя ошибки>)`, без слов записи; 4: имена таблиц сверяются без регистра. Оба случая красные до кода.
- Замечания 2, 5: описания `writeBeside` и `checkRecords`; 3: строка в `repo-contract.md` о соседних таблицах.
- В Ф4а и Ф4б — план, § 3. `bun test src/app/sqlite/sqlite-repository.test.ts` — 33 pass, 0 fail. Мутации не повторялись: новые строки проверены красным до кода и поломкой.
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0, 6504 pass, 0 fail, 30 с.
