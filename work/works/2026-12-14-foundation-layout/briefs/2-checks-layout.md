# Бриф Ф2: проверки DOC-12 и DOC-13, переезд `work/` пакета, каркас `init`

## 1. Цель и режим

После фазы `dmg-core docs --check` держит индекс работ (DOC-12) и вход проекта (DOC-13), пакет живёт по раскладке `work/works/`, `init --profile` пишет строку маршрута и заготовки `work/`. Режим — новое поведение (проверки, каркас); переезд `work/` — механический.

## 2. Границы

- Трогаем: `src/cli/docs/` (новые части `work-index.ts`, `project-entry.ts`, типы в `docs.types.ts`), `src/cli/docs-command.ts` (подключение частей), `src/cli/scaffold/project-files.ts`, `project-init.ts`, `scripts/consumer-check.ts`, `work/` и `AGENTS.md` пакета, `docs/reference/rules.md`, `docs/reference/docs-format.md` § 12, `docs/guides/project.md`.
- Не трогаем: `DocLinks`, `PackagePaths`, реестры и ID; `init` без профиля; содержание архива работ (только перенос файла малой работы в каталог).
- Места по признаку: `git grep -n "AGENTS" -- src scripts docs`; `git grep -n "work/" -- src scripts docs llms.txt RELEASING.md AGENTS.md`; `git grep -n "llms.txt" -- src/cli/scaffold scripts`.

## 3. Было → станет

| Было | Станет |
|---|---|
| записи работ и архива машина не видит | DOC-12 (§ 5) |
| `AGENTS.md` проекта машина не читает | DOC-13 (§ 5) |
| каркас: `AGENTS.md` — три строки маршрута (`project-files.ts:68`); подсказка называет `llms.txt` и менеджера (`project-init.ts:31`) | одна строка маршрута на `node_modules/dmg-core/docs/product/entry.md`; `work/index.md`, `work/archive/index.md`; существующие из трёх не трогаются — строка «Есть: … — не тронут» |
| `work/` пакета: записи архива без индекса, таблица «Закрыто» в `work/index.md`, малая работа файлом | `work/archive/index.md`; `work/archive/2026-12-14-world-time-type/work.md`; карта — ссылкой в «В работе» |

## 4. Что уже есть

`DocReportPart`, `DocReport.add` (`src/cli/docs/doc-report.ts`), `MarkdownDoc.links()`, `lines()` — образец части: `PackagePaths` (`src/cli/docs/package-paths.ts`), образец теста — `package-paths.test.ts`. Пропуск существующего файла — `ProjectInit.run`, ветка `agentsExist`. Чтение каталога — `src/cli/dir-scan.ts`. Долг по узлам — нет; DISC-40 дополняется строкой о DOC-13.

## 5. Контракты

**`WorkIndex implements DocReportPart`** (`src/cli/docs/work-index.ts`), вход — `WorkIndexInput` (`docs.types.ts`):

- `index`, `archiveIndex` — `MarkdownDoc | undefined` (`work/index.md`, `work/archive/index.md`);
- `root`, `works`, `maps`, `archive` — записи каталогов: `{ name, dir }`, без скрытых (`.` в начале);
- `inTree(path)` — индекс входит в дерево документов (тогда висячую ссылку держит DOC-04);
- `exists(path)` — как `DocsTreeRead.exists`.
- `static read(root, tree)` — читает диск и собирает вход.

Нарушения DOC-12 (нет `index` — ни одного):

| Случай | Место | Суть |
|---|---|---|
| каталог `work/works/<имя>` без ссылки из «В работе» и «Ждёт выпуска» | `work/works/<имя>` | запись работы не названа в индексе |
| карта `work/maps/<имя>.md` без такой ссылки | `work/maps/<имя>.md` | карта не названа в индексе |
| файл в `work/works/` | путь файла | запись работы — каталог |
| запись `<ГГГГ-ММ-ДД>-…` в корне `work/` | путь | запись работы лежит в `work/works/` |
| запись `work/archive/*` (кроме `index.md`) без ссылки из `work/archive/index.md` | путь | запись архива не названа в индексе архива |
| в архиве есть записи, индекса архива нет | `work/archive/index.md` | одно нарушение на индекс |
| ссылка живого раздела или индекса архива в `work/works/`, `work/maps/`, `work/archive/` на несуществующее, индекс вне дерева | индекс и строка | ссылка ведёт на несуществующую запись |

Ссылка называет запись, если её цель (от каталога индекса, нормализованная) — сама запись или путь внутри неё. Живой раздел — заголовок `##` с текстом ровно «В работе» или «Ждёт выпуска», до следующего заголовка `#`–`##`.

**`ProjectEntry implements DocReportPart`** (`src/cli/docs/project-entry.ts`): вход — текст `AGENTS.md` или `undefined`, `core: boolean` (корень — само ядро), `exists`. Нет текста — молчит. Лист входа: `node_modules/dmg-core/docs/product/entry.md`, у ядра — `docs/product/entry.md`. Назван, если есть ссылка с такой целью (после нормализации, якорь отброшен) или вставка кода с таким путём. Нарушения DOC-13 на `AGENTS.md`: лист входа не назван; назван, но файла нет.

**Каркас:** `ProjectFiles.agents()` — заголовок, абзац, `## Маршрут` (одна строка на лист входа), `## Гейт`; `ProjectFiles.workIndex()`, `archiveIndex()` — заготовки. `ProjectInit.kept` — пути каркаса, которые не перезаписываются (`AGENTS.md`, `work/index.md`, `work/archive/index.md`); строка вывода на каждый существующий.

## 6. Сохраняемое поведение

`docs --check` на дереве без `work/index.md` и без `AGENTS.md` — прежний вывод; каркас при коллизии прочих файлов — прежний отказ; `init` без профиля — как был.

## 7. Случаи

`work-index.test.ts` — по случаю на строку таблицы § 5 и на молчание: нет индекса; запись названа ссылкой на файл внутри неё — в «В работе», в «Ждёт выпуска»; ссылка только из другого раздела — нарушение; служебные файлы корня (`observations.md`, `queue.md`) — молчит; пустой архив без индекса — молчит; висячая ссылка при индексе в дереве — молчит. `project-entry.test.ts`: нет файла; ссылка; путь кодом; путь с якорем; старый маршрут без листа входа; лист входа назван, файла нет; ядро — свой путь, чужой путь у ядра — нарушение. Сквозной — `main-docs.test.ts`: одна проверка на правило через `main`. Каркас — `project-scaffold.test.ts`, `project-init.test.ts`: текст `AGENTS.md`, заготовки, пропуск существующих. Уровень — юнит части над памятью; диск — только `read` и сквозной.

Не проверяем повторно: разбор ссылок `MarkdownDoc`, DOC-04.

## 8. Критерии приёмки фазы

Критерии 2, 3, 6, 8 spec; `flock ~/.cache/heavy-run.lock bun run check` и `… bun run e2e` зелёные; `bun src/cli/main.ts docs --check` на пакете зелёный. Правила: D-133 (важное свойство), CODE-04 (JSDoc до 6 строк), DOC-12, DOC-13 — в `rules.md`.

## 9. Документы

`rules.md` (DOC-12, DOC-13), `docs-format.md` § 12, `guides/project.md` § 3, § 5 (`covers: src/cli/scaffold/**`), `docs/product/works.md` «Проверка» (после Ф1), `README.md` — поиском `git grep -n "AGENTS.md\|маршрут" -- README.md docs`.

## 12. Комнаты

Менеджер-исполнитель в комнате брифа; ревью фазы — отдельной комнатой на снимке коммита.

## 13. Риски, решено без человека

- До ответа Нурболата по раскладке пишутся только `WorkIndex` и его тесты (раскладка `work/works/` — его слово, от ответа не зависит); подключение к команде, переезд `work/`, DOC-13 и каркас — после.
- Имя листа «Работы» в подсказках нарушений — после ответа.

## 14. Сдача

(пишется по итогу)
