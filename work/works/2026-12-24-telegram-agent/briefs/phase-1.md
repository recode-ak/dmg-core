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

Преобразование меняет форму помеченного, и маска его не найдёт. Помечен сам узел или метки в поддереве нет — `false`. В `pipe` после схемы с меткой стоит `kind === 'transformation'`, кроме `brand`, `flavor`, `readonly`, — `true`. Иначе — то же по `childSchemas`; `undefined` — `false`: неразбираемое маска скрывает целиком.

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

Пишет исполнитель.
