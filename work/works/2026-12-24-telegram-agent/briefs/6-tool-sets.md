# Бриф Ф6. Наборы «Граф» и «Страницы состояния», свой набор

После [2б](./2b-operation-tools.md). Строки — на `c5d95f5`.

## Цель

Продукт подключает агенту граф и страницы состояния и называет, кому они открыты; большой ответ любого инструмента идёт частями; в примере — свой набор.

**Вне фазы:** MCP, модель, поиск в CLI, правка `OperationTools`.

## Что уже есть

- Порт — `src/agent/app/tool-set.ts`, образец — `operation-tools.ts`. Закрытый набор и броски держит `Toolbox` (`toolbox.ts:45-110`).
- `GraphApp` = `{ def, providers? }` (`src/graph/domain/graph-app.types.ts`) — то, что продукт отдаёт `docs gen`; в примере — `AgentExampleGraph`.
- `AppGraph`, `GraphIdResolver`, `GraphQuery`; тексты — `QueryText`.
- `new StateDocs(app, codePaths?).files()` (`state-docs.ts:45,54`) — страницы из памяти; без `codePaths` «Код:» нет.

**Замер** на графе школы (890 узлов с экранами), знаки:

| Ответ | p50 | p95 | наибольший | длиннее 8000 |
|---|---|---|---|---|
| страница | 1517 | 6530 | 44 288 | 13 из 331 |
| `show` | 708 | 2023 | 34 204 | 3 из 890 |
| `impact` | 925 | 2735 | 20 647 | 9 из 890 |

Первое построение: граф — 62 мс, страницы — 260 мс, раз за жизнь процесса; бот на это время замирает — принято.

## Контракты

### 1. Части ответа — `toolbox.ts`

Режет `Toolbox` — ответы всех наборов, и операций, и своих. `PART = 8000` знаков без пометки, константа.

- Граница — после последнего `\n` в последних 1000 знаках окна, иначе ровно 8000; суррогатную пару не рвать. Склейка частей равна ответу.
- Длинный ответ получает имя `r1`, `r2`… по порядку вызовов, после `Promise.all`; живёт до конца вопроса. Короткий не меняется. `refused` сохраняется.
- `read_more` есть, когда открыт хоть один набор с инструментами; в списке — после наборов, перед `offer_place`. Имя занято (`check-deps.ts:62`).
- Описание: `Дочитать длинный ответ инструмента. Имя ответа и число частей — в пометке под первой частью.` Вход: `{ result: string, part: integer }`, оба обязательны.

| Случай | Текст |
|---|---|
| первая часть | `<часть>\n\n[Часть 1 из 6 ответа r1. Дальше — read_more, part от 2 до 6. Пока не прочитано всё, не считай и не говори за весь ответ.]` |
| другая | `<часть>\n\n[Часть 2 из 6 ответа r1.]` |
| нет ответа, вход не по форме — отказ | `Такого ответа нет: вызови инструмент заново.` |
| нет части, не целое — отказ | `У ответа r1 частей: 6.` |
| за вопрос отдано 120 000 знаков (`TOTAL`), дальше любой вызов — отказ, не исполняется | `Больше данных на этот вопрос нет: ответь по тому, что есть, и скажи, чего не хватило.` |

### 2. `QueryText` — в граф

`src/cli/query-text.ts` и тест → `src/graph/query/`, без экспорта наружу: агент не тянет CLI. Добавить `constructor(boundary = QueryText.BOUNDARY)` — последняя строка ответа — и `search(result)` (§ 3). Вывод CLI — байт в байт прежний.

### 3. Поиск — `src/graph/query/graph-search.ts`

`GraphIdResolver` ищет только по `id`: «завершить поток» для него — негодный ввод (проба). `new GraphSearch(graph).find(words, limit = 20)` → `{ total, nodes: (QueryRef & { description })[] }`.

- Слова — `split(/[^\p{L}\p{N}_-]+/u)`, строчные, `ё` → `е`. У слова из кириллицы длиннее 5 букв отбросить 2 последние, из 4–5 — одну.
- Подходит узел, у которого каждое слово есть в строке «`id`, подпись, подпись вида, описание».
- Раньше — где больше слов попало в последний сегмент `id` или подпись; при равенстве — порядок `graph.nodes()`.

На школе «запись на поток» — `enrollStudent` первый из 87; 3 мс.

```
Найдено — 87, показано 20: добавь слово.
  example-agent/todo/listTasks — UC «Мои задачи» · Неархивные задачи…
```

До 20 — `Найдено — 3`. Описание — до 160 знаков, дальше `…`, перевод строки — пробел. Пусто — `Ничего не нашлось. Возьми другое слово.`

### 4. `GraphTools<U>` — `src/agent/app/graph-tools.ts`

`new GraphTools({ graph: GraphApp, open: (caller: Caller<U>) => boolean | Promise<boolean> })`, имя набора — `graph`. Поле — `graph`: `app` у `OperationTools` — это `AppDef`, без экранов и агента.

| Инструмент | Описание для модели | Вход |
|---|---|---|
| `graph_find` | `Найти операцию, экран, правило, событие или процесс приложения по словам из названия или описания. Возьми одно-три слова.` | `words` |
| `graph_show` | `Показать узел карты приложения: что это и с чем связан.` | `id` |
| `graph_who_calls` | `Кто обращается к узлу карты: операции, экраны, агент.` | `id` |
| `graph_impact` | `Что затронет изменение узла карты: кто от него зависит и что он запускает.` | `id` |

Описание поля `id`: `id узла из graph_find, целиком или последние части: todo/listTasks`; `words`: `Слова через пробел`.

`show` — без `limit`: иначе в тексте совет про флаг `--json`. Путей к коду нет. Граница (`map-boundary.ts`, общая с § 5): `Это карта: что есть и кто с кем связан. Порядка проверок, сроков, пределов и данных людей в ней нет.`

| Вход | Отказ, `refused: true` |
|---|---|
| не строка, пусто, длиннее 200 знаков | `graph_show: нужен id — строка до 200 знаков.` |
| `invalid` | `graph_show: <причина>. Найди id через graph_find.` |
| `unknown`, `ambiguous` | `QueryText.refusal('graph_show', …)` через `\n` |
| в `words` ни буквы, ни цифры | `graph_find: назови хотя бы одно слово.` |
| чужое имя | `Такого инструмента нет.` |

Предел обязателен: `resolve` на 20 000 знаков держит процесс 2 с, на 200 — 24 мс (проба).

### 5. `StateTools<U>` — `src/agent/app/state-tools.ts`

`new StateTools({ graph, open, codePaths?: CodePaths })`, имя набора — `state`.

- `state_index` — `Оглавление описания приложения: модули и процессы со ссылками на страницы.`, вход — пустой объект.
- `state_page` — `Страница описания приложения: назначение, связи, кому доступно, поля, отказы.`, вход `page` — `Путь из ссылки или полный id узла`.

Страница — текст `StateDocs.files()` с тремя правками:

- без строки `StateDocs.MARKER` и пустой за ней;
- без `codePaths` вместо `StateDocs.BOUNDARY` — граница § 4: прежняя отсылает к «Коду:»;
- ссылка `](../course/index.md#x)` — от корня: `](open-school/course/index.md#x)`. Регулярка `/\]\(((?:\.\.\/)*[^()\s#:]+\.md)(#[^()\s]*)?\)/g`: все 4580 ссылок школы ведут на страницу, других видов нет.

`page`: отбросить `#…`; есть такой путь — он; иначе новый `StateDocs.pathOf(id)` — `this.layout.homeOf(id)?.path` (`docs-layout.ts:136`): у события это `events.md`.

Отказы: не строка, пусто, длиннее 200 — `state_page: нужен page — строка до 200 знаков.`; страницы нет — `state_page: нет страницы «x». Похожие:` и до 10 путей, содержащих ввод без учёта регистра; похожих нет — `… Начни с state_index.`

### 6. Построение и объявление

Граф строит и запоминает первый `call`, не конструктор. Негодный — `Инструмент не ответил.`; раньше его ловит гейт продукта.

| Неверное объявление | Что будет |
|---|---|
| нет `open` | ошибка типов; мимо типов — набор закрыт |
| `graph` — `AppDef` или готовый `Graph` | ошибка типов |
| `GraphApp` без поставщиков | экранов и агента в ответах нет; описание поля — «тот же вход, что у `docs gen`» |

**Паспорт без набора** (ревью 4б): в `AgentManifest.operations` есть операции, а в `sets` нет набора с именем `operations` — отказ сборки в `check-deps.ts`: `в паспорте есть операции, а набора operations нет: добавь new OperationTools(…) или убери операции`. Иначе всё собирается, а агент отвечает без данных. Свой набор вместо готового называется `operations` же.

### 7. Пример и поставка

- `src/testing/example/agent/agent-example.help-tools.ts` — `AgentExampleHelpTools implements ToolSet<AppUser>`: набор `help`, инструмент `help_topic`, вход `topic` — `enum` двух тем, тексты константой; неверная — `Такой темы нет. Есть: …`, `refused`. Подключается через `ports.sets`.
- `dmg-core/agent/app` отдаёт оба набора и типы их `Deps`; `example-agent` — `AgentExampleHelpTools` (список — `agent-example.test.ts:51`). `smoke.ts` в `consumer-e2e.sh` — `typeof` обоих.

## Доступ

- **Кому `open` ответил `true`** — видит устройство всего приложения, и закрытого ему: операции, права, экраны, поля, тексты отказов. Данных людей, настроек, путей к коду нет. Остальные не видят и имён инструментов.
- Секрет из описания Def уйдёт и сюда — скажи в описании `open`.
- В лог операций эти чтения не пишутся.

## Случаи

Ритм — по одному; 1–5 — юнит, 6 — сборка и пример.

1. `QueryText`: прежние тесты зелёные; своя граница.
2. `GraphSearch`: слово из подписи, описания, `id`; другая форма; `ё`; одно из двух не нашлось; порядок; 20 и 21 узел; длинное описание; пусто.
3. Части: 8000 и 8001 знак; граница по строке и без, на эмодзи; склейка; два длинных ответа, второй готов раньше — `r1`, `r2` по порядку вызовов; части 0, 1.5, 7 из 6, `"2"`; `r1` на следующем вопросе — отказ; `TOTAL` исчерпан — вызов не исполнен, новый вопрос — с нуля; длинный отказ остаётся `refused`; `read_more` у набора — отказ сборки; все наборы закрыты — `read_more` нет.
4. `GraphTools`: каждый инструмент на `listTasks` — текст целиком, `who_calls` называет `agent/ask`; каждый отказ; граф строится раз на два вызова и не в конструкторе (поставщик со счётчиком).
5. `StateTools`: оглавление; страница по пути, ссылке с `#`, `id` операции, события, корня; каждая ссылка примера открывается; «Код:» нет, с `codePaths` — есть, граница прежняя; отказы; строится раз.
6. Сборка: паспорт с операциями без набора `operations` — отказ; без операций — собирается. Пример: `open` пускает Марину, не Олега — у него инструментов нет, вызов — `Такого инструмента нет.`; длинный ответ операции дочитан; `help_topic`.

Добавить `read_more` в списки: `tools.test.ts:39`, `tool-sets.test.ts:75`, `agent-example.assembly.test.ts:158`.

**Мутации — да** (доступ и деньги): `toolbox.ts`, `graph-search.ts`, `graph-tools.ts`, `state-tools.ts`; с `--tests`.

## Приёмка

- `bun run check`; после коммита `bun run e2e`.
- `bun build src/agent/app/index.ts --target=bun --outdir=<tmp> --metafile=<tmp>/m.json` — в `inputs` нет `src/cli`.
- Вывод `show`, `who-calls`, `impact` на `example.graph.ts` до и после — `cmp`.

## Документы

`README.md` («Подпути»), `CHANGELOG.md`, `docs/reference/`: `example.md`, `graph-query.md`, `state.md`. Поиск: `git grep -nE "query-text|QueryText|OperationTools" -- src docs README.md scripts`; решения — Ф8. `docs:impact` назовёт ещё пять листов.

## Решено в брифе

Один `read_more`, а не параметр у набора: иначе операции и свои наборы не дочитать. 8000 знаков: целиком входят 96 % страниц.

`TOTAL` — решение координатора: иначе 448 000 знаков на вопрос; счёт — до обращения, `offer_place` вне его.

**Риск:** пауза на сервере не замерена.

**Комната** — одна, Sonnet medium; после Ф5а.

## Сдача

**Статус: готово.** Ответ инструмента частями и `read_more` (`toolbox.ts`); `QueryText` переехал в `src/graph/query/`, получил свою границу и `search`; `GraphSearch`; наборы `GraphTools` и `StateTools` (`StateDocs.pathOf`); отказ сборки «операции без набора `operations`»; `AgentExampleHelpTools`; `smoke.ts` проверяет оба набора. Случаи 1–6: `src/graph/query/{query-text,graph-search}.test.ts`, `src/agent/app/{parts,graph-tools,state-tools,check-deps}.test.ts`, `src/testing/example/agent/agent-example{,.assembly}.test.ts`.

**Отступления:**
- ритм: по случаям, а не по одному `it`; тесты каждого случая видел красными до кода. Проверки наборов на собранном примере (случай 6) написаны после самих наборов и зелёные сразу;
- ответ `search` с находками кончается границей, как остальные ответы `QueryText`; пустой — одной строкой, без неё;
- `graph_find` с `words` длиннее 200 знаков — свой отказ `graph_find: нужны words — строка до 200 знаков.`: в брифе предел назван только у `id` и `page`, а поиск по длинному вводу тоже держал бы процесс;
- `read_more`: ответа нет, `result` не строка или вход не объект — `Такого ответа нет…`; у известного ответа любой негодный `part` (и строка `"2"`, и отсутствие) — `У ответа r1 частей: N.`;
- `TOTAL` считает отданные тексты вместе с пометками и дочитанными частями; сверяется раз на обращение модели, до всех его вызовов, поэтому одно обращение может выйти за предел (до восьми частей); `offer_place` не считается и работает дальше;
- все части длинного отказа идут с `refused`;
- части держит `LongResults` в `toolbox.ts`; `exchange.ts` не тронут;
- тип ответа поиска — `SearchResult` в `graph-query.types.ts`, из `dmg-core/graph` не отдаётся;
- тексты и темы учебной справки (`tasks`, `assignees`) и описание `help_topic` выбраны здесь.

**Проверки** (поверх `08d45b6`; изменения не закоммичены):
- `bun run check` — код 0: 5772 теста, 0 упавших (lint, tslint, docs:check, docs:covers);
- `bun run e2e` — не запущено: прогоняет координатор после коммита;
- `bun run docs:covers --strict` — не запущено: гейт выпуска;
- `bun build src/agent/app/index.ts --target=bun --metafile` — в `inputs` 117 файлов, `src/cli` нет;
- `show`, `who-calls`, `impact` на `example.graph.ts` и `agent-example.graph.ts` до и после переноса — 54 вывода с кодом выхода, `cmp` равны.

**Места:** `git grep --untracked -nE "query-text|QueryText|OperationTools" -- src docs README.md scripts`. Правлены `README.md`, `docs/reference/graph-query.md`, импорты и тесты `QueryText`, код фазы; `docs/decisions.md` не правим (решение пишет Ф8), `OperationTools` и его тесты не менялись. Все найденное: `README.md:111`, `docs/decisions.md:176`, `docs/guides/agent.md:72`, `docs/guides/agent.md:87`, `docs/reference/graph-query.md:64`, `docs/reference/graph-query.md:65`, `src/agent/app/check-deps.test.ts:99`, `src/agent/app/check-deps.ts:42`, `src/agent/app/graph-tools.ts:7`, `src/agent/app/graph-tools.ts:71`, `src/agent/app/graph-tools.ts:90`, `src/agent/app/index.ts:26`, `src/agent/app/operation-tools.test.ts:25`, `src/agent/app/operation-tools.test.ts:62`, `src/agent/app/operation-tools.test.ts:69`, `src/agent/app/operation-tools.test.ts:97`, `src/agent/app/operation-tools.test.ts:164`, `src/agent/app/operation-tools.test.ts:170`, `src/agent/app/operation-tools.test.ts:177`, `src/agent/app/operation-tools.test.ts:206`, `src/agent/app/operation-tools.test.ts:223`, `src/agent/app/operation-tools.test.ts:249`, `src/agent/app/operation-tools.test.ts:257`, `src/agent/app/operation-tools.test.ts:281`, `src/agent/app/operation-tools.test.ts:289`, `src/agent/app/operation-tools.test.ts:425`, `src/agent/app/operation-tools.test.ts:433`, `src/agent/app/operation-tools.ts:16`, `src/agent/app/operation-tools.ts:51`, `src/agent/app/operation-tools.ts:56`, `src/agent/app/operation-tools.ts:58`, `src/agent/app/operation-tools.ts:174`, `src/cli/main-query.test.ts:4`, `src/cli/main-query.test.ts:29`, `src/cli/query-command.test.ts:11`, `src/cli/query-command.test.ts:98`, `src/cli/query-command.ts:10`, `src/cli/query-command.ts:71`, `src/cli/query-command.ts:93`, `src/graph/docs/state-docs.external.test.ts:7`, `src/graph/docs/state-docs.external.test.ts:107`, `src/graph/query/graph-query.external.test.ts:9`, `src/graph/query/graph-query.external.test.ts:108`, `src/graph/query/graph-query.external.test.ts:122`, `src/graph/query/graph-search.test.ts:6`, `src/graph/query/graph-search.test.ts:150`, `src/graph/query/graph-search.test.ts:151`, `src/graph/query/query-text.test.ts:20`, `src/graph/query/query-text.test.ts:22`, `src/graph/query/query-text.test.ts:71`, `src/graph/query/query-text.test.ts:98`, `src/graph/query/query-text.test.ts:117`, `src/graph/query/query-text.test.ts:150`, `src/graph/query/query-text.test.ts:156`, `src/graph/query/query-text.test.ts:208`, `src/graph/query/query-text.test.ts:248`, `src/graph/query/query-text.test.ts:290`, `src/graph/query/query-text.test.ts:338`, `src/graph/query/query-text.test.ts:339`, `src/graph/query/query-text.test.ts:353`, `src/graph/query/query-text.ts:25`, `src/graph/query/query-text.ts:27`, `src/graph/query/query-text.ts:35`, `src/graph/query/query-text.ts:136`, `src/graph/query/query-text.ts:137`, `src/testing/example/agent/agent-example.assembly.ts:6`, `src/testing/example/agent/agent-example.assembly.ts:65`.

**Документы** (`docs:impact`):
- `docs/reference/example.md` — обновлён;
- `docs/reference/graph-query.md` — обновлён (§ 6 «Запросы агента», `QueryText`);
- `docs/reference/state.md` — обновлён («Из памяти»);
- `docs/concepts/manifests.md` — не затронут, потому что Def, их схемы и метки не менялись;
- `docs/guides/layer-code.md` — не затронут, потому что учебные `todo`, `users` и виды `gen` не менялись;
- `docs/guides/layer-review.md` — не затронут, по той же причине;
- `docs/reference/graph.md` — не затронут, потому что формат графа, виды и `id` прежние;
- `docs/reference/testing.md` — не затронут, потому что подделки и уровни проверки не менялись;
- `README.md`, `CHANGELOG.md` — обновлены.

**Мутации:** [mutations-phase-6.md](../mutations-phase-6.md): по четырём файлам брифа — 165, убито 162, выжило 0, отсеяно типами 3; по остальным изменённым — 134, убито 119, выжило 7 (все в перенесённом без изменения коде `query-text.ts`), отсеяно типами 6, не разобрано 2. Руками мутанты не снимал.

**Крайние случаи и лишние тесты:** сверх брифа — 16 000 знаков ровно двумя частями, сколько букв отбрасывает поиск на 3–6, пара на границе описания, `words` длиннее 200, `open` мимо типов, имя из прототипа в `read_more` и `help_topic`. Дублей не нашёл.

**Пробелы:** по коду фазы выживших по делу нет (два найденных первым прогоном закрыты тестами). У перенесённого `query-text.ts` есть пробелы прежних тестов (`show` со связями в одну сторону, `impact` без итогов, группа `show` без «ещё», внешняя ссылка из части) — не закрывал, это долг тестов.

**Сомнения для ревью:**
- негодный граф не запоминается: каждый вызов строит заново и отвечает `Инструмент не ответил.`;
- `StateTools` переписывает на «от корня» любую ссылку на `.md` в тексте страницы, в том числе из описания Def;
- пауза первого построения на сервере не замерена.

### После ревью

Правки поверх `b9c5b44`, каждая — тестом, красным до кода (кроме 8 и 9: текст).

1. Ответ набора без строкового `text` — «Инструмент не ответил.» и строка в лог с именем набора, а не бросок всего `ask`.
2. Набор открывает только `=== true`.
3. За `TOTAL` исполненное не раздаётся: вместо ответа и дочитанной части — тот же отказ; потолок ≈ 128 000.
4. `GraphTools` и `StateTools` строят раз и при негодном графе: отказ запоминается (`app/once.ts`).
5. Ссылка `.md` переписывается, только если страница есть, иначе остаётся подпись; `https://` не тронуты.
6. Граница карты: «сроки и пределы — только те, что названы в описаниях».
7. `GraphIdResolver` не считает расстояние, когда разница длин больше предела (у подстроки оно равно разнице). Старый и новый ответы на 3207 вводах по графам примеров агента и экранов — равны.
8. `example.md` — запятая; 9. `ToolSet` — про части и `refused`.

**Проверки:** тесты `src/agent`, `src/graph`, `src/testing/example/agent`, `query-command.test.ts` — 1453, 0 упавших; `tsc --noEmit` — код 0 (на дереве с незакоммиченной фазой 7); `biome check --write` — по своим файлам; мутации против `b9c5b44` — 22: убито 20, выжил 1 (шум), отсеяно типами 1; `bun run check` — не запущено: прогоняет координатор; `e2e` на `b9c5b44` — код 0 (координатор, чистый клон).

**Документы:** `CHANGELOG.md` (потолок), `docs/reference/state.md` (ссылки без страницы), `docs/reference/example.md` — обновлены.

Сомнения «негодный граф строится заново» и «переписывает любую ссылку» из сдачи выше сняты пунктами 4 и 5.

