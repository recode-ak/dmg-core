# Сдачи автора Ф2

**Назначение:** отчёты комнаты как сданы, без правок — материал фасилитации; сводка и решения по находкам — в журнале работы.

## Отчёт 1 (2026-12-14T03:06)

## Сдача Ф2 — каркас контура (`launch`, `init --profile` с контуром, гейт с документами и состоянием)

**Ветка:** `worktree-agent-ad8d52d51035b79bc` · **копия:** `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-ad8d52d51035b79bc` · **SHA:** `68039c6` (8 коммитов поверх `1477f95`, дерево чистое, не пушилось).

Фаза сделана целиком. Гейт и e2e зелёные, оба стенда зелёные. **Критерий 4 не сошёлся с ожиданием брифа**: на школе «Будет создан» — три листа, а не два (вопрос 1). Не подгонял.

### Критерии § 8

**1. Гейт и e2e.**
- `flock ~/.cache/heavy-run.lock bun run check` — код 0: `3636 pass`, `0 fail`, `Ran 3636 tests across 242 files` (база 3585, +51); `docs --check: нарушений нет (документов — 103)`; lint, tslint, docs:covers — `Done`.
- `flock ~/.cache/heavy-run.lock bun run e2e` — код 0, последняя строка `e2e: ok` (на закоммиченном `68039c6`).
- Первый прогон гейта был красным, один тест: `DebtChecker: долг самого пакета` — `ARC-12: src/cli/launch/launch-templates.ts:442: DEBT-0 — нет записи в docs/roadmap/debt.md`. Шапка заготовки реестра `{{code}}-DEBT-0` в исходнике читалась как ID долга кода пакета. Починено одной попыткой: ноль — подстановкой константы `NONE` (коммит `68039c6`); тексты листов не изменились (сверка с `templates/`: «листов — 23, расхождений — 0»).

**2. Стенды** (пакет — `bun pm pack` на `68039c6`, `~/.cache/dmg-t25/f2-pack/dmg-core-0.22.0.tgz`; стенды пересозданы с нуля).

`~/.cache/dmg-t25/f2-single` (имя `bakery`): `bunx dmg-core init --profile single` — код 0, последняя строка `Дальше: bun install, bun run docs:gen, bun run check; затем скажи агенту «запусти продукт»`; `bun install` — код 0; `bun run docs:gen` → `docs gen: docs/state/ — файлов 1, записано 1, удалено 0`; `flock … bun run check` — код 0:
```
$ bun run --parallel --no-exit-on-error docs:check docs:gen:check lint tslint arch:check test
arch:check     | Done in 60ms
docs:gen:check | docs gen --check: расхождений нет (файлов — 1)
docs:gen:check | Done in 87ms
docs:check     | docs --check: нарушений нет (документов — 22)
docs:check     | Done in 193ms
lint           | Done in 199ms
test           |  29 pass
test           |  0 fail
tslint         | Done in 456ms
```
`bunx dmg-core docs --check` → `docs --check: нарушений нет (документов — 22)`, код 0. DOC-14 в поставке: `bunx dmg-core docs show DOC-14 --titles` → `DOC-14 — dmg-core, node_modules/dmg-core/docs/reference/rules.md:206 — …`.

`~/.cache/dmg-t25/f2-monorepo` (имя `@acme/open-school`): то же дословно — init код 0, check код 0 с шагами `docs:check` (`нарушений нет (документов — 22)`) и `docs:gen:check` (`расхождений нет (файлов — 1)`), `29 pass, 0 fail`; `docs --check` чист, код 0.

**3. `launch` после `init`** — группы «Будет создан» нет (single; у monorepo то же с заголовком `Каркас контура: open-school, код серий OS`):
```
Каркас контура: bakery, код серий BA
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  guides-index — docs/guides/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  values — docs/product/about/values.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  commands — docs/guides/commands.md
  instructions — AGENTS.md
По-своему:
  раскладка планов своя — docs/roadmap/index.md
Пункты: docs, contour, product, values, personas, founder, stack, plans, instructions
Запись: dmg-core launch --write [<пункт>…]
```

**4. Копия школы** — `cd ~/.cache/dmg-t25/school-copy && bun <копия ядра>/src/cli/main.ts launch`, код 0, `git status` после — пусто. **Расхождение: три листа, не два.**
```
Каркас контура: open-school, код серий OS
Будет создан:
  guides-index — docs/guides/index.md
  values — docs/product/about/values.md
  commands — docs/guides/commands.md
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  instructions — AGENTS.md
По-своему:
  раскладка планов своя — docs/roadmap/index.md
Впиши:
  docs/index.md: - [Гайды](./guides/index.md) — ищешь команду проверки или номер для новой записи
  docs/product/people/common.md, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта
  docs/product/manager.md, раздел «Знания проекта»: - [Команды и гейт](../guides/commands.md) — запускаешь проверку или готовишь свежую копию
Пункты: docs, contour, product, values, personas, founder, stack, plans, instructions
Запись: dmg-core launch --write [<пункт>…]
Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка
```
Сошлось: `values` и `commands` есть; `plans` — строкой якоря; последняя строка — напоминание; ни одного файла, который у школы есть; строк «Впиши» по настройкам нет (у школы всё задано). Не сошлось: третий лист `guides-index` — у школы нет `docs/guides/index.md`.

**5. `launch --write founder`** (в копии школы удалён `docs/product/about/founder.md`):
```
Каркас контура: open-school, код серий OS
Создан:
  founder — docs/product/about/founder.md
```
код 0; `git status --short` → только ` M docs/product/about/founder.md` (файл отслеживаемый, поэтому `M`). Строки «Впиши» нет — дополнение уже ссылается: `docs/product/people/product.md:7: - [Основатель платформы](../about/founder.md) …`. Копия возвращена: `git checkout -- docs/product/about/founder.md`, `git status --short` — 0 строк.

**6. `bun run docs:impact <пути правки>`** назвал три листа:
- `docs/guides/project.md` — обновлён: состав каркаса (скрипты `docs:*`, `graph.app` и `docs.generated` в конфиге, строка «листы контура»), `check` с новыми шагами, `bun run docs:gen` в командах, подсказка `init`, «Есть: … — не тронут», § 5 про листы контура;
- `docs/reference/gen.md` — обновлён: секция `launch` в перечне секций `ProjectConfig`, подсказка `gen` после записи;
- `docs/guides/provider-extension.md` — не тронут: лист про порт поставщика `gen` и секции `providers`/`layers`, правка их не меняет.

Сверх того: новый справочник `docs/reference/launch.md` (шапка «Назначение», `covers: src/cli/launch/**`, `src/cli/launch-command.ts`; 107 строк) + строка в `docs/reference/index.md`; `README.md` (быстрый старт, `init --profile` и `launch`). `verified:` во front-matter не трогал. Лист процесса `docs/product/processes/launch.md` сверен со словами вывода — расхождений нет, не правил. Не затронуты, потому что утверждения остались верны: `docs/writing-docs.md:41`, `docs/guides/app.md:26`, `docs/reference/rules.md:43`, `README.md:37`, `scripts/consumer-check.ts` (`AGENTS.md` каркас по-прежнему ставит).

### Изменённые файлы

Новые: `src/cli/launch-command.ts`, `src/cli/main-launch.test.ts`, `src/cli/launch/` — `launch-catalog.ts`, `launch-catalog.types.ts`, `launch-catalog.test.ts`, `launch-doc.ts`, `launch-doc.test.ts`, `launch-plan.ts`, `launch-plan.types.ts`, `launch-plan.test.ts`, `launch-templates.ts`; `docs/reference/launch.md`.

Изменены: `src/gen/project-config.ts`, `project-config.types.ts`, `project-config.test.ts`; `src/cli/main.ts`, `main.test.ts`, `dmg-core-cli.ts`, `dmg-core-cli.test.ts`; `src/cli/scaffold/` — `project-files.ts`, `project-scaffold.ts`, `project-init.ts` и три теста; `scripts/consumer-e2e.sh`; `README.md`, `docs/guides/project.md`, `docs/reference/gen.md`, `docs/reference/index.md`.

Не тронуты: `work/`, `CHANGELOG.md`, `docs/decisions.md`, версия.

### Изменённые тесты (удалённых нет)

| Тест | Что защищал | Где покрыто теперь |
|---|---|---|
| `project-scaffold.test.ts` — список файлов, скрипты, конфиг, текст `AGENTS.md` | состав каркаса single | тот же тест: +22 листа, `check` с `docs:check docs:gen:check`, три скрипта `docs:*`, конфиг `{gen, graph, docs}`, `AGENTS.md` с разделами «Язык», «Данные», «Запреты»; новый тест «листы контура — из каталога ядра» |
| `project-scaffold.monorepo.test.ts` — «AGENTS.md, заголовок — имя со scope» (`# @acme/app`) | имя проекта в файле инструкций | заменён на «имя со scope: в листах — имя без области, код серий — по нему» (`# app`). **Поведение изменено** по plan § 3 (`{{name}}` без области) |
| `project-init.test.ts` — «конфиг каркаса — только gen» | состав конфига | «gen, graph, docs»; строки «Есть» дополнены `llms.txt`; новый describe «листы контура» (существующий лист байт-в-байт, dry-run и запись) |
| `main.test.ts` — `toContain('bun install')`, `'bun run check'` | подсказка после `init` | точная последняя строка подсказки + `Создан: docs/product/index.md` |
| `dmg-core-cli.test.ts` — конфиг каркаса `{gen}` | состав конфига | `{gen, graph, docs}`; новый тест подсказки `gen` |

Обязательный тест «`link` листа ведёт в файл другого листа того же владельца» — есть, в `launch-plan.test.ts`.

### Вопросы (нужно решение)

1. **Критерий 4: три листа вместо двух.** `guides-index` (`docs/guides/index.md`) есть в таблице пунктов брифа § 5, у школы файла нет — он честно планируется. Либо ожидание брифа писалось до этого листа, либо школе нужен `launch.own` на её оглавление гайдов. Что считать верным?
2. **Битая ссылка при якоре планов.** Заготовки `docs/guides/index.md`, `docs/index.md`, `manager.md` называют листы пункта `plans` через `{{sheet:…}}` в своём тексте. У проекта с якорем (школа) `numbering` не создаётся → созданный `guides-index` ведёт в несуществующий `./numbering.md` (DOC-04 после `--write`). На стендах не проявляется. Возможное решение — строки дочерних листов не в тексте заготовки, а только через `link`, и только для листов, которые есть, создаются или объявлены своими. Не делал: это меняет тексты `templates/`.
3. **Строка «По-своему: раскладка планов своя — docs/roadmap/index.md» на свежем проекте после `init`** — по брифу, но читается странно: раскладка как раз по умолчанию. Оставить?

### Отступления от брифа

- `LAUNCH_TEMPLATES` — константа, а не класс `LaunchTemplates` (biome `noStaticOnlyClass`).
- `LaunchCommand(root)` без `coreRoot` — в Ф2 не используется, добавит Ф3.
- Добавлена строка `Пункты: …` перед «Запись» — иначе имена пунктов узнаются только из ошибки.
- «Запись: …» печатается и при пустом «Будет создан» (по брифу дословно); предлагаю убрать при пустой группе.
- Настройка «шаги гейта» (`scripts.check`) включена в настройки по plan § 3, хотя бриф § 5 её не перечисляет. Строки «Впиши» настроек — только в плане без названных пунктов.
- `link.from`, совпадающий с путём по умолчанию листа каталога, переводится в его место из `launch.own`.
- Строки `link` дописываются от каждого листа каталога, чей файл-владелец создаётся, а не только от создаваемых.
- `init --profile` для листов — простой фильтр «есть → Есть: … — не тронут»; якорь планов и «Впиши» в `init` не применяются.
- Сверх брифа — отказы каталога: неизвестная подстановка, `{{base}}` у листа вне `docs/product/`.
- Подсказка `init` — с кавычками «запусти продукт».

### Сочинено мной — контракт для Ф3, проверь

- Тексты `risk` у всех 23 листов и 6 настроек (в брифе их нет).
- Формат строк «Впиши»: `<файл>[, раздел «…»]: <строка>`; `<файл>: <ключ> = <JSON>`; `<файл>: файла нет — сначала пункт <имя>`.
- `scripts/consumer-e2e.sh`: кроме `bun run docs:gen` в двух местах добавил функцию `gate_steps` — после обоих `check` сверяет в логе зелёные шаги `docs:check` и `docs:gen:check`.

### Проверено дополнительно

- Подсказка `gen` на копии стенда: после `gen module todo --write` последняя строка — `Дальше: bun run docs:gen — состояние изменилось`; `docs:gen:check` красный до пересборки, зелёный после.
- До первого `bun run docs:gen` гейт нового проекта красный двумя шагами (`DOC-04: llms.txt:8 — ссылка docs/state/index.md…` и `нет файла: docs/state/index.md`) — это описано в гайде проекта и названо в подсказке `init`.

### Хвосты

Нет незавершённого. Временные копии стендов (`f2-single-gen`, `f2-tmp`) удалены; `f2-single`, `f2-monorepo`, `f2-pack` оставлены в состоянии после проверки.

## Отчёт 2 (2026-12-14T03:15)

## Ф2 — доработка по решениям менеджера: сдача

**Ветка:** `worktree-agent-ad8d52d51035b79bc` · **копия:** `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-ad8d52d51035b79bc` · **SHA:** `45b42b7` (дерево чистое, не пушилось). Новые коммиты поверх `68039c6`: слияние `d9c8b00`, `3eb3cca`, `9531a25`, `45b42b7`.

Все шесть пунктов сделаны. Гейт и e2e зелёные, школа сошлась с ожиданием: «Будет создан» — ровно `values` и `commands`.

### По пунктам

**1. Строки дочерних листов — только через `link` — сделано.**
- Заготовки-родители несут только заголовки разделов. Строку в создаваемый файл даёт лист, который есть, создаётся или объявлен своим; порядок — каталога.
- **Изменение контракта листа (для Ф3 и dmg-ui):** добавлено необязательное поле `also?: LaunchLink[]`. Один `link` не покрывал листы, названные в нескольких файлах (`commands` — у менеджера, в общем блоке и в оглавлении документов). `link` остался как есть — место, где лист обязан быть назван.
- «Впиши» печатается только по `link`; места `also` в существующие файлы не предлагаются. Это моё решение — если нужно иначе, правка в одном месте.
- Строка без раздела встаёт до первого `##` файла (раньше — в конец), иначе в `docs/index.md` она попадала бы под «Гайды».
- **Сверх решения:** каталог отказывает, если текст заготовки несёт `{{sheet:…}}` на лист другого пункта. Лист своего пункта есть или создаётся вместе с заготовкой, поэтому ссылка не повиснет ни при каком наборе пунктов. Следствие для поставщиков: заготовка поставщика не может назвать в своём тексте лист ядра.
- Из-за этого правила одна правка текста: в `product` пометка «ссылка на [персон](…)» стала «ссылка на лист персон» (без ссылки).
- Порядок строк в нескольких файлах изменился на порядок каталога (в `llms.txt` строка состояния теперь первая, затем «Документация», «Процесс»).
- Тесты (`launch-plan.test.ts`): каждый файл нового проекта несёт строки всех названных в нём листов, висящих ссылок нет; образцы полного текста `docs/index.md` и `docs/product/people/product.md`; случай школы (родитель создаётся, ребёнок пропущен якорем — строки нет, висящих ссылок нет); свой лист назван по объявленному пути; каждый из 9 пунктов поодиночке на пустом проекте — висящих ссылок нет. В `project-scaffold.test.ts` — образец строк после `init`.
- Скрипта сверки с `templates/` больше нет в ходу; источник — код.

**2. `guides-index` убран — сделано.** Правило оглавление каталога не требует: на обоих стендах `docs --check` чист без `docs/guides/index.md`, предупреждений о листах вне дерева нет. `commands` и `numbering` названы в разделе «Гайды» `docs/index.md` и в «Знаниях проекта» менеджера. Листов стало 22.

**3. Якорь `plans` — сделано.** Срабатывает, только когда лист пункта был бы создан (нет файла и не объявлен своим). Тесты: якорь и не хватает листа — пункт целиком «По-своему», его существующие листы в «Есть» не идут; недостающий объявлен своим — обычные строки; все на месте — «Есть — не тронут», строки якоря нет.

**4. «Пункты» и «Запись» — только при непустом «Будет создан» — сделано**, тест в `main-launch.test.ts`. Напоминание о `launch.own` идёт вместе с ними.

**5. Слияние `t25-product-launch` — сделано**, без конфликтов (`d9c8b00`).

**6. Документы — сверены.**
- `docs/reference/launch.md` — правлен: таблица листов, якорь, хвост вывода, § 4 «Строки листов и „Впиши“» (`link`, `also`), правило `{{sheet:…}}` в тексте.
- `docs/guides/project.md` — одна правка: «оглавление `docs/index.md`» вместо «оглавления `docs/`».
- `docs/product/processes/launch.md` — не правлен: слова о выводе команд не разошлись.

### Проверки

- `flock ~/.cache/heavy-run.lock bun run check` — код 0: `3658 pass`, `0 fail`, `Ran 3658 tests across 242 files`; `docs --check: нарушений нет (документов — 103)`.
- `flock ~/.cache/heavy-run.lock bun run e2e` — код 0, `e2e: ok` (на `45b42b7`).

**Стенды** (пакет — `bun pm pack` на `45b42b7`, пересозданы с нуля). `f2-single` и `f2-monorepo` одинаково: `init --profile` — код 0; `bun run docs:gen` → `docs gen: docs/state/ — файлов 1, записано 1, удалено 0`; `bun run check` — код 0:
```
$ bun run --parallel --no-exit-on-error docs:check docs:gen:check lint tslint arch:check test
docs:gen:check | docs gen --check: расхождений нет (файлов — 1)
docs:check     | docs --check: нарушений нет (документов — 21)
test           |  29 pass
test           |  0 fail
```
`bunx dmg-core docs --check` → `нарушений нет (документов — 21)`, код 0.

**Критерий 3 — `bunx dmg-core launch` после `init`** (single; у monorepo заголовок `Каркас контура: open-school, код серий OS`, остальное то же):
```
Каркас контура: bakery, код серий BA
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  values — docs/product/about/values.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  commands — docs/guides/commands.md
  roadmap — docs/roadmap/index.md
  debt — docs/roadmap/debt.md
  discussion — docs/roadmap/discussion.md
  deferred — docs/roadmap/deferred.md
  decisions — docs/decisions.md
  numbering — docs/guides/numbering.md
  instructions — AGENTS.md
```

**Критерий 4 — школа, `launch`** (код 0, `git status` пуст):
```
Каркас контура: open-school, код серий OS
Будет создан:
  values — docs/product/about/values.md
  commands — docs/guides/commands.md
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  instructions — AGENTS.md
По-своему:
  раскладка планов своя — docs/roadmap/index.md
Впиши:
  docs/product/people/common.md, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта
  docs/product/manager.md, раздел «Знания проекта»: - [Команды и гейт](../guides/commands.md) — запускаешь проверку или готовишь свежую копию
Пункты: docs, contour, product, values, personas, founder, stack, plans, instructions
Запись: dmg-core launch --write [<пункт>…]
Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка
```
Дополнительно на школе: полный `launch --write` создал два файла, `docs --check` после записи — те же 11 нарушений, что до неё (DOC-14 самой школы), DOC-04 нет; добавились два предупреждения DOC-05 «вне дерева документации» на `values.md` и `commands.md` — ровно то, что закрывают строки «Впиши».

**Критерий 5 — `launch --write founder`** (файл удалён перед запуском):
```
Каркас контура: open-school, код серий OS
Создан:
  founder — docs/product/about/founder.md
```
код 0, `git status --short` → ` M docs/product/about/founder.md`; «Впиши» нет — дополнение product уже ссылается. Копия школы возвращена, `git status` — 0 строк.

### Наблюдение (не чинил)

`launch --write docs` на проекте без собранного состояния создаёт `llms.txt` со строкой на `docs/state/index.md` — `docs --check` даёт DOC-04 до `bun run docs:gen`. Это не лист каталога, а генерируемое; у нового проекта закрывается подсказкой `init`, у существующего — строками «Впиши» настроек. Проверено на временном стенде: других висящих ссылок после `launch --write docs contour` нет.

### Тексты `risk` (ревьюеру)

| Лист | Позже | risk |
|---|---|---|
| `entry` | нет | у дерева документации нет входа: агент не находит документы проекта |
| `docs-index` | нет | документы проекта не достижимы от входа: планы, решения и гайды агент не найдёт |
| `contour` | нет | у контура нет оглавления: дополнения проекта к процессу никто не прочтёт |
| `people-index` | нет | дополнения специалистов не найдутся: специалист работает только по листу основы |
| `common` | нет | специалисты не узнают о продукте: его описание, ценности и стек им не названы |
| `product-specialist` | нет | product не знает своих листов: продукт, ценности и персоны ему не названы |
| `user-specialist` | нет | user не знает персон проекта: говорить от лица человека не из чего |
| `manager` | нет | менеджер не знает, где в проекте нумерация и команды |
| `product` | нет | агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса |
| `values` | да | решения принимаются без опоры: нечем сверить, чем продукт не поступится |
| `personas` | нет | работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она |
| `traits` | да | на спорное решение не позвать двоих с разным складом |
| `founder` | да | product спорит общими словами: некому отстоять продукт, когда владельца нет в комнате |
| `tech-stack` | нет | агент предложит чужой стек или возьмёт то, от чего продукт отказался |
| `commands` | нет | агент не знает, какой командой проверить работу перед сдачей |
| `roadmap` | нет | адрес «что в планах» ведёт в пустоту: долг и отложенное негде искать |
| `debt` | нет | известный долг негде записать — он теряется |
| `discussion` | нет | идею или сомнение негде записать до решения |
| `deferred` | нет | отложенное желание теряется или делается молча |
| `decisions` | нет | причины решений негде записать: вопрос «почему так» останется без ответа |
| `numbering` | нет | записи реестров получат случайные номера: серии и следующий номер не названы |
| `instructions` | нет | сессия не знает языка, данных и запретов проекта и не приходит на лист входа |

| Настройка | risk |
|---|---|
| `.dmg/config.json`: `graph.app`, `docs.generated` | адрес «что есть сейчас» ведёт в пустоту: состояние не собирается из графа |
| `package.json`: `scripts.docs:check`, `scripts.docs:gen`, `scripts.docs:gen:check`, шаги в `scripts.check` | битые ссылки и устаревшее состояние гейт не ловит |

### Изменённые файлы доработки

`src/cli/launch/` — `launch-doc.ts`, `launch-catalog.ts`, `launch-catalog.types.ts`, `launch-plan.ts`, `launch-templates.ts` и три теста; `src/cli/launch-command.ts`, `src/cli/main-launch.test.ts`; `src/cli/scaffold/project-scaffold.test.ts`, `project-scaffold.monorepo.test.ts` (из списков файлов убран `docs/guides/index.md`, добавлен образец строк); `docs/reference/launch.md`, `docs/guides/project.md`.

Изменённые тесты каталога: «ссылки между листами» и «свой лист» теперь сверяют строки `link`/`also`, а не текст заготовки; тест поставщика с ссылкой на лист ядра в тексте заменён на ссылку своего пункта плюс новый тест отказа. Удалённых тестов нет.

Стенды `~/.cache/dmg-t25/f2-single`, `f2-monorepo`, `f2-pack` оставлены в состоянии после проверки.

## Отчёт 3 (2026-12-14T03:17)

## Ф2 — поле `mentions`: сдача

**SHA:** `a5527ef` · ветка `worktree-agent-ad8d52d51035b79bc` · копия `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-ad8d52d51035b79bc` (дерево чистое, не пушилось). Коммиты: `de0d75b` (поле, тесты, справочник), `a5527ef` (только комментарий типа).

### По пунктам

- **Поле `mentions`** — сделано: `mentions?: { sheet, under?, line }[]` у листа, тип `LaunchMention`.
- **Условие строки** — сделано: строка встаёт в создаваемый файл листа, когда лист `sheet` есть, создаётся или объявлен своим; иначе не встаёт.
- **Раздел** — сделано: под `under`, без него — до первого `##`, как у `link`.
- **`{{sheet:<имя>}}` в `line`** — сделано: путь от файла листа до места листа у продукта, `launch.own` учитывается; запрета на чужой пункт в `line` нет.
- **Неизвестное имя `sheet`** — отказ каталога: `лист «voice» (acme-ui): mentions называет лист «nope» — такого листа нет`.
- **Порядок** — как ты назвал: сначала строки `link`/`also` детей в порядке каталога, затем `mentions` листа в порядке списка.
- **«Впиши»** — `mentions` не относятся: файл листа существует — молчание.
- **Сверх постановки:** файл уже ссылается на путь названного листа (например, строкой его `link`) — строка `mentions` не повторяется, как и у `link`.
- **Текст отказа на `{{sheet:…}}` чужого пункта в тексте** теперь подсказывает `mentions`: `…— лист другого пункта: его называет строка mentions заготовки либо link или also самого листа`.
- **Тексты ядра** не трогал: пометка «ссылка на лист персон» в `product` осталась; ядро `mentions` не использует.
- **Справочник `docs/reference/launch.md`** — § 4: поле, условие, порядок, «Впиши»; § 6: лист чужого пункта заготовка называет только через `mentions`.

### Тесты

`launch-plan.test.ts`, лист чужого владельца `voice-supplement` (`docs/product/people/voice.md`) с `mentions` на `values`:
- `values` создаётся — строка под «Знаниями проекта», после строки ребёнка `tone`;
- `values` существует — строка есть;
- `values` объявлен своим — строка ведёт на `../../credo.md`;
- `values` нет и не создаётся — строки нет, висящих ссылок нет;
- файл листа существует — во «Впиши» о нём ничего.

`launch-catalog.test.ts`: строка считается от файла листа с учётом `launch.own`; неизвестное имя — отказ.

### Гейт

`flock ~/.cache/heavy-run.lock bun run check` на `de0d75b` — код 0:
```
docs:check  | docs --check: нарушений нет (документов — 103)
docs:covers | Done in 475ms
lint        | Done in 2.61s
tslint      | Done in 3.38s
test        |  3664 pass
test        |  0 fail
test        | Ran 3664 tests across 242 files. [11.24s]
```
После него — только правка комментария типа (`a5527ef`): biome и `tsc` чисты, `bun test src/cli/launch` — 61 pass, 0 fail; полный гейт на `a5527ef` не перезапускал. `bun run e2e` в этом заходе не запускал (ты не просил); последний зелёный e2e — на `45b42b7`, до `mentions`.

### Тип `LaunchSheet` из кода (`src/cli/launch/launch-catalog.types.ts`)

```ts
/**
 * Где лист назван: файл от корня проекта и готовая строка. `under` —
 * заголовок раздела файла `from`, в конец которого строка встаёт (у
 * дополнений — «Знания проекта»); нет — начало файла, до первого раздела.
 */
export type LaunchLink = {
  readonly from: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Строка в файле самого листа о другом листе каталога (любого владельца):
 * встаёт в создаваемый файл под заголовком `under` (нет — до первого
 * раздела), когда лист `sheet` у проекта есть, создаётся или объявлен своим.
 */
export type LaunchMention = {
  /** Имя листа каталога, о котором строка */
  readonly sheet: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Лист каркаса контура — заготовка файла проекта. Подстановки в `content` и
 * строках `link`, `also`, `mentions`: `{{name}}` — имя проекта без области,
 * `{{code}}` — код серий, `{{base}}` — пакет ближайшей основы листа,
 * `{{sheet:<имя>}}` — путь ссылки от этого файла до листа там, где он лежит
 * у проекта; в `content` — только на лист своего пункта, чужого — `mentions`.
 */
export type LaunchSheet = {
  /** Имя листа: kebab, одно на каталог; им лист объявляется в `launch.own` */
  readonly name: string;
  /** Пункт `launch --write` */
  readonly item: string;
  /** Путь файла от корня проекта по умолчанию */
  readonly path: string;
  readonly content: string;
  /** Имя шага листа запуска, на котором лист заполняется */
  readonly step: string;
  /** Нельзя оставить на «позже» */
  readonly required: boolean;
  /** Чем грозит работе отсутствие листа — одной фразой */
  readonly risk: string;
  /** Где лист должен быть назван: строка «Впиши», если файл есть и не называет */
  readonly link?: LaunchLink;
  /** Где лист назван ещё: строка встаёт только в создаваемый файл */
  readonly also?: readonly LaunchLink[];
  /** Строки этого файла о других листах: после строк `link` и `also`, по списку */
  readonly mentions?: readonly LaunchMention[];
};

/** Листы одного владельца: ядра или пакета-поставщика */
export type LaunchOwned = {
  readonly owner: string;
  readonly sheets: readonly LaunchSheet[];
};
```

Стенды `f2-single`, `f2-monorepo` и пакет `f2-pack` собраны на `45b42b7` — до `mentions`; поведение для листов ядра с тех пор не менялось, пересобирать не стал.

## Отчёт 4 (2026-12-14T03:41)

## Ф2 — правки по ревью: сдача

**SHA:** `2836e60` · ветка `worktree-agent-ad8d52d51035b79bc` · копия `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-ad8d52d51035b79bc` (дерево чистое, не пушилось). Свежая `t25-product-launch` влита (`19d0228`), конфликтов нет.

Все пункты A–G и 1–10 сделаны. Гейт и e2e зелёные, стенды и школа пересняты. У школы «Впиши» стало пять строк вместо двух — ниже.

### Контракт

- **A — сделано.** `link` и `also` слиты в `links`; первое место — основное. «Впиши» печатается по каждому месту создаваемого листа, чей файл есть и лист не называет. Тест: запись по пунктам в обратном порядке — каждый лист назван в каждом месте текстом файла или строкой «Впиши».
- **B — сделано.** `LaunchLink = { in, under?, line }`, `in` — имя листа каталога; перевод «путь совпал с листом» убран. Неизвестное имя — отказ: `лист «voice» (acme-ui): links называет лист «docs/index.md» — такого листа нет`. Все места ядра — листы каталога, места вне каталога не нашлось.
- **C — сделано.** `under` сверяется с заголовками заготовки листа `in` (у `mentions` — своей): `…links: в заготовке листа «common» нет раздела «Знания проэкта»`.
- **D — сделано.** `{{sheet:…}}` в `links[].line` — только сам лист, в `mentions[].line` — только `mentions[].sheet`; иное — отказ.
- **E — сделано.** Подстановка — только `{{слово}}` и `{{слово:имя}}`; `{{ user.name }}`, `{{#each items}}`, `{{Name}}`, `{{a.b}}`, `{{}}` остаются текстом; `{{title}}`, `{{name:x}}` — отказ. Тест на оба.
- **F — сделано.** `путь docs/product/about/values.md у двух листов: values и credo`. Сверяется путь по умолчанию; путь из `launch.own`, совпавший с чужим листом, — не отказ (ценности внутри листа продукта).
- **G — сделано.** Типы в `src/gen/launch-provider.types.ts`, импортов нет вовсе; из входа пакета не экспортированы. Комментарий `item` — про общее пространство имён и якорь планов.

### Поведение

- **1 — сделано.** `launch --write: не проект — в каталоге запуска нет ни package.json, ни .dmg/config.json`, код 1, ничего не записано; план без записи печатается и там.
- **2 — сделано.** Запись идёт по одному файлу: `launch --write: записано 2 из 22: <причина> — исправь и повтори, созданное не тронется`, код 1, без стека. Тест: на месте каталога `docs/product` лежит файл; после починки повтор дописывает остальное.
- **3 — сделано.** `values — docs/credo.md — файла нет` в «По-своему»; строка на такой лист в создаваемый родитель не встаёт.
- **4 — сделано**, правка малая: `ProjectScaffold` принимает состояние проекта и отдаёт план листов (`sheets()`), `ProjectInit` печатает из него «Есть: …», «По-своему: …», «Впиши: …». Свой список листов в `ProjectInit` убран.
- **5 — сделано.** Строка дополнения product — без путей; пометка `commands` начинается словами «сверь таблицу команд со скриптами проекта».
- **6 — сделано.** `ITEM_RE` и `PRODUCT_DIR` — экспорт из `src/cli/docs/` (`markdown-doc.ts`, `nearest-base.ts`); `ProjectEntry.file` — в заготовке и в `init`; `LaunchCatalog.state` (`docs/state/`) — в настройке и в тексте входа; `PLANS_ITEM` — в плане и заготовках.

### Тесты

- **7 — сделано.** `common.md` с CRLF: `launch --write values` и `init` (dry-run и запись) — файл байт-в-байт, строка во «Впиши».
- **8 — сделано.** Имя проекта: нет `package.json`, битый, без `name`; `code()`: `пекарня`, `123`, пустое → `XX`, `@acme/a` → `AX`; `--write plans` при якоре через команду; `own` без файла — в плане и через команду.
- **9 — сделано.** Шаги листов и настроек ⊂ шаги таблицы `docs/product/processes/launch.md`; каждая пометка «Заполнить» кончается шагом своего листа.
- **10 — сделано.** Удалены или сужены:

| Тест | Что защищал | Где покрыто |
|---|---|---|
| `project-scaffold.test.ts` «AGENTS.md — строка маршрута…» (полный текст) | текст файла инструкций | `launch-catalog.test.ts`, «файл инструкций — строка маршрута…» (полный текст) |
| там же «листы контура — из каталога ядра» | имя, код серий, основа | имя — осталось там же; код серий и основа — `launch-catalog.test.ts` («имя — без области, код серий…», «„Основа“ дополнения…») |
| там же «оглавления и дополнения каркаса называют листы» | расстановка строк | `launch-plan.test.ts`: «новый проект — каждый файл несёт строки…» и образцы текста |
| `project-scaffold.monorepo.test.ts` «имя со scope… код серий» | имя без области, код | имя — осталось; код — `launch-catalog.test.ts` |
| `project-init.test.ts` «AGENTS.md: нет файла — создан с маршрутом» | создание и текст | создание — в «нет листов — контур создан»; текст — `launch-catalog.test.ts` |
| там же `DISC-AC-0` в «нет листов» | код серий | `launch-catalog.test.ts` |

Порядок работы: поведение 1–4 и тесты 7–8 — красный тест, затем код. Контракт A–F — код каталога и тесты одним заходом, не «сначала красный».

### Справочник

`docs/reference/launch.md` (116 строк, `covers` дополнен файлом типов): форма листа, правила `{{sheet:…}}`, перечень отказов каталога; «Впиши» по каждому месту и строка при отсутствии раздела; код 1 вне проекта и при сбое записи; свой вход объявляется в `launch.own` листом `entry`; ссылка входа на состояние жива после `bun run docs:gen`. `docs/guides/project.md` — вывод `init`. Лист процесса не правил.

### Решения, принятые мной

- Раздела `under` нет в существующем файле продукта — `<файл>: раздела «<раздел>» нет — заведи его со строкой: <строка>`.
- «Файла нет — сначала пункт …» печатается только по основному месту: остальные встанут сами, когда родитель создастся.
- Основное место — свой лист без файла: `<файл>: файла нет — путь листа <имя> объявлен в launch.own`.
- Файл уже ссылается на путь листа — вторая строка о нём не ставится; два места одного листа в одном файле дадут одну строку. В ядре такого нет.
- `under` сверяется с заголовками заготовки до подстановок.
- `LaunchPlanResult`: настройки вынесены из `inserts` в `settings`, добавлен `kept` (пути группы «Есть») — оба нужны `init`.

### Проверки

- `flock ~/.cache/heavy-run.lock bun run check` — код 0: `3683 pass`, `0 fail`, `Ran 3683 tests across 242 files`; `docs --check: нарушений нет (документов — 103)`.
- `flock ~/.cache/heavy-run.lock bun run e2e` — код 0, `e2e: ok` (на `2836e60`).
- Стенды `f2-single`, `f2-monorepo` (пакет — `bun pm pack` на `2836e60`): `init` код 0, строк «Впиши» и «По-своему» в выводе нет; `bun run docs:gen` → `файлов 1, записано 1, удалено 0`; `bun run check` код 0 — `docs:check | docs --check: нарушений нет (документов — 21)`, `docs:gen:check | docs gen --check: расхождений нет (файлов — 1)`, `29 pass, 0 fail`; `bunx dmg-core docs --check` чист.
- `bunx dmg-core launch` после `init` — заголовок и одна группа «Есть — не тронут» из 22 листов (`entry` … `numbering`, `instructions`); «Будет создан», «По-своему», «Пункты», «Запись» нет.

**Школа, `launch`** (код 0, `git status` пуст):
```
Каркас контура: open-school, код серий OS
Будет создан:
  values — docs/product/about/values.md
  commands — docs/guides/commands.md
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  instructions — AGENTS.md
По-своему:
  раскладка планов своя — docs/roadmap/index.md
Впиши:
  docs/product/people/common.md, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта
  docs/product/people/product.md, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда: с ними сверяешь рамку, заключительный круг и готовое
  docs/product/manager.md: раздела «Знания проекта» нет — заведи его со строкой: - [Команды и гейт](../guides/commands.md) — запускаешь проверку или готовишь свежую копию
  docs/product/people/common.md, раздел «Знания проекта»: - [Команды и гейт](../../guides/commands.md) — ищешь, какой командой проверить
  docs/index.md: раздела «Гайды» нет — заведи его со строкой: - [Команды и гейт](./guides/commands.md) — ищешь команду проверки или готовишь свежую копию
Пункты: docs, contour, product, values, personas, founder, stack, plans, instructions
Запись: dmg-core launch --write [<пункт>…]
Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка
```
- Полный `launch --write` на школе: два файла; `docs --check` — те же 11 нарушений, что до записи (DOC-14 самой школы), DOC-04 нет, два предупреждения DOC-05 на новые листы.
- `launch --write founder` (файл удалён): `Создан: founder — docs/product/about/founder.md`, код 0, `git status` → ` M docs/product/about/founder.md`, «Впиши» нет. Копия возвращена, `git status` — 0 строк.

**Наблюдение по школе (не моя зона):** у неё уже есть `docs/guides/ops/commands.md`, и общий блок на него ссылается. Лист `commands` ей стоит объявить в `launch.own`, иначе рядом встанет заготовка `docs/guides/commands.md`. У `docs/product/manager.md` школы раздела «Знания проекта» действительно нет.

### Типы — `src/gen/launch-provider.types.ts` целиком

```ts
/**
 * Место, где лист назван: строка в файле другого листа каталога. `in` — имя
 * этого листа (файл — там, где лист лежит у проекта, с учётом `launch.own`);
 * `under` — заголовок раздела его заготовки, в конец которого строка встаёт
 * (у дополнений — «Знания проекта»); нет — начало файла, до первого раздела.
 * В `line` из `{{sheet:…}}` — только сам называемый лист.
 */
export type LaunchLink = {
  readonly in: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Строка в файле самого листа о другом листе каталога (любого владельца):
 * встаёт в создаваемый файл под заголовком `under` своей заготовки (нет — до
 * первого раздела), когда у листа `sheet` есть файл или он создаётся.
 * В `line` из `{{sheet:…}}` — только лист `sheet`.
 */
export type LaunchMention = {
  /** Имя листа каталога, о котором строка */
  readonly sheet: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Лист каркаса контура — заготовка файла проекта. Подстановки в `content` и
 * строках `links`, `mentions`: `{{name}}` — имя проекта без области,
 * `{{code}}` — код серий, `{{base}}` — пакет ближайшей основы листа,
 * `{{sheet:<имя>}}` — путь ссылки от файла до листа там, где он лежит у
 * проекта; в `content` — только на лист своего пункта, чужого — `mentions`.
 */
export type LaunchSheet = {
  /** Имя листа: kebab, одно на каталог; им лист объявляется в `launch.own` */
  readonly name: string;
  /**
   * Пункт `launch --write`. Пространство имён пунктов общее у всех
   * владельцев: лист в пункте `plans` уходит под якорь планов вместе с ним.
   */
  readonly item: string;
  /** Путь файла от корня проекта по умолчанию; один у листа каталога */
  readonly path: string;
  readonly content: string;
  /** Имя шага листа запуска, на котором лист заполняется */
  readonly step: string;
  /** Нельзя оставить на «позже» */
  readonly required: boolean;
  /** Чем грозит работе отсутствие листа — одной фразой */
  readonly risk: string;
  /**
   * Где лист назван; первое место — основное. Строка встаёт в создаваемый
   * файл; файл есть и лист не называет — печатается строкой «Впиши».
   */
  readonly links?: readonly LaunchLink[];
  /** Строки этого файла о других листах: после строк `links`, по списку */
  readonly mentions?: readonly LaunchMention[];
};
```

Коммиты поверх `a5527ef`: `19d0228` (слияние), `4096434` (контракт A–G, пункты 3, 5, 6), `b8616f4` (1, 2, тесты 7–8), `2727fbd` (4), `56f0a07` (9, 10), `2836e60` (документы). Стенды и `f2-pack` оставлены в состоянии после проверки.
