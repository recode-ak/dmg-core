# Бриф Ф1: вход графа проверок архитектуры из `graph.app` (C-DEBT-78); спайк мутаций (DISC-59)

## 1. Цель и режим

Скрипт `arch:check` проекта перестаёт называть вход графа вторым путём: `ArchApp.graphEntry` необязателен, без него ARC-16 берёт `graph.app` из `.dmg/config.json` проекта. Каркас `init` пишет скрипт без поля. Режим — новое поведение. Перед сдачей — мутации изменённых файлов (спайк).

## 2. Границы

- Признак поиска мест: `git grep -n 'graphEntry'` (на `14bb03b`): `src/arch/unit-checker.ts`, `src/arch/unit-checker.types.ts`, `src/arch/arch-checker.ts` (JSDoc), `src/cli/scaffold/project-files.ts:329,346`, тесты `src/arch/unit-checker.test.ts`, `src/cli/scaffold/project-scaffold{,.monorepo,.e2e}.test.ts`; документы — `git grep -n 'graphEntry' docs llms.txt`.
- Чтение конфига — `src/gen/project-config.ts` (`read`).
- Вне фазы: `AppLoader`, команды графа; загрузка `GraphApp` из `graph.app` (план, «Отказались»).

## 3. Было → станет

- Было: `UnitPlaces.graphEntry: string` обязателен; каркас пишет `graphEntry: join(root, '<graphFile>')`.
- Станет: `graphEntry?: string`. Есть поле — как было. Нет — `ProjectConfig.readSync(project)?.graph?.app` → `join(project, app)`, те же проверки «внутри project» и «файл есть» с подписью источника. Нет ни того, ни другого — отказ. Каркас — без строки `graphEntry`.

## 4. Что уже есть

`ProjectConfig.read` (async) и `parse`; секция `graph.app` проверяется при разборе (непустой путь, файл, путь проекта). Синхронный вариант — общий разбор текста, без копии логики. Долг по узлам — нет.

## 5. Контракты

- `UnitPlaces = { readonly graphEntry?: string }` — JSDoc: «нет — `graph.app` из `.dmg/config.json` в `project`».
- `ProjectConfig.readSync(root): ProjectConfig | undefined` — как `read`: нет файла — `undefined`; прежний `dmg-core.json` или битый JSON — `ProjectConfigError`.
- Отказы `UnitChecker.check()`:

| Неверное объявление | Отказ |
|---|---|
| нет поля, нет `.dmg/config.json` или в нём нет `graph` | `ArchApp.graphEntry не задан, и в .dmg/config.json нет graph.app` |
| нет поля, `graph.app` на несуществующий файл | `graph.app (.dmg/config.json) — нет файла: <абс. путь>` |
| нет поля, конфиг битый | `ProjectConfigError` разбора, как у команд |
| поле вне project / нет файла | как было (`ArchApp.graphEntry — …`) |
| поле есть и `graph.app` другой | берётся поле |

`graph.app` вне проекта невозможен — разбор конфига отвергает (`ProjectConfig.pathProblem`).

## 7. Случаи (уровень — юнит `UnitChecker`, разбор — юнит `ProjectConfig`)

1. single, без поля, `graph.app` = `scripts/app.graph.ts`, вход доходит до реализации → то же ARC-16, что с полем.
2. Без поля и без конфига → отказ «не задан».
3. Без поля, конфиг без `graph` → тот же отказ.
4. Без поля, `graph.app` на нет файла → отказ с подписью `graph.app`.
5. Поле и `graph.app` разные → проверяется вход поля.
6. `ProjectConfig.readSync`: нет файла — `undefined`; есть — та же форма, что `read`; `dmg-core.json` — отказ.
7. Каркас: `arch-check.ts` single и monorepo — без `graphEntry`; e2e-тест каркаса (`project-scaffold.e2e.test.ts`) — `arch:check` зелёный.

Не проверяем повторно: проверки замыкания ARC-16 — их тесты есть.

## 8. Критерии приёмки

Случаи 1–7 зелёные; копия open-school (дерево `HEAD`, `node_modules/dmg-core` — дерево ветки) без строки `graphEntry` в `scripts/domain-arch.ts` — `bun run arch:check` зелёный; гейт фазы — `bun run check` ядра.

## 9. Документы

`git grep -n 'graphEntry' docs llms.txt` — обновить каждое упоминание; `rules.md` ARC-16; решение `D-140`; `bun run docs:impact` по путям правки.

## 12. Комнаты

Комната менеджера: test-designer и developer по одному. Ревью — отдельная комната на коммите фазы.

## Спайк мутаций (DISC-59)

После зелёного: мутации изменённых файлов фазы (`src/arch/unit-checker.ts`, `src/gen/project-config.ts`, `src/cli/scaffold/project-files.ts`) — вариант A (свой скрипт в scratch, без зависимости в репо) и, для сравнения, вариант StrykerJS в scratch-копии. Замер: число мутантов, выжившие (по делу / шум), время машины, цена поддержки. Итог — в сдачу и вопрос 3 координатору.

## 14. Сдача

Исполнил менеджер (шляпы test-designer, developer), ритм по одному.

- **Статус:** готово. Отступление: тест «поле побеждает `graph.app`» зелёный до кода — характеризация переопределения, оставлен как защита порядка.
- **Тесты:** `src/gen/project-config.test.ts` «readSync» — 4; `src/arch/unit-checker.test.ts` «вход графа из graph.app» — 5 (8 красных до кода по ожиданию, 1 зелёный — выше); каркас — 2 ожидания `not.toContain('graphEntry')` вместо строки поля. Удалённых тестов нет.
- **Проверки:** `bun test src/arch/unit-checker.test.ts src/gen/project-config.test.ts` — 137 pass; `bun test src/cli/scaffold/` — 212 pass (в нём e2e каркаса); гейт фазы `bun run check` — зелёный, 3815 pass, 14 с. Копия open-school (`1bd1e04bc`, `node_modules/dmg-core` — дерево ветки): без строки `graphEntry` — `arch:check` даёт только «ARC-12: C-DEBT-78: долг погашен»; с удалённой записью — нарушений нет; `tsc --noEmit` зелёный.
- **Места по признаку** `git grep -n 'graphEntry' -- docs llms.txt README.md src` после правки: остались — `decisions.md` D-108/D-111/D-140 (история), `graph-extension.md:118` (сцена наследует поле — верно), тесты с явным полем (переопределение), `scene`/`example` — явное поле. Обновлены: README п. 3, `app.md`, `graph-extension.md` п. 7, `project.md` §3, `gen.md`, `rules.md` ARC-16, D-140. `docs:impact` назвал ещё `concepts/layers.md`, `concepts/manifests.md`, `guides/extract-module.md`, `guides/layer-review.md`, `guides/provider-extension.md` — не затронуты: о `graphEntry` и чтении конфига не говорят (`grep -n 'вход графа\|graph.app'`); их `verified` поднимается к выпуску (`docs:covers --strict`).
- **Крайние случаи:** поле вне project, нет файла поля — прежние тесты; битый конфиг — тест `readSync`; `graph.app` вне проекта — невозможен (разбор конфига). **Лишних тестов нет:** readSync ×4 — форма, отказ legacy, битый JSON, нет файла; UnitChecker ×5 — умолчание, переопределение, нет конфига, нет секции, нет файла.
- **Сомнения:** чтение конфига внутри `UnitChecker` — первый ввод-вывод конфига в `arch` (раньше — только `package.json` единиц через `UnitMap.read`); альтернатива — читать в `ArchChecker.of` и передавать путь; выгода — проверяющий единиц остаётся на данных; цена — тот же код в другом месте.
- **Хвосты:** нет.

### Спайк мутаций (DISC-59)

Копия репо в scratch, без коммита зависимостей. Тесты фазы: `src/arch/unit-checker.test.ts`, `src/gen/project-config.test.ts`.

| Вариант | Изменённые строки Ф1 | Время | Выжившие | Цена |
|---|---|---|---|---|
| A — свой скрипт (спайк, код выброшен: ~110 строк, 16 операторов регулярками по строкам диффа, `bun test` связанных тестов на мутант) | 19 мутантов | 9,7 с | 0 | своё: операторы грубые, шум эквивалентных мутантов |
| A — по файлам целиком (809 строк) | 382 | 190 с | 8: 5 эквивалентных (`return undefined`), 3 — ветки-сокращения без отличимого поведения (`unit-checker.ts:48,246`) | — |
| C — StrykerJS 9, командный раннер | 41 мутант | 12 с (установка 4 с) | 2 — `'utf8'` → `""`: эквивалентные | +162 пакета (lock 37 → 199), +62 МБ `node_modules`; с TypeScript 7 падает (`ts.parseConfigFileTextToJson is not a function`) — обход несуществующим `tsconfigFile` |

Вывод: на коде Ф1 обе дают одно — выживших по делу нет; Stryker даёт вдвое больше мутантов (строки, блоки, условные выражения) и меньше шума, но не поддерживает TS 7 и тянет 162 пакета. B (сторонний раннер Bun) не пробовался: командный раннер уже работает, сторонний — ещё одна зависимость без поддержки.

### После ревью ([reviews/f1-review.md](../reviews/f1-review.md))

- п. 1 — читатели `graph.app` названы: `docs-format.md` § 7, JSDoc `GraphSection` и `ProjectConfig.graph`; п. 2 — «Уточнено D-140» у D-108 и D-123; п. 3 — JSDoc `ArchApp` и конструктора `ArchChecker`; п. 4 — D-140, D-141 перенесены в «Оси и единица выноса», D-142 — в «Документация».
- п. 5 (`readSync` на каталоге `.dmg/config.json` бросает ошибку ОС, `read` — `undefined`) — не правлю: случай недостижим без порчи проекта, а громкий отказ там лучше молчаливого «конфига нет»; отличие от `read` записано здесь.
- п. 6 — `verified` пяти документов `docs:impact` поднимается к выпуску одним коммитом после всех фаз с кодом: Ф2 и Ф3 тронули те же `covers`.
- п. 7 — `bun run e2e` ревьюер прогнал на `0c5fbb9` — зелёный; полный e2e — в Ф5 и перед выпуском.
