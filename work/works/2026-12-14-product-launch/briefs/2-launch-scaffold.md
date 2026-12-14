# Бриф Ф2: каркас контура — `dmg-core launch`, `launch --write`, `init --profile` с контуром

## 1. Цель и режим

После фазы: `dmg-core launch` печатает план каркаса контура в любом проекте, `dmg-core launch --write [<пункт>…]` создаёт недостающие листы, `dmg-core init --profile` ставит контур сразу, а гейт нового проекта включает проверку документов и снимок состояния. Проверки готовности (`launch --check`) и листов поставщика в фазе нет — это Ф3. Режим — новое поведение, TDD.

## 2. Границы

- Новое: `src/cli/launch/` (типы, каталог, тексты, план), `src/cli/launch-command.ts`, ветка `launch` в `src/cli/main.ts` и строки `USAGE`.
- Меняется: `src/cli/scaffold/project-files.ts`, `project-scaffold.ts`, `project-init.ts` и их тесты; `src/gen/project-config.ts` и типы (секция `launch`); `scripts/consumer-e2e.sh`; вывод `gen` (подсказка о состоянии).
- Документы — по `bun run docs:impact <пути правки>`; заранее известны `docs/guides/project.md` (каркас, `check`, подсказка), справочник команды и секции настройки.
- Вне фазы: `launch --check`, экспорт `launch` у поставщика, DOC-14 (слита до фазы), листы `docs/product/` (кроме ссылок, если команда названа неверно), `CHANGELOG.md`, `docs/decisions.md`, версия, `work/` (кроме раздела «Сдача»).

Места правки по признаку: `git grep -n "init --profile\|lint tslint arch:check test\|Дальше: bun install" -- src docs scripts README.md llms.txt` — всё найденное либо правится, либо названо в сдаче «не затронуто, потому что».

## 3. Было → станет

| | Было | Станет |
|---|---|---|
| `init --profile` | код, `AGENTS.md`, два индекса `work/`; настройка — одна секция `gen`; `check` — `lint tslint arch:check test` | ещё все листы каталога ядра; настройка — `gen`, `graph.app`, `docs.generated: ["docs/state/"]`; скрипты `docs:check`, `docs:gen`, `docs:gen:check`; `check` — `docs:check docs:gen:check lint tslint arch:check test`; `AGENTS.md` — с разделами «Язык», «Данные», «Запреты» и пометками |
| существующий файл каркаса | `AGENTS.md` и индексы — «Есть: … — не тронут», прочий — коллизия | лист каталога есть — «Есть: … — не тронут»; файлы кода — как прежде |
| подсказка `init` | «bun install, затем bun run check» | «bun install, bun run docs:gen, bun run check; затем скажи агенту „запусти продукт“» |
| `dmg-core launch` | команды нет | план: «Будет создан», «Есть — не тронут», «По-своему», «Впиши»; ничего не пишет |
| `dmg-core launch --write [<пункт>…]` | — | создаёт листы с исходом «будет создан» — все или названных пунктов; существующий файл не меняет; печатает созданное и строки «Впиши» |
| `gen` | — | после записи, если задан `docs.generated`, строка «Дальше: bun run docs:gen — состояние изменилось» |

## 4. Что уже есть

- `applyPlan` (`src/gen/apply.ts`) — запись плана без перезаписи; `ProjectInit` — образец «Есть: … — не тронут» и слияния `package.json`.
- `ProjectConfig` — форма секций (образец — `docs.exempt`: путь от корня, без `./` и `..`); `DocsCommand`, `OplogCommand` — образец команды с разбором аргументов и `DocsResult`.
- `MarkdownDoc.links()` — ссылки файла: по ним решается, назван ли лист в файле `link`.
- **Тексты заготовок готовы** — `work/works/2026-12-14-product-launch/templates/`: файл на лист, путь файла — путь по умолчанию, `{{name}}` и `{{code}}` — подстановки. Переносятся в код дословно; проверены `docs --check` на стенде (22 документа, нарушений нет). Править текст заготовки — только с причиной в сдаче.
- Записей долга по затронутым узлам нет.

## 5. Контракты

**Лист** (`LaunchSheet`): `name` (kebab, уникально), `item` (пункт), `path` (по умолчанию), `content`, `step` (имя шага листа запуска), `required`, `risk` (чем грозит отсутствие — одной фразой), `link?` — `{ from: <файл>, line: <готовая строка> }`: где лист должен быть назван. Поля `step`, `required`, `risk` в Ф2 только несутся — их читает Ф3.

**Пункты и листы ядра** (имя листа → путь):

| Пункт | Листы |
|---|---|
| `docs` | `entry` → `llms.txt`; `docs-index` → `docs/index.md`; `guides-index` → `docs/guides/index.md` |
| `contour` | `contour` → `docs/product/index.md`; `people-index`, `common`, `product-specialist`, `user-specialist` → `docs/product/people/…`; `manager` → `docs/product/manager.md` |
| `product` | `product` → `docs/product/about/product.md` |
| `values` | `values` → `docs/product/about/values.md` |
| `personas` | `personas` → `…/about/personas/index.md`; `traits` → `…/about/personas/traits.md` |
| `founder` | `founder` → `docs/product/about/founder.md` |
| `stack` | `tech-stack` → `…/about/tech-stack.md`; `commands` → `docs/guides/commands.md` |
| `plans` | `roadmap` → `docs/roadmap/index.md`; `debt`, `discussion`, `deferred` → `docs/roadmap/…`; `decisions` → `docs/decisions.md`; `numbering` → `docs/guides/numbering.md` |
| `instructions` | `instructions` → `AGENTS.md` |

`step` и `required`: `product`, `entry` — «Продукт», да; `values` — «Ценности», нет; `personas` — «Персоны», да; `traits` — «Персоны», нет; `founder` — «Персона product», нет; `tech-stack`, `commands` — «Стек и команды», да; листы `plans` — «Очереди и планы», да; `instructions` — «Файл инструкций», да; листы `docs` и `contour` — «Каркас», да.

**Якорь `plans`:** есть `docs/roadmap/index.md` или `docs/product/queues.md` проекта — пункт `plans` целиком (все шесть листов) не планируется: одна строка «По-своему: раскладка планов своя — <найденный файл>». Проверка якоря — до исходов листов.

**Напоминание перед записью:** в плане без `--write` есть и «Есть — не тронут», и «Будет создан» — последней строкой: «Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка».

**Основа заготовки-дополнения** — подстановка `{{base}}` в тексте заготовки: параметр каталога `base(путь от docs/product/) → имя пакета`; в Ф2 всегда `dmg-core` (поставщики — Ф3), но текст строится через него. **`link`** — `{ from, under?, line }`: `under` — заголовок раздела файла `from`, под которым стоит строка (у дополнений — «Знания проекта»); в Ф2 строки листов ядра уже стоят в текстах заготовок, `under` несётся для Ф3.

**Код серий** — `LaunchCatalog.code(name)`: область (`@scope/`) снимается; у kebab-имени — начальные буквы слов, у одного слова — первые две буквы; только `A–Z`, заглавными; короче двух букв — добивается `X`. `open-school` → `OS`, `bakery` → `BA`.

**Настройки** (`LaunchSetting`): `graph.app`, `docs.generated`, скрипты `docs:check`, `docs:gen`, `docs:gen:check`. Значения — одно место: каркас `init` берёт их из каталога. У существующего проекта отсутствующая настройка — строка «Впиши»; для `graph.app` — единственный найденный `scripts/*.graph.ts`, иначе «путь к файлу приложения».

**Секция настройки:** `"launch": { "own": [{ "sheet": "<имя листа>", "path": "<путь от корня>" }] }`. Отказ `ProjectConfig`: неизвестный ключ, не строка, повтор `sheet`, путь не в форме путей `docs.exempt`. Неизвестное имя листа — не отказ (поставщик мог быть снят): в плане строка «launch.own: неизвестный лист <имя>».

**Исход листа в плане:** `own` (объявлен в `launch.own`), иначе `exists` (файл по умолчанию есть), иначе `create`. **«Впиши»** — для листа с исходом `create`: файл `link.from` существует, этим запуском не создаётся и ещё не ссылается на путь листа — печатается файл и строка; файла `link.from` нет и он не создаётся — «сначала пункт <имя>».

**Вывод** `launch`: заголовок, затем непустые группы «Будет создан:», «Есть — не тронут:», «По-своему:», «Впиши:», в конце — «Запись: dmg-core launch --write [<пункт>…]»; с `--write` — «Создан:» вместо «Будет создан». Неизвестный пункт или флаг — ошибка ввода (код 2, справка) со списком пунктов. Коды: 0 — план или запись, 1 — отказ настройки, 2 — ввод.

## 7. Случаи

Юнит (`src/cli/launch/*.test.ts`): код серий — пять имён; каталог — имена листов уникальны, у каждого путь, шаг, текст без `{{`, «Основа» дополнений ведёт на пакет из `base`; план — пустой проект (всё `create`), полный (всё `exists`), `own`, якорь `plans` по обоим файлам, «Впиши» при существующем `link.from` без ссылки и молчание при ссылке, «сначала пункт» без `link.from`; секция `launch` — приём и четыре отказа.

Команда (`src/cli/main-launch.test.ts` по образцу `main-docs.test.ts`): план ничего не пишет; `--write` создаёт и не трогает существующее (содержимое сверяется); `--write values`; неизвестный пункт — код 2.

Каркас: тесты `project-scaffold*.test.ts`, `project-init.test.ts` правятся под новый состав (список файлов, секции настройки, `check`, текст `AGENTS.md`, подсказка); новый случай — лист контура уже есть: «Есть: … — не тронут».

e2e (`scripts/consumer-e2e.sh`): `bun run docs:gen` после `bun install` и после среза `gen`; гейт зелёный с шагами `docs:check` и `docs:gen:check`.

Не проверяем повторно: запись без перезаписи (`applyPlan`), слияние `package.json`.

## 8. Критерии приёмки фазы

1. `flock ~/.cache/heavy-run.lock bun run check` и `flock ~/.cache/heavy-run.lock bun run e2e` зелёные; тесты не убыли (базовая линия после Ф4 — в сдаче Ф4).
2. Стенд вне scratchpad (`~/.cache/dmg-t25/f2-single`, пакет — `bun pm pack` ветки): `init --profile single`, `bun install`, `bun run docs:gen`, `bun run check` — зелёный, в выводе шаги `docs:check` и `docs:gen:check`; `bunx dmg-core docs --check` — нарушений нет, с правилом DOC-14. То же для `monorepo`.
3. На стенде `dmg-core launch` после `init` — группа «Будет создан» пуста.
4. Копия школы `~/.cache/dmg-t25/school-copy` (только чтение источника; CLI — `bun <корень копии ядра>/src/cli/main.ts launch`): «Будет создан» — ровно `values` (`docs/product/about/values.md`) и `commands` (`docs/guides/commands.md`); пункт `plans` — строкой якоря; последней — напоминание перед записью; ни одного файла, который у школы есть. Вывод — дословно в сдаче; расхождение с ожиданием — вопросом менеджеру, не подгонкой.
5. В копии школы удалить `docs/product/about/founder.md`, выполнить `launch --write founder`: создан один файл, `git status` — только он; напечатана строка «Впиши» либо её нет, потому что дополнение product уже ссылается на лист.
6. `bun run docs:impact <пути правки>` — названо, что обновлено.

Применимые правила: DOC-01, DOC-05, DOC-13, DOC-14, TST-08, TST-09, ARC-09.

## 9. Документы

`docs/guides/project.md` — состав каркаса, `check`, подсказка, `docs.generated` с первого дня; справочник команды `launch` и секции `launch` — в том листе, где описаны команды CLI и секции `.dmg/config.json` (найти поиском `docs.exempt`, `docs --check`); `llms.txt` пакета — если новый лист. Лист процесса `docs/product/processes/launch.md` называет команды — сверить слова с выводом команды.

## 12. Комнаты

Одна комната автора в своей копии репозитория (worktree) от `t25-product-launch`; сначала `bun install`. Коммиты малые, по ходу, только свои пути. Тяжёлый прогон — через `flock ~/.cache/heavy-run.lock`. Ревью — отдельная комната после сдачи.

## 13. Риски, решено без человека

- Снимок состояния в гейте нового проекта: после каждого `gen` гейт красный до `bun run docs:gen` — поэтому подсказка `gen`.
- `docs/state/` коммитится (как у продуктов); в `.gitignore` каркаса не добавляется.
- Каталог копии комнаты лежит внутри репо (`.claude/worktrees/`): `docs --check` основной копии видит её исходники — гейт запускай в своей копии.

## 14. Сдача

Пишет автор — в ответе менеджеру: по каждому критерию — команда и итог дословно; список изменённых файлов; изменённые и удалённые тесты — «что защищал → где покрыто»; отступления от брифа и почему; вопросы; ветка, путь копии, SHA.
