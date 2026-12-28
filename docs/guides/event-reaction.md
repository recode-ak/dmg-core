---
covers:
  - src/domain/contracts/event-reaction-def*.ts
  - src/app/reaction/**
  - src/app/events/inbox.ts
  - src/app/events/in-proc-event-bus.ts
  - src/app/events/outbox.ts
  - src/app/system/**
verified: 92d5cc6
---

# Event reaction — гайд

**Назначение:** реакция модуля на событие — контракт `<N>ErDef = EventReactionDef.define(...)` (`<domain>/<m>/<a>/er/<n>.er.ts`) и реализация `<N>Er extends ReactionFromDef` (`<backend>/<m>/<a>/er/<n>.er.ts`).

---

## 1. Когда применять

- Свой агрегат меняется в ответ на событие своего или чужого модуля (`on` — Def события из `contract.ts` владельца; события внешнего модуля, D-37). Действие вызывающего — UC ([use-case.md](./use-case.md)).
- Событие другого приложения реакция получает так же, а доставляет его шина между приложениями: слушать соседа — [external-events.md](./external-events.md).
- ER техничен (API-01): загрузить → отдать домену → `uow.register`. Что менять — домен: метод Ar для одного агрегата, DCS для нескольких ([repo.md](./repo.md), DOM-06).
- Вызывающего нет: база строит `SystemCaller` этой ER без человека, `Trace.fromEvent` (причина — событие). Policy нет, `callers` нет.
- Чужой модуль — только `this.call` по Def из `calls` (UC с `'system'` в `callers`, D-43).
- Внешний слой (бот, web-UI) реагирует не ER, а `EventSubscriber` (`dmg-core/app`): Def, отсева повторов и своей записи в oplog нет; вызывающего выбирает обработчик, UC — через `api.dispatch` со следом события (D-98). Повторная доставка вызывает обработчик повторно, и команда из него отсевом повторов не защищена — идемпотентность обеспечивает сам обработчик. Данные события в текст исключения не вставлять (он уходит в лог), payload с полями `F.sensitive` во внешний канал не пересылать как есть.

## 2. Команда

`dmg-core gen er <m>.<a> <имя> --write` — пара Def + реализация (теста-заготовки нет: у пустого `react` нет сценария), строка в `<M>ModuleDef.reactions` и в карте модуля. Заполнить: `label`/`description`, `on`, `touches`, `calls`, `emits`. Реакция, зовущая UC чужого модуля, — с `--calls <модуль>.<uc>`: `calls` и `this.call` — в заготовке, `dependsOn` — в паспорт по маркеру ([gen.md](../reference/gen.md)).

## 3. Устройство реализации

- Конструктор `(deps, module: typeof <M>ModuleDef)` → `super(<N>ErDef, deps, module)`.
- Наследник пишет только `react(event, uow, caller, trace)` → `Result<void, …>` (вспомогательные `private`-методы — по месту). Фиксацию UoW после `Ok`, `logger.error` отказа, перехват исключения (`SERVER_INTERNAL`; `ServiceUnavailable` репозитория — `SERVICE_UNAVAILABLE` и `warn`, [repo.md](./repo.md)) и запись в лог операций делает база — `try/catch` и `console.*` в ER нет.
- **Своё событие при сбое теряется** — и при `SERVICE_UNAVAILABLE`: шина процесса повторно его не доставляет, след — в логе операций. Нужен повтор — это Job; у события соседа есть попытки и сверка ([external-events.md](./external-events.md)). Возвращённый `Err(SERVICE_UNAVAILABLE)`, в том числе от `this.call`, пишется `error` (D-180).
- `caller` и `trace` передаются в `this.call` как пришли — цепочка следа продолжается.
- Регистрация агрегата вне `touches` и событие вне `emits` — сверка UoW по Def: исключение в test/dev, в production — `warn` (ERR-07).
- **Идемпотентность.** Повторную доставку того же `eventId` своей шиной отсекает порт `Inbox` (D-47). **У события соседа отсева нет:** читатель зовёт реакцию мимо `Inbox` и помнит пройденное сам, так что после смерти процесса или отката копии она исполнится снова. Повтор того же факта — с тем же или новым `eventId` — забота домена: агрегаты уже в конечном состоянии, их операции возвращают `ok` без изменений или пропускаются по ответу Ar; ER статусы не сравнивает.
- «Вопрос → ответ»: если решению нужны данные чужого модуля, DCS отдаёт вопрос (вход UC), ER задаёт его через `this.call` и передаёт ответ обратно в DCS; пустой вопрос — без вызова.
- Подписка — `ModuleFromDef.subscribe()` на шине приложения; `<N>Er.subscribe(bus)` напрямую — только в тестах.
- Когда исполняется реакция — [§ 8](#8-порядок-реакций).

## 4. Образец

- [release-removed-user-tasks.er.ts (Def)](../../src/testing/example/platform/domain/todo/task/er/release-removed-user-tasks.er.ts): `on: [UserEvents.removed]` (событие модуля `users` из его контракта), `touches: [TaskArDef]`, `emits` — `archived` и `unassigned`.
- [release-removed-user-tasks.er.ts (реализация)](../../src/testing/example/backend/todo/task/er/release-removed-user-tasks.er.ts): одна выборка `findActiveByParticipant` → `TaskReleaseDcs.release(this.now())` → `uow.register` каждой изменённой задачи.
- [task-release.dcs.ts](../../src/testing/example/platform/domain/todo/task-release.dcs.ts): решение по каждой задаче принимает её Ar; повтор ничего не меняет.
- [release-removed-user-tasks.er.test.ts](../../src/testing/example/backend/todo/task/er/release-removed-user-tasks.er.test.ts): один сквозной сценарий через DCS — обе группы задач (выборка по удалённому пользователю, записано и опубликовано) и повтор события (`expectIdempotentReaction` из `dmg-core/testing`); ветки решения — в тесте DCS.

## 5. Чеклист правил

- API-01 — в ER нет `if` по state, статусу, виду цели; ветвление только по ответу домена.
- API-02 — запись через `uow.register`, ручного `save`/`publish` нет.
- API-05 — реализация наследует `ReactionFromDef`, свойства Def не повторяются (MAN-09).
- MAN-04 — публикуются только события из `emits`; MAN-05 — ER трогает только `touches`, каждый `this.call` покрыт `calls`.
- MAN-13 — `touches` — агрегаты своего модуля; чужой модуль меняется только его фасадом или событием.
- DOM-06 — батч по нескольким агрегатам — DCS, не цикл с решениями в ER.
- DOM-17 — ER не читает `snapshot()`/`view()` ради решения; спрашивает Ar.
- ERR-06 — каждый `Err` домена и `this.call` возвращается явно; исключение — только сбой.

## 6. Типичные ловушки

- ER делит агрегаты по полям через `snapshot()` → метод Ar и DCS.
- Две выборки и склейка по uuid в ER → одна выборка порта под потребителя.
- Вызов чужого модуля в цикле по агрегатам → один батч-UC владельца.
- `Date.now()`, `throw`, `console.error` → `this.now()`, `Result`, лог базы.
- Сохранение части агрегатов до сбоя вызова → UoW фиксирует только после `Ok`: отказ любого вызова — ничего не записано.
- `<A>Events.<e>.make` в ER при изменении своего агрегата → событие порождает Ar; ER строит событие только для факта без мутации.

## 7. Как тестировать

Что и сколько — строка «ER» пирамиды ([testing.md](../reference/testing.md) §3). Как: вызовы фасадов — `StubFacade.received`, сбой чужого UC — `answer` с ошибкой; лог — `MemoryLogger` и `MemoryOperationLog` из `testAppContext()`; повтор события — `expectIdempotentReaction`; ветки решения — в тестах DCS ([task-release.dcs.test.ts](../../src/testing/example/platform/domain/todo/task-release.dcs.test.ts)); репозиторий — фейк порта ([task.repo.fake.ts](../../src/testing/example/backend/todo/task/task.repo.fake.ts)), ответ `find*` — присваиванием в тесте. Образец — [release-removed-user-tasks.er.test.ts](../../src/testing/example/backend/todo/task/er/release-removed-user-tasks.er.test.ts).

## 8. Порядок реакций

На это место ссылаются «Риски» брифа ([tech-lead](../product/people/tech-lead.md), «Порядок событий»).

- **UC не ждёт реакций.** При фиксации UoW события уходят в `Outbox`; `InProcOutbox` отдаёт их `InProcEventBus`, а шина зовёт обработчики, **не дожидаясь** их. Что раньше — ответ UC или конец реакции, — не гарантировано: не опирайся ни на то, ни на другое; в тесте доставку ждут явно (`AwaitingBus.delivered()`, [testing.md](../reference/testing.md)).
- **Что видит человек до реакции.** Состояние после UC, но до ER: чтение сразу после ответа (экран, следующий запрос) показывает агрегаты, которые реакция ещё не изменила. Бриф называет такие места: что человек увидит в промежутке и годится ли это; не годится — изменение входит в саму операцию (метод Ar, DCS, вызов фасада владельца из UC), а не в реакцию.
- **Порядок обработчиков** — порядок подписки, но обработчики не ждут друг друга: на порядок завершения двух реакций одного события не опирайся.
- **Сбой реакции** не отменяет UC: записанное UC остаётся, сбой — в `logger.error` шины или в лог базы ER (`error`, у `ServiceUnavailable` — `warn`). Кто чинит пропуск (повтор, ручной запуск, долг) — тоже в «Риски» брифа.
- **Событие другого приложения** идёт не шиной издателя: `FeedReader` зовёт реакции по одной и ждёт каждую, затем подписчиков ([external-events.md](./external-events.md)). Отдать своё событие соседу — [external-events-publish.md](./external-events-publish.md); свой брокер — у проекта.
