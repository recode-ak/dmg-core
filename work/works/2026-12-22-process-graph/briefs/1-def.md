# Ф1. Def — бриф

Основа: код `7ac1d40`; [план](../plan.md), «Фазы», Ф1. Spec читать не нужно.

## Цель и режим

Процесс приложения — путь людей через модули: этапы, кто действует, какие операции, куда дальше — описывается `ProcessDef`, и неверное описание не компилируется. Режим — новое поведение: тест раньше кода. Комната одна, ритм — пачкой.

## Границы

**Трогаем:** `src/domain/process/` (новый), `src/domain/contracts/app-def{.ts,.types.ts,.test.ts}`, `src/index.ts`, `src/testing/example/platform/domain/` (три новых файла, `example.app.ts`, `todo/contract.ts`, `todo/index.ts`), три справочника из «Документов».

**Не трогаем:** `src/graph`, `src/arch` (Ф2, Ф3); гайды, `decisions.md`, CHANGELOG (Ф4). Проверок в `define` нет, как у `AppDef`: пустые тексты, недостижимый этап, повтор операции ловит Ф3.

## Было → станет

`AppDef` знает модули и масштаб → ещё и `processes`, необязательные. Без них `normalize()`, граф и `arch:check` прежние.

## Что уже есть

- Образец Def, `define` и `normalize()` — `app-def.ts`; разделения на `.types.ts` — он же; теста типов — `job-def.test.ts` (`@ts-expect-error`, `expectTypeOf`).
- Операция — `AnyOperationDef` из `contracts/operation-def.types.ts`; Def для тестов — `contracts/contracts.fixture.ts` (`GetUserUcDef`, `ListTasksUcDef`, `TodoModuleDef`).
- Опора — `~/.cache/dmg-core-probes/process-graph-proto/`: `core.patch` (части `src/domain`, `src/index.ts`) и `f1-spike/`. Не копировать: не отформатирован, в нём ловушки 1 и 2.

## Контракты

Типы — `src/domain/process/process-def.types.ts`, класс — `process-def.ts` (реэкспорт типов, как в `app-def.ts`).

```ts
type ProcessTarget<St, O> =            // куда: этап или исход, ровно одно
  | { to: St; outcome?: never } | { outcome: O; to?: never };
type ProcessTransition<St, O> = { when: string } & ProcessTarget<St, O>;
type NestedProcess<St, O, NO> = {      // продолжение каждого исхода вложенного
  process: ProcessDef<string, NO>;
  outcomes: { [K in NoInfer<NO>]: ProcessTarget<St, O> };
};
type StageSpec<A, St, O, NO> = {
  label: string; description: string;
  who: readonly [A, ...A[]];           // ключи actors
  next?: readonly ProcessTransition<St, O>[];
} & ( | { outside: true; operations?: never; nested?: never }
      | { nested: NestedProcess<St, O, NO>; operations?: never; outside?: never }
      | { operations: readonly [AnyOperationDef, ...AnyOperationDef[]];
          nested?: NestedProcess<St, O, NO>; outside?: never } );  // последним!
type ProcessSpec<N, A, O, Nest> = DefSpec<N> & {
  actors: { [K in A]: string }; outcomes: { [K in O]: string };
  stages: { [K in keyof Nest]: StageSpec<
    NoInfer<A>, NoInfer<keyof Nest & string>, NoInfer<O>, Nest[K] & string> };
};
static define<const N extends string, const A extends string,
  const O extends string, const Nest>(spec: ProcessSpec<N, A, O, Nest>): ProcessDef<N, O>;
```

Все поля — `readonly`; параметры `extends string`; у `ProcessTarget` и `ProcessTransition` умолчание `string`.

**`ProcessDef<N, O> extends Def<N>`:** `dmg = 'process'`; `actors`, `outcomes` — как в спеке; `stages: Readonly<Record<string, ProcessStage>>`. В `ProcessStage` списки есть всегда: `operations` и `next` — `[]`, `outside` — `false`; `nested` — один или ключа нет. Операции и вложенный процесс — теми же ссылками, порядок этапов — порядок ключей. Конструктор `protected`: `new` обошёл бы типы `define`. Приведение типа — одно, в `define`.

**`AnyProcessDef`** — `{ readonly [K in keyof ProcessDef]: ProcessDef[K] }`, как `AnyAppDef`.

**`normalize(): NormalizedProcess`** — ключи в этом порядке:

- процесс: `dmg`, `name`, `label`, `description`, `visible`, `outcomes: { name, label }[]`, `stages`;
- этап: `name`, `label`, `description`, `who: { name, label }[]`, `outside`, `operations` (имена), `next`, `nested: { process: <имя>, outcomes: ({ name } & ProcessTarget)[] }[]`. `nested` — **всегда список**, пустой — вложенных нет.

**`AppDef`:** `AppSpec.processes?: readonly AnyProcessDef[]`; `AppDef.processes: readonly AnyProcessDef[]`, без спеки — `[]`; в `normalize()` — ключ `processes` (имена) после `modules`, только если список не пуст.

**Экспорт из `src/index.ts`:** `ProcessDef`, типы `AnyProcessDef`, `ProcessSpec`.

**Учебное приложение** (тексты — из `f1-spike/`):

- `example.actors.ts` — `ExampleActors`: `owner`, `assignee`, `program`;
- `task-release.process.ts` — `TaskReleaseProcessDef`: `removal` → `release` → исходы `returned`, `gone`;
- `task-path.process.ts` — `TaskPathProcessDef`: `written`, `agreed` (вне программы), `assigned` (повтор себя), `work` (вложен `task-release`: `returned` → `work`, `gone` → исход), `cleanup` → `archived`;
- `ExampleAppDef.processes` — оба, верхний первым;
- `todo/contract.ts` отдаёт ещё `ReleaseRemovedUserTasksErDef`, `ArchiveDoneTasksJobDef`, `ReleaseInactiveAssigneesJobDef` с JSDoc «Кто: процессы приложения. Зачем: операция стоит на этапе»; их строки в `todo/index.ts` уходят (там `export *` контракта), шапка правится.

JSDoc ссылается на D-156: D-168 ещё нет. По строке смысла — обязательно:

- `ProcessDef`: «Процесс — путь людей, манифест в своём файле; `label` — название пути»;
- `stages` в `ProcessSpec`: «Этап — часть процесса без своего Def, подробности — вложенный процесс; `label` — что происходит с человеком сейчас, нужен и при одном `nested`: процесс стоит в разных местах с разным смыслом».

## Случаи

`src/domain/process/process-def.test.ts`. Т — тип (`@ts-expect-error` на строке из скобок), З — значение.

| № | Случай |
|---|---|
| 1 З | вид `process`, наследник `Def`; литералы имени и исходов целы (`expectTypeOf`) |
| 2 З | этап только с `operations`: `next` — `[]`, `outside` — `false`, ключа `nested` нет; операции — те же ссылки |
| 3 З | `normalize()` процесса с вложенным, этапом вне программы и обоими видами цели — `toEqual` целиком и порядок ключей |
| 4 З | `normalize()` этапа без вложенного — `nested: []` |
| 5 Т | законное компилируется: повтор себя; один `nested` без `next`; `operations` с `nested`; `outside: true`; присвоение в `AnyProcessDef` |
| 6 Т | опечатка: `to` (`next`), `outcome` (`next`), `who` (`who`), цель в `nested.outcomes` (строка исхода) |
| 7 Т | неизвестное поле: `start` у процесса; `operaitons` у этапа рядом с `operations` и вместо них (само поле) |
| 8 Т | этап без операций, вложенного и `outside`; один `nested` без `label` (оба — ключ этапа); `operations: []`; `who: []` (само поле) |
| 9 Т | `outside: true` с операциями (`operations`); с вложенным (ключ этапа); `outside: false` |
| 10 Т | вложенный: исход забыт (`outcomes`), лишний (он сам), нет `outcomes` (`nested`) |
| 11 Т | `to` вместе с `outcome`; ни того ни другого (`next`) |
| 12 Т | вместо операции — модуль, процесс, строка (`operations`) |
| 13 Т | два этапа с одним ключом (второй; TS1117) |
| 14 Т, З | процесс вложен сам в себя: TS7022 на `const`, TS2448 на `nested`; вызов бросает `ReferenceError` |
| 15 З | сборка `src/index.ts` (`Bun.build`, `target: 'browser'`) удалась, `/(?<![\p{L}\p{N}_$])process\./u` в ней нет |

`app-def.test.ts`: 16 — без `processes`: `[]`, ключа в форме нет (прежний тест порядка ключей не правится); 17 — с ними: ссылки те же, в форме имена последним ключом.

Все строки Т проверены спайком (`tsc`, TypeScript 7): ошибка стоит там, где в скобках. Красный до кода: нет модуля `./process-def`; 15 зелёный и до кода — его красный показать, временно написав в коде `x.process.name`. 17 красный: нет поля.

Не проверяем: круг через два файла — то же, что 14, а красный файл в репо не положить (спайк: TS7022 в обоих, `ReferenceError` при импорте); тексты учебных процессов.

## Ловушки

1. **`process.` в коде `src/domain` запрещён.** Корень пакета едет в браузер, проверка сборки клиента у `dmg-ui` краснеет на `s.nested.process.name`. Брать разбором с другим именем: `const { process: inner, outcomes } = s.nested`.
2. `nested` в форме прототипа — объект; нужен список.
3. Вариант с `operations` — последним: иначе у пустого этапа `tsc` советует `outside`, то есть скрыть забытое.
4. В случае 9 вложенный процесс вынести в `const nested = {…} as const`: написанный на месте даёт две ошибки внутри себя, а не на этапе.
5. `biome check --write` переставляет строки: `@ts-expect-error` должен остаться прямо над ошибкой. После форматирования — снова `tsc`.
6. `biome-ignore` разрешён в двух местах теста: `noDuplicateObjectKeys` — над **первым** из двух ключей (13); `noInvalidUseBeforeDeclaration` — под `@ts-expect-error`, над `nested` (14). Больше нигде.
7. Числовые ключи JS ставит первыми, имена с `/` и кириллицей проходят типы — это Ф3, здесь не чинить.

## Критерии приёмки

1. Случаи 1–17 зелёные; прежние тесты без правок, кроме добавок в `app-def.test.ts`.
2. Граф `ExampleAppDef` тот же: `new AppGraph({ def }).document('1.0.0').serialize()` до и после — `cmp` (спайк: совпал).
3. `ArchChecker.of(ExampleArch).check()` — `[]` (спайк: `[]`).
4. `flock ~/.cache/heavy-run.lock bun run check` — зелёный; база — 4324/0.

В ходе работы — только `bun test src/domain` и `bunx tsc --noEmit`. e2e не нужен: CLI, каркас и `files` не меняются. Мутации нужны, есть новая логика: после коммита `dmg-core mutate --base <коммит до фазы>` с отчётом в `mutations.md` работы.

## Документы

- `docs/reference/manifests.md` § 1 — строка `ProcessDef.define`; `processes?` у `AppDef.define`.
- `docs/reference/example.md` § 1 — файлы процессов и участников; § 2 — контракт todo отдаёт ER и Job этапов.
- `docs/reference/testing.md` — перечень контракта todo.

Остальное из `bun run docs:impact <пути>` — в сдаче строкой «обновлён» или «не затронут, потому что…»; отложенное в Ф4 — так и назвать. Поиск мест: `git grep -nE "полный состав|OPEN_TASKS_LIMIT" -- docs README.md llms.txt`.

## Комната и возврат

Коммит — один, менеджером, при зелёном гейте. Тип не выходит как в «Контрактах» — остановка и возврат автору брифа, а не `any` и не ослабленный случай.

## Вердикты

[План, «Вердикты»](../plan.md#вердикты): бриф выполним.

## Сдача

**Статус:** готово к коммиту; коммит и мутации — за ведущим.

**Отступления:**

- Контракт типов и формы — без отступлений, `any` и ослабленных случаев нет.
- Сверх трёх справочников — по полфразы о ER и Job в контракте todo: `docs/concepts/reading-a-module.md`, `docs/guides/module.md` (перечни экспортов иначе неполны).
- В `todo/contract.ts` дополнена и шапка файла (перечень того, что отдаёт контракт).

**Проверки:**

- Красный до кода: `bun test src/domain` — `Cannot find module './process-def'` и `'../process/process-def'`. Случай 15 — временный `x.process.name` в `normalize()`: 1 fail, код возвращён.
- Случаи Т: все директивы `@ts-expect-error` временно сняты — каждая из 25 даёт ошибку на задуманной строке (TS1117, TS7022, TS2448 — там же).
- Граф `ExampleAppDef` до и после — `cmp` совпал. `ArchChecker.of(ExampleArch).check()` — `[]`.
- `flock ~/.cache/heavy-run.lock bun run check` — код 0, тесты: 4341 pass 0 fail . Осиротевших `bun test` нет.
- e2e не запускался (бриф: CLI, каркас и `files` не меняются).

**Места правки:** `src/domain/process/{process-def.ts,process-def.types.ts,process-def.test.ts}`; `src/domain/contracts/app-def{.ts,.types.ts,.test.ts}`; `src/index.ts`; `src/testing/example/platform/domain/` — `example.actors.ts`, `task-path.process.ts`, `task-release.process.ts`, `example.app.ts`, `todo/contract.ts`, `todo/index.ts`.

**docs:impact:**

- `docs/reference/manifests.md` — обновлён (без `covers`, назван брифом).
- `docs/reference/example.md` — обновлён (назван брифом).
- `docs/reference/testing.md` — обновлён.
- `docs/concepts/reading-a-module.md` — обновлён.
- `docs/concepts/copy-or-share.md` — не затронут, потому что копирование и общий код модуля todo не менялись.
- `docs/concepts/domain.md` — не затронут в этой фазе: строки `ProcessDef` и процессов у `AppDef` отложены в Ф4.
- `docs/concepts/manifests.md` — не затронут, потому что принцип «декларация, затем код» и граф те же; процессы в графе — Ф2–Ф4.
- `docs/guides/layer-code.md` — не затронут в этой фазе: гайд процессов — Ф4.
- `docs/guides/layer-review.md` — не затронут в этой фазе: проверки процессов — Ф3, листы — Ф4.

**Крайние случаи и лишние тесты:** случаи 1–17 брифа, сверх них тестов нет.

**Мутации:** не прогонялись — после коммита `dmg-core mutate --base <коммит до фазы>`, отчёт в `mutations.md`.

**Пробелы:** нет.

**Сомнения:** нет.

**Хвосты:** `docs/concepts/domain.md` — `ProcessDef` в таблице объектов (Ф4).
