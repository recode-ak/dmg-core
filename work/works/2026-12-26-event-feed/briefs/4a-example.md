# Бриф Ф4а. Пример и рецепт

## Цель и режим

В учебном примере есть обе стороны ленты: сервис `users` сообщает «пользователь удалён», приложение `todo` слушает — с тестом каждой стороны без сети. Рецепт «где застряло» пройден командами на трёх местах потери. Режим — новое поведение; ритм — по 2–3 родственных случая. Истории US-A2, US-A4, US-A5; критерий 9. [План](../plan.md) § 4 → Ф4а; [форма](../form.md) § 2 и § 4.

## Границы

- **Да:** новый каталог `src/testing/example/feed/`; в примере — `users.module.ts` и `contract.ts` модуля `users`, `user.events.ts`, `backend/todo/todo.module.ts`; `docs/reference/example.md`.
- **Нет:** ядро (`src/app`, `src/domain`, `src/arch`, `src/cli`); `App`, `AgentExampleApp` и раннер примера; новый вход пакета; гайды, `transport.md`, `CHANGELOG` (Ф4б). Красное из-за ядра — находка: остановка и возврат менеджеру.
- **Места по признаку:** `git grep -nE "UserEvents|UsersModuleDef|createTodoModule" src docs`.

## Было → станет

| Было | Станет |
|---|---|
| `users` и `todo` — в одном процессе | то же, и рядом вторая сборка: `users` — сервис, `todo` — приложение на его ленте |
| `user.removed` — внутреннее | `exposed: true`; у прежнего приложения не меняется ничего |

**Почему `users`, а не новый модуль:** реакция `releaseRemovedUserTasks` и задание `releaseInactiveAssignees` («догон реакции») уже есть — это и есть «весть» и «сверка». Реакция, задание и агрегаты `todo` не меняются ни строкой: главное, что пример показывает.

## Что уже есть

- Образец второй сборки рядом с основной — `src/testing/example/agent/`: имена файлов `agent-example.*`, граф, тест.
- `UserMemoryRepo`, `TaskJsonRepo`, `createUsersModule`, `createTodoModule`; `remoteModule`, `ModuleApi`, `HttpCommandTransport`, `CommandEndpoint`, `EndpointApi`, `HttpFeedSource`, `FeedOutbox`, `route`, `FeedReader`, `MemoryEventFeed`, `JsonFile` — `dmg-core/app`; `SqliteEventFeed` — `app/sqlite`.
- `testEnvelope`, `MemoryLogger`, `useTempDir`, `testUuid`, `expectOk`, `TEST_NOW` — `dmg-core/testing`.

**Проба** (копия на `081c8ee`): обе стороны по HTTP и SQLite — задача без исполнителя после `catchUp`; `tsc` — 0; `exposed` у события: `src/{arch,graph,domain}` — 1445, `src/{testing,web,gen}` — 1024, 0 красных; `arch:check` основного примера чист. `show` и `impact` называют событие «внешний модуль», реакцию — подписанной.

## Контракты

**Домен `users`.** `users.module.ts` — общий `parts` (`as const`) и два Def, как велит [external-service.md](../../../../docs/guides/external-service.md) § 3: `UsersModuleDef` и `ExternalUsersModuleDef` (`external: true`); второй — и в `contract.ts`, со строкой «Кто / Зачем». `UserEvents.removed` — `exposed: true`.

**`createTodoModule(deps, def = TodoModuleDef)`** — Def с другими `dependsOn`, тип прежний.

**`src/testing/example/feed/`**

| Файл | Что |
|---|---|
| `feed-example.app.ts` | `FEED_EXAMPLE_APP = 'example-tasks'` — одно имя для ленты и команд; `FeedTodoModuleDef` — `todo` над `ExternalUsersModuleDef`; `FeedExampleAppDef`: оба модуля, `processes: []` |
| `feed-example.graph.ts` | `FeedExampleGraph`, он же default |
| `feed-example.users.ts` | что отдаёт пакет сервиса: `UsersSource`, `usersModule(source, app, logger)` — `ModuleFactory`, `usersEvents(source)` — `Published` с именем `users` |
| `feed-example.service.ts` | `UsersServiceApp` — издатель |
| `feed-example.assembly.ts` | `FeedExampleApp` — читатель |
| `feed-example.context.ts` | общий `AppContext` двух сборок из каталога, портов и `Outbox` |

- `FeedTodoModuleDef` пишется полями: `name`, `label`, `description` — литералами, состав — из `TodoModuleDef`. Готовый Def не разворачивать: `label` станет `string`, и `createTodoModule` его не примет; разойдётся текст — `tsc`. Комментарий: в продукте Def один — меняется строка `users/contract.ts`; здесь оба приложения в одном дереве.
- `UsersSource = { url: string } | { feed: FeedSource; transport: CommandTransport<AppUser> }`; второе — тест и встраивание.
- `UsersServiceApp(env, ports)`: `env` — `AppEnv` примера; `ports` — `AppPorts` и `feed?: EventFeed`, без него — `SqliteEventFeed(<dataDir>/feed.db)`. Снаружи `api`, `feed`, `start()` и `handle` — `CommandEndpoint` с договором и лентой; адрес и порт — дело раннера. Маршрут — `route(UserEvents.removed, 'all')`. Вызывающий по сети — только `{ uuid }`, а операциям нужен `AppUser`: сервис восстанавливает его `Caller.fromJSON(caller.toJSON(), …)` без ролей, а не приведением типа.
- `FeedExampleApp(env, ports)`: `env` — `mode`, `dataDir`, `users: UsersSource`. Снаружи `api`, `feeds`, `start()` — подписка своих реакций, `listen()` — отдельно, `stop()`. Закладка — `<dataDir>/feed/users.json`; `resync` — `runJob(FeedTodoModuleDef, ReleaseInactiveAssigneesJobDef, …)`. Комментарии: `listen()` зовёт только бот — разовая CLI забрала бы событие; то же задание стоит и в расписании.

Комментарий — почему, а не что; кратко: файлы читают как образец.

**Неверное объявление** — новых форм нет; отказы ядра закреплены в его тестах.

## Рецепт

Команды — дословно в тесте; Ф4б переносит их в гайд. `<core>` в тесте — `bun src/cli/main.ts`.

1. `dmg-core oplog <данные сервиса>/oplog --aggregate <id> --json` → `events[].eventId` и `trace.correlationId`. **Уточнение к форме:** без `--json` лента номеров не печатает.
2. `bun -e 'import { Database } from "bun:sqlite"; console.log(new Database(process.argv[1], { readonly: true }).query("SELECT seq, name, app FROM events WHERE event_id = ?").get(process.argv[2]))' <данные сервиса>/feed.db <eventId>` → номер и адресат (`app: null` — всем); `null` — в ленте нет: `error` в логе сервиса.
3. `cursor.seq` в `<данные приложения>/feed/users.json` меньше номера — не забрано: `warn` о пропаже в логе приложения.
4. `dmg-core oplog <данные приложения>/oplog --request <correlationId>` → реакция и её ответ; дальше — `error` о пропуске.

## Случаи

**`feed-example.test.ts`** — описание. Граф `FeedExampleGraph`: узел `example-tasks/users/user/removed` — внешний и `exposed`; `releaseRemovedUserTasks` подписана на него; `impact` модуля `users` называет реакцию и задание. `arch:check` на `{ ...ExampleArch, ...FeedExampleGraph }` чист, кроме двух MAN-17 о файлах процессов: раскладка — основного примера, а процесс с операцией внешнего модуля невозможен; сверять точным списком. У `ExampleGraph` событие не внешнее.

**`feed-example.service.test.ts`** — издатель, без сети, лента — `MemoryEventFeed`:
- удалили — `feed.read('example-tasks', null)` отдаёт одно событие с этим `userId`; никто не слушает — `removeUser` отвечает `Ok`;
- отказ `removeUser` (второй раз) — в ленте по-прежнему одно;
- лента бросает — `Ok`, пользователь удалён, `error` в логе;
- `handle`: `getUser` от системы отвечает; без имени приложения — 401.

**`feed-example.assembly.test.ts`** — читатель, без сети и часов, `transport` — объект теста:
- § 2 формы дословно: `catchUp` → `append` → `catchUp` — задача без исполнителя;
- тот же конверт подан второй записью — исполнился снова, итог тот же, без отказов в логе;
- подписан `start()` — реакция одна (записи журнала операций);
- пока не слушали, пользователя удалили, вести нет — первый `catchUp` освобождает задачу сверкой;
- сервис лежит (`feed` и `transport` бросают) — `catchUp` возвращается, `warn`, задача на месте; ожил — освобождена;
- поля не по схеме — `testEnvelope` бросает;
- `listen()` и `stop()` — кончается, событие дошло. Ждать условием, а не сном.

**`feed-example.where-stuck.test.ts`** — рецепт. Обе сборки на диске, `users` — `Bun.serve` на `127.0.0.1`, порт 0; команды — процессами. Перед потерей одно событие уже прошло: лента и закладка не пусты.

| Потеря | Как | Что говорит рецепт |
|---|---|---|
| не в ленте | `append` этого события бросает, файл прежний | шаг 1 — `eventId` есть; шаг 2 — `null`; `error` сервиса называет `eventId` |
| не забрано | сервис остановлен до `catchUp` | шаг 2 — номер; шаг 3 — закладка меньше; `warn` о пропаже |
| реакция отказала | файл задач приложения испорчен | шаг 3 — закладка не меньше; шаг 4 — реакция с кодом отказа; `error` о пропуске называет реакцию и `eventId` |

В первых двух причину убрали, приложение запустили заново — задача освобождена.

**Не проверяем повторно:** попытки, сроки, `lost`, падения — `src/app/feed`; HTTP — `src/app/remote`.

**Мутаций нет:** образец и проводка. Защиту доказывают поломки руками на копии дерева, каждая красит случай: `exposed` снят; маршрут отдаёт `null`; `resync` — пустой `ok()`; `publishers: []`; роли по сети приведением типа.

## Критерии приёмки

- `bun test src/testing/example src/cli` — 0 fail; файл рецепта — не дольше 10 с, процессов после него не остаётся;
- `bun run tslint`, `lint`, `docs:check` — 0; `arch:check` основного примера чист;
- красный до кода: узла внешнего события в графе примера нет.

## Документы

`docs/reference/example.md`: `covers` — `src/testing/example/feed/**`; строки раскладки; абзац в § 2 — что это, что входом не является, какой файл у чьей стороны; `ExternalUsersModuleDef` в составе входа. Рецепт сюда не пишется: его место — гайд (Ф4б), здесь — путь к тесту без ссылки (направления D-59). `verified:` ставит менеджер. По `docs:impact` на изменённые пути — правка только ставшего неверным.

## Доступ и риски

Сеть — только `127.0.0.1`. В событии — один `userId`. `users` хранит людей в памяти: перезапуск сервиса «оживит» удалённого, поэтому в случае «не забрано» поднимают `handle` того же объекта.

**Скорость.** Независимые проверки — частями и рядом в одном вызове, без тяжёлых вместе: `tsc`, `lint` и тесты каталога — можно. Проверок не убавлять. `check` и `e2e` запускает менеджер.

**Решено без человека:** издатель — `users`; стабильного входа у примера ленты нет; рецепт — с `--json`. **Вопросы:** нет.

## Сдача

**Статус:** готово. Вторая сборка примера — `src/testing/example/feed/` (сервис `users`, приложение `todo` на его ленте, по тесту на каждую сторону, рецепт командами); в домене `users` — `ExternalUsersModuleDef` и `exposed` у `user.removed`; `createTodoModule(deps, def)`; `docs/reference/example.md`. Реакция, задание и агрегаты `todo` не менялись, ядро не менялось; находок о ядре нет.

**Отступления:**

- ритм: тесты каждой части написаны раньше кода, но красный запуск был только у графа (нет `feed-example.graph`; затем `impact` и MAN-17); тесты издателя, читателя и рецепта до кода не запускались, их защиту доказывают поломки;
- `impact` модуля `users`: задание — в «зависят», реакция — в «запускает» (подписана, а не зовёт); случай сверяет оба списка;
- рецепт: отказ `append` — подменой метода у `users.feed` этого экземпляра, чтобы сервис работал на своём `feed.db` по умолчанию;
- тесты зовут внутренние пути ядра: заголовки провода (`remote/command-wire`), `OperationLogReader`;
- сверх брифа — случай «вызывающий по сети — без ролей: чужую карточку человек не видит»: без него приведение типа не краснело бы.

**Проверки:**

- `bun test --timeout 30000 src/testing/example src/cli` — 1596 pass, 0 fail, 41 с;
- `feed/` — 17 случаев, около 1 с; рецепт — 3 случая, меньше 1 с, три прогона подряд зелёные;
- `bun run tslint`, `lint`, `docs:check` — 0; `ArchChecker` по `ExampleArch` и `AgentExampleArch` — пусто;
- менеджер, `bun run check`: первый прогон — 1 красный (ссылка из справочника на код примера против направлений D-59), снято; второй — код 0, 6349 pass, 0 fail, 26 с.
- менеджер, на `c26476c`: `bun run e2e` — код 0; `bun run docs:covers --strict` — четыре листа ждали `verified:`, сверены: изменённого не описывают.

**Поломки руками** (копии дерева, `bun test src/testing/example/feed`, все красные):

| Поломка | Красных из 17 | Что краснеет |
|---|---|---|
| `exposed` снят | 9 | граф, `arch:check`, все случаи издателя и рецепта (сборка: «не exposed») |
| маршрут отдаёт `null` | 5 | издатель (событие в ленте, `error` ленты), рецепт |
| `resync` — пустой `ok()` | 3 | «вести нет», «сервис лежит», рецепт «не в ленте» |
| `publishers: []` | 8 | читатель и рецепт |
| роли по сети приведением типа | 1 | «вызывающий по сети — без ролей» |

**Правки менеджера:** имя приложения в `usersModule` — аргументом: пакет сервиса читателя не знает; номер фазы из комментария теста убран; `ports` у `UsersServiceApp` — необязательны.

**Крайние случаи:** все из раздела «Случаи». **Лишние тесты:** нет; удалённых нет.

**Мутации:** нет, по брифу: образец и проводка.

**Пробелы:** `start()` сервиса ничего не подписывает (реакций у `users` нет) и отдельно не проверяется; ожидание в случае `listen()` — опрос условия не дольше 2 с.

**docs:impact** (по изменённым путям `src` и `docs/reference/example.md`):

- docs/reference/example.md — обновлён;
- docs/concepts/reading-a-module.md — не затронут, потому что паспорт `todo` и порядок чтения модуля прежние;
- docs/guides/layer-code.md — не затронут, потому что порядок письма слоя не менялся;
- docs/guides/layer-review.md — не затронут, потому что чек-листы слоя не менялись;
- docs/reference/testing.md — не затронут, потому что хелперы тестов не менялись.

`verified:` — `c26476c`, поставил менеджер.

**Сомнения:**

- `ExternalUsersModuleDef` попал и в стабильный вход `dmg-core/testing/example` (там `export *` контракта) — сказано в `example.md` § 2; в `CHANGELOG` — Ф4б;
- для гайда (Ф4б): при пустой ленте в закладке `cursor: null`, шаг 3 читается как «не забрано».

**Хвосты:** нет.

**После ревью** ([отчёт](../reviews/4a-example.md)): девять правок; рецепт уточнён — шаг 2 ищет по id записи, полный текст — [заготовка](../recipe.md); случаев стало 19. На `c4a0482`: `bun run check` — код 0, 6351 pass; `bun run e2e` — код 0. Листы по `covers:` сверены ещё раз.
