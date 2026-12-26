# Бриф Ф1б. База модуля

## Цель и режим

`SqliteStore` — настоящая база за портом `ModuleStore`: записи и события одной фиксации лежат в файле целиком или не лежат вовсе; у события виден статус доставки, есть история и срок. Записи в тестах — свои `SqliteWrite`: репозиторий — Ф1в. Критерии рамки 1, 2, 10, 11.

Режим: `SqliteStore` — новое поведение, ритм по одному или по 2–3 родственных; вынос общего из `SqliteEventFeed` и `FeedOutbox` — поведение сохраняется, их тесты зелёные **без единой правки**.

## Границы

- **Да:** `src/app/sqlite/` — новые `sqlite-file.ts` (внутренний), `sqlite-store.ts`, `sqlite-event-feed.ts` (на общий файл), `index.ts`; `src/app/feed/feed.types.ts` (`FeedRoutes`, `Outgoing`), новый `src/app/feed/feed-routes.ts` (проверка объявления из `feed-outbox.ts`), `feed-outbox.ts`; `src/app/index.ts`; тесты рядом; `README.md`, `CHANGELOG.md` — по строке.
- **Нет:** `SqliteRepository`, `RepoContract`, `SIGKILL`, отказ агрегату на `dmg_` (Ф1в); вызов маршрутов, предел 256 КиБ, отправка (Ф3а); порт `EventFeed`; UoW; гайды и решения (Ф4а).
- **Признак для поиска мест** — «в `app/sqlite` только лента»: `grep -rniE "app/sqlite|SqliteEventFeed" README.md CHANGELOG.md docs src scripts --include=*.md --include=*.ts --include=*.sh`. Примеры ленты остаются до Ф3г.

## Было → станет

| | Было | Станет |
|---|---|---|
| записи и события | в файле — только лента, после записи | одна транзакция в файле модуля |
| открытие, транзакция, ожидание | внутри `SqliteEventFeed` | в `SqliteFile`, общие |

## Что уже есть

- `sqlite-event-feed.ts` — открытие при первом обращении, `busy_timeout = 0` и ожидание таймером со сроком 2 с от вызова, очередь `Lock`, `secure_delete`, `ROLLBACK`, «сбой открытия не запоминается». Всё это **переезжает** в `SqliteFile`, а не копируется.
- `routesByName` в `feed-outbox.ts` — отказы объявления; тексты прежние, имя класса в начале — параметром.
- Образцы тестов: `sqlite-event-feed.test.ts` (`occupy`, байты файла, процессы, `feed-writer.test-kit.ts`), `feed-outbox.test.ts` (модули и события для проб).
- Проба [probes/atomic](../probes/atomic/store.ts) — транзакция и сверка версии запросом. Проба `EXPLAIN QUERY PLAN`, 2026-12-26: чистка сама берёт индекс статуса и обходит все события за 30 дней; по времени идёт только с `INDEXED BY`.

## Контракты

`dmg-core/app` — типы из § 2 формы, с одной правкой у `resend`:

```ts
type FeedRoutes = { readonly modules: readonly AnyModuleDef[]; readonly routes: readonly FeedRoute[] };
type Outgoing = {
  readonly modules: readonly AnyModuleDef[];
  readonly outgoing: FeedRoutes | undefined;
  pending(limit: number): Promise<readonly EventEnvelope[]>;
  mark(marks: readonly OutgoingMark[]): Promise<void>;
  resend(eventId?: string): Promise<number>;       // без id — все отказанные; сколько вернулось
  state(): Promise<{ new: number; refused: number; oldest?: Timestamp }>;
};
type OutgoingMark = { eventId: string; status: 'sent' | 'own' | 'refused'; reason?: string };
```

`dmg-core/app/sqlite`:

```ts
type SqliteWrite = (db: Database) => void;
class SqliteStore implements ModuleStore<SqliteWrite>, Outgoing {
  constructor(spec: { path: string; modules: readonly AnyModuleDef[]; clock: Clock; outgoing?: FeedRoutes; keep?: 'forever' });
  eventsOf(aggregateId: string): Promise<readonly EventEnvelope[]>;
  checkEvents(): Promise<{ checked: number; broken: number }>;
}
```

`oldest` — `occurredAt` первого по номеру `new`. `reason` — без значений полей события: сказать в описании типа.

**Таблицы.** `dmg_event`: `seq` (`AUTOINCREMENT`), `event_id` (единственный), `aggregate_id`, `name`, `at` (`occurredAt`), `envelope`, `status`, `status_at`, `reason`. `dmg_meta` (`key`, `value`): `format` = 1, `outgoing`, `keep`. `user_version` не трогаем: он продукта. Индексы: по статусу — `pending` и `state`; по `status_at` у `sent` и `own` — чистка; по `aggregate_id` — `eventsOf`.

**`commit(writes, events)`:**

1. Пусто и то и другое — ничего, файла не появляется.
2. До ожидания: имя каждого события — из `modules` базы, иначе исключение; конверт — в JSON.
3. По очереди внутри процесса, `BEGIN IMMEDIATE`: записи по порядку → события по порядку → чистка → `COMMIT`. Исключение записи (`VersionConflict` тоже) — `ROLLBACK` и наружу как есть.
4. Занято — повтор всей попытки таймером до 2 с от вызова, затем исключение SQLite.

**Статус при записи:** есть маршрут — `new`; нет маршрута или нет `outgoing` — `own`. Функцию маршрута база не зовёт.

**Чистка:** `sent` и `own`, чей `status_at` старше `FEED_RETENTION_MS`; при `keep: 'forever'` не идёт.

**`mark`** — одной транзакцией, меняет только `new`: первая отметка остаётся, незнакомый id — молча. **`resend`** — `refused` → `new`, номер прежний, причина стёрта.

**Чтение базу не создаёт:** нет файла — пусто, нули, `mark` и `resend` ничего не делают. `:memory:` — исключение. Файл продукта без наших таблиц — они в нём заводятся.

**`checkEvents`** разбирает `payload` схемой Def по одному событию; незнакомое имя и не по схеме — `broken`, исключения нет: старое событие выкатку не останавливает.

### Неверное объявление

| Что | Когда | Отказ (`SqliteStore: …`) |
|---|---|---|
| `F.secret` в любом событии `modules` | конструктор | `событие <имя>: F.secret в базу не пишется` |
| не `external` в `outgoing.modules`; `exposed` без маршрута; два маршрута; событие не из `outgoing.modules`; не `exposed`; `F.secret` | конструктор | тексты `routesByName` |
| маршрут на событие, которого нет в `modules` базы | конструктор | `событие <имя> — не из модулей базы` |
| база отдавала наружу, открыта без `outgoing` | открытие | `<path> отдаёт события наружу, а открыта без outgoing; перестать отдавать — outgoing: { modules: [], routes: [] }` |
| база хранит вечно, открыта без `keep` | открытие | `<path> хранит события вечно, а открыта без keep: 'forever'` |
| формат новее | открытие | `<path> — формат <n> новее известного 1` |

База помнит `outgoing`, когда в нём есть хоть один маршрут. «Открытие» — первое обращение, чтение тоже; отказ повторяется на каждом вызове, файл не меняется. Фраз для человека нет.

## Случаи

Файл — `src/app/sqlite/sqlite-store.test.ts`. Запись в тестах — таблица `rec(uuid, version)` и сверка версии запросом, как в пробе.

1. Две записи и два события: всё в файле, порядок событий — порядок массива; второй экземпляр это читает.
2. Вторая запись бросила `VersionConflict` — то же исключение, ни записей, ни событий; прочее исключение — так же; следующий `commit` проходит.
3. Два процесса по 100 раз увеличивают одну запись с событием, при конфликте и занятом файле повторяют: версия — 200, событий — 200, без повторов.
4. Занятая база: таймер срабатывает, пока `commit` ждёт; отпустили — записано; два ждущих `commit` — события в порядке вызовов. Занята дольше 2 с — отказ, в базе ничего.
5. Чужое событие и несериализуемый конверт — исключение, записи не исполнялись. Пустой `commit` — файла нет.
6. Статусы: без `outgoing` — `own`; с ним — `new` у события с маршрутом, `own` у прочих; маршрут-функция не зовётся. Включили позже — прежние `own` остались.
7. `pending`: по номеру, не больше `limit`; `mark` каждым статусом убирает; повторная отметка первую не меняет; `state` до и после, `oldest` нет, когда `new` нет.
8. `resend(id)` — 1 и прежнее место в `pending`; `sent`, незнакомый — 0; `resend()` — все отказанные.
9. Срок: `own` и `sent` старше 30 дней стёрты следующей записью; `new` и `refused` — нет; **событие старое, отмечено недавно — остаётся** (мутант: чистка по `at`). Слов стёртого нет в байтах файла. План чистки — по индексу времени.
10. `keep: 'forever'`: после срока `eventsOf` отдаёт всё по порядку, чужого агрегата — нет.
11. Каждая строка «Неверного объявления»; пустое `outgoing` открывает отдававшую базу, новое ложится `own`.
12. Файла нет: каждое чтение, `mark`, `resend` — пусто, файла и каталога не появилось. `:memory:` — пишет и читает.
13. Файл продукта с `user_version = 7` и своей таблицей: открылся, 7 и таблица на месте.
14. `checkEvents`: годные, не по схеме, незнакомое имя — счёт верен, исключения нет.
15. Тип: `SqliteStore` подходит под `ModuleStore<SqliteWrite>` и `Outgoing`; UoW с репозиторием на нём — `Ok`, запись и событие в файле; устаревшая вторая — `VERSION_CONFLICT`, в файле ничего.

Повторно не проверяем: битый файл — закреплён у ленты, код общий.

**Мутации** — да: ветвления и запросы. `dmg-core mutate --base <коммит до фазы> --tests <файлы sqlite и feed-outbox>`, отчёт — вне репо; текст SQL мутатор не меняет — по запросам поломки руками.

## Критерии приёмки

- Случаи зелёные, красный до кода или поломка руками — у каждого.
- `git diff <коммит до фазы> -- src/app/sqlite/sqlite-event-feed.test.ts src/app/feed/feed-outbox.test.ts` — пусто.
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0; `browser-build.test.ts` зелёный: `bun:sqlite` в `dmg-core/app` не попал.
- Применимые правила: CODE целиком, TST-03…05, TST-08…10.

`e2e` не нужен: вход и состав поставки прежние; установку базы проверяет Ф1в.

## Документы

- `README.md` (строка входа) и `CHANGELOG.md` — вход теперь и база модуля.
- `docs/guides/external-events.md` и прочие из `docs:impact` — прочесть; «не затронуто, потому что…» в сдаче. Гайд о базе — Ф4а. Из `docs/` на `work/` не ссылаться.

## Данные, доступ

Живых данных нет. Поля событий лежат в файле открыто: стёртое исчезает (`secure_delete`), в текстах исключений значений полей нет — только имена, id и путь.

## Комнаты

Комната фазы — тесты и код, Sonnet medium; ревью — отдельная, Opus medium.

## Решено без человека

- `resend` без id — сразу в порту: он нужен Ф3а, менять порт дважды незачем.
- `checkEvents` вместо `checkRecords`: записи проверяет репозиторий (Ф1в), имя не должно обещать лишнего; два числа — чтобы негодное было видно без остановки выкатки.
- Свой формат — в `dmg_meta`: `user_version` может быть занят миграциями продукта.
- Снять `keep` кодом нельзя: ошибка настройки стёрла бы историю → переиграть: явный признак, как у `outgoing`.

## Вопросы

Нет.

## Сдача

**Статус:** готово.

**Сделано:**

- `src/app/sqlite/sqlite-file.ts` (новый, внутренний) — `SqliteFile`, `inTransaction`: открытие, `busy_timeout = 0` и ожидание таймером, очередь, `secure_delete`, `ROLLBACK`. Переехало из `sqlite-event-feed.ts`, лента стоит на нём.
- `src/app/sqlite/sqlite-store.ts` (новый) — `SqliteStore`, `SqliteWrite`; экспорт — `src/app/sqlite/index.ts`.
- `src/app/feed/feed.types.ts` — `FeedRoutes`, `Outgoing`, `OutgoingMark`, экспорт — `src/app/index.ts`; `src/app/feed/feed-routes.ts` (новый) — `routesByName` с именем класса параметром; `feed-outbox.ts` берёт его оттуда.
- Тесты: `src/app/sqlite/sqlite-store.test.ts`, стенд `sqlite-store.test-kit.ts`, второй процесс `store-writer.test-kit.ts`; `src/app/feed/feed-routes.test.ts` — имя класса в тексте отказа `FeedOutbox` (выживший мутант).
- `README.md`, `CHANGELOG.md` — по строке.

**Отступления:**

- Ритм — группами по случаям брифа: 1–5, 6–8, 9–10, 11, 12–15.
- `OutgoingMark` экспортирован из `dmg-core/app` вместе с `FeedRoutes` и `Outgoing`.
- `outgoing` без маршрутов не только открывает отдававшую базу, но и стирает память: дальше она открывается и без `outgoing`. В брифе это следует из «перестать отдавать» и «помнит, когда есть маршрут», прямо не сказано.
- `sqlite-store.ts` экспортирует `EXPIRE_SQL` (из входа пакета — нет): тест плана берёт сам запрос, а не копию.
- Сверх случаев: повтор `eventId` — отказ; записи без событий и события без записей; «`outgoing` без маршрутов база не помнит».

**Проверки:**

- `bun test src/app/sqlite --timeout 30000` — 78 pass, 0 fail (из них `sqlite-store.test.ts` — 46).
- `bun test src/app/feed/feed-outbox.test.ts src/app/feed/feed-routes.test.ts src/app/browser-build.test.ts` — 24 pass, 0 fail.
- `bun run lint` — код 0; `bun run tslint` — код 0.
- `git diff d603032 -- src/app/sqlite/sqlite-event-feed.test.ts src/app/feed/feed-outbox.test.ts` — пусто.
- `flock "$HEAVY_RUN_LOCK" bun run check` (менеджер) — первый прогон красный: 1 из 6432, `SqliteEventFeed через HttpFeedSource` > «номер виден только после меньших», `TimeoutError` клиента 3 с; тот же случай красный в базовой линии на `8737902`. Отдельно — 4 из 4 зелёных и на новом коде, и на `d603032`. Второй прогон — код 0, 6432 pass, 0 fail, 39 с.
- bun run e2e — не запущено: по брифу не нужен, вход и состав поставки прежние.

**Красные до кода:** 1–5 (нет модуля), 6–8, 9 (чистки нет; план — на запросе по `at`), 10 (покраснел после чистки без `keep`), 11 (кроме двух случаев о пустом `outgoing`), 12 («файла нет»), 14.

**Зелёные сразу — поломки руками** (все — `sqlite-store.test.ts`):

| Поломка | Упало |
|---|---|
| без `UNIQUE` у `event_id` | повтор `eventId` |
| чистка по `at` | 4 случая срока, среди них «срок — от отметки» |
| чистка без `INDEXED BY` | план чистки |
| чистка без условия на статус | «new и refused остаются», план |
| `mark` без условия на статус | три случая `mark` |
| `resend` без условия на статус | оба случая `resend` |
| `pending` по убыванию номера | `pending` и оба `resend` |
| `pending` без `ORDER BY` | **ничего**: порядок даёт индекс `(status, seq)` — мутант равносилен коду |
| `oldest` по `at` | `state` |
| `eventsOf` без условия на агрегат | `keep` |
| пустой `outgoing` запоминается; память не снимается | случаи о пустом `outgoing` |
| `:memory:` считается отсутствующим файлом | `:memory:` |
| база пишет `user_version` | файл продукта |
| записи не исполняются | 8 случаев, среди них UoW и два процесса |
| без `secure_delete` | слова стёртого в байтах |
| `commit` мимо очереди | порядок ждущих (с двумя ждущими ловил 1 раз из 3 — сделано восемь: 3 из 3) |
| ожидание средствами SQLite | ожидание и срок |
| отказ после записи в файл | три отказа открытия |

**Места правки:** `grep -rniE "app/sqlite|SqliteEventFeed" README.md CHANGELOG.md docs src scripts --include=*.md --include=*.ts --include=*.sh`. Исправлены `README.md` (строка входа) и `CHANGELOG.md`. Оставлены, это про ленту: `docs/reference/testing.md:73`, `docs/decisions.md` D-177, `docs/guides/external-events.md:30-42` (примеры — до Ф3г), `src/app/browser-build.test.ts`, `src/app/feed/*`, `src/app/remote/*`, `src/testing/example/feed/feed-example.service.ts`, `scripts/consumer-e2e.sh`.

**Документы (`bun run docs:impact`):**

- docs/guides/external-events.md — не затронут, потому что он о ленте: объявление и тексты отказов `FeedOutbox` прежние, поведение `SqliteEventFeed` прежнее; гайд о базе — Ф4а.
- docs/guides/external-events-stuck.md, docs/reference/transport.md — не затронуты: прочтены, о базе модуля и переехавшем коде в них ничего нет.

**Крайние случаи:** по «Случаям» и таблице «Неверное объявление» — все; битый файл закреплён у ленты. **Лишние тесты:** нет.

**Мутации:** `flock "$HEAVY_RUN_LOCK" bun src/cli/main.ts mutate --base d603032 --tests src/app/sqlite/sqlite-store.test.ts --tests src/app/sqlite/sqlite-event-feed.test.ts --tests src/app/feed/feed-outbox.test.ts --report <вне репо>` — 231 мутант: убито 175, выжило 42, отсеяно типами 12, таймаут 1, не разобрано 1; 1912 с. Отчёт — `/tmp/claude-1000/s/530169786194/scratchpad/mutations.md` и `mutate.log` рядом. Прогон — до тестов, добавленных по выжившим; их замены проверены руками, целиком мутации не повторялись.

- Таймаут — `sqlite-file.ts`, снята строка выхода из повторов: бесконечный цикл от замены.
- Выжившие в стендах (`*.test-kit.ts`, 30) — шум: данные и помощники тестов.
- Выжившие в коде (12): по делу 7, шум 5. Шум — сроки `BUSY_TIMEOUT_MS` ± 1 и `RETRY_MAX_MS` ± 1 (4 мутанта, одна природа), `busy_timeout = 0` убран (у `bun:sqlite` это и так умолчание), `db.close()` при сбое открытия (снаружи не видно), `String(FORMAT)` и `'1'` → `''` в `dmg_meta` (читается только наличие ключа, число приводится).

**Пробелы:** закрыты, кроме одного.

| Выживший | Чем закрыт |
|---|---|
| имя `FeedOutbox` в тексте отказа | `feed-routes.test.ts` |
| `keep` в `settled` (`!==`): включённый позже не запоминался бы | «outgoing и keep, включённые позже, база тоже запоминает» |
| прочие замены в `settled` и ранний выход из `prepare`: открытие брало бы замок на запись | «открытие уже заведённой базы не ждёт чужую запись», два случая |
| повторная сверка `accepted` внутри транзакции `prepare` | **долг тестов:** гонка двух процессов между первым чтением и `BEGIN IMMEDIATE` в одной синхронной попытке, без вмешательства в `SqliteFile` не воспроизводится |

**Сомнения:**

- `outgoing` и `keep` сверяются при открытии экземпляра: долгоживущий процесс без `outgoing`, открывший базу раньше, чем другой её включил, пишет `own` молча до перезапуска. Альтернатива — читать `dmg_meta` в каждой транзакции записи: ловит рассинхрон сразу, цена — запрос на каждую фиксацию.
- `checkEvents` разбирает по одному событию, но в одной читающей транзакции: на большой истории (`keep: 'forever'`) запись других процессов ждёт дольше 2 с и отказывает. Альтернатива — порциями по `seq`: записи проходят, счёт не снимок.
- `pending` без `ORDER BY` неотличим тестом: порядок сейчас даёт индекс; `ORDER BY` оставлен — на порядок строк без него SQL не обещает.

**Хвосты:** `mutate` мутирует `*.test-kit.ts` как код: 30 из 42 выживших — стенды.
