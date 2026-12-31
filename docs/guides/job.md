---
covers:
  - src/domain/contracts/job-def*.ts
  - src/app/job/**
  - src/app/system/**
verified: a052ae84
---

# Job — гайд

**Назначение:** периодическая операция модуля — контракт `<N>JobDef = JobDef.define(...)` (`<domain>/<m>/<a>/job/<n>.job.ts`) и реализация `<N>Job extends JobFromDef` (`<backend>/<m>/<a>/job/<n>.job.ts`).

---

## 1. Когда применять

- Действие по расписанию, без вызывающего и без события: обход агрегатов (`scans`), напоминания, архивация. Ответ на событие — ER ([event-reaction.md](./event-reaction.md)); действие человека — UC ([use-case.md](./use-case.md)).
- Job техничен (API-01): отбор — выборкой репозитория, решение — методом Ar или DCS.
- Чужой модуль — только `this.call` по Def из `calls` (UC с `'system'` в `callers`, D-43), как в UC и ER ([use-case.md](./use-case.md), [event-reaction.md](./event-reaction.md)): в Def — `calls: [GetUserUcDef]`, в `run` — `await this.call(GetUserUcDef, { userId }, this.caller, job.trace)`; отказ вызванного UC — его ответ как есть, шаг `job.forEach` возвращает его и запись считается сбойной. Образец — Job `releaseInactiveAssignees` (§ 3); из UC — `fetch` в [assign-task.uc.ts](../../src/testing/example/backend/todo/task/uc/assign-task.uc.ts).

## 2. Команда

`dmg-core gen job <m>.<a> <имя> --write` — пара Def + реализация (теста-заготовки нет: у пустого `run` нет сценария), строки в `<M>ModuleDef.jobs` и в карте модуля ([module.md](./module.md)). Расписание заготовки — `dailyAt`; другой вид — `--schedule interval|weeklyAt|monthlyAt` (`interval` — раз в сутки, первый прогон при первом старте без истории, для сверки; [gen.md](../reference/gen.md)).

## 3. Образец

- [archive-done-tasks.job.ts (Def)](../../src/testing/example/platform/domain/todo/task/job/archive-done-tasks.job.ts): `schedule` (`dailyAt`, UTC), `scans: [TaskArDef]`, `emits: [TaskEvents.archived]`.
- [archive-done-tasks.job.ts (реализация)](../../src/testing/example/backend/todo/task/job/archive-done-tasks.job.ts): `run(job)` → выборка `findDone` → `job.forEach` (UoW на запись) → `TaskAr.archive` → `uow.register`.
- [archive-done-tasks.job.test.ts](../../src/testing/example/backend/todo/task/job/archive-done-tasks.job.test.ts): архив выполненных, повторный прогон пуст, сбой одной записи не прерывает обход (`failed: 1` и лог).
- Вызов чужого модуля — [release-inactive-assignees.job.ts (Def)](../../src/testing/example/platform/domain/todo/task/job/release-inactive-assignees.job.ts): `calls: [GetUserUcDef]`, `emits: [TaskEvents.unassigned]`; [реализация](../../src/testing/example/backend/todo/task/job/release-inactive-assignees.job.ts): выборка `findOpenAssigned` → `job.forEach` → `this.call(GetUserUcDef, { userId }, this.caller, job.trace)` → решение над ответом — [assignee-release.dcs.ts](../../src/testing/example/platform/domain/todo/assignee-release.dcs.ts) (API-01) → `uow.register` изменённой; отказ `users` — ответ шага, запись сбойная.
- [release-inactive-assignees.job.test.ts](../../src/testing/example/backend/todo/task/job/release-inactive-assignees.job.test.ts): `users` — `StubFacade` по Def контракта, вызов — от `SystemCaller` задания со следом прогона; записана только снятая; повторный прогон пуст; отказ `users`, сбой записи и задача без исполнителя в выборке — `failed: 1`; ветки решения — в тесте DCS.
- Запуск — `ModuleFromDef.runJob`, след — `Trace.forJob`: один прогон на настоящем репозитории — в smoke модуля ([todo.module.test.ts](../../src/testing/example/backend/todo/todo.module.test.ts)); в тесте Job — фейк порта, выборки он отвечает как настоящий (`RepoContract`).

## 4. Чеклист правил

- API-01 — Job техничен: отбор и решение — домен (метод Ar, DCS).
- API-06 — Job идемпотентен; ошибка одной записи не прерывает обход; пороги — экспортируемые константы; расписания UTC. Повтор без изменений ничего не пишет сам: агрегат без новой версии UoW не сохраняет, пустой прогон (`processed: 0`, без записей и событий) в лог операций не попадает (D-135).
- MAN-04, MAN-05 — только события из `emits`, вызовы из `calls`; MAN-13 — `scans` — агрегаты своего модуля.

## 5. Типичные ловушки

- Один UoW на весь обход → сбой одной записи обрывает фиксацию остальных (записанные до неё остаются); `job.forEach` даёт UoW на каждую запись.
- Отбор «что пора обработать» `if`-ом в Job → выборка порта или метод-вопрос Ar.
- Репозиторий бросил `ServiceUnavailable` ([repo.md](./repo.md)) — `warn` без стека: на загрузке прогон отвечает `SERVICE_UNAVAILABLE`, на записи обхода она идёт в `failed`, обход продолжается. Отказ, который шаг вернул сам (`Err(SERVICE_UNAVAILABLE)`, в том числе от `this.call`), — `error` на каждую запись (D-180).
- Репозиторий в базе модуля: `found` на негодной записи роняет прогон ещё до `job.forEach`, и не обработана ни одна — выборку для задания бери `foundReadable` ([module-store.md](./module-store.md) §3).
- `Date.now()` внутри цикла → `this.now()`; порог — экспортируемая константа.

## 6. Как тестировать

Что и сколько — строка «Job» пирамиды ([testing.md](../reference/testing.md) §3). Как: отбор и сбой одной записи — прогоном `handle(Trace.forJob(...))` с отчётом и `logger`; соотношение расписания и порогов — через экспортируемые константы. Репозиторий — фейк порта ([task.repo.fake.ts](../../src/testing/example/backend/todo/task/task.repo.fake.ts)): выборку задаёт тест присваиванием, сбой записи — `failOn(uuid)`.

## 7. Запуск по расписанию

Планировщик — часть фреймворка (`dmg-core/app`), приложение его собирает и запускает (D-71).

- **Вход.** `new InProcJobScheduler({ api, modules, clock, logger, store?, startDelayMs? })`: `api` — `Pick<ApiApp, 'runJob'>`, `modules` — Def подключённых модулей, задания берутся из их `jobs`; `store` — история прогонов (`JobRunRepo`), по умолчанию `MemoryJobRunRepo` (живёт до рестарта). Порт — `JobScheduler { start(): void; stop(): Promise<void> }`: повторный `start()` без `stop()` — исключение; `stop()` снимает таймеры, новых прогонов не начинает — и стоящих в очереди тоже (`info` «Прогон job '…' не начат: остановка», отметка прежняя) — и разрешается после идущего прогона и записи его истории (D-149); `start()` до разрешения `stop()` — исключение с подсказкой `await stop()`. Перевзвод из синхронного обработчика — по очереди, отказ — в лог (D-149, «Подъём»).
- **Время — `Timestamp`** (мс UTC, D-34): `JobSchedulePlanner.nextRunAfter(schedule, after): Timestamp`, `JobRunRepo.getLastRunAt(name): Promise<Timestamp | undefined>`; `Date` — только внутри календарной арифметики (`Date.UTC`, `getUTC*`).
- **Ключ истории — `def.name`** задания: два задания с одним именем в `modules` — ошибка конфигурации в `start()`.
- **Догон упущенного.** Расписание считается от фактического конца прогона; упущенный запуск выполняется один раз через стартовую задержку `DEFAULT_START_DELAY_MS` (3 мин), сколько бы ни пропущено; `runAtStart` без истории — тоже через неё. Не начатый из-за остановки догоняется по прежней отметке; отметки нет (первый прогон) или история в памяти и процесс перезапущен — в следующий срок, `runAtStart` — через задержку.
- **Прогоны по одному** (D-164). Прогоны всех заданий одного планировщика идут по очереди: следующий начинается после конца прошлого и записи его истории и читает уже записанное. Порядок — по срабатыванию таймеров; задание на порядок не полагается (на догоне — порядок `modules` и `jobs`, при общем сроке расписания он не обещан). Тик во время своего прогона пропускается, сроки за время ожидания — один прогон. Мимо очереди — прямой `runJob`, действия людей, реакции на события прогона, второй планировщик и второй процесс: там гонку, кроме прогонов того же задания (пункт ниже), держат API-06 и версия агрегата. Своя очередь над `runJob` не нужна.
- **Одно задание за раз** (уточнение D-164). Одно и то же задание в одном приложении одновременно идёт один раз, откуда бы ни позвали: прямой `runJob` при идущем прогоне расписания (и наоборот, и второй планировщик над тем же приложением) дожидается конца идущего — с любым исходом — и идёт сам: начатый раньше повода мог его не увидеть. Второй процесс и прямые вызовы разных заданий друг друга не ждут. **Цена:** прогон расписания, который ждёт такое же прямое, для планировщика начат и занимает его очередь — остальные задания ждут вместе с ним, а `stop()` дожидается обоих и записи истории. Поэтому зависший прямой прогон, когда подойдёт срок того же задания, останавливает всё расписание: внешнему вызову внутри задания — свой срок. Задание, которое из своего `run` ждёт `runJob` самого себя, зависнет.
- **Долгий и зависший прогон** держит остальные и `stop()`: предела внутри нет. Дольше 10 мин — `warn` «Прогон job '…' идёт дольше 10 мин: остальные задания ждут»; при разовом зависании выход — рестарт, не начатые выполнит догон; повторяется — зависший снова идёт раньше объявленных после него, и рестарт не поможет: нужен срок вызову или отдельный планировщик. Внешнему вызову задания — свой срок. Долгое независимое задание — его модуль в отдельный `InProcJobScheduler` (те же `api` и `store`); `start()` и `await stop()` — обоим.
- **Длинная задержка.** Взвод дольше ≈ 24,8 суток (предел таймера 2^31−1 мс) — по частям: `monthlyAt` и длинный `interval` ждут своего срока.
- **История прогонов** — порт `JobRunRepo { getLastRunAt(name): Promise<Timestamp | undefined>; setLastRunAt(name, at): Promise<void> }`: планировщик читает её до первого взвода и ждёт записи после каждого прогона. Файловая реализация пишет через `JsonFile` (D-118), без своей схемы «временный файл и `rename`»; хранилище одно на все задания — записи по очереди, иначе после простоя снимки нескольких заданий обгоняют друг друга:

  ```ts
  private writing = Promise.resolve();
  setLastRunAt(name: string, at: Timestamp): Promise<void> {
    this.lastRuns = { ...this.lastRuns, [name]: at };
    const snapshot = { version: 1, lastRuns: this.lastRuns };
    this.writing = this.writing.catch(() => {}).then(() => this.file.write(snapshot));
    return this.writing;
  }
  ```

  Чтение — один раз, кешем-обещанием (`this.loaded ??= this.file.read().then(…)`), и запись ждёт его: ленивое чтение после записи не затрёт снимок.

  Не читается — `warn` и план «без истории»; не пишется — `warn`, задание живёт.
- **Остановка процесса** (выкатка): по `SIGTERM` и `SIGINT` (его шлёт pm2) — `await scheduler.stop()`, затем `await off()` (отписка из `ApiApp.subscribe()`), затем выход; тогда не обрываются посреди записи ни задание, ни реакции на его события. Подробнее — [event-reaction.md](./event-reaction.md#9-повторы-и-порядок).
- **Остановка в тесте.** Уборка теста сборки: `await app.stop()` (или `await world.stop()`), затем ожидание шины (`SettlingBus.delivered()` над боевой шиной, `settled()` мира), затем удаление каталога данных — иначе реакция на событие прогона пишет в удалённый каталог.
- **Сбой прогона.** `Err` из `runJob` и исключение — `logger.warn` источника `job-runner`; `lastRunAt` пишется всё равно, чтобы рестарт не зацикливал догон.
- **Сдвиг часов.** Таймер о нём не знает — зови `runDueJobs()` у запущенного планировщика.
  - **Когда звать.** После `setNow` в тесте и после сдвига часов приложения в dev-режиме: метод доступен боевому коду. В проде часы не двигают — звать незачем.
  - **Что прогоняет.** Задания с наступившим сроком — по одному, в порядке `modules` и `jobs`; за несколько пропущенных окон — один прогон. Часы сдвинули во время прогона — `runDueJobs()`, позванный после сдвига (пока прогон идёт или уже кончился), даёт ещё один прогон.
  - **Чего ждёт и что бросает.** Прогонов и записи истории. Сорванное — отказ, исключение или `failed > 0` — одним исключением в конце; сбой записи истории — только `warn`. Реакций на события прогона не ждёт — следом `await world.settled()`. Не запущен — исключение.
  - **Ограничения.** Из самого задания не звать — зависнет. `stop()` посреди вызова не начинает остальные (их догонит следующий старт — «Догон упущенного»). Догон и `runAtStart` после `start()` наступают через `startDelayMs` по часам приложения: до того `runDueJobs()` их не прогонит. Таймер идёт по часам машины, а часы теста стоят: «ещё не наступило» проверяй с запасом до срока в минуты, а не в миллисекунды — иначе таймер сработает, и задание пойдёт по кругу.
  - **Пример.** В мире тестов планировщик запускаешь ты — в `start`, остановку возвращаешь оттуда же.

  ```ts
  const w = await TestWorld.create({
    app: (ports) => {
      const app = new App(env, ports);
      const { clock, logger } = ports;
      const jobs = new InProcJobScheduler({ api: app.api, modules, clock, logger });
      return { app, jobs };
    },
    at,
    start: ({ app, jobs }) => {
      const unsubscribe = app.start();
      jobs.start();
      return async () => {
        await jobs.stop();
        await unsubscribe();
      };
    },
  });
  w.setNow(w.time('T+1d'));
  await w.app.jobs.runDueJobs();
  await w.settled();
  ```

  Образец целиком — [app-jobs.test.ts](../../src/testing/example/runners/assembly/app-jobs.test.ts).
- Реализация — `src/app/job/`, тесты рядом: `job-schedule-planner.test.ts`, `scheduled-job-runner.test.ts`, `in-proc-job-scheduler.test.ts`, `run-due-jobs.test.ts`.
