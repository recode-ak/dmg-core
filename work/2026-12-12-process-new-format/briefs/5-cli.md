# Бриф Ф5. CLI без доставки

Трек К, [plan.md](../plan.md) § 4 Ф5, § 3.6; решение D-129 «CLI без доставки», «Ослабления», «Что сломано», «Подъём» (`docs/decisions.md`). Комната брифа — менеджер трека, шляпы tech-lead и platform-architect. **Триггер architect сработал** (правка платформы: форма отказа, состав API `dmg-core/cli`) — взгляд platform-architect в § 5 и вердикте. data-keeper, security-auditor — не сработали (plan § 5): данных и вызывающего фаза не трогает; проверка путей `roles.refs` «для текста промпта» уходит вместе с секцией.

## 1. Цель и режим

После фазы доставки в коде нет: `sync`, роли, скилы, вставка в инструкции, секции конфига сняты; старый конфиг и `sync` отказывают с подсказкой; `init` пишет только конфиг (без профиля) или каркас с `AGENTS.md` (с профилем); остальное ведёт себя как прежде (крит. 3, 4, 8). Каталоги `agents/`, `skills/`, `docs/process.md` ещё лежат (удаление — Ф6), но код их не читает.

Режим — **поведение сохраняется** (`gen`, `init --profile`, `docs`, `graph`, запросы, `oplog`, поставщики `gen`/`layers`/`docs`: характеризация — `dmg-core-cli.providers.test.ts`, `main*.test.ts`, `project-scaffold*.test.ts`, `project-config.test.ts`) плюс **новое поведение** (отказ старого конфига, подсказка `sync`, `init` без профиля, `AGENTS.md` каркаса) — красные тесты до кода.

## 2. Границы

**Трогаем** (код):
- удалить с тестами: `src/cli/delivery.ts`, `delivery.types.ts`, `role.ts`, `role-refs.ts`, `marker.ts`, `instructions-block.ts`, `package-set.ts`, `package-set.types.ts`, `cli-config.ts`, `cli-config.types.ts`;
- `src/cli/dmg-core-cli.ts` (`sync`, `check`, `prepare`, доставка в `init`), `main.ts` (`sync`, `USAGE`, шапка), `index.ts` (экспорты), `package-source.ts` (§ 5), `cli.test-kit.ts` (`role`, `skill`), `provider-package.ts` (`ProviderError.supply`, если остался без вызова);
- `src/gen/project-config.ts`, `project-config.types.ts` — секции `skills`, `roles`, `instructions`, `RoleTarget`, `refProblem`, `UNSAFE`; отказ (§ 5); комментарий `src/gen/layout.ts` про `CliConfig`;
- `src/cli/scaffold/project-files.ts` (конфиг — только `gen`, `check` без `sync`, `AGENTS.md`, комментарий про бинарь), `project-init.ts` (`AGENTS.md` не перезаписывается — § 5);
- `src/cli/docs/doc-kinds.ts` — без `SKILL_RE` (D-129 «Ослабления»);
- `src/testing/example-provider/` — удалить `agents/`, `skills/`; шапка `dmg-core.ts`;
- `scripts/consumer-check.ts` (+ тест), `scripts/consumer-e2e.sh` (§ 5).

**Трогаем** (документы с `covers:` и о командах; `bun run docs:impact` по путям правки):
- `docs/guides/provider-extension.md` — заголовок и § 3 без `sync` (§ 5); код, «Ловушки», пример фикстуры, «В проекте-потребителе»;
- `docs/guides/project.md` — `init` без профиля, строка таблицы «агенты» → `AGENTS.md`, состав `check` (хвост Ф4 — § 5), § 5 «Кто что правит руками» без `sync`;
- `docs/guides/index.md` — подпись `provider-extension` (хвост Ф4); `docs/index.md` — подпись строки о поставщике, если называет `sync`/скилы (хвост Ф4);
- `docs/reference/docs-format.md` — § 1 (строка оглавления без `skills/*/SKILL.md`), § 7 (список секций), § 9 (DOC-10 — новая формулировка D-129), § 12 (проверка без `roles.refs`/`sync --check`); §§ 5, 8, 10, 11 — **Ф6**, не трогать;
- `docs/reference/rules.md` — DOC-10 (формулировка D-129) и строка под таблицей DOC «(`sync --check` у DOC-10 …)»; DOC-09 — **Ф6**;
- `docs/reference/gen.md`, `docs/reference/testing.md` (строка фикстуры поставщика) — только упоминания доставки;
- `docs/decisions.md` D-129 — подсказка отказа по § 5 (одна фраза);
- README — `init`, команды, строка `dmg-core/cli`; раздел «Документация» (скил, роли) — **Ф6**;
- `RELEASING.md` — шаги без `dmg:sync` (Ф7 только сверяет);
- `docs/roadmap/debt.md` — триггер «трек `gen`/`sync`».

**Не трогаем:** `agents/`, `skills/`, `docs/process.md`, `llms.txt`, `scripts/docs-check.ts` (`DOC_DIRS`), `scripts/jsdoc-check.ts`, `package.json` `files` — Ф6; листы `docs/product/**` и навык слоя; `version` — Ф7.

## 3. Было → станет

plan § 3.6 — таблица целиком; здесь — уточнения брифа.

| Было | Станет |
|---|---|
| отказ ссылается на `dmg-core docs show D-129` | ссылается на файл: `docs show` сам читает конфиг и откажет тем же отказом (§ 5) |
| `init` без профиля при успехе молчит | печатает созданное и путь входа пакета |
| `init --profile` при занятом пути — конфликт до записи | `AGENTS.md` проекта не конфликт: не трогается, в выводе подсказка |
| `consumer-check` — копии в `.claude/`, вставка в `AGENTS.md` | листы поставки; режим каркаса — `AGENTS.md` и живые пути в нём; корень без лишних скрытых каталогов |

## 4. Что уже есть

- **Все команды** читают конфиг через `ProjectConfig.read` → `parse` (`dmg-core-cli`, `docs-command`, `docs-gen-command`, `graph-command`, `query-command`, `scripts/docs-check.test.ts`) — отказ ставится в одно место и действует везде.
- **Прецедент отказа** — `legacyFile` (`dmg-core.json` → «переименован… перенеси файл») и `RENAMED` в `gen`: отказ `ProjectConfigError` с подсказкой, бессрочно.
- **Потребители `dmg-core/cli`**: `dmg-ui` — `DmgCoreCli`, `PackageSource.load`, `cli.gen` (тесты `packages/gen`); u7 `scripts/agents-sync.ts` — уходит в треке У. polis пакет не поднимает.
- **Каркас** пишет `applyPlan` без перезаписи: занятый путь — `GenError` до записи; `package.json` проекта уже вынимается из плана и сливается (`ProjectInit.run`) — тот же приём для `AGENTS.md`.
- **Антипаттерн тестов** — `docs/reference/testing.md` § «тест-некролог»: удалённые имена тестом не проверять; снятые экспорты ловит `tsc` у потребителя.

## 5. Контракты (формы) — platform-architect

**Отказ старого конфига** (`ProjectConfig.parse`, до проверки неизвестных полей). Секции `skills`, `roles`, `instructions` — любое присутствие ключа, в том числе `instructions: null`. Одно сообщение со всеми найденными, в порядке `skills`, `roles`, `instructions`:

```
.dmg/config.json: секции skills, roles сняты (D-129) — удали их; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md
```

Одна секция — «секция roles снята (D-129) — удали её; …». Префикс `.dmg/config.json: ` — как у прочих `ProjectConfigError`. Отказывает каждая команда, читающая конфиг (`init` с профилем и без, `gen`, `docs --check`, `docs show`, `docs gen`, `graph` без аргумента-файла… — по тому, что сейчас читает конфиг), код как у прочих ошибок конфига этой команды. Ничего не записано.

**`dmg-core sync`** (с любыми флагами) — `main.ts` до загрузки пакета и конфига; stderr одной строкой, код 2, без `USAGE`:

```
dmg-core sync снят (D-129): убери его из check проекта; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md
```

**`init` без профиля.** Конфиг читается первым (старый — отказ). Нет файла — создаёт `.dmg/config.json` с одной секцией `gen` (`ProjectConfig.genDefaults`, форма JSON как сейчас). Есть — не трогает. Вывод в stdout, код 0:

```
Создан: .dmg/config.json            ← только если создан
Вход пакета: node_modules/dmg-core/llms.txt — впиши маршрут в файл инструкций агентов проекта (D-129)
```

Больше ничего не пишет: в корне после `init` — только `.dmg/`.

**`init --profile`.** Каркас как сейчас, плюс `AGENTS.md` в корне; конфиг каркаса — `{ gen }`; скрипт `check` — `biome check . && tsc --noEmit && bun run arch:check && bun test`. Есть `AGENTS.md` у проекта — вынимается из плана до `applyPlan` (как `package.json`), строка вывода: `Есть: AGENTS.md — не тронут; впиши маршрут: node_modules/dmg-core/llms.txt, node_modules/dmg-core/docs/product/manager.md, bun run check`. dry-run — «Будет создан: AGENTS.md» или та же строка «Есть…». Текст `AGENTS.md` каркаса (обычный текст проекта, без меток и версии, без имён сред):

```markdown
# <имя проекта>

Проект на `dmg-core`. Файл — маршрут для агентов и людей; правь его как обычный текст проекта.

## Маршрут

- **Знание пакета** — `node_modules/dmg-core/llms.txt`: справочник, гайды, навык слоя, решения.
- **Процесс** — менеджер `node_modules/dmg-core/docs/product/manager.md`; процессы и специалисты — `node_modules/dmg-core/docs/product/index.md`.
- **Свой процесс** — листы и дополнения основы в `docs/product/` проекта по `node_modules/dmg-core/docs/product/extending.md`.

## Гейт

`bun run check` — гейт любой правки.
```

**`PackageSource`** — `load(root)`, `name` (константа `dmg-core`), `version`, `peerDependencies`, `devDependencies`, `moduleDependencies()`. Сняты `provider()`, `skills`, `roles`, `common`, `marker()`, типы `SkillFiles`. `DirScan` остаётся (его читает `docs`).

**`DmgCoreCli`** — `init(root, argv)`, `gen(root, argv)`. `load` — конфиг и поставщики (`ProviderPackage.find`), без `PackageSource.provider`: поставщик без `version`, с `agents/common.md`, с битой ролью или совпадающими именами скилов — больше не отказ (D-129 «Ослабления»). Шапка класса и `CliResult` — без «согласован с пакетом».

**`dmg-core/cli`** — ровно: `DmgCoreCli`, тип `CliResult`, `PackageSource`, тип `ProviderPackage` (plan § 3.6). `RoleTarget` из `project-config.types.ts` удаляется.

**`consumer-check.ts`** — `REQUIRED`: `.dmg/config.json`, `node_modules/dmg-core/` + `llms.txt`, `README.md`, `docs/index.md`, `docs/reference/rules.md`, `docs/product/manager.md`, `docs/product/index.md`, `docs/guides/index.md`, `docs/roadmap/debt.md`; плагины — как есть; `checkPackageDocs` — как есть. Скрытые каталоги корня — только из списка разрешённого (`.dmg`); список — константа, без имён сред. Флаг `--scaffold`: ещё `AGENTS.md` обязателен, в нём есть `node_modules/dmg-core/llms.txt`, пути `node_modules/dmg-core/…` живые (`checkDelivered` → переименовать по смыслу, например `checkPackagePaths`). Чтение `.claude/*` — удалить.

**`consumer-e2e.sh`** — шапка без `sync`; tarball: вместо `skills/dmg-architecture/SKILL.md agents/README.md` — `docs/product/manager.md docs/guides/index.md docs/roadmap/debt.md` (проверку «`agents/` и `skills/` нет в tarball» — Ф6 вместе с `files`); после `bunx dmg-core init` — `bunx dmg-core sync` ждёт код 2; `consumer-check` без флага; в `profile_e2e` после `init --profile` — `consumer-check "$dir" --scaffold` (до `bun install` пакет уже есть — `bun add` выше).

**Хвост Ф4 — `project.md` § 3.** Одна правда о `check`: строка под таблицей — `biome check` → `tsc --noEmit` → `arch:check` → `bun test`; с `docs.generated` проект дописывает `docs gen --check` (DOC-11) — так же, как в строке таблицы о входе графа. Строка «агенты» таблицы → «`AGENTS.md` — маршрут: вход пакета, менеджер, `check`; есть у проекта — не трогается».

**`provider-extension.md`.** Заголовок — «Расширение `gen` пакетом-поставщиком»; § 3 «`sync`: скилы и роли» → короткий § «Знание пакета для специалистов»: документами по пути — основа пакета-потомка по [extending.md](../product/extending.md), навык своего слоя — свой `docs/guides/index.md` и строки своих слоёв дополнением общего блока (D-129); `docs` проекта читает реестры поставщика (как сейчас). Подпись в `guides/index.md` — «пакет поставляет свои заготовки `gen` и слои проекту».

## 6. Сохраняемое поведение

`gen` (свои виды, виды поставщиков, конфликт видов, сломанный вход, `layers`), `init --profile single|monorepo` (кроме конфига, `check` и `AGENTS.md`), `docs --check|gen|show`, `graph`, запросы, `oplog` — тесты характеризации зелёные без правки ожиданий, кроме строк о доставке. Счёт тестов падает — удалены тесты доставки; сдача называет число до/после и файлы удалённых тестов.

## 7. Случаи (проверки)

1. Красные тесты (test-designer, до удаления): отказ конфига — одна секция, три сразу, `instructions: null`, порядок, ничего не записано; отказ доходит через `gen`, `init`, `docs --check`, запрос (по одному тесту на команду); `sync` и `sync --check` — код 2, строка, без `USAGE`, файлов нет, конфиг не читается (битый конфиг не мешает подсказке); `init` без профиля — конфиг только с `gen`, вывод две строки / одна при существующем, в корне только `.dmg`; `init --profile` — `AGENTS.md` с маршрутом, существующий не тронут и подсказка, dry-run, конфиг `{ gen }`, `check` без `sync`; `consumer-check` — новые `REQUIRED`, `--scaffold`, лишний скрытый каталог. Каждый красный по своей причине — запуск до кода, вывод в сдачу.
2. `bun test` зелёный после удаления; `tsc --noEmit` чист (снятые экспорты не тянутся).
3. `flock ~/.cache/heavy-run.lock bun run check` и `bun run e2e` — зелёные (менеджер).
4. Поиск по `src/`, `scripts/` (кроме текста отказа и подсказки `sync`): `sync`, `roles`, `skills`, `instructions` (как секции), `Marker`, `InstructionsBlock`, `PackageSet`, `CliConfig`, `Role\b`, `.claude`, `.pi`, `agents/`, `claude`, `\bpi\b` — нет.
5. `bun run docs:impact <пути правки>` — каждый названный документ просмотрен; `docs --check` зелёный.
6. Ручной прогон в временном каталоге: `init` → `sync` → старый конфиг → `gen` — вывод в сдачу.

## 8. Критерии приёмки фазы

- крит. 3 — старый конфиг и `sync` называют, что убрать, и ведут к шагам подъёма по живому пути;
- крит. 4 — `init` с профилем и без: ни ролей, ни скилов, ни каталогов сред; `check` каркаса зелёный без `sync` (e2e);
- крит. 8 — `check`, `e2e` зелёные, характеризация без правки ожиданий;
- правила: API-03 (экспорты), DOC-01…DOC-04 (test), DOC-10 новая формулировка (review).

## 9–10. Данные, Доступ, Не покрыто платформой

Триггеры не сработали. Не покрыто: проверка нейтральности к среде (список слов в `docs:check`) — кандидат в обсуждение (Ф6).

## 11. Комнаты

- **Красные тесты** (задание, test-designer, Sonnet medium, «пачкой»): случай 1; только новые тесты и правка ожиданий, где новое поведение меняет старое (`init` без профиля, каркас); не удаляет. Сдаёт список тестов и вывод красного прогона. Не коммитит.
- **Удаление и код** (задание, developer, Sonnet medium, «пачкой»; после красных тестов): § 2 «Трогаем (код)», § 5; случаи 2, 4, 6; тесты красного пакета — зелёные без правки их ожиданий (правка — с причиной в сдаче). Не коммитит.
- **Документы** (задание, developer, Sonnet medium; параллельно с кодом — файлы не пересекаются, тексты сообщений зафиксированы в § 5): § 2 «Трогаем (документы)»; случай 5. Не коммитит.
- **Ревью** (отдельная комната, Opus high): дифф целиком; § 5 соблюдён буквально; характеризация не ослаблена (ожидания не правлены без причины); ни слова о средах, ничего школьного, ссылки живые; документы говорят то же, что код.
- Гейт, `e2e`, коммит — менеджер.

## 12. Риски, Решено без человека, Вопросы, Вердикты

**Риски.**
- Тест доставки удалён вместе с характеризацией соседнего поведения (`gen` с поставщиком в одном `describe` с `sync`) → сдача называет удалённые `it` по именам; ревью сверяет со списком.
- `bun install` в e2e тянет старые копии из кэша — нет: tarball собирается заново.
- Скрытый каталог от инструмента (`.cache`) в корне потребителя после `bun add` → в e2e проверка идёт после `init`; найдётся — в список разрешённого с причиной в комментарии.

**Решено без человека** (менеджер; tech-lead, platform-architect):
- Отказ и подсказка `sync` ведут к шагам подъёма путём файла `node_modules/dmg-core/docs/decisions.md`, а не `dmg-core docs show D-129` (как в plan § 3.6 и D-129) → `docs show` читает конфиг и откажет тем же отказом — подсказка вела бы в тупик → переиграть: `docs show` допускает снятые секции (особый режим `ProjectConfig.read`), подсказка — команда.
- Отказ на любое присутствие ключа, включая `instructions: null` → `null` значил «не вставлять» — тоже настройка доставки, молча принять — расходится с «не молчит» → переиграть: пропускать `null`.
- `init` без профиля печатает строку входа и при существующем конфиге → подсказка нужна именно поднимающему проекту → переиграть: только при создании.
- `AGENTS.md` проекта при `init --profile` — не конфликт, а подсказка → у существующего проекта он почти всегда есть, конфликт сделал бы `--profile` неприменимым → переиграть: конфликт до записи, как у прочих файлов.
- `consumer-check` проверяет скрытые каталоги корня, а не все → видимые каталоги задаёт профиль каркаса, его состав проверяют тесты каркаса; каталоги сред — скрытые → переиграть: полный список разрешённого на профиль.
- `doc-kinds` без `SKILL_RE` — в Ф5 (plan § 3.6), `DOC_DIRS` скрипта — в Ф6 → в Ф5 код перестаёт знать о скиле; `skills/` пакета до Ф6 — лист (бюджет больше) → переиграть: обе правки в Ф6.
- `RELEASING.md` без `dmg:sync` — в Ф5, Ф7 сверяет → команда снята в Ф5, документ не должен вести к ней → переиграть: нет нужды.

**Вопросы человеку:** нет.

**Вердикт tech-lead:** согласен — границы совпадают с plan § 3.6, § 4 Ф5 и `tasks.md` (с хвостами Ф4); код и документы разведены по файлам; новое поведение — красными тестами до кода, характеризация названа; Ф6 получает пакет, код которого не читает `agents/`, `skills/`.

**Вердикт platform-architect:** согласен — отказ один и в одном месте (`ProjectConfig.parse`), действует в каждой команде, называет все находки и ведёт к шагам по пути, который работает при старом конфиге; `sync` — подсказка без чтения конфига; второго способа доставить процесс не остаётся (`AGENTS.md` каркаса — текст проекта, без метки и сверки); умолчание без настройки — `init` создаёт `{ gen }`; потребители `dmg-core/cli` (`dmg-ui`) не задеты; ослабления (версия поставщика, конфликт имён) зелёное не краснят. Замечание — правка подсказки в D-129 (одна фраза) — в комнату документов.

## 13. Сдача

_Пишут исполнители: что сделано и отступления с причиной; случаи по своей комнате; сомнения ревьюеру; хвосты._
