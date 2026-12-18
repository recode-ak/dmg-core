# Бриф Ф1: остановка планировщика и мира

Шляпы: tech-lead ядра (`app/job`, `testing`), platform-architect («Совместимость»), test-designer. Триггеры data-keeper и security-auditor — нет (plan § 5).

## 1. Цель и режим

`stop()` планировщика и мира тестов возвращает обещание, которое разрешается после конца идущих прогонов и записи истории; история прогонов — асинхронный порт. Режим — новое поведение.

## 2. Границы

- Код: `src/app/job/job-run-repo.ts`, `job-scheduler.ts`, `scheduled-job-runner.ts`, `in-proc-job-scheduler.ts` и их тесты; `src/testing/test-world.ts`, `test-world.types.ts`, `test-world.test.ts`; каркас `init` — `src/cli/scaffold/app-sources.ts` (тест мира в шаблоне); пример — `src/testing/example/runners/assembly/app-world.test.ts`.
- Поиск мест по признаку: `git grep -n "getLastRunAt\|setLastRunAt\|JobRunRepo\|\.stop()" -- src docs` и `git grep -n "идущий прогон\|не прерывает\|снять реакции\|остановк" -- docs src`. Найдено до правки: `job.md` § 7 («Порт», «Параллельные прогоны»), `app.md:21`, `testing.md:66` («`stop()` — снять реакции»), JSDoc `job-scheduler.ts`, `in-proc-job-scheduler.ts`, `scheduled-job-runner.ts`, `test-world.ts`.
- Вне фазы: `JobFromDef`, `JsonFile`, формат файла истории, `AwaitingBus`.

## 3. Было → станет

| Было | Станет |
|---|---|
| `JobRunRepo.getLastRunAt(): Timestamp \| undefined`, `setLastRunAt(): void` | `Promise<…>` у обоих; `MemoryJobRunRepo` — `async` |
| `ScheduledJobRunner.start()` читает историю синхронно и взводит | `start()` синхронный: `started = true`, запускает чтение истории; взвод — после чтения, если всё ещё `started`; ошибка чтения — `logger.warn` (`job-runner`), план как «без истории» |
| `runOnce` пишет историю синхронно в `finally` | ждёт `setLastRunAt`; ошибка записи — `logger.warn`; следующий взвод — только если `started` |
| `stop(): void` — снять таймер, идущий прогон не ждать | `stop(): Promise<void>` — `started = false`, снять таймер; обещание идущего прогона (включая запись истории) или разрешённое; повтор — то же |
| `InProcJobScheduler.stop(): void` | `Promise<void>`: `Promise.all` по раннерам; до разрешения `start()` — исключение «дождитесь `stop()`» |
| `WorldSpec.start?: (app) => () => void`; `TestWorld.stop(): void` | `start?: (app) => () => void \| Promise<void>`; `stop(): Promise<void>` ждёт остановку; повтор — без ошибки |

## 4. Что уже есть

- Флаги `running`/`started`, `arm`, `planner` — `scheduled-job-runner.ts`; образец тестов — `scheduled-job-runner.test.ts` (`FakeJobApi` с `durationMs`, `waitFor`), `job-scheduler.fixture.ts`.
- Мир: `stopReactions` — `test-world.ts:57`, `:181-184`.
- Долг: DEBT-9 снимается фазой (`grep -n "DEBT-9" docs/roadmap/debt.md` — запись есть; признак уходит из Места).

## 5. Контракты

```ts
type JobRunRepo = {
  getLastRunAt(jobName: string): Promise<Timestamp | undefined>;
  setLastRunAt(jobName: string, at: Timestamp): Promise<void>;
};
type JobScheduler = { start(): void; stop(): Promise<void> };
// ScheduledJobRunner: start(): void; stop(): Promise<void>
// WorldSpec.start?: (app: A) => () => void | Promise<void>
// TestWorld.stop(): Promise<void>
```

Неверное использование → что будет:

| Как | Итог |
|---|---|
| реализация порта с синхронными методами | ошибка `tsc` у продукта (D-149 «Что сломано») |
| `stop()` без `await`, затем удаление каталога | гонка как прежде — гайд называет `await` |
| `stop()` без `await`, затем `start()` | исключение с подсказкой `await stop()` |
| `runJob` завис | `stop()` не разрешается — срок у менеджера процесса (гайд) |
| `stop()` во время чтения истории | взвода нет, обещание разрешается |
| `getLastRunAt` отказал | `warn`, взвод как без истории |
| `setLastRunAt` отказал | `warn`, следующий взвод идёт; `stop()` не отказывает |
| `stop()` дважды / без `start()` | разрешается, без ошибки |

## 6. Случаи

Уровень — модульные тесты (`bun:test`), ритм — по одному.

1. Runner: прогон идёт (`durationMs: 60`), `await stop()` — после разрешения `api.starts()` не растёт и история уже записана (`await store.getLastRunAt()` определён); красный: сейчас `stop()` возвращает `undefined`, история пишется после.
2. Runner: запись истории медленная (хранилище-обёртка с задержкой `setLastRunAt`) — `stop()` разрешается после записи; красный — тот же.
3. Runner: `stop()` без прогона и повторный — разрешается; `start()` после — прогоны идут.
4. Runner: `stop()` до конца чтения истории (медленный `getLastRunAt`) — прогонов нет.
5. Runner: `getLastRunAt` отказал — `warn` `job-runner` с именем задания, прогон по плану «без истории»; `setLastRunAt` отказал — `warn`, следующий прогон есть.
6. Существующие тесты — на `await` (история, `stop()` в `afterEach`).
7. Scheduler: `await scheduler.stop()` ждёт идущие прогоны всех заданий; после — стартов нет; `start()` до разрешения — исключение, после — запуск.
8. World: `start` возвращает асинхронную остановку — `await world.stop()` ждёт её; повтор — без второго вызова (существующий тест — на `await`).
9. Каркас `init` (шаблон теста мира) и пример — `await w.stop()`; `bun run e2e` зелёный.


Мутации — да: логика остановки и ветки отказов хранилища. `dmg-core mutate --base ab5937a --report work/works/2026-12-18-tests-stop-mutate/mutations.md` после гейта фазы.

## 7. Критерии приёмки фазы

- Случаи 1–9 зелёные; `bun run check` (`flock`) зелёный; `bun run e2e` зелёный.
- `git grep -n "DEBT-9" -- src docs` — только упоминания в D-149 и истории; запись в `debt.md` удалена.
- Правила: TST-08 (один уровень), ARC-12 (без временных обходов).

## 8. Документы

- `docs/guides/job.md` § 7: порт `JobRunRepo` асинхронный, реализация через `JsonFile` (образец строкой); `stop(): Promise<void>` ждёт идущие прогоны; **остановка процесса** — по `SIGTERM` `await scheduler.stop()`, затем выход; «Параллельные прогоны» — `start()` до разрешения `stop()` — исключение; зависший прогон держит `stop()`.
- `docs/guides/app.md:21` — «`await stop()` при остановке».
- `docs/reference/testing.md:66` — `stop()` мира — обещание, ждать в уборке.
- `docs/decisions.md` — D-149 в разделе «Вызовы, границы и проверки» (там D-71): что решено, *Почему*, *Отвергнуто* (`T | Promise<T>`, предел ожидания, `start()` асинхронный), версия `0.26.0`, *Что сломано*, *Подъём* (порт — `async`/`JsonFile`; `await` у `stop()` — `git grep -n '\.stop()'`: без `await` компилируется, `stop(); start();` — исключение в рантайме; `rescheduleJobs` — `async`; уборка тестов сборки — `SettlingBus.delivered()`; `dmg-ui` — peer). Снимает DEBT-9; заявка R-58.
- `bun run docs:impact <пути>` — каждый документ: обновлён или «не затронут, потому что».

## 9. Комнаты

Комната менеджера: шляпы test-designer и developer, ритм по одному. Ревью — отдельной комнатой после коммита фазы.

## 10. Риски

Флап — ждать обещание или `waitFor`, не `sleep`.

## Решено без человека

- Ошибка хранилища — `warn`, а не отказ `stop()` → остановка процесса не должна падать из-за истории; переиграть — `stop()` отклоняется первой ошибкой.

## Вердикты

- **tech-lead:** согласен — границы, контракты, поиск по признаку.
- **platform-architect:** согласен — форма порта, «Совместимость» (open-school `JobRunJsonRepo` — `tsc`; `dmg-ui` вызовов нет), «Подъём» в D-149.
- **test-designer:** согласен — случаи 1–9 покрывают критерии spec 1–4, красные названы.

## Сдача

(пишет исполнитель)
