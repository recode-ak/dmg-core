# Ф2. Граф — бриф

Основа: принятая Ф1 — код `63a77af`; [план](../plan.md) — «Ф2», «Ф2 и Ф3 вместе»; [spec](../spec.md#граф) — раздел «Граф» (JSON узлов и рёбер, что показывают `show`, `impact`, страница). Остальное читать не нужно.

## Цель и режим

`show`, `impact` и `docs/state` отвечают о процессах. Режим — новое поведение: тест раньше кода. Комната одна, ритм — пачкой.

## Границы

**Трогаем:** `src/graph/**`, кроме `def-index.ts` и `graph-id.ts`; `src/cli/docs/code-scan{.ts,.test.ts}`; прежние тесты из перечня ниже; документы из «Документов».

**Не трогаем:** `src/domain` (`AnyProcessDef`, `NormalizedProcess` — контракт с Ф3), учебные процессы, `src/arch`, `rules.md`, `manifests.md`, `layers.md` (Ф3), `decisions.md`, CHANGELOG и гайд процесса (Ф4). Проверок смысла поставщик не делает — это MAN-17.

## Было → станет

Граф и `docs/state` учебного приложения процессов не знают → узлы `process`, `processStage`, рёбра `performs`, `nests`, страница процесса с «Ходом» и «Код:». Приложение без процессов — байт в байт прежнее.

## Что уже есть

- Образец поставщика с `docs()` — `src/testing/example/screen/screen-provider.ts`; видов со схемами — `domain-kinds.ts`; правил дерева `id` — `domain-ids.ts`.
- Опора — `~/.cache/dmg-core-probes/process-graph-proto/core.patch`, часть `src/graph`: `any`, `nested` объектом, дубль операций. Не копировать; каталог не менять.
- Имена видов свободны в `dmg-ui` 0.52.0 (`f6f60b8`), сверено чтением; повторять не нужно.

## Контракты

**Файлы** в `src/graph/domain/`: `process-kinds.ts`, `process-provider.ts`, `process-docs.ts`. Из `src/graph/index.ts` — `ProcessProvider`, `PROCESS_KINDS`, `PROCESS_PROVIDER` рядом с доменными.

**Виды** (`PROCESS_PROVIDER = 'dmg-core-process'`, версия — пакета):

| Вид | label | Прочее |
|---|---|---|
| узел `process` | Процесс | `props`: `outcomes: { name, label }[]`, `stages: string[]` |
| узел `processStage` | Этап процесса | `partOfParent: true`; `props`: `who`, `outside`, `operations`, `next`, `nested` — как в JSON spec |
| ребро `performs` | Выполняет | `impact: 'depends'` |
| ребро `nests` | Вкладывает процесс | `impact: 'depends'` |

Схемы — valibot `strictObject`, экспортируются из `process-kinds.ts`; `to` и `outcome` — обе `optional`, «ровно одно» схема **не** требует. «Ход» читает свойства через `v.parse(схема, node.props)`: ни `any`, ни приведений.

**`ProcessProvider(app)`** — форма из `normalize()`, ссылки на операции — из самого Def.

- `id` — новыми методами `DomainIds`: `process(def)` — `<приложение>/<процесс>`, `processStage(def, stage)` — ещё `/<этап>`. Это единственное место правил дерева.
- `operations` — `id` операции без приставки `<приложение>/`; операция вне модулей — `id`, который дал `DomainIds.operation`, целиком. Повтор операции на этапе — одна запись и одно ребро.
- `visible` этапа — от процесса.

**`AppGraph`** — порядок: домен, процессы, `providers`. Поставщик процессов есть, только если `def.processes` не пуст.

**Сломанный Def.** `build()` либо строит граф, либо бросает `GraphError` — ничего другого: иначе `arch:check` упадёт вместо MAN-17 (план, находка 2). Цель различать через `!== undefined`, не `in`. Поиск по имени — `Map` или `graph.node`, не индекс объекта: есть имена `constructor`, `toString`.

**Порт «Код:» — место «корень домена».** Отдельный тип запроса, а не новое значение `GraphDocsPlace`: чужие реализации `find` (`RecordingCode` в `dmg-ui`) сужают `place` до `{ layer }` и перестали бы компилироваться.

```ts
/** Файл `<база>.<suffix>.ts` прямо в корне слоя домена, вне модулей. */
export type GraphDocsRootQuery = {
  readonly place: 'domainRoot';
  readonly name: string; readonly suffix: string; readonly optional?: boolean;
};
// GraphDocsCode — метод, не поле-функция:
find(query: GraphDocsCodeQuery | GraphDocsRootQuery): readonly string[];
```

- `GraphDocsPlace`, `GraphDocsCodeQuery`, `CodeLayout` не меняются; новый тип — в экспорт `src/graph/index.ts`.
- Корень — `domainDir('*')` до первого сегмента с `*` (`packages/{m}/domain` → `packages`); считает одно место — `CodeLookup`, `CodeScan` берёт оттуда.
- Годится файл прямо в корне, не глубже: `todo/x.process.ts` — промах. Остальное (kebab, «ровно один», `optional`) — как у прочих мест.
- `CodeScan` дополнительно читает `*.ts` корня, без обхода вглубь; путь в индексе — один раз.

**`owns` у строки.** Сейчас `owns` при `layout: 'row'` — `DocsGenError`. Становится законным: «Свойства» строки пропускают эти ключи; смысл — значение уже видно на странице хозяина или в связях. У страницы `owns` без `section` — по-прежнему отказ, у корня приложения `owns` не действует.

**`docs()`:**

- `process` — страница; `owns: ['outcomes', 'stages']`, `section` — «Ход», `code` — `{ place: 'domainRoot', name, suffix: 'process' }`;
- `processStage` — `row`; `owns` — все пять свойств; `code` нет.

**«Ход»** — дословно для `example/task-path`:

```md
## Ход

Исходы: **Задача в архиве**

1. [Записывает задачу](index.md#written) — Владелец задачи
   - делает сам → Задача в работе
   - поручает другому → Договаривается с исполнителем
2. [Договаривается с исполнителем](index.md#agreed) — Владелец задачи, Исполнитель · вне программы
   - согласен → Назначает исполнителя
   - отказался → Задача в работе
3. [Назначает исполнителя](index.md#assigned) — Владелец задачи
   - назначена → Задача в работе
   - выбрал другого → Назначает исполнителя
4. [Задача в работе](index.md#work) — Владелец задачи, Исполнитель
   - выполнена → Программа убирает в архив
   - вложен [Исполнитель ушёл](../task-release/index.md): Задача вернулась владельцу → этап продолжается; Владелец ушёл → **Задача в архиве**
5. [Программа убирает в архив](index.md#cleanup) — Программа
   - убрана → **Задача в архиве**
```

- «Этап продолжается» — только цель вложенного на свой этап; в `next` повтор — имя этапа.
- Операций в «Ходе» нет: они в связях строки этапа, порядок — в `graph.json`.
- Граф неполон — раздел не падает: нет этапа — `` `имя` ``, нет исхода — `**имя**`, вложенный не в графе — что даст `link(id)` (код без ссылки), исходы — именами; цели нет вовсе — `—`.

## Случаи

`process-provider.test.ts` (1–8), `state-docs.process.test.ts` (9–12), рядом с прежними тестами — 13–16.

| № | Случай |
|---|---|
| 1 | учебное приложение: узлы процесса и этапа `work` — `toEqual` целиком (`parent`, `provider`, `props`), порядок `stages` — авторский |
| 2 | рёбра `performs` и `nests` учебных процессов — полным списком |
| 3 | без `processes` и с `processes: []`: `serialize()` через `AppGraph` равен графу из одного `DomainProvider`; поставщик один |
| 4 | монтирование под узел `system`, дважды под разные узлы: рёбра внутри своей копии, `props` прежние |
| 5 | `show createTask` — «Выполняет» от этапа; `impact createTask` — этап на глубине 1, процесс на 2 |
| 6 | бросает `GraphError`, `it.each`: этап `a/b` (`unknown-parent`); этап `этап`, процесс `my process`, вложенный с плохим именем (`invalid-id`); имя модуля, процесс дважды (`duplicate-node`) |
| 7 | граф строится, `it.each`: нет этапов; этап `1`; `a` и `a/b` вместе; цель `zz`, `constructor`, исход `toString`, без цели; участника нет в `actors`; вложенный не в составе; операция чужого модуля; круг через `Object.assign` |
| 8 | операция дважды — одна в `props`, одно ребро |
| 9 | страница `task-path`: «Ход» дословно; в строках этапов «Свойства» пусты, операции — в «Связях» |
| 10 | каждый случай 7 — `StateDocs.files()` не бросает; текст «Хода» для целей без узла и без цели |
| 11 | `next` на свой этап — его имя, `nested` на свой — «этап продолжается» |
| 12 | «Код:» процесса есть; при файле только в модуле — промах |
| 13 | `CodeLookup`: `domainRoot` при `domain/{m}` и `packages/{m}/domain`; глубже корня — нет; kebab; `optional`; без раскладки — промах |
| 14 | `CodeScan`: файл корня в индексе; `packages/x/y.ts` вне домена — нет |
| 15 | `owns` у строки: ключ пропущен, прочие свойства на месте |
| 16 | тип: класс `implements GraphDocsCode` с прежним `find(query: GraphDocsCodeQuery)`, который после `'domain'` и `'backend'` читает `query.place.layer`, компилируется |

Красный до кода: 1, 2, 5, 9 — узлов нет; 6 — не бросает; 12–14 — `domainRoot` не тип; 15 — `DocsGenError`. 3 и 16 зелёные и до кода: 3 показать красным, подключив поставщика безусловно, 16 — вписав `'domainRoot'` в `GraphDocsPlace`.

Не проверяем: смысл процесса (MAN-17), тексты учебных процессов, `dmg-ui` (Ф5).

**Прежние тесты краснеют — 21**, правка — только ожидание (прогнано):

- 12 из плана;
- `main-docs-gen.test.ts` — 3 («пути к коду узлов»), `NodeCodeResolver.coverage` — 2 (17 → 19), `state-docs.code.test.ts` — 3: процессы вошли в счёт «Кода:»;
- `state-docs.section.test.ts`, «owns у строчного вида» — запрет снят, строка уходит, взамен случай 15.

Краснеет двадцать второй — разбирается, а не подгоняется.

## Ловушки

1. `normalize()` у цели без `to` и `outcome` даёт `{ outcome: undefined }`; свойства графа такой ключ теряют. Проверка на `undefined` обязательна в обоих местах.
2. `Object.assign` в случае круга меняет Def: собирать свой на каждый тест.
3. Точка в имени файла: «процесс» в «Код:» ищется по суффиксу `process`, имя узла — последний сегмент `id` (приставка монтирования не мешает).
4. `process.` в коде `src/graph` допустим: в браузерный корень он не входит. Запрет — для `src/domain`.

## Критерии приёмки

1. Случаи 1–16 зелёные; из прежних тестов правлены только 21 названный.
2. Приложение без процессов: `graph.json` и дерево `docs/state` до и после — `cmp` и `diff -r` (учебное приложение с `processes: []`, скриптом вне репо).
3. `graph.json` и `docs/state` учебного приложения — два прогона подряд совпали; «Без пути» — 0 узлов.
4. `flock ~/.cache/heavy-run.lock bun run check` — зелёный; после коммита `flock ~/.cache/heavy-run.lock bun run e2e` — правлен `src/cli`.

В ходе работы — `bun test src/graph src/cli/docs` и `bunx tsc --noEmit`. Мутации — после коммита: `dmg-core mutate --base <коммит до фазы> --report work/works/2026-12-22-process-graph/mutations-f2.md`.

## Документы

- `docs/reference/graph.md` — `ProcessProvider` рядом с § 5: виды, `id`, `props`, когда подключается; методы `DomainIds`; в § 5 «имена в одном пространстве» — процессы и этапы.
- `docs/reference/state.md` — `domainRoot`; `owns` у `row` (и в перечне отказов); страница процесса.
- `docs/guides/graph-extension.md`, п. 4 — если разойдётся с `state.md`.

Прочее из `bun run docs:impact <пути>` — в сдаче: «обновлён» или «не затронут, потому что…». `manifests.md` правит Ф3. Код ссылается на D-156. Для D-168 (Ф4) — строкой в «Хвосты»: `domainRoot`, `owns` у строки.

## Комната и возврат

Копия `~/dev/worktrees/dmg-core/process-graph-f2`, ветка `work/process-graph-f2`. Коммит — один, менеджером, при зелёном гейте; `plan.md`, `tasks.md`, журнал не править. Остановка и возврат ведущему: нужна правка Def, `def-index.ts` или `graph-id.ts`; контракт не выходит без `any`; поставщик бросает не `GraphError`.

## Сдача

**Статус:** готово; случаи 1–16 зелёные, коммит фазы `d1bdbd6`, тесты по выжившим мутантам — вторым коммитом.

**Отступления:**
- `src/cli/main-docs-gen.test.ts`: кроме ожиданий поправлен вход `exampleCode()` — в выборку файлов добавлен суффикс `process`.
- `docs/reference/graph-query.md` вне перечня «Документы»: пример `impact createTask` устарел, добавлены пометки `performs`, `nests`, `processStage`.
- После мутаций дописаны тесты (`code-paths`, `state-docs.section`, `state-docs.process`); код не менялся.

**Проверки** (красный до кода, `cmp`, гейт, e2e — строкой `bun run e2e` с итогом):
- Красный до кода: 22 падения (случаи 1, 2, 4–6, 8–15) и ошибка tsc на `GraphDocsRootQuery`; 3, 7 и 16 были зелёными. 3 краснеет при безусловном поставщике (2 падения), 16 — при `domainRoot` в `GraphDocsPlace` (TS2339).
- Старые тесты: поправлен 21 названный в брифе.
- Без процессов (`processes: []`, код `e0451c6` против фазы): `cmp graph.json` и `diff -r docs/state` — без различий.
- Учебное приложение: два прогона `graph.json` и `docs/state` совпали; узлов с «Кодом» 19, «Без пути» 0.
- Гейт `bun run check` — зелёный.
- `bun run e2e` на `d1bdbd6` — `e2e: ok`.

**Места правки:** новые `src/graph/domain/{process-kinds,process-provider,process-docs,process.fixture}.ts`; `app-graph.ts`, `domain-ids.ts`, `src/graph/index.ts`; `src/graph/docs/{graph-docs.types,code-lookup,docs-declarations,docs-layout,node-text,node-text.types,state-docs}.ts`; `src/cli/docs/code-scan.ts`; тесты рядом.

**docs:impact:**
- `docs/reference/graph.md` — обновлён.
- `docs/reference/state.md` — обновлён.
- `docs/reference/graph-query.md` — обновлён.
- `docs/guides/graph-extension.md` — обновлён.
- `docs/concepts/manifests.md` — не затронут этой фазой, потому что строку о процессах в манифестах правит Ф3.
- `docs/guides/layer-code.md` — не затронут, потому что порядок кода слоя не менялся.
- `docs/guides/layer-review.md` — не затронут, потому что порядок ревью слоя не менялся.
- `docs/reference/docs-format.md` — не затронут, потому что форматы документов не менялись: в `code-scan` только перечень читаемых файлов.
- `docs/reference/testing.md` — не затронут, потому что в `src/testing` изменено только ожидание теста.

**Мутации:** `mutations-f2.md`, против `e0451c6`. После дописанных тестов по делу не выжило. Остаток — шум: `process.fixture.ts` (названия случаев и значения фикстуры); `owns` у `who`, `next`, `nested` (объекты в строку свойств не попадают и так); ветка «этапа нет в графе» (поставщик таких графов не строит); `owned()` у вида каталога (его строки `owns` не спрашивают); `dir === ''` в `code-lookup.ts:49` (прежнее условие на тронутой строке). Мутанты `docs-layout.ts` убиваются только с `--tests state-docs.section.test.ts`.

**Пробелы и сомнения:**
- В таблице страниц `index.md` у процесса в «Свойствах» стоит `stages: …`: `pages()` берёт скаляры и `owns` не смотрит. Бриф этого не требует — на решение.
- Ссылка на неопределённую операцию (цикл импортов) уронит `normalize` с `TypeError`, а не `GraphError`, — как у поставщика домена.

**Хвосты:** D-168 (Ф4) — `domainRoot`, `owns` у строки.
