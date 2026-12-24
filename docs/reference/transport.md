# Транспорт

**Назначение:** внешние контракты модуля — форма команды и ответа, HTTP, MCP, in-proc. Генераторы транспорта — потребители графа (`dmg-core/graph`); в пакете пока не входят. Решения — D-17, D-28, D-46, D-49, D-56, D-57 ([decisions.md](../decisions.md)).

---

## 1. Общее

- Транспорт предусмотрен **генерируемым** из Def: роутинг, валидация, описание контракта, без ручных ручек. Генераторов HTTP и MCP в пакете нет; их источник — граф: у узла UC — JSON Schema входа и выхода, у события и ошибки — схема payload ([graph.md](./graph.md)).
- Ответ — сериализованный `Result`:
  ```json
  { "ok": true, "value": { } }
  { "ok": false, "error": { "code": "TASK_ALREADY_DONE", "kind": "conflict", "payload": { } } }
  ```
- Сериализует и восстанавливает ответ Def UC: `serializeResult` / `restoreResult`; ошибка — без `label`/`description`, их клиент берёт из Def ([errors-result.md](./errors-result.md) §2). Код или payload вне контракта UC → `SERVER_INTERNAL`.
- Выход UC — только простые данные: время — `Timestamp`-число; без `Date`, `Map`, `undefined` в значениях. Клиент выход повторно схемой не проверяет — кроме `remoteModule` (§ 4): внешний сервис может быть другой версии.
- Агрегаты передаются **снапшотом**; клиент восстанавливает их в `ReadonlyAr`.
- Маппинг `kind` → представление транспорта — **только в адаптере**.

## 2. HTTP

Раздел — контракт. В пакете его держат клиент `HttpCommandTransport` и вход сервиса `CommandEndpoint` (`dmg-core/app`); другой раннер или генератор пишет по нему же.

- Всегда `POST /api/<module>` с телом JSON-команды:
  ```json
  { "uc": "completeTask", "input": { "taskId": "…", "expectedVersion": 3 }, "meta": { "requestId": "…" } }
  ```
- Команда — простые данные: `uc` — `name` Def UC, имени модуля в ней нет. Клиент собирает её из Def: `ucDef.command(input)` → `Command<D>`.
- `meta` — расширение без смены протокола: `requestId`.
- Caller и `Trace` в команду не входят: их передаёт транспорт (заголовки, токен); заявка делегирования (`DelegationClaim`) — тоже, резолвер приложения проверяет её на каждом запросе (D-89).
- **Модуль адресует URL:** `apiApp` выбирает `apiModule` по `<module>`, тот исполняет `dispatch(command, caller, trace)` и находит UC по имени. Неизвестный модуль или UC → `Err` `OPERATION_NOT_FOUND` (`not_found`, payload `{ module, uc }`).
- `OPTIONS /api/<module>` — контракт модуля: UC с JSON Schema входа и выхода, ошибки, описание политики, `label`/`description`. `CommandEndpoint` его не отдаёт: на всё, кроме `POST`, — 405.

**Ожидаемая версия.** Поле входа UC `expectedVersion` (схема `F.expectedVersion('<агрегата>')`), а не `meta`. UC сверяет её шагом `this.expectVersion(ar, expectedVersion)`: расходится — `VERSION_CONFLICT` без записи; не прислана — сверки нет. Поле видно в `OPTIONS` и входит во вход отсева повторов.

**`requestId`.** Клиент создаёт его один раз на намерение и повторяет при ретраях; это и след (`Trace`, `correlationId`), и ключ идемпотентности command UC — отдельного ключа нет. Один `Trace` с id клиента — одна команда: новая команда — новый `requestId` и новый `Trace`; один след на разные команды даёт `REQUEST_CONFLICT` `reason: 'input'` (тот же вход — сохранённый ответ первой). В тестах — фабрика следа, а не константа: `const req = () => Trace.fromRequest({ requestId: crypto.randomUUID() })`.

**Отсев повторов** — в `dispatch` модуля, через порт `ReplayStore` (`AppContext.replay`; по умолчанию `InProcReplayStore`: TTL 24 ч и ёмкость; хранилище, переживающее рестарт, даёт приложение).

| Случай | Поведение |
|---|---|
| Отсеивается | command UC, `requestId` прислал клиент (`trace.clientRequestId`) |
| Не отсеивается | query; серверный `requestId`; след события или Job; вызывающий `system`; гость без `visitorId` |
| Ключ | модуль + вызывающий (`user` — субъект; `delegate` — субъект и заместитель; гость — канал и `channel.visitorId`) + `requestId` |
| Вход | канонический JSON `{ uc, input }`, ключи объектов отсортированы. У операции с меткой `F.sensitive` или `F.secret` во входе (и с неразбираемым видом схемы) в хранилище уходит `sha256:<hex>` от `<ключ>\n<канонический JSON>`: открытым текстом данные там не лежат, одинаковый вход разных людей не совпадает. Соли у отпечатка нет, а ключ хранилище знает: короткий или угадываемый вход (номер телефона, слово из списка) подбирается перебором |
| Тот же вход | сохранённый `Ok` без исполнения UC, без Policy и лога операций; `info` в логгер (`requestId` и `reason` — в `meta`) |
| Другой вход | `REQUEST_CONFLICT`, `reason: 'input'` |
| Первый ещё исполняется | `REQUEST_CONFLICT`, `reason: 'in_progress'` |
| Выход с `F.secret` | ответ не хранится (D-124): `complete` кладёт маркер «исполнено», повтор — `REQUEST_CONFLICT`, `reason: 'executed'` |
| Сохраняется | только `Ok` (у выхода с `F.secret` — маркер «исполнено», ответа нет); после `Err` или исключения запись снимается |
| Сбой процесса после `claim` | запись остаётся «в работе» до TTL: повтор получает `in_progress`, а не второе исполнение |
| Переполнение `InProcReplayStore` | старейшие записи забываются, в том числе «в работе»: повтор такого запроса исполнится снова |

- **`REQUEST_CONFLICT`** — `conflict` → 409, базовая ошибка ядра, payload `{ requestId, reason }`; `info` в логгер, `requestId` и причина — в `meta`.
- Порт `ReplayStore`: `claim(key, input)` до исполнения атомарно проверяет и занимает ключ (запись «в работе») и выдаёт токен владельца; `key` и `input` строит `dispatch`. Своё хранилище (файл, общая БД) даёт атомарность блокировкой или сравнением с заменой: два параллельных `claim` не займут ключ оба. `complete(key, token, answer)` и `release(key, token)` действуют только для владельца: запись под ключом с другим токеном (прежняя истекла или вытеснена, ключ занял новый запрос) не трогают. Ответ — JSON-совместимые данные, хранилище отдаёт копию.
- Сбой хранилища (ERR-07): сбой `claim` — `SERVER_INTERNAL` и `error` в логгер, UC не исполняется; сбой `complete` или `release` — `error` в логгер, ответ UC возвращается как есть.

Маппинг `kind` → HTTP-статус (в адаптере):

| kind | Статус |
|---|---|
| `validation` | 422 |
| `unauthorized` | 401 |
| `access` | 403 |
| `not_found` | 404 |
| `conflict` | 409 |
| `internal` | 500 |

### Клиент и вход пакета

- **Заголовки** — `dmg-caller` и `dmg-trace`: `encodeURIComponent` от `JSON.stringify` формы `caller.toJSON()` и `trace.toJSON()` (заголовок HTTP не несёт кириллицу). От субъекта — человека, обоих лиц заместителя, `person` системы — едет и принимается только `uuid`.
- **Канал следа** у сервиса — имя приложения; `visitorId`, если был, — `<прежний канал>:<visitorId>`: иначе гости разных каналов сольются (D-56).
- **Доверие.** Вход верит заголовкам: раннер слушает `127.0.0.1` (`Bun.serve` без `hostname` слушает все адреса). Адрес и `Origin` вход не проверяет.
- **Открыто** — только операции договоров, переданных `CommandEndpoint`; чужой модуль или UC — `OPERATION_NOT_FOUND`. Модуль без `external: true` вход не примет — исключение при сборке.
- **Пределы:** тело команды и тело ответа — 4 МиБ, считается по мере чтения, не по `Content-Length`; ответ вместе с телом клиент ждёт 3000 мс (`timeoutMs`).
- **Без повторов:** клиент не повторяет запрос, по редиректу не ходит, соединение из пула не берёт.

| Отказ входа без `Result` | Статус |
|---|---|
| путь не `/api/<module>` | 404, текст |
| не `POST` | 405, `allow: POST` |
| тело больше предела или не JSON; нет или неверны заголовки; не команда | 400, текст, `warn` |

`ApiApp` бросил — `SERVER_INTERNAL`, 500, `error`.

| Сбой у клиента | Ответ вызывающему | Лог приложения |
|---|---|---|
| нет связи, обрыв, тайм-аут; статус 3xx (причина «редирект», тело не читается); тело не JSON или больше предела; ответ не по протоколу | `SERVICE_UNAVAILABLE` `{ service }` | `warn` с причиной |
| сервис ответил `SERVER_INTERNAL` или `OUTPUT_VALIDATION` | `SERVICE_UNAVAILABLE` `{ service }` | `warn` с кодом |
| `OPERATION_NOT_FOUND` | как есть | `warn` |
| прочий отказ, в том числе `SERVICE_UNAVAILABLE` самого сервиса | как есть; статус HTTP не смотрится | — |

`SERVICE_UNAVAILABLE` на команде значит: исполнена ли она — неизвестно. Вход команды и тело ответа в лог не пишутся.

## 3. MCP

Цель по D-18, в пакете не реализовано: генератора MCP нет.

- UC → **tool**: `name` (`<module>.<uc>`), `description` из Def, `inputSchema` из JSON Schema; аннотации: query → `readOnlyHint`, command → `destructiveHint` по необходимости.
- Граф → **resources**: документ графа приложения ([graph.md](./graph.md)) и его срезы — карта модулей, страницы модулей и агрегатов, каталоги событий и ошибок.
- `Err` → результат tool с `isError`; текст — по умолчанию `ErrorText` ([errors-result.md](./errors-result.md) §2).
- Caller: только query, dev-окружение, явно заданный `user` (D-18).

## 4. Клиенты: in-proc и `ModuleApi`

Форма та же, что у HTTP: команда `{ uc, input, meta? }` и `Result`. В процессе JSON-сериализации нет, объекты передаются как есть; клиент вне процесса (`ModuleApi`) получает ответ простыми данными и восстанавливает его по Def UC.

| Клиент | Вызов | Ответ |
|---|---|---|
| приложение в процессе (бот, story, CLI) | `apiApp.dispatch(moduleDef, ucDef.command(input), caller, trace)` | `Result<OutputOf<D>, UseCaseErrorOf<D>>` как есть |
| вызов по имени (`call <module>.<operation>` раннера каркаса) | `apiApp.dispatchByName(module, { uc, input }, caller, trace)` | `Result`; вход проверяет схема UC (`INPUT_VALIDATION`) |
| клиент вне процесса (web UI, другой сервис) | `moduleApi.dispatch(ucDef.command(input), caller, trace)`; `ModuleApi` (`dmg-core/app`) — Def модуля и `CommandTransport` | `Result`, восстановленный по Def UC; ошибка вне контракта — `SERVER_INTERNAL` и `warn` с исходным `code` (ERR-07) |
| другой модуль | фасад `ModuleFacade` (D-43) — сахар поверх команды | `Result`; `ReadonlyAr` строит вызывающий |

- `apiApp.dispatch` по Def — обёртка над `dispatchByName`. Команда UC другого модуля — ошибка компиляции; модуль не подключён или UC не найден — `OPERATION_NOT_FOUND`.
- Caller и `Trace` — явные аргументы, их строит раннер.
- `CommandTransport`: `send(module, command, caller, trace)` → `SerializedResult`; caller и trace транспорт переводит в токен и заголовки. Реализация пакета — `HttpCommandTransport` (§ 2).
- Вынос модуля в сервис (D-28) предусмотрен: `apiApp` строит фасад зависимости над модулем её фабрики, удалённую зависимость подключает прокси-фабрика: `remoteModule(def, client, deps)` — `ModuleFromDef` с прокси UC над `ModuleApi` или обёрткой над ним. `def` — договор (`external: true` без ER и Job); прокси проверяет `callers`, ограничения заместителя и вход до сети, а ответ — по схеме выхода (расхождение — `SERVER_INTERNAL` и `error`). Выход разбирают обе стороны одной схемой: `v.transform` в нём обязан быть идемпотентным, иначе ответ молча другой или `SERVER_INTERNAL`. Доставки событий между процессами нет (`DEBT-5` реестра долга пакета); вызов через фасад — от `SystemCaller`, повторы не отсеиваются (D-56).
- Видимость UC для вызова по имени — `callers` и Policy, не `contract.ts` (D-54).
