---
covers:
  - src/cli/scaffold/**
verified: e7a6820c
---

# Проект — гайд

**Назначение:** как начать проект на DMG и как он растёт: каркас `dmg-core init --profile single|monorepo` (конфиги, `check`, корень сборки, раннер CLI, листы контура продукта), затем модули генератором — он же подключает их к сборке; руками — только смысл заготовок.

---

## 1. Когда применять

- **single** — один пакет, всё в `src/` по осям D-106: kernel `src/platform/kernel`, домен `src/platform/domain`, реализации `src/backend/<m>`, сборка `src/runners/assembly`, раннер `src/runners/cli`. Для старта, учебных и небольших проектов; раскладка как у учебного приложения пакета. Проверки единицы выноса в нём молчат — ARC-14, ARC-15 и ARC-16 по `package.json` единиц; вход графа проверяется и здесь: его замыкание не доходит до реализаций (ARC-16, D-111). Проект, который будет расти, — `monorepo`.
- **monorepo** — те же оси пакетами workspaces `@<scope>/*`: kernel `platform/kernel` (`@<scope>/kernel`), домен `platform/domain` (`@<scope>/domain`), пакет реализации на модуль `backend/<m>` (`@<scope>/be-<m>`), сборка `runners/assembly` (`@<scope>/assembly`), раннеры-процессы `runners/<r>`. Когда модулей несколько и границы должны держаться на уровне пакетов; `scope` — из имени проекта (`@acme/school` → `acme`). Пакет объявляет всё, что импортирует; между пакетами — имя и `exports` (ARC-14…16, D-108); пакет реализации модуля — единица выноса в сервис ([extract-module.md](./extract-module.md)).
- Профиль выбирается один раз: переход между ними — перенос каталогов и правка секции `gen` `.dmg/config.json`, генератора для него нет.
- Уже есть проект — `dmg-core init` без профиля (только `.dmg/config.json` с секцией `gen`; печатает лист входа `node_modules/dmg-core/docs/product/entry.md` — впиши строку маршрута на него первым абзацем файла инструкций агентов проекта) и раскладка в секции `gen` ([gen.md](../reference/gen.md)).
- Файлы DMG проекта — в каталоге `.dmg/`: конфиг `.dmg/config.json` (коммитится) и граф — документ `.dmg/graph.json` и страница `.dmg/graph.html` ([web.md](../reference/web.md); артефакты, в `.gitignore`). Конфиг кроме `gen` несёт `providers` и `layers` — пакеты-поставщики сверх `dmg-core` и места их слоёв ([provider-extension.md](./provider-extension.md)); прежний `dmg-core.json` в корне — отказ с подсказкой переноса.

## 2. Команда

```sh
mkdir school && cd school && echo '{ "name": "@acme/school" }' > package.json
bun add dmg-core                         # до публикации: bun add ./dmg-core-<версия>.tgz
bunx dmg-core init --profile monorepo   # или single; --dry-run — только план, --name — имя проекта
                                        # продукт со слоем: bun add <пакет слоя> до init и флаг --provider <пакет слоя>
bun install && bun run docs:gen && bun run check
```

Порядок важен: сначала `bun add dmg-core`, потом `init` — бинарь `dmg-core` берётся из установленного пакета. Продукт со слоем (UI, каналы) ставит пакет слоя тоже до `init` и называет его флагом `--provider <пакет>` (флаг повторяется): каркас пишет `providers` в `.dmg/config.json`, ставит листы слоя вместе с листами ядра, а «Основу» дополнений ведёт на ближайший пакет — `docs --check` зелёный без правок; пакет не установлен — отказ «поставь его до init», установлен без входа `<пакет>/dmg-core` — «это не поставщик»; ничего не записано. Без флага проект создаётся без слоя: поставщик, вписанный в `providers` позже, существующих листов не меняет — что поправить, называет `docs --check` (DOC-10), листы слоя ставит `dmg-core launch --write` ([launch.md](../reference/launch.md) § 1). Состояние (`bun run docs:gen`) собирается из графа только с установленными зависимостями — до него гейт красный: вход документации ссылается на состояние, а `docs gen --check` не находит файлов. Последние строки вывода `init` называют эти шаги и следующие по порядку: разработчик говорит агенту «настрой проект» (запуск проекта, `docs/product/processes/launch.md`), после него владелец — «опиши продукт» (описание продукта, `docs/product/processes/describe.md`); готовность каждой части — `dmg-core launch --check project` и `--check product` ([launch-check.md](../reference/launch-check.md)). Имя проекта — `--name`, иначе `name` из `package.json`, иначе имя каталога. Имя пакета без scope становится именем приложения (`AppDef`, сегмент `id` графа), поэтому оно должно соответствовать `^[a-z][a-z0-9-]*$` (`acme.io`, `1school`, `@acme/_x` — отказ). Существующие файлы кода и конфигов не перезаписываются (коллизия — ошибка, ничего не записано); лист контура и индекс работ, которые у проекта уже есть, — не коллизия: «Есть: … — не тронут»; листы ставит тот же план, что у `dmg-core launch`, — своя раскладка планов печатается строкой «По-своему: …», строка нового листа в существующий файл — «Впиши: …» ([launch.md](../reference/launch.md) § 3–4); существующий `package.json` дополняется и пишется последним, после проверки коллизий; добавлять нечего — файл не переписывается. Если `dmg-core` поставлен не из реестра (tarball, `file:`), `init` переписывает путь в зависимости корня относительно корня проекта (`../dmg-core-0.1.0.tgz`) — проект переносим вместе с tarball. В monorepo он же добавляет `overrides.dmg-core` с тем же путём — иначе `bun install` ищет `dmg-core` пакетов workspaces в реестре и падает 404. Старый абсолютный `overrides` на тот же файл заменяется; на другой пакет — ошибка с подсказкой, ничего не записано. Поставил `dmg-core` не из реестра уже после `init` — добавь `overrides` руками.

## 3. Что создаёт `init`

| Файл | single | monorepo |
|---|---|---|
| `package.json` | `version` `0.1.0` (есть в проекте — остаётся), скрипты `check`, `lint`, `tslint`, `test` (предел теста 30 с; свой `bun test` проекта остаётся), `format`, `arch:check`, `graph`, `docs:check`, `docs:gen`, `docs:gen:check` (`check` зовёт шаги по имени); версии из пакета | то же + `workspaces` `platform/*`, `backend/*`, `runners/*`, домен в `devDependencies` корня |
| `tsconfig.json`, `biome.json` | строгий TS; `overrides` по [карте линтера](../reference/rules.md#карта-линтера); `data/` biome не проверяет | то же; у каждого пакета свой `tsconfig.json` поверх корневого |
| `.dmg/config.json` | с `--provider` — секция `providers` (пакеты в порядке флагов); секция `gen` — все ключи осей: `domain`, `backend`, `kernel`, `assembly: src/runners/assembly`, `appDef`; `graph.app` — вход графа `scripts/<имя>.graph.ts`; `docs.generated: ["docs/state/"]` | то же; ключи осей `gen`: `domain`, `backend`, `kernel: platform/kernel/src`, `domainImport`, `package: @<scope>/be-{m}`, `assembly: runners/assembly/src`, `appDef` |
| `scripts/arch-check.ts` | `ArchApp` собирается из входа графа: `{ ...<Имя>Graph, entry, project, layout, layers, runners }` — состав приложения (`AppDef`, поставщики с правилами и слоями) берётся из `scripts/<имя>.graph.ts`; `project` — корень проекта, каталоги слоёв — `GenLayout.dirs()` из `.dmg/config.json`, слои поставщиков — `layers: layout.layerDirs()` (секция `layers`), раннеры-процессы — списком (раннер CLI); файл входа графа для ARC-16 — `graph.app` того же конфига, тот же `scripts/<имя>.graph.ts` (D-108, D-140); маркеров генератора нет | то же; `AppDef` — из `@<scope>/domain` (через вход графа) |
| `scripts/<имя>.graph.ts` (D-96) | вход `dmg-core graph`: `export default { def: <Имя>AppDef } satisfies GraphApp`; `bun run graph` пишет `.dmg/graph.json` — документ графа приложения (версия — из `version` в `package.json`); `.dmg/graph.json` в `.gitignore`, не коммитится; состояние из графа — скрипт `docs:gen` (`dmg-core docs gen`, файл — `graph.app`, каталог — `docs.generated` в `.dmg/config.json`: `docs/state/`, коммитится) и `docs:gen:check` в `check` (DOC-11, [state.md](../reference/state.md)); поставщиков графа сверх домена добавляй в `providers` — их правила попадут и в `arch:check` ([graph-extension.md](./graph-extension.md)) | то же; `AppDef` — из `@<scope>/domain` |
| `AppDef` (D-93) | `src/platform/domain/<имя>.app.ts` — `<Имя>AppDef` (имя пакета без scope) с маркерами `gen:imports`, `gen:modules`, `TODO` в `label` и `description`; путь — `gen.appDef` | `platform/domain/src/<имя>.app.ts`, экспорт из `platform/domain/src/index.ts` (вход домена — только `AppDef`) |
| kernel и домен | `src/platform/kernel/app-user.ts` — тип пользователя (без `index.ts`, сборка импортирует файл); домен — `src/platform/domain` | `platform/kernel/` — пакет `@<scope>/kernel`, вход `src/index.ts` (`AppUser`); `platform/domain/` — пакет `@<scope>/domain` с `exports` `./*/contract`, `./*/testing`, `./*` |
| корень сборки | `src/runners/assembly/app.ts`, резолвер `Caller`, тест (и сборка на мире тестов `TestWorld` — образец сценария через модули, [app.md](./app.md) §6) | `runners/assembly/` — пакет `@<scope>/assembly` (зависит от `@<scope>/domain` и `@<scope>/kernel`) |
| раннер | `src/runners/cli/`: окружение, CLI, `main.ts`, тесты | `runners/cli/` (зависит от `@<scope>/domain` и `@<scope>/assembly`) |
| `.gitignore`; работы | `.gitignore` (`node_modules/`, `data/`, `.dmg/graph.json`, `.dmg/graph.html`); `work/index.md` и `work/archive/index.md` — пустые индексы работ; что из них есть у проекта — не трогается | то же |
| листы контура | заготовки из каталога листов ядра ([launch.md](../reference/launch.md) § 2), с `--provider` — ещё листы поставщика (§ 6), «Основа» дополнений — на ближайший пакет: вход документации `llms.txt` и оглавление `docs/index.md`, оглавление контура `docs/product/index.md` с «Основой» на пакет и дополнения специалистов, листы продукта `docs/product/about/`, планы и реестры `docs/roadmap/`, `docs/decisions.md` с кодом серий из имени проекта, листы команд и нумерации `docs/guides/`; `AGENTS.md` — строка маршрута на лист входа `node_modules/dmg-core/docs/product/entry.md` первым абзацем, разделы «Язык», «Данные», «Запреты» и `check`. В заготовках — пометки «Заполнить» с шагом листа запуска; лист, который у проекта есть, не трогается | то же; имя в листах — без scope |

Раннер сразу работает (`<раннер>` — `src/runners/cli` | `runners/cli/src`):

```sh
APP_DATA_DIR=data bun <раннер>/main.ts whoami [--user <uuid>]
APP_DATA_DIR=data bun <раннер>/main.ts call <module>.<operation> [--input '<json>'] [--user <uuid>]
```

`call` вызывает любой UC подключённого модуля по имени (`todo.create` — имена Def модуля и UC, как в логе операций; `gen uc todo.task complete-task` → `call todo.completeTask`, агрегата в адресе нет) через `app.api.dispatchByName` и печатает `Result` JSON целиком (с `label`/`description` ошибки — это вывод для человека, не wire-формат [transport.md](../reference/transport.md)). Коды выхода: 0 — `Ok`, 1 — ошибка ввода (argv, JSON, uuid), 2 — `Err` операции (в том числе `OPERATION_NOT_FOUND`, `INPUT_VALIDATION`, `UNAUTHORIZED`), 3 — окружение. Как устроены приложение и раннер — [app.md](./app.md).

**Резолвер каркаса — заглушка разработки.** Пока нет модуля пользователей, `--user <uuid>` даёт `UserCaller` без ролей, без `--user` — гость. Uuid принимается на веру только с канала `cli` (проверка в коде): с другого канала — исключение, удалённый вход (HTTP, бот) без модуля пользователей — дефект конфигурации. Uuid, придуманные в CLI, попадут в данные и не совпадут с реальными пользователями — это отступление от D-50 (`UserCaller` выдаёт модуль пользователей) только для каркаса. Резолвер возвращает `Result<PersonCaller, DelegationDenied>`: заявка на делегирование (`--on-behalf <uuid> --delegation <id>`, D-89) заглушкой отклоняется — `DELEGATION_DENIED { reason: 'disabled' }`, код 2; порт `DelegationStore` приложение подключает вместе с модулем пользователей.

`check` проекта — `bun run --parallel --no-exit-on-error docs:check docs:gen:check lint tslint arch:check test` (bun ≥ 1.3.9): шаги `dmg-core docs --check`, `dmg-core docs gen --check`, `biome check`, `tsc --noEmit`, `arch:check`, `bun test` идут параллельно, красный шаг не останавливает остальные, у каждого в конце — «Done in» или «Exited with code», код выхода ненулевой, если красный хоть один (D-134). Документы и снимок состояния входят в гейт с первого дня (DOC-11): после правки манифестов и после `gen` гейт красный, пока состояние не пересобрано — `bun run docs:gen`; `gen` напоминает об этом последней строкой. Готовность продукта к работе (`dmg-core launch --check`) в гейт не входит. `check` — гейт целиком: все тесты и снимок состояния, а не только свой каталог. Параллель держится, пока тесты пишут только во временный каталог ОС (`TempDir` из `dmg-core/testing`): файл, который тест пишет в дерево репо, ловит `biome` соседнего шага. Тесты в несколько процессов — `bun test --parallel=N` (bun ≥ 1.4) — выбираются по замеру проекта, вместе с `--no-isolate` или без: изоляция заново грузит граф модулей на каждый файл, а без неё тесты делят общие файлы на диске (кэш, фикстуры). У одного продукта (отдельный прогон `bun test`, 31 с) с изоляцией вышло медленнее — 38 с при N=4, с `--no-isolate` — 13 с, но открылась гонка за общий кэш. Незаполненные `TODO` в `label`/`description` Def `arch:check` печатает предупреждением (MAN-01) и не роняет — заготовки зелёные; `bun run arch:check --strict` считает их нарушениями (код 1) — для CI и перед выпуском.

**Учёт долга (ARC-12, D-84).** Проект с реестром долга подключает `DebtChecker` из `dmg-core/arch` в `scripts/arch-check.ts` (каркас его не пишет): строки отчёта печатаются вместе с нарушениями `arch:check` и влияют на код выхода.

```ts
const DEBT = 'docs/roadmap/debt.md'; // лист долга, который создаёт `launch`
const LAYOUT: DebtLayout = {
  code: ['src/**/*.ts', 'scripts/**/*.ts'],
  exclude: ['scripts/**/*.test.ts'],
  registries: { code: DEBT, tests: DEBT, product: DEBT },
};
const debt = new DebtChecker({
  idPrefix: 'C-DEBT',
  tempMarkers: { skip: ['scripts/**'] },
  registryPaths: LAYOUT.registries,
}).report(await DebtChecker.read('.', LAYOUT));
```

Реестры трёх видов — разделы одного файла (так его создаёт `launch`) или отдельные файлы; в общем файле у каждого раздела своя строка «Последний выданный ID» своей серии: `C-DEBT`, `T-DEBT`, `D-DEBT`. Код проекта в серию долга не входит. Образец раздела (строки его шапки — подряд, без пустой) — [очереди](../product/queues.md#долг), «Долг».

Отступление от правила слоя поставщика графа (доступ с `debt`, D-111) — запись того же реестра долга кода с полем «Правило» (ID доступа) и Местом (glob'ы файлов-импортёров). Реестр передаётся в `ArchApp`: `debt: { root: <корень репо>, code: 'docs/roadmap/debt.md', idPrefix: 'C-DEBT' }` — корень путей Места, путь реестра от него, префикс. `arch:check` снимает по записи нарушение с этим ID в файле Места; glob, который ничего не снял, ID без разрешения и «Правило» без ID — ARC-12. Остальные поля записи сверяет `DebtChecker`, как прежде.

Отступление от правила графа поставщика (`GraphRule.debt`, D-120) — запись с полем «Узел» (glob'ы id узлов) вместо Места: «Правило» — ID правила, «Место», «Признак», «Корень» рядом не допускаются; ту же запись снимает `arch:check` по узлу нарушения.

Форматы реестров и что проверяется — ARC-12 в [rules.md](../reference/rules.md), D-84, D-111 и D-120.

## 4. Как растёт проект

```sh
bunx dmg-core gen module todo --write          # домен, реализация (monorepo — пакет backend/todo), подключение
bunx dmg-core gen aggregate todo.task --write  # агрегат и JSON-репозиторий в фабрике модуля
bunx dmg-core gen uc todo.task create --write  # рабочий UC создания, публикует created
bunx dmg-core gen uc todo.task complete --write
bun install && bun run docs:gen && bun run check   # bun install — после gen module в monorepo; docs:gen — состояние после gen
APP_DATA_DIR=data bun <раннер>/main.ts call todo.create --user "$(bun -e 'console.log(crypto.randomUUID())')"
```

1. **Подключение — генератор** ([gen.md](../reference/gen.md), маркеры `// gen:imports`, `// gen:modules`, `// gen:repos:<m>`):
   - `gen module` — фабрика в список модулей корня сборки (`{ def: <M>ModuleDef, create: (deps) => create<M>Module({ ...deps }) }`; фабрика — из входа пакета реализации, Def — из контракта домена), `<M>ModuleDef` — в `modules` файла `AppDef` (`gen.appDef`; импорт Def — относительный, файл лежит в пакете домена), в monorepo — `"@<scope>/be-<m>": "workspace:*"` в `runners/assembly/package.json` (затем `bun install`);
   - `gen aggregate` — репозиторий в фабрику: `<a>Repo: new <A>JsonRepo(join(env.dataDir, '<m>.<a>.json'))` (имя файла уникально в приложении).
   - Нет маркера (своя раскладка, правленый `app.ts`) или конфликт имён импортов (агрегаты с одним именем в двух модулях) — генератор печатает «Вставь вручную в <файл> перед <маркер>» с причиной и не падает. Без `gen.assembly` при своей раскладке корень сборки не правится, без `gen.appDef` не правится `AppDef` — подсказка называет поле.
2. **UC.** `gen uc <m>.<a> create` (или `create-*`) — рабочий: `<A>Ar.create`, `uow.register`, `emits: [created]`, выход `<a>Id`; остаётся перенести поля входа. `get-*` — чтение одного по `<a>Id`, `list-*` — чтение списка, пока пустого: выборку добавляешь ты. Остальные имена — команда: `load` агрегата по `<a>Id` с `NOT_FOUND`, `execute` с `TODO` для операции домена, `emits: []`. Имя обмануло — `--as <заготовка>` ([use-case.md](./use-case.md) §2). Событие `created` должен кто-то публиковать (MAN-06): генератор напоминает, пока UC создания нет.
3. **Вызов.** Любой UC — `call` раннера; отдельный e2e-тест `call` проекту не нужен: раннер покрыт тестами каркаса, сценарии — тестами Ar и UC. Своя команда в `runner-cli.ts` нужна только для удобного интерфейса (образец — [app.md](./app.md) §3). Видимость для транспорта задают `callers` и Policy, а не `contract.ts` (D-54): контракт — граница импортов между модулями.
4. **Модуль пользователей** — резолвер `Caller` вместо заглушки (TODO в `app-caller-resolver.ts`, образец — [app.md](./app.md) §3); роли приложения — сузить `role` в типе пользователя (TODO в `app-user.ts` kernel приложения, D-53, D-106). Эти `TODO` в комментариях `arch:check --strict` не ловит: он проверяет только тексты Def.
5. После ручных правок — `bun run format` (порядок импортов biome), затем `bun run check`. Код генератора проходит `check` без правок.

## 5. Кто что правит руками

- **Каркас** пишется один раз: дальше `app.ts`, файл `AppDef`, `arch-check.ts`, вход графа, раннер и конфиги — код проекта, `init` их не обновляет. Маркеры `// gen:…` (в `app.ts`, файле `AppDef`, `index.ts`) не удаляй — по ним генератор подключает модули.
- **Генератор** создаёт заготовки и правит существующие файлы только по маркерам: паспорт и карту модуля, `index.ts`, `Deps`, корень сборки, `modules` файла `AppDef`, `dependencies` пакета корня сборки.
- **Автор** заполняет `TODO` заготовок (названия, схемы, поля state, операции Ar), контракт модуля для других модулей (D-45), `dependsOn`, `callers` и `policy` UC.
- **Листы контура** (в их числе `AGENTS.md`) и индексы `work/` каркас пишет один раз; дальше — обычный текст проекта: повторный `init --profile` существующее пропускает. Заполняет их агент: технику — с разработчиком по запуску проекта (`docs/product/processes/launch.md`), листы продукта — с владельцем по описанию продукта (`docs/product/processes/describe.md`); чего не хватает существующему проекту, показывает `dmg-core launch` ([launch.md](../reference/launch.md)). Строку маршрута, шапки листов и индекс работ сверяет `dmg-core docs --check` (DOC-13, DOC-14, DOC-12). `biome.json` и `tsconfig.json` после обновления пакета сверяй с картой линтера сам.

### Версия пакета — в одном месте

monorepo, пакет из git (`dmg-core`, пакет слоя, пакет сервиса) нужен нескольким пакетам проекта. Тег, повторённый в каждом `package.json`, при подъёме забывают, и bun молча ставит две копии. Версию держит одна строка — какая, зависит от того, ставят ли сам проект другим.

**Проект никто не ставит** — каталог bun в корневом `package.json`; в остальных местах — `"catalog:"`, в `overrides` тоже, если пакет там уже есть (новых не добавляй: `overrides` сменит версию и внутри чужого сервиса):

```json
{
  "catalog": { "@acme/stock": "git+ssh://git@github.com/acme/stock.git#v1.4.0" },
  "devDependencies": { "@acme/stock": "catalog:" }
}
```

**Проект ставят другим по git** (он сам — пакет сервиса) — каталог нельзя: у того, кто ставит, `catalog:` не разрешится. Тег — один раз в корне, у пакетов проекта — `"peerDependencies": { "<пакет>": "*" }` (ARC-14 это принимает). `overrides` на этот пакет убери (`init` пишет его для `dmg-core`): он держит старую версию, даже когда тег поднят, и `check` этого не видит. Раздел корня зависит от пакета:

| Пакет | В корне |
|---|---|
| чужой сервис (`@acme/stock`): у приложения может стоять другая версия | тег в `dependencies` |
| `dmg-core`, пакет слоя: копия с приложением общая | тег в `devDependencies` и диапазон в `peerDependencies` (`">=0.34.0"`); слой нужен не каждому приложению — ещё `"peerDependenciesMeta": { "<слой>": { "optional": true } }`, иначе без него не поставится |

`dmg-core` в `dependencies` корня — второе ядро у приложения: `tsc` покраснеет у него, а твой `check` останется зелёным.

- **Подъём** — правка строки с тегом и `bun install`; у `dmg-core` поставляемого проекта — и диапазона, если нужно новое. При каталоге не `bun add` — ни в корне, ни в пакете: он впишет тег вместо `catalog:`, и мест снова два.
- **Забытый `bun install`** ловит шаг `check`: `bun install --frozen-lockfile --dry-run`. Без `--dry-run` — только в CI и на выкатке: команда переставит `node_modules` под идущими рядом тестами.
- **`gen module`** берёт версию `dmg-core` из корня как есть: при каталоге это `catalog:`, у поставляемого проекта — тег; перенеси его в `"peerDependencies": { "dmg-core": "*" }`.

## 6. Чеклист правил

- ARC-07, ARC-08 — сборка берёт фабрику только из входа пакета реализации; раннер-процесс — только сборку, `kernel` и контракты.
- ARC-06 — пакет реализации модуля не импортирует соседей, сборку и раннеры; один пакет на модуль домена.
- ARC-09 — окружение читает только `main.ts` раннера.
- MAN-01 — `label`/`description` Def заполнены (включая метки статусов и Policy): `arch:check` без предупреждения «незаполненных TODO», `arch:check --strict` зелёный.
- MAN-06 — каждое событие агрегата публикует какой-то UC/ER/Job (`arch:check`: «событие … никто не публикует»): объявил событие — сгенерируй операцию, которая его эмитит, или убери событие.
- TST-06 — `check` проекта зелёный после каждого шага.

## 7. Типичные ловушки

- Генератор напечатал «Вставь вручную» и это пропустили — модуль не подключён: UC отвечает `OPERATION_NOT_FOUND`, `arch:check` модуль не проверяет.
- monorepo: после `gen module` не выполнен `bun install` — `tsc` не находит `@<scope>/be-<m>`, `arch:check` красный по ARC-15 «… мимо exports (или пакет не установлен — bun install)» на `@<scope>/be-<m>`.
- Модуль назван `app` — `gen module` отказывает («Имя модуля «app» зарезервировано»): имя занято общим реализаций `backend/app` (D-106).
- Модуль назван `processes` — `gen module` отказывает, `arch:check` тоже: каталог `processes/` домена занят файлами процессов (D-168).
- `call` без `--user` — гость: UC с `callers: ['user']` отвечает `UNAUTHORIZED` (код 2). Нужен `--user <uuid>` или `'guest'` в `callers`.
- UC не-create сгенерирован раньше UC создания — `arch:check` красный по MAN-06 (`created` никто не публикует): `gen uc <m>.<a> create`.
