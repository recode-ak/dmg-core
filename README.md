# dmg-core

**Назначение:** что такое пакет `dmg-core`, какие у него цели и как начать с ним работать — первое, что читает новый пользователь пакета.

Фреймворк DMG (Domain Manifest Graph) для TypeScript и Bun. Каждая доменная сущность объявляется один раз манифестом (`XxxDef.define`), а из него выводятся типы, базовые классы, проверки архитектуры, граф приложения и транспорт. Домен чистый и синхронный, модули связаны только по `dependsOn`, поэтому вынос каждого в отдельный сервис предусмотрен (D-28).

Документация на русском. Образец всех артефактов — учебный модуль [`src/testing/example`](src/testing/example/example.arch.ts) (модули `todo` и `users`).

## Цели пакета

**Цель:** база для проектов, которые начинают модульным монолитом и дёшево уходят в сервисы — модуль выносится в другой процесс, на другой сервер или в другой язык (сценарии роста `GR-01`, `GR-02`, [concepts/layers.md](docs/concepts/layers.md#сценарии-роста)). Решение пакета пересматривается, если мешает цели: новая запись решения, а не обход (D-109). Вынос предусмотрен решениями и раскладкой, но вживую пока не проверен ([гайд выноса](docs/guides/extract-module.md)).

Фреймворк решает три боли: описание одной сущности в пяти-шести местах, скрытые связи между модулями и логику, размазанную по слоям вместо домена.

**Что даёт из манифеста** (D-01). Один `*Def` порождает всё остальное, поэтому расхождений между кодом и декларацией не бывает:

| Потребитель | Что получает |
|---|---|
| Программист | типы, базовые классы без boilerplate, `Result` с исчерпывающими ошибками |
| Транспорт (фронт↔бэк, сервис↔сервис) | автороутинг, автовалидацию, контракт модуля по запросу |
| PO / аналитик | доменную документацию: модули, агрегаты, статусы, каскады, ошибки |
| LLM (MCP) | UC как tools, доменный граф как resources |
| Декларации | проверку, что код соответствует декларациям: тип, `arch:check` и снимок состояния — без тестов, переписывающих объявление |

**Как устроен код, который из этого вырастает:**

- **Четыре оси** (D-106): фреймворк (`dmg-core`) → платформа приложения (`kernel` и домен) → реализации (пакет на модуль домена) → раннеры (сборка и процессы). Импорты идут только в одну сторону ([layers.md](docs/reference/layers.md)).
- **Домен един, чист и синхронен** (D-03): вся предметка и все контракты (UC, ER, Job, фасады, модули) живут в домене, без IO; асинхронность — только `Loader<T>`.
- **Вынос модуля в сервис предусмотрен** (D-28, D-108): межмодульно — только фасады и события по `dependsOn` (DAG); в `monorepo` единица выноса — пакет workspaces (основной случай — пакет реализации модуля), его границу и объявленные зависимости проверяет `arch:check` (ARC-14…16). Модулю в другом репозитории нужны лишь контракты зависимостей, а сервис из одного модуля — то же приложение со своей сборкой. Модуль другого приложения подключается `remoteModule`, сервис принимает команды через `CommandEndpoint` ([гайд](docs/guides/external-service.md)); его события доходят до приложения шиной ([отдать](docs/guides/external-events-publish.md), [слушать](docs/guides/external-events.md)), вживую вынос не проверен.
- **Декларация + верификация** (D-12): каждая декларация проверяется типом, рантайм-ассертом или контрактным тестом, а правила архитектуры (ARC, DOM, ERR, API, CODE) — линтером и `ArchChecker` с ID нарушений ([rules.md](docs/reference/rules.md)).
- **Штатный отказ — `Result`, а не `throw`** (D-13): ошибка знает свой `code` и нейтральный `kind`, транспортный маппинг остаётся в адаптерах.

Итог: доменная логика собрана в одном месте, границы модулей проверяются автоматически, а транспорт, документация и MCP-инструменты не пишутся руками. Реестр решений — [decisions.md](docs/decisions.md).

## Установка

Нужен Bun ≥ 1.3.9. `valibot` и `@valibot/to-json-schema` — peer-зависимости (каркас `init --profile` добавляет их сам).

## Быстрый старт: новый проект

Каркас — конфиги, `check`, корень сборки, раннер CLI и листы контура продукта — создаёт `init --profile` ([гайд проекта](docs/guides/project.md)). Сначала `bun add`, потом `init`:

```sh
mkdir school && cd school && echo '{ "name": "@acme/school" }' > package.json
bun add dmg-core                         # до публикации: bun add ./dmg-core-<версия>.tgz
bunx dmg-core init --profile single      # один пакет: src/platform, src/backend, src/runners
# или
bunx dmg-core init --profile monorepo    # пакеты platform/*, backend/*, runners/*
bun install && bun run docs:gen && bun run check   # docs:gen — состояние из графа: оно в гейте
```

Продукт со слоем (пакет-поставщик: UI, каналы) ставит пакет слоя до `init` и называет его флагом: `bun add <пакет>`, затем `bunx dmg-core init --profile single --provider <пакет>` — каркас пишет `providers` и ставит листы слоя вместе с листами ядра.

Затем разработчик говорит агенту «настрой проект» — агент доводит проект по [запуску проекта](docs/product/processes/launch.md); после него владелец говорит «опиши продукт» — агент ведёт его по [описанию продукта](docs/product/processes/describe.md). Готовность частей — `dmg-core launch --check [project|product]`.

Дальше — модули генератором; он же подключает их к приложению (корень сборки, файл `AppDef`, зависимость пакета модуля):

```sh
bunx dmg-core gen module todo --write
bunx dmg-core gen aggregate todo.task --write
bunx dmg-core gen uc todo.task create --write     # рабочий UC создания
bun install && bun run docs:gen && bun run check  # зелёный без ручных правок; docs:gen — состояние после gen
bun run graph                                     # .dmg/graph.json — документ графа приложения
bunx dmg-core web                                 # .dmg/graph.html — тот же граф страницей: открой в браузере
APP_DATA_DIR=data bun src/runners/cli/main.ts call todo.create --user <uuid>   # single
APP_DATA_DIR=data bun runners/cli/src/main.ts call todo.create --user <uuid>   # monorepo
```

Дальше — смысл заготовок: поля state, операции Ar, схемы входа, `callers` и Policy UC (`TODO` в коде).

Подробно, с тем, кто что правит руками, — [docs/guides/project.md](docs/guides/project.md); приложение и раннер — [docs/guides/app.md](docs/guides/app.md).

## Быстрый старт: существующий проект

```sh
bun add dmg-core valibot @valibot/to-json-schema
bunx dmg-core init
```

`init` без профиля создаёт `.dmg/config.json` с секцией `gen` и печатает лист входа — [`docs/product/entry.md`](docs/product/entry.md); строку маршрута на него в файл инструкций агентов проекта вписывает проект. Каркас `init --profile` пишет ещё листы контура продукта (в их числе `AGENTS.md` со строкой маршрута) и пустые индексы работ `work/`; чего из листов не хватает существующему проекту, показывает `dmg-core launch`, создаёт — `dmg-core launch --write` ([справочник](docs/reference/launch.md)). Файлы DMG проекта лежат в каталоге `.dmg/`: конфиг `.dmg/config.json` (коммитится), граф `.dmg/graph.json` (в `.gitignore`); прежний `dmg-core.json` в корне и секции `skills`, `roles`, `instructions` — отказ с подсказкой. Виды `gen` и слои других пакетов подключаются секцией `providers` ([гайд](docs/guides/provider-extension.md)).

1. **Модуль.** `bunx dmg-core gen module todo --write` создаёт паспорт модуля в домене (`src/platform/domain/todo/`) и прикладной слой (`src/backend/todo/`). Без `--write` команда только печатает план. Каталоги и импорт домена задаёт секция `gen` в `.dmg/config.json` ([gen.md](docs/reference/gen.md)).
2. **Агрегат и операции.** `gen aggregate todo.task` добавляет state, события, ошибки, Ar, Policy и репозиторий. `gen uc todo.task complete-task` создаёт пару «контракт в домене ↔ реализация в прикладном слое», `er` и `job` работают так же, а `dcs` / `dqs` создают доменные сервисы. В заготовках остаются `TODO` — по ним видно, что заполнить. Как именно, подскажет гайд вида ([индекс](docs/guides/index.md)) и тот же артефакт в учебном модуле.
3. **Проверка архитектуры.** Опиши приложение для `ArchChecker`: состав — `AppDef` из входа графа (`{ def, providers? }`, как [`example.graph.ts`](src/testing/example/example.graph.ts)), к нему — места слоёв (`ArchApp = { ...ExampleGraph, entry, project, layout, runners }`: проект, каталоги слоёв из `GenLayout.dirs()`, раннеры-процессы; файл входа графа — `graph.app` из `.dmg/config.json`, другой — полем `graphEntry`, D-140; как [`example.arch.ts`](src/testing/example/example.arch.ts)), — и вызови отчёт из `check` проекта:

   ```ts
   import { reportArchCheck } from 'dmg-core/arch';
   import { MyArch } from './my.arch';

   process.exit(reportArchCheck([MyArch], console.log));
   ```

   Каждое нарушение начинается с ID правила (`ARC-06: …`). Расшифровка ID — в [каталоге правил](docs/reference/rules.md); путь к нему отчёт печатает сам.
4. **Lint-правила.** Правила DOM, ERR, API и CODE — GritQL-плагины biome в [`biome-plugins/`](biome-plugins). Подключи их в `biome.json` проекта на свои каталоги, например домен не читает часы:

   ```json
   { "overrides": [{ "includes": ["src/platform/domain/**", "!**/*.test.ts"], "plugins": ["./node_modules/dmg-core/biome-plugins/dom-14-no-clock.grit"] }] }
   ```

   Какой плагин на какие пути — [карта линтера](docs/reference/rules.md#карта-линтера) в каталоге правил.
5. **Тесты.** Хелперы — в `dmg-core/testing`: `testAppContext`, мир тестов сценария `TestWorld`, `expectOk`, контракт идемпотентности реакций и другие ([testing.md](docs/reference/testing.md)).

## Подпути

| Импорт | Что |
|---|---|
| `dmg-core` | ядро и Def-классы (`XxxDef.define`), база `Def` для своего вида, текст отказа `ErrorText`, след `Trace` и его JSON `TraceJson` (D-102) — единственное, что импортирует домен |
| `dmg-core/app` | прикладной слой: UC/ER/Job по Def, модуль, UoW, фасады, репозитории; подписка внешнего слоя `EventSubscriber`, сверка `DeclaredSet`; события другого приложения — `FeedSender`, `FeedReader` ([отдать](docs/guides/external-events-publish.md), [слушать](docs/guides/external-events.md)) |
| `dmg-core/app/sqlite` | журнал шины `SqliteFeed`, база модуля `SqliteStore` (записи и события — одной фиксацией) и основа репозитория в ней `SqliteRepository` ([гайд](docs/guides/module-store.md)); отдельно, потому что `bun:sqlite` ломает сборку для браузера |
| `dmg-core/graph` | ядро графа, поставщик домена и граф приложения, нормализация Def, `DefIndex`, `StateDocs` и `GraphDocsKind` — состояние из графа ([граф приложения](docs/reference/graph.md)) |
| `dmg-core/agent` | модуль «Агент»: `AgentModuleDef` и Def его операций, `AgentManifest` — что открыто агенту, поставщик графа `AgentProvider` — [гайд](docs/guides/agent.md) |
| `dmg-core/agent/app` | исполнение агента: `createAgentModule`, порты модели (`AgentModel`), наборов инструментов (`ToolSet`) и хранилищ, наборы чтений приложения `OperationTools`, карты `GraphTools` и страниц состояния `StateTools`, `TalkAr`, `TalkMemoryRepo` |
| `dmg-core/arch` | `ArchChecker` (с правилами поставщиков графа), `Violation`, `reportArchCheck` |
| `dmg-core/gen` | `ProjectConfig` (читалка `.dmg/config.json`) и `GenLayout`: раскладка проекта — один источник для `gen` и `ArchApp.layout`; контракты поставщика: вид `gen` — `GenProvider`, `GenProviderKind`, `GenError`, типы плана; листы контура `launch` — `LaunchProvider`, `LaunchSheet`, `LaunchPart`, `LaunchLink`, `LaunchMention` ([расширение поставщиком](docs/guides/provider-extension.md)) |
| `dmg-core/testing` | хелперы тестов, мини-монорепо `Monorepo` для проверок единиц выноса и учебное приложение (`ExampleAppDef`, `ExampleGraph`, `ExampleArch`); образец расширения графа — исходники `src/testing/example/screen/` и `src/testing/example/screen-code/` (читаются как образец, стабильным входом не являются) |
| `dmg-core/testing/example` | учебное приложение для тестов внешних пакетов; состав и стабильность — [example.md](docs/reference/example.md) |
| `dmg-core/testing/example-agent` | учебное приложение с агентом, образцы подключения к модели (`ClaudeModel`) и промпта — [example.md](docs/reference/example.md) |
| `dmg-core/cli` | `DmgCoreCli`: `init`, `gen`, `launch` как API; `CliResult`, `LaunchResult` (итог `launch`), `PackageSource` и тип `ProviderPackage`; команды CLI `bunx dmg-core` — `init`, `gen`, `oplog`, `graph`, `web`, `docs --check`, `docs gen <файл> [--check]`, `docs show <ID…>`, `feed --data --port` (шина событий процессом) |

## Документация

Вход — [`llms.txt`](llms.txt): процесс продукта, навык слоя, справочник.

## Лицензия

MIT — [LICENSE](LICENSE).
