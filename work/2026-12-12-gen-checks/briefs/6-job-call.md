# Бриф Ф6. Образец Job с `this.call`

## 1. Цель и режим
В учебном `todo` (`src/testing/example`) есть Job, зовущий UC модуля `users` через `this.call` по `calls`, с тестом; `docs/guides/job.md` ссылается на него (кр. 13). Сейчас образца вызова из Job нет — гайд показывает `fetch` UC. Режим: новое поведение образца.

## 2. Границы
Трогаем: `src/testing/example/` — Def и реализация Job, тест, `TodoModuleDef.jobs`, `todoMap.jobs`, DCS `AssigneeReleaseDcs`, порт `TaskRepo` (+ фейк, JSON-репозиторий, `RepoContract`), геттер `TaskAr.assigneeId` (и `GetTaskAssigneeUc` на нём); тесты графа и CLI, что держат состав эталона (`graph/**`, `cli/query-text.test.ts`) — только ожидания; `docs/guides/job.md`. Не трогаем: `JobFromDef`, планировщик, домен `users`.

## 3. Было → станет
- **Было:** единственный Job `archiveDoneTasks` — без `calls`; вызов чужого модуля из Job — только словами гайда.
- **Станет:** Job `releaseInactiveAssignees` — «Вернуть задачи неактивных исполнителей»: раз в сутки (`dailyAt` 04:00 UTC, после архивации) сверяет исполнителей открытых задач с `users`. Догон реакции `releaseRemovedUserTasks`: событие `user.removed` пропущено или реакция сорвалась — задача не остаётся за удалённым.
  1. Def: `scans: [TaskArDef]`, `calls: [GetUserUcDef]` (у `getUser` есть `'system'` — D-43), `emits: [TaskEvents.unassigned]`.
  2. `run`: выборка `tasks.findOpenAssigned()` → `job.forEach` → `this.call(GetUserUcDef, { userId: assigneeId }, this.caller, job.trace)`; `Err` — ответ шага как есть (запись сбойная, ERR-06); решение — DCS домена `AssigneeReleaseDcs(task, ответ).release(this.now())` (API-01, DOM-06): неактивный и назначенный именно ему — `unassign`, `true`; иначе `false`; Job регистрирует изменённую.
  3. Исполнитель задачи — геттер Ar `assigneeId: string | undefined`, вопрос `isAssigned()`: Job и выборки не читают снимок. Задача без исполнителя в выборке — исключение (запись сбойная, DOM-13), не тихий успех.

## 5. Контракты
- `TaskRepo.findOpenAssigned(): Promise<TaskAr[]>` — открытые задачи с исполнителем (статус — вопрос Ar `isOpen`, как у прочих выборок); фейк и `TaskJsonRepo` — одинаково, сверка — запрос в `RepoContract`.
- `ReleaseInactiveAssigneesJobDef` — экспорт из `platform/domain/todo/index.ts`; `ReleaseInactiveAssigneesJob` — в `todoMap.jobs`.

## 7. Случаи
1. Две открытые задачи: исполнитель активен и неактивен → снят только неактивный, событие `todo.task.unassigned` с прежним `assigneeId`; отчёт `{ processed: 2, failed: 0 }`; вызов `users` — `SystemCaller` задания, след прогона.
2. Повторный прогон после снятия — выборка без снятой задачи, записей и событий нет (API-06).
3. `users` отказал (`USER_NOT_FOUND`) по одной задаче → она не тронута, остальные обработаны, `failed: 1` и лог источника задания.
4. Сбой записи одной задачи (`failOn`) → остальные сняты.
5. `RepoContract`: `findOpenAssigned` — открытая с исполнителем да; без исполнителя, `done`, `archived` с исполнителем — нет.
6. DCS: неактивный — снят; активный, ответ о другом пользователе — без изменений; архивная — `TASK_ARCHIVED`.

## 8. Критерии приёмки фазы
Кр. 13; тест Job зелёный, мутанты: без вызова правила (снимать всех), без `register`, `Err` вызова проглочен — убиты; гейт фазы. Правила: API-01, API-06, MAN-04/05, MAN-13, D-43, TST-07.

## 9. Документы
`job.md`: § 1 — образец вызова — новый Job вместо `fetch` UC; § 3 — строки Def, реализации, теста. `docs:impact` по путям правки.

## 13. Риски, решено без человека
- Новый Job, а не `calls` у `archiveDoneTasks`: архивации не нужен ответ `users`, вызов был бы натянут.
- Тесты графа и CLI держат состав эталона — меняются ожидания (ещё один Job, ребро `calls`); снимки поставки не трогаются, если их нет.
- N задач одного исполнителя — N вызовов `getUser`: образец простоты; кеш ответов — решение продукта, гайд не обещает.
- Smoke модуля не трогаем: D-127 — один `runJob` на модуль; проводку вызова фасада держит сборка приложения.
- Правило `assigneeActive` — допуск назначения; повод к снятию — DCS, а не отказ правила (ревью Ф6, находка 1).

## 14. Сдача
- **Сделано** (`1ae1190`, правки `2f73a6c`): Job `releaseInactiveAssignees` (Def — `calls: [GetUserUcDef]`, `emits: [TaskEvents.unassigned]`, `dailyAt` 04:00 UTC), реализация «выборка → `this.call` → `AssigneeReleaseDcs` → `register` изменённой»; DCS `AssigneeReleaseDcs`; `TaskRepo.findOpenAssigned` (фейк, JSON, `RepoContract`); `TaskAr.assigneeId`, `isAssigned()`; `GetTaskAssigneeUc` на геттере; `job.md` § 1, § 3, § 6; `repo-contract.md`.
- **Отступления:** решение — DCS, а не правило `assigneeActive` (ревью, находка 1); smoke модуля не тронут (D-127).
- **Проверки:** тест Job — 5, DCS — 4, `RepoContract` — +2 сценария; мутанты: без DCS-решения, без `register`, `register` всегда, `Err` проглочен, время 0, тихий успех без исполнителя — убиты; «чужой `from`» — эквивалентный; гейт — 3264 pass, e2e ok.
- **Удалённых тестов нет**, кроме теста фильтра фейка (дубль `RepoContract`, TST-09).
- **Сомнения:** нет.
