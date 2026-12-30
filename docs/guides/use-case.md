---
covers:
  - src/domain/contracts/use-case-def*.ts
  - src/domain/contracts/operation-def*.ts
  - src/app/use-case/**
  - src/app/operation/**
  - src/gen/kinds/operation.ts
verified: ad4afd90
---

# Use case — гайд

**Назначение:** операция модуля для вызывающего — контракт `<N>UcDef = UseCaseDef.define(...)` (`<domain>/<m>/<a>/uc/<n>.uc.ts`) и реализация `<N>Uc extends UseCaseFromDef` (`<backend>/<m>/<a>/uc/<n>.uc.ts`).

---

## 1. Когда применять

- Действие пользователя, транспорта или другого модуля над агрегатом модуля: command меняет состояние, query только читает (отличия — §4).
- UC техничен (API-01, D-08): загрузить → отдать домену → `uow.register`. Решение по состоянию, входу или ответу чужого модуля — в домене: право субъекта — Policy ([policy.md](./policy.md)), допустимость без субъекта — доменное правило в `rules`, выбор статуса и данных — метод Ar ([aggregate.md](./aggregate.md)).
- Реакция на событие — не UC, а ER ([event-reaction.md](./event-reaction.md)).
- Вызов другого модуля — `this.call(Def, input, caller, trace)` базы `OperationFromDef`, Def вызываемого UC — в `calls` (D-43, [facade.md](./facade.md)).
- **Побочный эффект в чужом модуле** (command через фасад) — место выбирает владелец проекта по каждому случаю: (1) вызов в `execute` после `uow.register`, до фиксации — эффект, без которого команда не выполнена; риск — эффект без записи при сбое фиксации; (2) событие своего модуля → ER, вызывающая фасад после фиксации — реакция на факт; риск — запись без эффекта, если ER упала. Выбор и принятый риск записываются рядом с кодом.
- Вход снаружи — только команда `ModuleFromDef.dispatch(ucDef.command(input), caller, trace)` (D-49): транспорт адресует модуль и строит `Caller` и `Trace` ([caller.md](../reference/caller.md)).

## 2. Команда

`dmg-core gen uc <m>.<a> <имя> --write` — пара Def + реализация и тест реализации (UC создания — агрегат записан; `update` и `get` — собственная ошибка `load`; у `list` теста нет; теста Def нет), строка в `<M>ModuleDef.useCases` и в карте модуля. Требует `<m>.module.ts` и state агрегата. Red-тест, написанный раньше `gen`, остаётся: `gen` его пропускает («тест автора»). Заполнить: `label`/`description`, `callers`, `personal` (UC только лично, недоступен заместителю), `policy`, `rules`, `calls`, схемы, `errors`, `emits`. Заготовок четыре. Первое слово имени `create`, `get` или `list` (до дефиса или всё имя) выбирает свою, прочие имена — `update`; `--as create|update|get|list` сильнее имени (`active-courses --as list`, `get-in-line --as update`). Выбранную называет первая строка подсказок — в dry-run до записи. Имя обмануло, а файлы уже записаны — удали Def, реализацию и тест и повтори с `--as … --write`: строки паспорта и карты не дублируются.

- **`create`** — рабочий UC создания: `load` → `ok(undefined)`, `execute` — `<A>Ar.create({ uuid: crypto.randomUUID() }, this.now())` → `uow.register(created.value, this.resolve.<a>Repo)` → `ok({ <a>Id })`; `emits: [<A>Events.created]`, выход `<a>Id`. Остаётся перенести поля входа в `Create<A>`.
- **`update`** — команда над существующим агрегатом: вход `<a>Id`, `load` — `this.resolve.<a>Repo.findById` или `<A>Errors.NOT_FOUND`, `execute` — `TODO` для операции Ar и `uow.register`; `errors: [NOT_FOUND]`, `emits: []` — событие операции добавь сам (MAN-06).
- **`get`** — чтение одного по id: `query`, та же загрузка, `execute` отдаёт `view()`; выход — `<A>State` целиком, сузить — `v.pick`. `allowAll` заготовки показывает запись любому из `callers`: только свою — правило Policy.
- **`list`** — чтение списка: `query` без входа, выход `v.array(<A>State)`, ответ пока пуст. Порт умеет только `findById`: выборку — свой метод `find*` в порту, json-repo и фейке ([repo-contract.md](../reference/repo-contract.md)) — пишешь ты; забытую выборку `check` не поймает. Чужие записи отсекает выборка: владелец — из `this.subject(caller)`, не из входа.
- `callers: ['user']` — раннер каркаса вызывает от пользователя только с `--user` ([project.md](./project.md) §3). Зовут извне модуля — добавь Def в `contract.ts`: строку экспорта печатает `gen`, сам файл он не правит (D-45).
- Тест — фейк порта `<A>RepoFake` (`<a>.repo.fake.ts`; нет — `gen uc` создаёт): создание проверяет запись (`saved`, `restored`), `update` — `NOT_FOUND` при пустом `saved` (`seed` и успех дописываешь вместе с операцией), `get` — `NOT_FOUND`.

## 3. Устройство реализации

- Конструктор `(deps, module: typeof <M>ModuleDef)` → `super(<N>UcDef, deps, module)`: модуль передаёт себя, из него — `this.ref` для `SystemCaller` и лога операций.
- Шаги базы — `protected`, порядок фиксирован: `checkCaller` → сужения для заместителя (приватный шаг, D-89) → `parseInput` → `load` → `checkPolicy` → `fetch` → `checkRules` → `execute` → `parseOutput` → фиксация (`uow.commit()`, публикация через outbox, запись в `OperationLog` — инвариант базы; поля `F.sensitive` в записи скрыты, [oplog.md](../reference/oplog.md); проблемы схемы у помеченных полей — словами ядра без значения, D-124). Наследник пишет `load` и `execute` методами, при вызовах чужих модулей — и `fetch`; переопределение `checkPolicy` — только для системного вызова без субъекта или с человеком за ним, когда право на операцию уже решил вызывающий UC (D-58; образец — [get-user.uc.ts](../../src/testing/example/backend/users/user/uc/get-user.uc.ts)).
- `load(input, caller, trace)` собирает контекст Policy — обычно свои агрегаты из репозитория. `fetch(input, loaded, caller, trace)` — после права (D-58): вызовы чужих модулей (`this.call`) и всё, что нужно только правилам и операции; не переопределён — ничего. `execute(input, loaded, uow, caller, trace)` получает загруженное и добытое одним объектом (`Loaded & Fetched`) — домен и `uow.register`. `caller` и `trace` передаются в `this.call` как пришли.
- `this.call` в `load` — ошибка lint (API-07): Policy проверяется после `load`, и до права не-владелец узнал бы ответ зависимости, а она получила бы лишний вызов. Вызов, ответ которого нужен самой Policy, остаётся в `load` с причиной: `// biome-ignore lint/plugin: <что из ответа нужно Policy>`. Так у нескольких операций — [ниже](#право-по-ответу-соседа-у-нескольких-операций).
- Сигнатуры с типами (`ParsedInputOf` и `UnitOfWork` — из `dmg-core/app`, `Caller` и `Identified` — из `dmg-core`):

  ```ts
  type Input = ParsedInputOf<typeof CompleteUcDef>;
  type Loaded = { readonly task: TaskAr };

  protected async load({ taskId }: Input) { … }
  protected async execute(input: Input, { task }: Loaded, uow: UnitOfWork, caller: Caller<Identified>) { … }
  ```

  С вызовом чужого модуля — пятый параметр `UseCaseFromDef<D, Deps, Loaded, User, Fetched>` и `fetch` с `override`:

  ```ts
  type Fetched = { readonly assignee: UserActivity };

  protected override async fetch({ assigneeId }: Input, _loaded: Loaded, caller: Caller<Identified>, trace: Trace) {
    const assignee = await this.call(GetUserUcDef, { userId: assigneeId }, caller, trace);
    if (!assignee.ok) return assignee;
    return ok({ assignee: assignee.value });
  }
  protected async execute(input: Input, { task, assignee }: Loaded & Fetched, uow: UnitOfWork) { … }
  ```

  Контексты всех `rules` должны покрываться `Loaded & Fetched` — иначе ошибка типа в `super(...)`. Задал `Fetched`, но не переопределил `fetch` — компилятор не заметит, поля `Fetched` в контексте правил и `execute` будут `undefined`: тест UC это ловит.

  Тип пользователя — `Identified` в заготовке; тип приложения (D-53, `AppUser`, или `ReadonlyAr` агрегата пользователей из его контракта, D-69) нужен, только если Policy или UC читают его поля или вопросы. Параметры методов TS проверяет бивариантно: сменил тип субъекта в Policy — сверь и `execute`.
- Зависимости модуля (репозитории, фасады, порты из `<M>Deps`) — `this.resolve.<имя>`; поля `deps` наружу нет.
- Субъект — `this.subject(caller)`, время — `this.now()`; UoW создаёт база.
- **Ожидаемая версия от клиента (D-57)** — по выбору UC, когда устаревшее действие клиента (кнопка бота, давно открытая форма) не должно пройти молча: поле входа `expectedVersion: F.expectedVersion('задачи')` и первым шагом `execute` — `const expected = this.expectVersion(task, input.expectedVersion); if (!expected.ok) return expected;`. Расходится с `ar.version` — `VERSION_CONFLICT` (агрегат и uuid), до операции: записи и событий нет; не прислана — сверки нет. Сверка идёт с текущей версией: после мутации конфликт ложный. Policy, `fetch` и `rules` Def — раньше: устаревший клиент может получить их отказ, а не конфликт. Это технический шаг базы (оптимистичная блокировка), не решение по состоянию: API-01 не нарушает. Несколько агрегатов — несколько полей (`expectedTaskVersion`, …). Версию клиент берёт из выхода query (`version` во `view()`).
- Новый `uuid` агрегата — в UC (`crypto.randomUUID()`) или из входа, если id выдаёт вызывающий; Ar и домен uuid не создают (детерминизм, DOM-14).

### Право по ответу соседа у нескольких операций

Праву нужен ответ другого модуля, и так у нескольких операций — повторяющуюся загрузку вынеси в функцию рядом с ними, а вызов соседа передай ей аргументом. Общий базовый класс между `UseCaseFromDef` и операциями не соберётся: типы `load` и `this.call` (право, `errors`, `calls`) берутся из Def конкретной операции, и при Def-параметре базового класса они не выводятся — ошибки `tsc` TS2344, TS2416, TS2345. Пример: командой над задачей распоряжается ведущий команды, которой задача принадлежит, а кто он — знает модуль `teams`. Состояние соседа («активна ли учётная запись») — не право: его спрашивает `fetch`, решает доменное правило ([ловушки Policy](./policy.md#6-типичные-ловушки)).

```ts
// backend/todo/task/task-access.ts
export type TaskAccess = { readonly task: TaskAr; readonly team: TeamLead };

export async function taskAccess<E>(
  repo: TaskRepo,
  taskId: string,
  askTeam: (input: { teamId: string }) => Promise<Result<TeamLead, E>>,
) {
  const task = await repo.findById(taskId);
  if (!task) return TaskErrors.NOT_FOUND.err({ taskId });
  const team = await askTeam({ teamId: task.teamId });
  return team.ok ? ok({ task, team: team.value }) : team;
}

// load каждой такой операции (backend/todo/task/uc/<n>.uc.ts)
protected async load({ taskId }: Input, caller: Caller<Identified>, trace: Trace) {
  return taskAccess(this.resolve.tasks, taskId, (input) =>
    // biome-ignore lint/plugin: API-07 — кто ведёт команду, нужно праву
    this.call(GetTeamUcDef, input, caller, trace),
  );
}
```

`this.call`, причина подавления, `calls` и `errors` (свои и соседа) остаются у каждой операции: по ним видно, кто зовёт соседа до проверки права (D-58). Функция загружает и спрашивает, решает по-прежнему Policy.

## 4. Command и query

| | command | query |
|---|---|---|
| `type` | `'command'` | `'query'` |
| `load` | агрегат(ы) — контекст Policy | контекст Policy, если он нужен; иначе `ok(undefined)` |
| `fetch` | ответы зависимостей — контекст `rules` и операции | ответы зависимостей для выхода |
| `execute` | метод Ar → `uow.register`; ошибка Ar — `return` как есть | чтение репозитория → выход; `uow` не трогается: `register` — исключение (MAN-14) |
| `rules`, `emits` | по смыслу | нет |
| схемы входа и выхода | из state: `v.object({ taskId: TaskState.entries.uuid, title: TaskState.entries.title })` — не копия поля (D-39), смысл поля наследуется, уточнение операции — `F.meaning` поверх поля (D-119); ожидаемая версия — `F.expectedVersion('<агрегата>')` | `v.pick(<A>State, …)` |
| выход | ответ методом Ar или `{}` | форма из state (`v.pick`, без копии схемы), значение — `view()` (D-44; `snapshot()` — только репозиторий, DOM-17) |

- Нет агрегата при загрузке → `NOT_FOUND` из `load` (отказ загрузки, не решение по состоянию): Policy требует агрегат в контексте.
- Отказ, который правило отсекает раньше, но который возвращает операция Ar, всё равно стоит в `errors` (ERR-02); подменять его в UC другой ошибкой нельзя.
- Выход query для UI — `view()` агрегата (клиент решает вопросами `ReadonlyAr`) или готовый ответ под сценарий (D-72): plain-объект, в котором уже есть все признаки решения (`canEnroll`, а не `status`) и расчёты. Готовый ответ выбирают, когда выгоднее считать на бэке — выборка из хранилища, много агрегатов; признаки в нём вычисляет домен (вопросы Ar, DQS), а не `if` в `execute`.
- Субъект query — только свои данные: `ownerId` из `this.subject(caller)`, не из входа; `policy: allowAll`.

## 5. Образец

- Command с вызовом чужого модуля: [assign-task.uc.ts (Def)](../../src/testing/example/platform/domain/todo/task/uc/assign-task.uc.ts) — `policy: canManage`, `rules: [assigneeActive]`, `calls: [GetUserUcDef]`, `UserErrors.NOT_FOUND` по ссылке, `emits` — оба события назначения; [реализация](../../src/testing/example/backend/todo/task/uc/assign-task.uc.ts) — `load` кладёт задачу (контекст `canManage`), `fetch` — ответ `users` после права (контекст `assigneeActive`), `execute` — `TaskAr.assign` → `uow.register`.
- Command с доменным правилом при создании: [create-task.uc.ts (Def)](../../src/testing/example/platform/domain/todo/task/uc/create-task.uc.ts) — `allowAll`, `rules: [withinOpenLimit]`; [реализация](../../src/testing/example/backend/todo/task/uc/create-task.uc.ts) — владелец из `this.subject(caller)`.
- Command над агрегатом с Policy и ожидаемой версией: [complete-task.uc.ts](../../src/testing/example/backend/todo/task/uc/complete-task.uc.ts).
- Query субъекта: [list-tasks.uc.ts (Def)](../../src/testing/example/platform/domain/todo/task/uc/list-tasks.uc.ts) (`v.array(TaskState)` — state целиком, клиент восстанавливает `TaskAr.readonly`) и [реализация](../../src/testing/example/backend/todo/task/uc/list-tasks.uc.ts) (`task.view()`; чужие state отсекает выборка по субъекту); query для других модулей — [get-task.uc.ts](../../src/testing/example/backend/todo/task/uc/get-task.uc.ts), [get-user.uc.ts](../../src/testing/example/backend/users/user/uc/get-user.uc.ts).
- [todo.module.ts (карта)](../../src/testing/example/backend/todo/todo.module.ts): `TodoDeps = ModuleDeps & { tasks }` — фасады зависимостей уже в `ModuleDeps.facades`.

## 6. Чеклист правил

- API-01 — в UC нет `if` по состоянию, статусу, входу; ветвление только по `Result` и ответу метода-вопроса Ar.
- API-02 — сохранение через `uow.register`, ручного `save`/`publish` нет.
- API-05 — реализация наследует `UseCaseFromDef`, свойства Def не повторяются (MAN-09).
- MAN-04 — публикуются только события из `emits`.
- MAN-05 — каждый `this.call` покрыт `calls` (иначе ошибка типа); вызываемый UC объявляет `'system'` в `callers`.
- API-07 — `this.call` — в `fetch`, не в `load` (D-58); в `load` — только для Policy, с `biome-ignore` и причиной.
- MAN-11 — `callers` объявлены; субъект — через `this.subject(caller)`, не через `kind`; Policy вызывается всегда.
- DOM-17 — состояние агрегата наружу — `view()`, не `snapshot()`.
- ERR-02 — ошибки каждого правила и проброшенные ошибки зависимостей — в `errors`; код вне `errors` и ядра (обход типа) — в тесте `SERVER_INTERNAL` и `error` в логе (D-150).
- DOM-16 — правило возвращает ошибку своей группы.

## 7. Типичные ловушки

- Решение «исполнитель неактивен → ошибка» в `fetch` через `if` → доменное правило в `rules`, `fetch` только кладёт ответ в контекст.
- Вызов чужого модуля в `load` → в `fetch` (API-07): иначе не-владелец по коду ошибки зависимости (`USER_NOT_FOUND` вместо `ACCESS_DENIED`) узнаёт, есть ли запись, зависимость получает вызов на каждый запрос, которому всё равно откажут, а её сбой подменяет отказ права.
- Ответ зависимости нужен Policy (право зависит от чужих данных) → вызов остаётся в `load` с `biome-ignore` и причиной; не-владелец тогда видит отказ зависимости — если это секрет, сделай Policy, которой хватает своих данных, а ответ зависимости проверь правилом после `fetch`.
- Правило над данными `load` проверяется после `fetch` — чужой вызов уже сделан. Если это дорого или отказ частый, вопрос, скорее всего, — право субъекта (Policy) или метод Ar, а не правило.
- Задан `Fetched`, а `fetch` не переопределён → правила и `execute` получают только `Loaded`, поля `Fetched` — `undefined`; тип этого не ловит, ловит тест UC.
- Одно поле в `Loaded` и `Fetched` → значение `fetch` молча заменяет загруженное; имена не пересекаются.
- UC знает, что передать в чужой контракт или какой ответ вернуть → это отвечает Ar методом из state.
- UC считает право сам (`subject.uuid === x.ownerId`, роль по флагу субъекта) рядом с правилом Policy, которое отвечает на тот же вопрос → `XPolicy.rules.y.evaluate(subject, ctx)`: копия права расходится с Policy при первой правке и не видна ни снимку, ни тесту Policy (CODE-05).
- Ручной `new SystemCaller(...)` в UC → только `this.call`.
- `load`/`execute` полем-стрелкой (`protected load = async () => …`) → методом: это шаги базы (API-05, lint).
- Тест собирает реальные адаптеры чужих пакетов → ARC-06; в тесте UC — `StubFacade` по Def модуля из контракта, связку проверяют тесты фасада владельца.
- Существующие записи в тесте сохраняются через `restore` + `save` → `VersionConflict`; создавай через `create` + UoW или пиши файл фикстуры.

## 8. Как тестировать

Что и сколько — строка «UC» пирамиды ([testing.md](../reference/testing.md) §3, TST-03). Как: отказ — `expectErr(res, 'TASK_NOT_FOUND')` из `dmg-core/testing` (код — ERR-04, [errors.md](./errors.md)); «ничего не записано» — `saved` фейка пуст; чужой модуль — `StubFacade` по Def из контракта: сбой — `answer` с ошибкой, «не спрошен» и вызовы чужих UC — `received` (D-58); репозиторий — фейк порта ([task.repo.fake.ts](../../src/testing/example/backend/todo/task/task.repo.fake.ts)): начальное состояние — `seed` ([assign-task.uc.test.ts](../../src/testing/example/backend/todo/task/uc/assign-task.uc.test.ts)), выборки со сценарием `RepoContract` фейк отвечает как настоящий ([list-tasks.uc.test.ts](../../src/testing/example/backend/todo/task/uc/list-tasks.uc.test.ts)), прочий ответ `find*` — присваиванием в тесте; лог операций — `MemoryOperationLog` из `testAppContext()`.
