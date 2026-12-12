# Бриф Ф6. Образец Job с `this.call`

## 1. Цель и режим
В учебном `todo` (`src/testing/example`) есть Job, зовущий UC модуля `users` через `this.call` по `calls`, с тестом; `docs/guides/job.md` ссылается на него (кр. 13). Сейчас образца вызова из Job нет — гайд показывает `fetch` UC. Режим: новое поведение образца.

## 2. Границы
Трогаем: `src/testing/example/` — Def и реализация Job, тест, `TodoModuleDef.jobs`, `todoMap.jobs`, порт `TaskRepo` (+ фейк, JSON-репозиторий, `RepoContract`), smoke модуля; тесты графа и CLI, что держат состав эталона (`graph/**`, `cli/query-text.test.ts`) — только ожидания; `docs/guides/job.md`. Не трогаем: `JobFromDef`, планировщик, домен `users`.

## 3. Было → станет
- **Было:** единственный Job `archiveDoneTasks` — без `calls`; вызов чужого модуля из Job — только словами гайда.
- **Станет:** Job `releaseInactiveAssignees` — «Вернуть задачи неактивных исполнителей»: раз в сутки (`dailyAt` 04:00 UTC, после архивации) сверяет исполнителей открытых задач с `users`. Догон реакции `releaseRemovedUserTasks`: событие `user.removed` пропущено или реакция сорвалась — задача не остаётся за удалённым.
  1. Def: `scans: [TaskArDef]`, `calls: [GetUserUcDef]` (у `getUser` есть `'system'` — D-43), `emits: [TaskEvents.unassigned]`.
  2. `run`: выборка `tasks.findOpenAssigned()` → `job.forEach` → `this.call(GetUserUcDef, { userId: assigneeId }, this.caller, job.trace)`; `Err` — ответ шага как есть (запись сбойная, ERR-06); решение — правило домена `TaskRules.rules.assigneeActive` над ответом (как в `assignTask`, API-01): `ok` — без изменений; отказ — `task.unassign(this.now())` и `uow.register`.
  3. Исполнитель задачи — геттер Ar `assigneeId(): string | undefined` (если его нет): Job не читает снимок.

## 5. Контракты
- `TaskRepo.findOpenAssigned(): Promise<TaskAr[]>` — открытые задачи с исполнителем (статус — вопрос Ar `isOpen`, как у прочих выборок); фейк и `TaskJsonRepo` — одинаково, сверка — запрос в `RepoContract`.
- `ReleaseInactiveAssigneesJobDef` — экспорт из `platform/domain/todo/index.ts`; `ReleaseInactiveAssigneesJob` — в `todoMap.jobs`.

## 7. Случаи
1. Две открытые задачи: исполнитель активен и неактивен → снят только неактивный, событие `todo.task.unassigned` с прежним `assigneeId`; отчёт `{ processed: 2, failed: 0 }`; вызов `users` — `SystemCaller` задания, след прогона.
2. Повторный прогон после снятия — выборка без снятой задачи, записей и событий нет (API-06).
3. `users` отказал (`USER_NOT_FOUND`) по одной задаче → она не тронута, остальные обработаны, `failed: 1` и лог источника задания.
4. Сбой записи одной задачи (`failOn`) → остальные сняты.
5. `RepoContract`: `findOpenAssigned` — открытая с исполнителем да; без исполнителя, `done`, `archived` с исполнителем — нет.
6. Smoke модуля: `runJob(ReleaseInactiveAssigneesJobDef)` на настоящем репозитории и фасаде `users`.

## 8. Критерии приёмки фазы
Кр. 13; тест Job зелёный, мутанты: без вызова правила (снимать всех), без `register`, `Err` вызова проглочен — убиты; гейт фазы. Правила: API-01, API-06, MAN-04/05, MAN-13, D-43, TST-07.

## 9. Документы
`job.md`: § 1 — образец вызова — новый Job вместо `fetch` UC; § 3 — строки Def, реализации, теста. `docs:impact` по путям правки.

## 13. Риски, решено без человека
- Новый Job, а не `calls` у `archiveDoneTasks`: архивации не нужен ответ `users`, вызов был бы натянут.
- Тесты графа и CLI держат состав эталона — меняются ожидания (ещё один Job, ребро `calls`); снимки поставки не трогаются, если их нет.
- N задач одного исполнителя — N вызовов `getUser`: образец простоты; кеш ответов — решение продукта, гайд не обещает.
