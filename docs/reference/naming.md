---
covers:
  - src/arch/file-checker.ts
  - src/arch/name-checker.ts
  - src/arch/layer-checker.ts
  - src/gen/naming.ts
  - src/gen/kinds/**
verified: 6cd39b57
---

# Структура и именование

**Назначение:** принцип имён файлов, файловая структура домена, прикладного слоя, сборки и раннеров, сокращения, имена файлов и объектов. Корни каталогов задаёт секция `gen` `.dmg/config.json` (`GenLayout`), структуру внутри них проверяет проверка файлов `ArchChecker`, создаёт — `dmg-core gen` ([gen.md](./gen.md)). Образец — учебный модуль `src/testing/example`.

---

## 1. Сокращения (закреплены в `dmg-core`)

| Сокр. | Полное | Пример класса | Суффикс файла |
|---|---|---|---|
| Ar | Aggregate Root | `TaskAr` | `.ar.ts` |
| Uc | UseCase | `CompleteTaskUc` | `.uc.ts` |
| Er | EventReaction | `ReleaseRemovedUserTasksEr` | `.er.ts` |
| Job | Job | `ArchiveDoneTasksJob` | `.job.ts` |
| Dcs | DomainCommandService | `TaskReleaseDcs` | `.dcs.ts` |
| Dqs | DomainQueryService | `TaskProgressDqs` | `.dqs.ts` |
| Def | манифест (экземпляр Def-класса, `XxxDef.define`) | `CompleteTaskUcDef` | — |
| Repo | Repository | `TaskRepo`, `TaskJsonRepo` | `.repo.ts` |
| RepoFake | фейк порта для тестов UC/ER/Job (`MemoryRepo`) | `TaskRepoFake` | `.repo.fake.ts` |
| Uow | Unit of Work | `Uow` | — |
| Vo | Value Object | `TaskAssignmentVo` | — |
| Entity | вложенная сущность агрегата: своя идентичность `uuid`, живёт только внутри Ar | `SubtaskEntity` | — |
| Fqn | полное имя (`todo.task.completed`) | — | — |
| be | backend | пакет `@acme/be-todo` | — |

`be` — только в имени пакета реализации модуля в monorepo: `@<scope>/be-<m>` (D-106); каталог — полным словом, `backend/<m>`. Своё имя пакета задаёт `gen.package` ([gen.md](./gen.md)).

В тексте — заглавными (DCS, DQS), в коде — как слово (Google TS style): `TaskReleaseDcs`, не `TaskReleaseDCS`.

## Принцип

Три правила на все слои; таблицы ниже — их применение.

1. **Файл — kebab-case главного экспорта**, спутники — `<файл>.types.ts`, `.const.ts`, `.test.ts`, `.fixture.ts` (§4): `SensitiveMask` → `sensitive-mask.ts`, `App` → `app.ts`. Входы и точки запуска — по роли: `index.ts`, `contract.ts`, `testing.ts`, `state.ts` (§2), `main.ts` (§6).
2. **Файл вида фреймворка — `<имя>.<вид>.ts`:** `<имя>` — предмет (агрегат, операция, приложение), `<вид>` — суффикс (§1). Папка только группирует и не заменяет часть имени: `task/task.ar.ts`, `task/uc/complete-task.uc.ts` — одно правило. Имя файла самодостаточно: уникально в модуле, находится поиском по имени, читается в импорте и во вкладке редактора.
3. **Имя продукта или приложения в `<имя>` — только там, где рядом может быть несколько вещей одного вида:** Def и входы приложения (`<имя>.app.ts` в домене, `<имя>.graph.ts`, `<имя>.arch.ts`; `.ui-app`, `.routes` — карта `dmg-ui`) и код, которого по одному на приложение, а приложений рядом несколько (сборки реестров `dmg-ui` — `<имя>-views.ts`). Код процесса, который в своём каталоге один (сборка, раннер), называется по роли, без продукта: `App` — `app.ts`, `AppCallerResolver` — `app-caller-resolver.ts`, `RunnerEnv` — `runner-env.ts`, `main.ts` (§6). Его никто не импортирует снаружи, `gen` и гайды ссылаются на постоянные имена, проекты похожи друг на друга: переход между продуктами и перенос образцов — без переименований.

Жёсткость разная: домен и прикладной слой строги — их держат `gen` и `ArchChecker`. В раннерах закреплены сборка (`app.ts` и спутники — их ищет `gen`) и файлы видов приложения; прочий код раннера (бот, транспорт, конфиг) свободен в рамках правил 1 и 3. Машиной имена раннеров не проверяются. В модулях `arch:check` держит суффикс, имя Def и место теста (CODE-01, D-176), остальное в именах — ревью.

## 2. Домен: `<domain>/<m>/`

```
<m>/
  contract.ts              вход для остального кода: ModuleDef, Def внешних операций, события, ошибки, VO контрактов (D-45); Ar/Policy/DQS по нужде (D-69)
  index.ts                 API домена для своего пакета реализации (включая contract)
  testing.ts               фикстуры владельца для тестов зависимых (`userSubject(...)` → `UserAr.restore`); только тестовому коду (D-70)
  <m>.module.ts            ModuleDef.define — паспорт, dependsOn
  <topic>.dcs.ts           DCS модуля (несколько агрегатов)
  <topic>.dqs.ts           DQS модуля
  <aggregate>/
    <aggregate>.state.ts   схема entity и VO (единственное место структуры состояния)
    <aggregate>.ar.ts      агрегат + его Def (статусы, переходы)
    <aggregate>.policy.ts
    <aggregate>.rules.ts   доменные правила без субъекта (`<A>Rules = RulesDef.define`, D-40)
    <aggregate>.events.ts  группа событий агрегата (FQN-префикс задаётся один раз)
    <aggregate>.errors.ts  группа ошибок агрегата
    uc/<name>.uc.ts        контракт UC
    er/<name>.er.ts        контракт ER (папка основного агрегата — того, что мутируется)
    job/<name>.job.ts      контракт Job (папка основного агрегата)
  state.ts                 реэкспорт схем state для своего пакета реализации (наружу модуля не выходит)
  shared/                  поля и VO модуля поверх F.*
<kernel>/                  поля и VO приложения, общие для модулей: kernel приложения (`gen.kernel`, D-106)
<domain>/<имя>.app.ts      AppDef приложения (D-93): `<Имя>AppDef`, полный состав модулей; путь — поле `gen.appDef`
<domain>/<имя>.actors.ts   общий словарь участников процессов (D-168)
<domain>/processes/<имя>.process.ts
                           процесс (D-168): `<Имя>ProcessDef`, `<имя>` = `name`; только здесь; в папке — лишь файлы процессов и их тесты, без подпапок; имя модуля `processes` занято
```

У модуля с `suppliedBy` (поставляет пакет, образец — `agent`) этих файлов в проекте нет: ни паспорта, ни операций ([manifests.md](./manifests.md)).

Подпути экспорта пакета домена: `<domain>/<m>/contract` — для другого кода; `<domain>/<m>/testing` — для тестового кода других (TST-07); `<domain>/<m>` — для своего пакета реализации. Подпути state нет: схемы entity наружу не выходят, форма данных — из контракта (D-45). Вход модуля, который проверяет ARC-04, задаёт `ArchApp` (`entry: 'contract'`), вход фикстур — `testing` (по умолчанию `'testing'`).

## 3. Прикладной слой: `<backend>/<m>/` (зеркало домена)

```
index.ts                   вход пакета для корня сборки: фабрика модуля, `*Deps`, репозитории (D-52)
<m>.module.ts              реализация модуля: карта Def → класс, резолвер
<aggregate>/
  <aggregate>.repo.ts      порт репозитория
  <aggregate>.repo.fake.ts фейк порта для тестов UC/ER/Job
  uc/<name>.uc.ts          реализация UC  (пара к <domain>/<m>/…/uc/<name>.uc.ts)
  er/<name>.er.ts
  job/<name>.job.ts
infra/<aggregate>.json-repo.ts          или <aggregate>.sqlite-repo.ts — в базе модуля
```

Правило пары: контракт и реализация имеют **одинаковый путь** относительно каталога модуля (`<domain>/<m>/` и `<backend>/<m>/`); контракт — `XxxDef`, реализация — `Xxx`.

## 4. Имена

| Что | Правило | Пример |
|---|---|---|
| Файлы, папки | kebab-case + суффикс вида | `complete-task.uc.ts` |
| Тесты | рядом, `<file>.test.ts` | `task.ar.test.ts` |
| Грань теста | `<file>.<грань>.test.ts` — второй тест того же файла: режим, сторона, сценарий; грань — kebab-слово без точки | `graph.lift.test.ts`, `error-def.define.test.ts` |
| Тест темы | `<тема>-<что>.test.ts` рядом с головой темы `<тема>.ts`; сквозной тест без своего файла — по теме каталога | `main-graph.test.ts` (голова `main.ts`), `gen/e2e.test.ts` |
| Помощники тестов | `<тема>.fixture.ts` рядом с тестами, только тестовому коду пакета (TST-07); фикстуры для зависимых — `testing.ts` модуля (§2) | `arch.fixture.ts` |
| Экспортируемые типы | рядом, `<file>.types.ts`; в файле класса — только приватные | `aggregate.types.ts`, `task-release.types.ts` |
| Экспортируемые константы | рядом, `<file>.const.ts` — пара `<file>.types.ts` | `ui-file-names.const.ts` (`dmg-ui`) |
| Классы, типы | PascalCase + сокращение | `TaskAr`, `TaskReleaseDcs` |
| Def | `<Имя><Вид>Def`, `<Имя>` — от имени файла | `TaskArDef`, `CompleteTaskUcDef` |
| Договор модуля для других приложений | `External` + имя основного Def, в том же файле | `ExternalTodoModuleDef`, `ExternalGetTaskUcDef` |
| `AppDef` приложения | файл `<домен>/<имя>.app.ts`, константа `<Имя>AppDef`; имя — имя пакета проекта без scope | `school.app.ts`, `SchoolAppDef` |
| Процесс | файл `<домен>/processes/<имя>.process.ts`, константа `<Имя>ProcessDef`; `name` — kebab, как имя файла; имена этапов и исходов — сегменты `id` графа, не с цифры (MAN-17); общий словарь участников — `<имя>.actors.ts` | `task-path.process.ts`, `TaskPathProcessDef` |
| Группы | `<Агрегат>Events`, `<Агрегат>Errors`, `<Агрегат>Rules`, `<Агрегат>Policy` | `TaskEvents.completed` |
| События (FQN) | `module.aggregate.event`, событие — прошедшее время | `todo.task.completed` |
| Коды ошибок | UPPER_SNAKE с префиксом сущности, уникальны в приложении | `TASK_ALREADY_DONE` |
| UC | глагол + объект, kebab в имени | `complete-task` |
| Методы Ar | операции — глагол (`complete`), вопросы — `is/has/can` | `isTerminal()` |
| Методы Policy | доменный вопрос «можно ли?» | `canManage`, не `hasOwnerId` |
| Поля | camelCase; `uuid`, `createdAt`/`updatedAt` — через `F.*` | — |
| Константы | UPPER_SNAKE, экспортируются (пороги Job и т.п.) | `OPEN_TASKS_LIMIT` |
| Приватное | TS `private` / `protected`; `#private` запрещён | см. [typescript.md](./typescript.md) |

Отсутствие значения — `undefined`, не `null`.

### Подписи процесса и этапа

- `label` процесса — название пути: «Путь задачи», а не имя модуля или операции.
- `label` этапа — что происходит с человеком сейчас: «Записывает задачу», «Ментор ставит итог», а не название операции. Обязателен и на этапе из одного вложенного процесса.
- `when` — условие перехода словами человека; подпись исхода — чем путь кончился.

## 5. Генератор

Заготовки создаёт `dmg-core gen`, раскладку корней задаёт секция `gen` `.dmg/config.json` — [gen.md](./gen.md).

## 6. Сборка и раннеры: `<assembly>/`, `runners/<r>/`

Как пишет каркас `dmg-core init` и как устроен учебный пример (`src/testing/example/runners`). Каталог сборки — `gen.assembly` ([gen.md](./gen.md)).

```
<assembly>/                корень сборки: один на приложение
  app.ts                   App — сборка: AppContext, модули (`// gen:imports`, `// gen:modules`, `// gen:repos:<m>`), резолвер
  app.types.ts             AppEnv — данные окружения; AppPorts — подмена шины, логгера, часов; CallerResolver (каркас)
  app-<роль>.ts            часть сборки: app-caller-resolver.ts (AppCallerResolver), app-delegation-store.ts (пример)
  index.ts                 вход пакета сборки для раннеров (monorepo)
runners/<r>/               раннер — процесс: CLI, бот, web
  main.ts                  точка запуска: окружение, сборка, транспорт
  runner-<роль>.ts         код раннера: runner-env.ts (RunnerEnv — чтение окружения), runner-cli.ts (RunnerCli)
  <имя>.<вид>.ts           файлы видов приложения (.graph, .arch; .ui-app, .routes — карта dmg-ui): по имени приложения, их бывает несколько
```

Прочий код раннера — по правилам 1 и 3: без приставки продукта (`bot.ts`, `config.ts`), а где файлов по одному на приложение несколько — по имени приложения (сборки реестров `dmg-ui`). Пример ядра наружу отдаёт сборку под именами с приложением (`ExampleApp`, `ExampleAppEnv`): на входе `dmg-core/testing/example` он встречается с приложением потребителя (правило 3, D-101).
