# Бриф Ф1. Модуль в пакете

Заказ фазы 1 [плана](../plan.md#4-фазы). Ядро, новое поведение. Строки — на `af1c81d`; «прототип» — копия репо, где это проверено.

## Цель

Продукт берёт из `dmg-core/agent` готовый модуль, описывает, что открыто агенту, и видит это в графе.

**Вне фазы:** `dmg-core/agent/app`, порты, репозитории, классы Ar, сборка `App` с агентом, `dmg-ui`, гайд (Ф8).

**Было → станет:** модуль без файлов в проекте — `ARC-06`, `MAN-10` → с `suppliedBy` чисто; `who-calls` операции называет `agent/ask`.

## Что уже есть

- Образец отметки — `external`: `module-def.ts:21,30,57`, `module-def.types.ts:15,32`.
- Поставщик, правило, виды — `src/testing/example/screen/screen-{provider,rule,kinds}.ts`; версия из `package.json` — `domain-provider.ts`.
- Def — `src/testing/example/platform/domain/todo/task/**`; вариант учебного приложения — `example/screen.arch.ts`.
- Обход меток — `SchemaMark`, `schema-nodes.ts`.
- Def без реализации проходит `AppDef`, граф и `arch:check` (прототип): заглушки не нужны.

## Контракты

### 1. Паспорт

`ModuleSpec.suppliedBy?: string` — имя пакета; `ModuleDef.suppliedBy: string | undefined`; в `normalize()` **ключа нет, если не задано**.

| Объявление | Отказ |
|---|---|
| в домене или реализации проекта есть `<m>.module.ts` или файл операции | на файл: `ARC-06: модуль agent: поставляет пакет dmg-core, а в проекте есть <полный путь>` |
| вместе с `external: true` | `MAN-06: модуль agent: suppliedBy вместе с external — модуль либо поставляет пакет, либо реализован вне приложения` |
| пусто или пробелы | `MAN-01: модуль agent: пустой suppliedBy` |

Без отметки — как сейчас. Прочие файлы (`contract.ts`, `infra/` со своим репозиторием продукта) допустимы.

- `file-checker.ts:74` — ветка первой в цикле, при `suppliedBy !== undefined && !external`. Метод `suppliedByPackage` (`:130`) — о внешнем модуле: переименуй в `externalFromPackage`.
- `def-checker.ts:85` (`checkTexts`), `:156` (`checkLinks`).

### 2. Граф и страница

- `domain-kinds.ts:29` — `suppliedBy: v.optional(v.string())`. **`description` вида не менять**: оно в шапке документа графа.
- `domain-provider.ts:104` — ключ в `pick`; `:53` — пути к коду не ищутся, как у внешнего.
- `node-text.ts:50` (`meta`) — у модуля после `id`: `` поставляет пакет `dmg-core` ``; у потомков нет. Знание — в `src/graph/supplied-module.ts`, как `external-module.ts`.
- `docs-layout.ts:82` (`owned`) — «Свойства» страницы ключ не повторяют; в таблице `index.md` остаётся.

### 3. `SchemaMark.reshaped(schema): boolean`

Преобразование меняет форму помеченного, и маска его не найдёт. Помечен сам узел или метки в поддереве нет — `false`. `true`: в `pipe` после схемы с меткой стоит преобразование или схема, в поддереве которой есть преобразование (неразбираемый вид — тоже); у `variant` преобразован ключ (свой или вложенного) любой ветки. `brand`, `flavor`, `readonly` — не преобразование. Иначе — то же по `childSchemas`; `undefined` — `false`: неразбираемое маска скрывает целиком.

Маска (`SensitiveMask`): значение подходит нескольким веткам `variant` — применяется маска каждой (`SchemaMark.options`); ветка отвечает ключам всех `variant` по пути.

### 4. `src/agent/` — вход `dmg-core/agent`

`agent.module.ts`, `agent-manifest.ts`, `talk/` и `question/` — как агрегаты `todo` (`uc/`, `job/`), `graph/agent-{provider,rule,kinds}.ts`, `index.ts`.

`AgentModuleDef`: `agent`, «Агент», `suppliedBy: 'dmg-core'`, зависимостей и реакций нет.

| Def | Форма |
|---|---|
| `talk` «Разговор» | `ownerId: F.uuid`, `turns` — список `{ question, answer, place?, at }` |
| `question` «Вопрос» | `askedBy: F.uuid`, `outcome: answered \| failed`, `cost?` — число ≥ 0, нет — неизвестна; текста нет |
| `ask` «Спросить агента», command | вход `{ text, fresh: F.boolean }`; выход `v.variant('outcome')`: `answered`, `dayLimit`, `failed`; `monthLimit`, `paused` — с `until: F.timestamp` |
| `getAnswer` «Ответ агента», query | `{}` → `{ answer?: { text, place? } }` |
| `endTalk` «Закончить разговор», command | `{}` → `{}` |
| `forgetTalks` «Забыть старые разговоры» | `interval`, 3 600 000 мс, `scans: [TalkArDef]` |

У агрегатов событий, ошибок, статусов нет. У UC: `aggregate: TalkArDef`, `callers: ['user']`, `personal`, `visible`, `allowAll`, `errors: []`. Вопрос — `F.sensitive(v.pipe(F.string(…), v.maxLength(2000)))`, ответ — `F.sensitive(F.string(…))`, одна схема в state и UC; без `v.trim()`. Описание — у каждого поля, и у литералов `outcome` (MAN-02).

```ts
type AgentOperation = AnyUseCaseDef & { readonly type: 'query' };
type AgentManifestSpec = {
  readonly operations: readonly AgentOperation[];
  readonly places?: Readonly<Record<string, string>>; // ключ → слова для модели
};
class AgentManifest<const S extends AgentManifestSpec> {
  static define<const S extends AgentManifestSpec>(spec: S): AgentManifest<S>;
  readonly operations: S['operations'];
  readonly places; // тип хранит ключи S; не заданы — {} без ключей
}
type AnyAgentManifest; // структурный: operations, places
```

Конструктор закрыт; отказ — `Error` `AGT-01: операция <имя> — <причина>`, первая по порядку:

| Операция | Причина |
|---|---|
| из `AgentModuleDef.useCases` | `своя операция агента` |
| команда (и ошибка типов) | `команда, а агент только читает` |
| `personal` | `только лично (personal), агенту её не открыть` |
| нет `user` в `callers` | `закрыта человеку: нет user в callers` |
| `reshaped(output)` | `в ответе метка sensitive или secret под преобразованием, скрыть нечем: пометь преобразованное целиком или убери преобразование` |
| повтор | `названа дважды` |

Ключ места не `/^[a-z][a-zA-Z0-9]*$/` — `AgentManifest: ключ места «<ключ>» — латиница и цифры, первая буква строчная`; пустые слова — `AgentManifest: место <ключ> без слов для модели`. Пустой `operations` допустим.

`AgentProvider(app, manifest)`: имя `dmg-core-agent`, узлов нет, ребро `agentReads` «Читает для агента», `impact: 'calls'`, от `AskUcDef` к операциям через `DomainIds`. Модуля `agent` в приложении нет — рёбер нет: иначе сборка графа падает. Правило `AGT-02`, без `debt`:

- нет модуля — только эта строка: `модуля agent нет в приложении <app>: добавь AgentModuleDef в modules`;
- `операция <имя> открыта агенту, но её нет в приложении <app>: добавь её модуль в modules или убери из описания`.

`index.ts`: паспорт, Def UC и задания, `AgentManifest` с типами, `AgentProvider`. ArDef и state — нет (D-45).

### 5. Пример

`src/testing/example/agent/`: `agent-example.{app,manifest,graph,arch}.ts`, `index.ts`. Приложение `example-agent`: `todo`, `users`, `AgentModuleDef`, `processes` учебного (без них MAN-17); открыты `listTasks`, `listAssignedTasks`, `getUser`; место `tasks`. Arch — `{ ...ExampleArch, ...граф, graphEntry }`.

### 6. Поставка и линтер

- `package.json`: `exports` — `./agent`, `./testing/example-agent` → `./src/testing/example/agent/index.ts`; `files` — `agent` в обе маски `!src/{app,…}`.
- `biome.json`: ARC-11 (`:116`), DOM-14 (`:255`) — `src/agent/**`, `!src/agent/graph/**`, `!src/agent/app/**`; DOM-11 (`:298`), DOM-19 (`:302`) — `src/agent/**` тех же суффиксов. Фикстура `lint-fixtures/src/agent/arc-11.ts.txt` — по `src/domain/x/`.
- `scripts/consumer-e2e.sh`, `smoke.ts`: `dmg-core/agent` и arch примера.

## Места — признаком

`git grep -nE "external|suppliedByPackage|из пакета" -- src docs README.md`: верно ли место для модуля из пакета. Остаются: MAN-15 (обязан быть в составе), MAN-17 (операции на этапе можно), `LayerMap`, `ExternalModule`, `remote/`.

## Случаи

Юнит, ритм — по одному.

1. `module-def`: отметка в Def и `normalize()`; без неё ключа нет.
2. `file-checker`: без файлов — чисто; паспорт в домене; операция только в реализации; `contract.ts` и `infra/` — чисто.
3. `def-checker`: с `external`; пусто; пробелы.
4. `domain-provider`: свойство у узла; у прочих `props` — ровно `{ external }`.
5. `state-docs`: шапка модуля, у потомка слов нет; «Свойства» и `index.md`; `codeCoverage()` не считает (`state-docs.code.test.ts:127`).
6. `schema-mark`, `reshaped`. Да: `transform` после объекта с меткой — в корне, поле, списке, ветке `variant`; `lazy` под `transform`. Нет: без преобразования; `transform` соседнего поля; помечено целиком снаружи; `brand`; просто `lazy`.
7. `agent-manifest`: принятое; отказ на строку таблицы, текст целиком; `getAnswer` — «своя», не «personal»; команда и чужой ключ места — `@ts-expect-error`; ключ и слова места; без `places`.
8. `agent-provider`: рёбра; нет модуля; нет операции; оба — одна строка.
9. `agent.module`: `ArchChecker.defsOf([AgentModuleDef])` чист; `ask` берёт 2000 знаков, не 2001; маска скрывает `text` в `ask` и `getAnswer`.
10. `agent-example`: `arch:check` пуст; без отметки — `ARC-06`; `whoCalls(listTasks)` — `agent/ask` видом `agentReads`; вход импортируется.
11. Продукт `monorepo` (`Monorepo`, раскладка — `unit-checker.test.ts`): `users` файлами и `AgentModuleDef` — чисто; файл в `backend/agent/src/talk/uc/` — `ARC-06`.

**Мутации — да**, точечно: `schema-mark.ts` и `agent-manifest.ts` — замок личных данных, `file-checker.ts` — гейт продуктов. `bun src/cli/main.ts mutate --base <до фазы> <файлы>`.

## Приёмка

- `bun run check`; после коммита `bun run e2e` — меняется поставка.
- `bun src/cli/main.ts who-calls listTasks src/testing/example/agent/agent-example.graph.ts` — `example-agent/agent/ask`.
- `bun src/cli/main.ts graph src/testing/example/example.graph.ts --out <файл>` до и после — `cmp` равны.

## Документы

- `docs/reference/`: `rules.md` («Серия» `AGT-<n>`, раздел AGT, ARC-06, ARC-11, MAN-01, MAN-06, MAN-10), `manifests.md`, `graph.md`, `state.md`, `example.md`; `docs/guides/module.md`; `README.md` («Подпути»); `CHANGELOG.md`.
- Остальные назовёт `docs:impact`: в сдаче «обновлён» или «не затронут».

**Риск:** `AgentModuleDef` в составе без `AgentProvider` — граф молча без рёбер, проверки нет. В гайд Ф8; он же даст `covers:` на `src/agent/**`.

## Решено в брифе

1. `AGT-01` — отказ конструктора, не правило графа: описания с нарушением не бывает, правило не сработало бы.
2. Пример — в `testing/example/agent/`: `graphEntry` вне `project` — исключение, а `project: src/testing` краснеет на тестах (прототип).
3. Метка и преобразование в разных полях — не отказ: маска справляется.

**Комната** — одна, Sonnet medium; поставка и документы — последними.

## Сдача

**Статус:** готово; не закоммичено, `bun run e2e` — за координатором. Линтер каркаса открыт для `dmg-core/agent` по решению координатора.

**Сделано:** случаи 1–11 закреплены тестами, код по «Контрактам» 1–6, документы.

**Отступления:**

- ритм: случаи 1–3 и 6 — тест, красный, код; 4 и 5 — тесты вместе, затем код; 7–9 — тесты пачкой, затем `src/agent`; тест случая 11 написан после кода и зелёный сразу;
- `AgentProvider`: к операции вне приложения ребра нет (бриф молчит), о ней говорит `AGT-02`;
- случай 8 проверяет правило через `ProviderRuleChecker`, не `ArchChecker`;
- `src/agent` вне `graph/` импортирует ядро через `#core/…` — иначе запрет `ARC-11` (по `#core/app/**`) не видит импорта;
- вход `testing/example-agent` отдаёт `AgentExampleAppDef`, `AgentExampleManifest`, `AgentExampleGraph`; arch — глубоким путём;
- `shopWithStock` (`external.test-kit.ts`) получил параметр `suppliedBy`;
- сверх брифа (решение координатора): `lint-map.ts` пускает в домен вход `dmg-core/agent` (не глубже); тесты — `lint-map.test.ts`, `project-scaffold.e2e.test.ts`; `rules.md`, `layers.md`, `CHANGELOG.md`; корень `dmg-core` не менялся;
- абзац о поставщике агента в `graph.md` дописан в строку поставщика процессов: бюджет листа 150 строк.

**Проверки:**

- `bun run check` — код 0: 5077 тестов, 0 падений (базовая линия 5003); линтер, типы, `docs:check`, `docs:covers` зелёные;
- `bun run e2e` — не запущено: ставит закоммиченный `HEAD`; `smoke.ts` из скрипта прогнан в рабочей копии — код 0;
- `who-calls listTasks …/agent-example.graph.ts` — `example-agent/agent/ask`, `agentReads`, вызывающих 1;
- `graph example.graph.ts` на `38e1d4b` и на рабочей копии — `cmp` равны (43 узла, 56 рёбер);
- мутации: `bun src/cli/main.ts mutate --base 38e1d4b src/kernel/schema/schema-mark.ts src/agent/agent-manifest.ts src/arch/file-checker.ts` — 61 мутант: убито 56, выжил 1, отсеяно типами 3, не разобрано 1. Выживший `schema-mark.ts:51` (снят `!this.contains(node)`) — шум: эквивалентен, без метки ниже всё равно `false`. Ложных — 1.

**Пробелы:** первый прогон мутаций — три по делу, закрыты тестами: проверка и описание после помеченного (`schema-mark.ts`), цифра 9 в ключе места (`agent-manifest.ts`), `external` вместе с `suppliedBy` в `file-checker.ts`.

**Крайние случаи / лишние тесты:** случаи брифа закрыты; сверх него — `transform` строкового поля и до помеченной схемы, общий каталог домена и реализации, `flavor`/`readonly`. Лишних не нашёл: каждый держит свою ветку или строку таблицы.

**Места — признаком** (`git grep -nE "external|suppliedByPackage|из пакета" -- src docs README.md`): правлены `file-checker.ts`, `def-checker.ts`, `domain-provider.ts`, `domain-code.ts`, `domain-kinds.ts`, `docs-layout.ts`, `node-text.ts`. Оставлены: `remote/`, `app-def-checker.ts` (MAN-15), `process-checker.ts` (MAN-17), `layer-checker.ts`, `layer-map*`, `external-module.ts`, `graph/query/*`, `query-text.ts`, `web/*` — о внешнем модуле, модуль из пакета там обычный.

Все совпадения поиска (сверка `docs:impact --check`); кроме названных правленых — оставлены: о внешнем модуле, внешней ссылке или словах «из пакета» в другом смысле, `docs/decisions.md` и `docs/roadmap/` — история и очереди:

- `README.md:29`
- `docs/concepts/layers.md:101`
- `docs/decisions.md:48,63,111,180,397,423,485,721,835,838,854,881,884,1213,1222,1225`
- `docs/guides/call.md:52`
- `docs/guides/external-service.md:36`
- `docs/guides/extract-module.md:47-49,58-59`
- `docs/guides/facade.md:25`
- `docs/guides/index.md:32`
- `docs/guides/module.md:20,54`
- `docs/guides/project.md:37`
- `docs/product/extending.md:18`
- `docs/product/processes/launch.md:45`
- `docs/reference/example.md:48`
- `docs/reference/graph-query.md:43,60,85`
- `docs/reference/graph.md:22-23,40,49,82,107`
- `docs/reference/manifests.md:19`
- `docs/reference/rules.md:83,85,131,135,140,142`
- `docs/reference/state.md:36,59-60`
- `docs/reference/transport.md:74,118`
- `docs/roadmap/discussion.md:253,340,405`
- `src/agent/agent-monorepo.test.ts:10,61`
- `src/agent/agent.module.test.ts:18`
- `src/app/remote/command-endpoint.test.ts:276`
- `src/app/remote/command-endpoint.ts:51,54`
- `src/app/remote/notebook.test-kit.ts:91`
- `src/app/remote/remote-module.test.ts:63,65-66,68,78,177`
- `src/app/remote/remote-module.ts:27,38,40`
- `src/arch/app-def-checker.test.ts:95,129,134`
- `src/arch/app-def-checker.ts:74,80`
- `src/arch/def-checker.test.ts:123-125,131,133,800`
- `src/arch/def-checker.ts:173,175,181`
- `src/arch/file-checker.test.ts:135,145-147,162,168,171,184,187,197,203,270,275`
- `src/arch/file-checker.ts:76-78,87,90,97,151,153`
- `src/arch/layer-checker.test.ts:157-158,160,582,584,587,589,592,594,600,613,619,625,633,644,1274`
- `src/arch/layer-checker.ts:183`
- `src/arch/layer-map.ts:388,431`
- `src/arch/layer-map.types.ts:5,9`
- `src/arch/process-checker.test.ts:76,81,338`
- `src/arch/process-checker.ts:219`
- `src/arch/unit-checker.test.ts:243`
- `src/cli/graph-command.ts:47-48`
- `src/cli/main-graph.test.ts:83`
- `src/cli/query-text.test.ts:7`
- `src/cli/query-text.ts:2,116-117`
- `src/cli/scaffold/project-scaffold.types.ts:44`
- `src/domain/contracts/contracts.test.ts:199-200`
- `src/domain/contracts/module-def.test.ts:18,50-52,82`
- `src/domain/contracts/module-def.ts:21,32,60`
- `src/domain/contracts/module-def.types.ts:15,37`
- `src/gen/kinds/app-wiring.test.ts:78`
- `src/gen/kinds/module-package.test.ts:13`
- `src/graph/docs/docs-layout.ts:2`
- `src/graph/docs/docs-links.ts:1`
- `src/graph/docs/node-text.ts:1`
- `src/graph/docs/state-docs.code.test.ts:3,128,136`
- `src/graph/docs/state-docs.external.test.ts:4,46,48`
- `src/graph/docs/state-docs.supplied.test.ts:2,8`
- `src/graph/domain/domain-code.ts:31-32,36`
- `src/graph/domain/domain-kinds.ts:28,30`
- `src/graph/domain/domain-provider.externals.test.ts:19,36,64`
- `src/graph/domain/domain-provider.fixture.ts:486`
- `src/graph/domain/domain-provider.test.ts:4,150,155,157,161,164,167,169,217`
- `src/graph/domain/domain-provider.ts:53,107`
- `src/graph/external-module.test.ts:4-5,11-12,30,39,49,61,83,87`
- `src/graph/external-module.ts:5,7-8,35,38,40`
- `src/graph/external.test-kit.ts:81,84,87,143,147`
- `src/graph/graph-document.test.ts:21,26,34`
- `src/graph/graph-document.ts:70`
- `src/graph/graph-document.types.ts:12`
- `src/graph/graph.mount.test.ts:40,45,84,87,137,144`
- `src/graph/graph.test.ts:275,285,288-289,292,297`
- `src/graph/graph.ts:33,42,45,293-294`
- `src/graph/normalize.test.ts:59`
- `src/graph/query/graph-query.external.test.ts:5,11,13,27,46,57`
- `src/graph/query/graph-query.show.test.ts:3,197,205,211,232,237-238`
- `src/graph/query/graph-query.ts:2`
- `src/graph/query/graph-query.types.ts:12`
- `src/graph/query/impact-walk.ts:1`
- `src/graph/query/query-kinds.ts:1,59`
- `src/graph/supplied-module.ts:4`
- `src/testing/example/screen.test.ts:140`
- `src/web/graph/graph.test.ts:224`
- `src/web/graph/neighbours.ts:24`
- `src/web/graph/web-graph.types.ts:57`
- `src/web/lenses/modules-lens.ts:67`

**Документы** (`bun run docs:impact`; искал ещё `external`, `suppliedBy`, `SchemaMark`, `ARC-06`, `ARC-11`, «подпут», `dmg-core/testing`):

- `docs/guides/module.md` — обновлён
- `docs/reference/example.md` — обновлён
- `docs/reference/graph.md` — обновлён
- `docs/reference/state.md` — обновлён
- `docs/concepts/domain.md` — не затронут, потому что состав паспорта модуля не перечисляет
- `docs/concepts/layers.md` — не затронут, потому что слои приложения не менялись
- `docs/concepts/manifests.md` — не затронут, потому что поля `ModuleDef` не перечисляет
- `docs/guides/layer-code.md` — не затронут, потому что правила для кода слоя прежние
- `docs/guides/layer-review.md` — не затронут, потому что порядок ревью прежний
- `docs/guides/project.md` — не затронут, потому что карту линтера не пересказывает, а ссылается на `rules.md`
- `docs/guides/state.md` — не затронут, потому что работа агрегата со state прежняя
- `docs/reference/naming.md` — не затронут, потому что имена и раскладка прежние
- `docs/reference/oplog.md` — не затронут, потому что маска лога не менялась; `reshaped` описан в `AGT-01`
- `docs/reference/testing.md` — не затронут, потому что способы тестировать прежние

Кроме них обновлены `rules.md`, `manifests.md`, `README.md`, `CHANGELOG.md`. Незатронутым из `covers:` после коммита может понадобиться `verified:` для `docs:covers --strict`.

**Сомнения для ревью:**

1. Вопрос о линтере продукта (`ARC-02` каркаса не пускал `dmg-core/agent` в домен) снят решением координатора: вариант A.
2. `AgentModuleDef` без `AgentProvider` — граф без рёбер и без предупреждения («Риск» брифа).
3. `reshaped` и маска не видят подмены значения не преобразованием: свой `~run` (как у `F.uuid`, в `F.*` форму не меняет) и `v.fallback`/умолчание функцией, которые переносят помеченное в открытое поле, — код продукта, схемой это не узнать.

**Хвосты:** бриф перечислил поставку, но не линтер продукта; `graph.md` у потолка бюджета.

### После ревью

Ревью `aa6d43e` — принять после правок; правки не закоммичены.

1. Преобразование внутри хвостовой схемы `pipe` — `reshaped` даёт `true`; хвост только с проверкой или `brand` — `false`.
2. Преобразованный ключ `variant`, в том числе вложенного, — `true`; `union` маска скрывает целиком (строка таблицы).
3. `AGT-02`: имя `agent` занято своим модулем — отдельный текст.
4. `AgentManifest` копирует `operations` и `places`.
5. `cost` — только конечное. **Отступление:** не `v.finite()`, а `v.check(Number.isFinite)`: `finite` не переводится в JSON Schema (MAN-03).

**Найдено сверх ревью** — дыры самой маски, они же в логе операций: значение подходит нескольким веткам `variant`, а маска брала первую — один ключ у двух веток; помеченная целиком ветка или вложенный `variant`; внешний ключ вложенного `variant` не сверялся; отсутствующий ключ `exactOptional`; `fallback` в ключе. Исправлено в `sensitive-mask.ts` и `schema-mark.ts` (`options`; `branches` для патча — так же), скрывается больше, а не меньше. Таблица «помеченное не видно либо отказ» — `schema-mark.test.ts`. Документы: `oplog.md` — обновлён, `rules.md`, `CHANGELOG.md`.

Проверки после правок: `bun run check` — код 0, 5127 тестов, 0 падений; `bun run e2e` — не запущено: правки не закоммичены. Мутации `--base 38e1d4b schema-mark.ts agent-rule.ts` — 81: убито 71, выжило 2, типами 7, не разобрано 1.

**Пробелы после правок:** выжившие первого прогона (12) закрыты тестами лишних веток и упрощением (`MAY_BE_ABSENT` убран: `optional` и `nullish` и так принимают `undefined`). Два оставшихся — шум: `schema-mark.ts:225` (у ветки нет ключа — valibot такого не допускает), `:230` (`abortEarly` — эквивалентен).

**Сверка `a69dec4`:** принята с одной правкой — регресс патча лога, `field-diff.ts` (`fieldOf`). Ветка, помеченная целиком, находилась, а поле писалось в `changes` открыто; так же — state под меткой целиком и метка в хвосте `pipe` у state; общий массив веток с одним ключом уходил в `redacted` целиком. Случаи — `field-diff.test.ts`, красные до правки; `CHANGELOG.md`, `oplog.md` — обновлены. Прогнаны тесты `src/kernel`, `src/app`, `src/graph` (1887, 0 падений), `biome lint` своих файлов, мутации `field-diff.ts`; полный `check` — за координатором: в копии идёт фаза 2а.
