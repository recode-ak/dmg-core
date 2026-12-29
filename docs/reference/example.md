---
covers:
  - src/testing/example/index.ts
  - src/testing/example/example.arch.ts
  - src/testing/example/example.graph.ts
  - src/testing/example/screen.arch.ts
  - src/testing/example/agent/**
  - src/testing/example/feed/**
  - src/testing/example-provider/dmg-core.ts
verified: e7a6820c
---
# Учебный модуль

**Назначение:** раскладка учебного приложения `src/testing/example` (модули `todo` и `users`) — образца всех артефактов в документации пакета; вход для тестов внешних пакетов — `dmg-core/testing/example`; фикстура поставщика `example-provider`.

---

## 1. Раскладка `src/testing/example`

Форма — `single` (D-106). Пути ниже — от `src/testing/example/`.

| Что | Путь |
|---|---|
| kernel | `platform/kernel/` |
| домен модуля | `platform/domain/<m>/` |
| реализация модуля | `backend/<m>/` |
| `AppDef` | `platform/domain/example.app.ts` |
| процессы приложения (`ProcessDef`) | `platform/domain/processes/task-path.process.ts` (верхний), `task-release.process.ts` (вложенный) |
| участники процессов | `platform/domain/example.actors.ts` |
| вход графа (`dmg-core graph`), `{ def }` | `example.graph.ts` |
| `ArchApp` (`{ ...ExampleGraph, layout, … }`) | `example.arch.ts` |
| вход `dmg-core/testing/example` | `index.ts` |
| `ArchApp` расширения графа | `screen.arch.ts` |
| вход тестового кода модуля (TST-07): Def для сева мира тестов | `platform/domain/todo/testing.ts` |
| сборка | `runners/assembly/app.ts` |
| сценарий через модули на мире тестов (D-136) | `runners/assembly/app-world.test.ts` |
| раннер | `runners/cli/` |
| расширение графа и проверок: описание | `screen/` |
| расширение графа и проверок: исполнение | `screen-code/` |
| приложение с агентом: `AppDef`, открытое агенту, вход графа, `ArchApp` | `agent/agent-example.{app,manifest,graph,arch}.ts` |
| приложение с агентом: сборка (`AgentExampleApp`) | `agent/agent-example.assembly.ts` |
| приложение с агентом: свой набор инструментов (`AgentExampleHelpTools`) | `agent/agent-example.help-tools.ts` |
| приложение с агентом: подключение к модели (`ClaudeModel`) | `agent/agent-example.claude-model.ts` |
| приложение с агентом: промпт | `agent/agent-example.prompt.ts` |
| вход `dmg-core/testing/example-agent` | `agent/index.ts` |
| шина, приложение задач (издатель и читатель): `AppDef`, договор для соседей, вход графа | `feed/feed-example.{app,graph}.ts` |
| шина: что отдают подключающимся пакеты сервисов (`usersModule`, `usersEvents`; `tasksModule`, `tasksEvents`) | `feed/feed-example.{users,tasks}.ts` |
| шина: сборка `users` — издателя на JSON (`UsersServiceApp`) | `feed/feed-example.service.ts`; репозиторий — `backend/users/infra/user.json-repo.ts` |
| шина: сборка задач — издателя на SQLite (`FeedExampleApp`) | `feed/feed-example.assembly.ts` |
| шина: сборка бота — читателя обоих (`FeedBotApp`) | `feed/feed-example.bot.ts` |
| шина: общее сборок — контекст и вход команд | `feed/feed-example.context.ts` |
| шина: приложения настоящими процессами (раннер-образец) | `feed/feed-example.processes.test.ts`, `feed/feed-example.process.test-kit.ts` |
| шина: «где застряло» командами | `feed/feed-example.where-stuck.test.ts` |

Расширение графа и проверок (`screen/`, `screen-code/`) читается как образец, стабильным входом не является; как его писать — `guides/graph-extension.md`. Правило `SCR-01` («экран без UC») объявляет `debt` и возвращает `GraphFinding` — образец отступления по узлу (D-120).

## 2. Вход для внешних пакетов

`dmg-core/testing/example` — учебное приложение для тестов пакетов-потребителей: `ExampleApp`, `ExampleAppDef`, типы `ExampleAppEnv`, `ExampleAppPorts`, `ExampleUser` (внутри примера — `App`, `AppEnv`, `AppPorts`, `AppUser` по правилу 3 «Принципа» [naming.md](./naming.md): на входе пример встречается с приложением потребителя), контракты модулей todo и users (D-101). Контракт users — два Def: `UsersModuleDef` и `ExternalUsersModuleDef` (`users` как чужой сервис). Контракт todo отдаёт и `TaskAr`, `TaskPolicy`, `TaskRules`, `OPEN_TASKS_LIMIT` (D-104), и Def ER и Job, стоящих на этапах процессов: `ReleaseRemovedUserTasksErDef`, `ArchiveDoneTasksJobDef`, `ReleaseInactiveAssigneesJobDef`. Стабилен только этот вход: глубокие пути `dmg-core/testing/example/*` — нет. Исходники читаются как образец, зависеть от них нельзя. Остальные подпути пакета — `README.md`, «Подпути».

`dmg-core/testing/example-agent` — приложение с агентом `example-agent`: `AgentExampleAppDef` (модули `todo`, `users` и `agent` из пакета, процессы учебного), `AgentExampleManifest` (открыты `listTasks`, `listAssignedTasks`, `getUser`; место `tasks`), `AgentExampleGraph`, пример своего набора `AgentExampleHelpTools` (набор `help`, инструмент `help_topic`, открыт всем; подключается через `sets`) и сборка `AgentExampleApp` (тип `AgentExamplePorts`): `new AgentExampleApp(env, ports)`, где `env` — как у учебного, `ports` — порты учебного и `model` (`AgentModel`, обязательна), `sets` — наборы вдобавок к операциям, `limits` (без них — умолчания модуля); снаружи `api`, `callers`, `start()`. Разговоры — в памяти. `ArchApp` — глубоким путём `dmg-core/testing/example/agent/agent-example.arch`. Модуля `agent` в раскладке приложения нет: он из пакета.

Два образца входа продукт копирует себе, сборка примера подключение не зовёт (модель приходит портом):

- `ClaudeModel` (типы `ClaudeModelSpec`, `ClaudeUsage`) — порт `AgentModel` поверх Messages API Claude на `fetch`: `new ClaudeModel({ apiKey, model, baseUrl?, onUsage? })`. Ключ приходит аргументом из точки входа (ARC-09); `baseUrl` — только `https` или `http` на `localhost` и `127.0.0.1`; перенаправление не выполняется. Ответ до 4000 токенов, усилие `medium`, кеш промпта. Один повтор — на 429 с названным сроком до 5 с и на 5xx. Ход модели кроме конца ответа и вызовов — неудача с кодом `stop_reason`, отказ HTTP — `http_<код>`, тело отказа не читается. Токены обращения — в `onUsage`; цену считает продукт. Имя модели не проверяется: ошибка в нём — `http_404` на каждом вопросе. Ключ — печатные знаки ASCII без пробелов, `baseUrl` — без `?` и `#`: иначе отказ конструктора.
- `AGENT_EXAMPLE_RULES` — общие правила ответа, `AGENT_EXAMPLE_PROMPT` — они же с первой строкой о приложении; сборка примера берёт его.

`feed/` — три приложения на шине событий из тех же модулей; сборки берут порт `Feed` из окружения (`dmg-core feed` по HTTP или `MemoryFeed` в одном процессе):

| Приложение | Хранит | Отдаёт | Слушает |
|---|---|---|---|
| `users` — `UsersServiceApp` | `users.json`, исходящие `outgoing.db` | `users.user.removed` | — |
| `example-tasks` — `FeedExampleApp` | `todo.db` (`SqliteStore`) | `todo.task.assigned` | `users` |
| `example-bot` — `FeedBotApp` | `chats.json` | — | обоих |

У задач весть — реакция `releaseRemovedUserTasks`, сверка — задание `releaseInactiveAssignees`: оно делает меньше реакции — собственные задачи удалённого в архив не уберёт, а сверка продукта обязана покрыть всё; реакция, задание и агрегаты те же, что в основном приложении, отличаются `dependsOn` паспорта `todo` и проводка сборки. Бот своих модулей не имеет: оба соседа — удалённые; получив весть о назначении, переспрашивает `getTaskAssignee` (весть могла пролежать), а сверкой `users` забывает чаты тех, кого нет. Издатель открывает `sender`: раннер зовёт `sender.start()`, когда вход уже слушает, и `sender.stop()` при остановке. Входа пакета у `feed/` нет: читается как образец. Где застряло событие, которое не дошло, — командами в `feed-example.where-stuck.test.ts`.

## 3. Фикстура поставщика `example-provider`

`src/testing/example-provider/` — образец пакета-поставщика: вход `dmg-core.ts` с видом `gen` `example-unit` и двумя листами контура в экспорте `launch`. Как писать своего поставщика — `guides/provider-extension.md`.
