---
covers:
  - src/app/uow/repository*.ts
  - src/testing/memory-repo.ts
  - src/app/storage/json-file.ts
---

# Repo, DCS, DQS — гайд

**Назначение:** хранение агрегата — порт `<A>Repo` (`<backend>/<m>/<a>/<a>.repo.ts`) и его реализация (`<backend>/<m>/infra/<a>.json-repo.ts`); доменные сервисы над несколькими агрегатами — DCS/DQS (`<domain>/<m>/<topic>.dcs.ts|.dqs.ts`), только когда без них нельзя.

---

## 1. Когда применять

- **Repo** — у каждого агрегата: загрузить Ar для операции и сохранить его. Только хранение (API-03): выборки по ключам записи, признак — вопросом Ar, без решений ([rule-placement.md](../concepts/rule-placement.md) «Правило и выборка»). Запись делает UoW (D-15), UC/ER/Job `save` не зовут.
- **Доменное правило**, а не DCS — проверка без мутации по нескольким агрегатам («не больше трёх открытых задач», [policy.md](./policy.md)).
- **DCS** — одна операция меняет несколько агрегатов или сочетает правила с операциями; возвращает `Result` (DOM-06). Две формы: решение по готовым агрегатам (образец ниже) и «вопрос → ответ» — DCS сначала отдаёт вопрос (готовый вход UC чужого модуля), прикладной слой задаёт его через `this.call`, затем DCS применяет ответ.
- **DQS** — вычисление на чтение поверх нескольких агрегатов, которое нужно нескольким потребителям (DOM-07). Список задач пользователя — не DQS: query UC читает агрегаты через репозиторий. В учебном модуле DQS нет.
- Не уверен — сначала метод Ar, затем правило; DCS/DQS — только по реальному потребителю ([domain-modeling.md](../reference/domain-modeling.md) §1).

Вторая раскладка — в базе модуля: `infra/<a>.sqlite-repo.ts`, события пишутся вместе с записью ([module-store.md](./module-store.md)). Ниже — JSON.

## 2. Команда

`dmg-core gen aggregate <m>.<a> --write` создаёт порт, фейк `<a>.repo.fake.ts`, `infra/<a>.json-repo.ts` и тест (вызов `RepoContract`); в порт добавь `find*` под потребителей, в тест — сценарий в `queries`, в фейк — тот же метод: `this.where(s => …)` по ключам и вопрос Ar, а нетривиальный — `this.unanswered(...)` и сценарий `on: 'real'` ([testing.md](../reference/testing.md) §4). `dmg-core gen dcs|dqs <m> <topic> --write` — заготовка сервиса без теста: тест пишется с первой веткой решения.

## 3. Образец

- [task.repo.ts](../../src/testing/example/backend/todo/task/task.repo.ts): `Repository<TaskAr>` и выборки `find*` — вход и выход `TaskAr`, `undefined` при отсутствии; `Result` в порте нет — `save` бросает `VersionConflict`, UoW превращает его в `VERSION_CONFLICT`.
- [task.json-repo.ts](../../src/testing/example/backend/todo/infra/task.json-repo.ts): наследник `VersionedRepository<TaskAr>` — `aggregate = TaskArDef`, `stored(uuid)` (запись файла по uuid) и `write(ar)` (запись `ar.snapshot()`); замок и сверку версии делает база; разбор через `TaskArDef.state`. Выборки `find*Active*` — кандидаты по ключам (`ownerId`, исполнитель), признак — `task.isActive()`, условия по `status` в репозитории нет. Файл читает и пишет `JsonFile` (D-118: временный файл и `rename`).
- [task.repo.fake.ts](../../src/testing/example/backend/todo/task/task.repo.fake.ts): `TaskRepoFake extends MemoryRepo` для тестов UC/ER/Job — `findById` через `restored`; выборки со сценарием — `where` по ключам плюс вопрос Ar, как у настоящего; `findActiveByParticipant` — `unanswered`, ответ задаёт тест ([testing.md](../reference/testing.md) §4).
- [task.json-repo.test.ts](../../src/testing/example/backend/todo/infra/task.json-repo.test.ts): один вызов `RepoContract` — версия, занятый uuid, битая запись и сценарии выборок на `TaskJsonRepo` и `TaskRepoFake` (`findActiveByParticipant` — только на настоящем, без дублей) ([repo-contract.md](../reference/repo-contract.md)).
- [task-release.dcs.ts](../../src/testing/example/platform/domain/todo/task-release.dcs.ts), [task-release.types.ts](../../src/testing/example/platform/domain/todo/task-release.types.ts) и [тест](../../src/testing/example/platform/domain/todo/task-release.dcs.test.ts): DCS над несколькими задачами — свои в архив, назначенные возвращаются владельцам; решает каждый Ar, выборке вызывающего сервис не верит; повтор ничего не меняет.

### Часть записи из другого сервиса (D-180)

**Сначала — операция.** Имя для показа, проверка перед действием — `this.call` ([use-case.md](./use-case.md)): вызов виден в `calls` и графе, сосед знает человека. Репозиторий зовёт соседа, только когда тот **хранит часть самой записи**: порт прежний, поля соседа входят в состояние при `restore`, выборка отдаёт Ar. Цена — вызова нет в `calls`: `who-calls` и `impact` его не покажут.

Клиента (`ModuleApi`) репозиторию отдаёт сборка; модуль соседа — в `dependsOn`, его фабрика `remoteModule` — в списке `ApiApp`, иначе приложение не соберётся ([external-service.md](./external-service.md) § 2).

```ts
const res = await this.users.dispatch( // ModuleApi<typeof ExternalUsersModuleDef>
  GetUserUcDef.command({ userId }),
  new SystemCaller({ kind: 'app', module: 'todo', name: 'taskRepo' }),
  Trace.fromRequest({ requestId: crypto.randomUUID() }),
);
if (!res.ok) {
  if (res.error.code === 'SERVICE_UNAVAILABLE') {
    throw new ServiceUnavailable(res.error.payload.service);
  }
  throw new Error(`users.getUser: ${res.error.code}`); // дефект — SERVER_INTERNAL
}
```

- `ServiceUnavailable` (`dmg-core/app`) — операция отвечает `SERVICE_UNAVAILABLE`, в логе `warn`. Порт остаётся без `Result`.
- **Прочий отказ соседа — не «не ответил»:** ожидаемый («нет записи») разбери по коду, остальное — обычный `Error`, иначе дефект договора уйдёт в `warn`.
- **Вызывающий и след — свои**, как в образце: порт не получает `caller` и `trace`, поэтому сосед не видит ни человека, ни операцию (DISC-140). В операции так не делай — там `this.call`.
- Клиент не `ModuleApi` и бросил исключение связи — `new ServiceUnavailable('users', error instanceof Error ? { cause: error } : undefined)`. Лови только сам вызов клиента: общий `catch` превратил бы в «не ответил» и дефект. `cause` — только `Error`: отказ соседа — простой объект, в журнале стал бы `[object Object]`.
- `service` — имя внешнего модуля, а не своего продукта. Завёрнутое в другой `Error` исключение остаётся `SERVER_INTERNAL`.
- Из `save` в чужой сервис не пиши, из `stored` — не читай. В `write` поля соседа не клади: осела бы копия, а правка в Ar пропала бы при следующем чтении. Меняет их команда соседу из операции.
- **Резолвер вызывающего перевод не закрывает:** получил от UC `SERVICE_UNAVAILABLE` и бросил `Error` — человек увидит «Внутренняя ошибка» на каждом действии. Решения в ядре пока нет (DISC-139): то, по чему узнаёшь человека, держи у себя.

## 4. Чеклист правил

- API-03 — порт принимает и возвращает Ar; реализация — наследник `VersionedRepository`: `save` сверяет версию, чтение-сверка-запись под замком; признак выборки — вопрос Ar или предикат-данные домена (D-87).
- ARC-03 — в домене нет IO: порт и реализация — в прикладном слое, домен порт не знает.
- API-02 — в UC/ER/Job сохранение через UoW.
- DOM-06 — DCS только для мутации нескольких агрегатов; проверка без мутации — доменное правило.
- DOM-07 — DQS только читает и не знает транспорта.
- CODE-01 — порт `<a>/<a>.repo.ts`, реализация `infra/<a>.json-repo.ts` или `infra/<a>.sqlite-repo.ts` ([naming.md](../reference/naming.md) §3).
- TST-04 — тесты репозитория изолированы: временный каталог (`useTempDir` из `dmg-core/testing`).

## 5. Типичные ловушки

- **Решение в выборке.** «Текущая задача: последняя открытая, иначе последняя» — выбор, а не хранение: метод Ar или DCS.
- **Правило в условии запроса.** `r.status !== 'archived'` в репозитории — второе определение «активной» рядом с `isActive()`: правило поменяется в Ar, запрос останется. Ключи — в запросе, признак — вопросом Ar; нужен фильтр в хранилище — предикат-данные домена или материализованный признак; своё условие — только долгом с контрактным тестом (D-87).
- **Склейка выборок в ER.** Две выборки и слияние по uuid в ER — лишняя логика в прикладном слое: одна выборка порта под потребителя (`findActiveByParticipant`).
- **Свой `save`.** Сверка версии и замок вручную в репозитории — дубль базы: наследуй `VersionedRepository` и реализуй `stored`/`write`.
- **Мягкий разбор.** Пропуск битой записи с последующей перезаписью файла теряет её: разбор строгий, файл без неё не пишется.
- **`create` поверх старой записи.** Новый агрегат при занятом uuid — `VersionConflict`, а не перезапись (сверка `VersionedRepository`).
- **Лишняя запись.** `save(ar.snapshot())` и `restore` в UC — признак порта на state; порт работает с Ar.
- **DQS «на вырост».** Сервис без второго потребителя — лишний слой; query UC читает репозиторий.

## 6. Как тестировать

Что и сколько — строка «Репозиторий» пирамиды ([testing.md](../reference/testing.md) §3). Как: временный каталог — `useTempDir`/`TempDir` из `dmg-core/testing`, не ручной `mkdtemp` и не рабочие данные; версия, занятый uuid и битая запись — вызовом `RepoContract` из `dmg-core/testing` ([repo-contract.md](../reference/repo-contract.md)), а не копией; сценарии выборки — в его `queries`, прогоняются на настоящем репозитории и на фейке. Выборка с условием по полям, записанная долгом, — ещё и контрактный тест: на одном наборе записей она совпадает с фильтром вопросом Ar (D-87). В тестах UC/ER/Job порт — фейк.

**Репозиторий, который читает соседа**, проверяется сам, а не фейком: `new ModuleApi(Def, { send: async () => GetUserUcDef.serializeResult(ответ) }, logger)`, где `ответ` — `CoreErrors.SERVICE_UNAVAILABLE.err({ service: 'users' })` или прочий отказ; ждём `ServiceUnavailable` и обычный `Error`. В тесте операции хватит фейка, метод которого бросает `ServiceUnavailable`, — и то, если операция делает с этим отказом что-то своё.
