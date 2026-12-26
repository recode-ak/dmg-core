# Бриф Ф1а. UoW и порт базы

## Цель и режим

Операция, чьи репозитории стоят в одной базе модуля, пишет изменённые агрегаты и их события **одним** вызовом `store.commit`. Сама база — Ф1б; здесь порт и UoW, база в тестах — поддельная. Критерии рамки 2, 9, 11.

Режим: путь с базой — новое поведение, ритм по одному; путь без базы — поведение сохраняется, прежние тесты зелёные **без единой правки**.

## Границы

- **Да:** `src/app/uow/repository.types.ts` (порты), `src/app/uow/unit-of-work.ts`, `src/app/uow/repository.ts` и `src/app/index.ts` (экспорт), `src/app/operation/operation-from-def.ts` (`createUow`), тесты рядом, `docs/concepts/aggregate-lifecycle.md`.
- **Нет:** SQLite, `Outgoing`, `FeedRoutes` (Ф1б); `SqliteRepository`, `RepoContract` (Ф1в); `VersionedRepository`, `InProcOutbox`, `MemoryRepo` — ни строки; гайды (Ф4а).
- **Признак для поиска мест** — «отката нет», «не атомарна», «события записанных до него»: `grep -rnE "Отката|не атомарн|записанн(ых|ые) до" docs src --include=*.md --include=*.ts`. Правится то, что говорит об UoW вообще; о JSON-хранилище — остаётся.

## Было → станет

| | Без базы (как было) | С базой |
|---|---|---|
| запись | `repo.save` по одному | один `store.commit(writes, events)` |
| устарел N-й | записаны и опубликованы прежние | не записано ничего, `VERSION_CONFLICT` |
| сбой записи | исключение; события прежних уходят | исключение; `Outbox` не зван, `writes` и `published` пусты |
| сбой `Outbox` | исключение фиксации | `Ok`, `error` в лог; `writes` и `published` полны |

## Что уже есть

- Регистрация, сверка `emits`, конверты, патч записи — в `unit-of-work.ts`; журнал операций берёт `published` и `writes` у UoW (`src/app/oplog/operation-run.ts:62`).
- Исключение и в production, мимо `onViolation`, — образец `readOnly` в `register`.
- Продукты `UnitOfWork` сами не создают, полей `store` и `writeOf` у их репозиториев нет: поиск по polis, open-school, open-users, u7-dev, dmg-ui, 2026-12-26 — 0.
- Свой второй способ фиксации не заводим: один `commit()` с развилкой на два закрытых метода.

## Контракты

`dmg-core/app`, рядом с `Repository`:

```ts
/** База модуля: записи и события фиксации — целиком или никак. */
type ModuleStore<W = unknown> = {
  commit(writes: readonly W[], events: readonly EventEnvelope[]): Promise<void>;
};
/** Репозиторий в базе модуля. `writeOf` готовит запись, не исполняя. */
type StoredRepository<A, W = unknown> = Repository<A> & {
  readonly store: ModuleStore<W>;
  writeOf(ar: A): W;
};
```

- `commit` при расхождении версии бросает `VersionConflict` — сказать в описании типа.
- `UnitOfWorkContext` прибавляет `error?: (message: string, error: unknown) => void` — «куда сообщить о сбое `Outbox` после записи в базу; без поля — исключение». `createUow` передаёт `logger.error(def.name, message, …)`; само исключение — в `meta`, через `serializeError`, как у соседей.
- `register(ar, repo)` — сигнатура прежняя.

**Регистрация.** Есть `store` и `writeOf` — репозиторий с базой; нет обоих — без. Проверки ниже — после `readOnly`, MAN-13 и `touches`, до пропуска повторной регистрации; всегда исключение, `onViolation` не зовётся.

| Что | Текст |
|---|---|
| есть только `store` или только `writeOf` | `UoW: репозиторий <агрегат>: нужны оба, store и writeOf` |
| базы у агрегатов разные | `UoW: агрегаты <A> и <B> — в разных базах: одной фиксацией их не записать` |
| у одного база есть, у другого нет | `UoW: агрегат <A> — в базе модуля, <B> — нет: одной фиксацией их не записать` |

База сравнивается по ссылке. Тексты видит разработчик; видимых человеку фраз нет.

**Фиксация с базой,** по порядку:

1. Конверты всех агрегатов, сверка с `emits` — как сейчас.
2. Изменённые — те, у кого `storedVersion !== version`; `writeOf` каждого, в порядке регистрации. Бросил — исключение наружу, базу не звали.
3. Нет ни изменённых, ни событий — `Ok`, базу не зовём. Иначе `store.commit(writes, events)` — ровно один раз; порядок событий — порядок регистрации.
4. `VersionConflict` — `VERSION_CONFLICT` с агрегатом и uuid из исключения. Прочее — наружу как есть.
5. После записи: патч (до `markStored`), `markStored`, `writes`, `published` — у всех.
6. `outbox.put(events)`, если события есть. Бросил — `ctx.error` и `Ok`.

Описания в коде (`UnitOfWork`, `commit`, `published`) приводятся к двум путям: `published` — события записанных агрегатов.

## Случаи

Файл — новый `src/app/uow/unit-of-work.store.test.ts`; поддельная база — в нём же или в `*.test-kit.ts`: копит вызовы `commit`, умеет бросить заданное. Прежний `unit-of-work.test.ts` не открываем на запись.

1. Два агрегата, событие у каждого: один `commit`, две записи, события в порядке регистрации; `save` не зван; `Outbox` получил ту же партию **после** `commit`.
2. Один изменён, другой загружен без изменений: пишется один; `writes` — один.
3. Все без изменений и без событий: ни `commit`, ни `outbox.put`.
4. Новый агрегат без мутаций — пишется.
5. `VersionConflict` на втором: `Err(VERSION_CONFLICT)` с его uuid; `writes`, `published` пусты; `storedVersion` обоих прежний; `Outbox` не зван.
6. Прочее исключение `commit` — то же самое исключение наружу; остальное — как в 5.
7. `writeOf` бросил — исключение, `commit` не зван.
8. Незаявленное событие — исключение до `writeOf` и `commit`.
9. `Outbox` бросил: `Ok` с событиями, `error` один, `writes` и `published` полны, `storedVersion` сдвинут. Без `ctx.error` — исключение `Outbox`, записанное видно в `writes` и `published`.
10. Повторный `commit` после изменения — патч от записанного состояния; повторная регистрация — одна запись.
11. Каждая строка таблицы регистрации; каждая — и с `onViolation`: всё равно исключение, обработчик не зван. Разные базы — в обоих порядках для «есть / нет».
12. Через настоящий `ApiApp` или UC (уровень `operation-from-def.test.ts`): `Outbox` бросил после записи — ответ `Ok`, запись журнала операций содержит событие и `writes`, в логе одна `error` с именем операции. То же в режиме production: разные базы — исключение, а не `warn`.
13. Тип: репозиторий с узким `W` принимается `register` без приведения; `Repository` без базы — тоже.

Повторно не проверяем: MAN-13, `touches`, `readOnly`, состав конверта — закреплены прежним файлом.

**Мутации** — да: новая логика ветвлений. `dmg-core mutate --base <коммит до фазы> --tests <файлы uow и operation-from-def>`, отчёт — вне репо или по листу сдачи.

## Критерии приёмки

- Все случаи зелёные; красный до кода наблюдали: `store` не читается, зовётся `save`.
- `git diff <коммит до фазы> -- src/app/uow/unit-of-work.test.ts` — пусто.
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0.
- `src/app/uow` не знает о SQLite: `grep -rn sqlite src/app/uow` — пусто.
- Применимые правила: MAN-13, MAN-14, CODE целиком, TST-03…05, TST-08…10.

`e2e` не нужен: CLI, каркас и состав поставки не меняются; новые типы входят в прежний вход.

## Документы

- `docs/concepts/aggregate-lifecycle.md` — фиксация двумя путями и «После сбоя» для каждого; место факта — здесь.
- `docs/decisions.md` — не трогаем: сноски у D-15 и D-47 — вместе с D-178, Ф4а.
- Остальные из `bun run docs:impact` (`caller.md`, `uc-path.md`, `repo.md`, `use-case.md`) — прочесть; неверным стало — поправить строкой, иначе «не затронуто, потому что…» в сдаче. Гайд о базе — Ф4а.
- Из `docs/` на `work/` ссылкой не ссылаться.

## Данные, доступ

Триггеров нет: порт и память. В `error` о сбое `Outbox` значений полей события быть не должно — только имена событий и исключение.

## Комнаты

Одна комната фазы: тесты и код, Sonnet medium. Ревью — отдельная, Opus medium.

## Риски и решённое без человека

- Репозиторий продукта с посторонним полем `store` получит исключение. Поиск — 0; текст называет, чего не хватает.
- Без `ctx.error` сбой `Outbox` — исключение, а не тишина: так его увидит тот, кто собрал UoW руками.

## Вопросы

Нет.

## Сдача

**Статус:** готово.

**Сделано:**

- `src/app/uow/repository.types.ts` — `ModuleStore`, `StoredRepository`; экспорт — `repository.ts`, `src/app/index.ts`.
- `src/app/uow/unit-of-work.ts` — проверки базы при регистрации; один `commit()` с развилкой на `commitToStore` и `commitOneByOne`; `error` в контексте.
- `src/app/operation/operation-from-def.ts` — `createUow` передаёт `error` в `logger.error` с `serializeError`.
- Тесты: новый `src/app/uow/unit-of-work.store.test.ts` (случаи 1–11, 13), случай 12 — в `src/app/operation/operation-from-def.test.ts`.

**Отступления:**

- Ритм — не по одному, а группами: 1–4, 5–8, 9 с двумя соседними, 11, 12.
- Сверх случаев: «записи без событий — outbox не зван», «события без изменённых агрегатов — commit с пустыми writes», повторная регистрация того же агрегата репозиторием без базы.
- Вне перечня «Да»: `docs/reference/errors-result.md` (две строки об UoW вообще — по признаку поиска) и `docs/reference/oplog.md` («между `save` и `markStored`» стало неверным).
- В `@see` метода `commit` добавлен новый файл тестов.

**Проверки:**

- `bun test src/app/uow src/app/operation src/app/oplog` — 424 pass, 0 fail.
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0, тесты 6385 pass, 0 fail, 30 с; повторён менеджером после его правок (первый прогон был красным: ссылка reference → concepts в `errors-result.md`, убрана).
- `git diff 45ea63f -- src/app/uow/unit-of-work.test.ts` — пусто; `grep -rn sqlite src/app/uow` — пусто.
- bun run e2e — не запущено: по брифу не нужен, CLI, каркас и поставка не меняются.

**Красные до кода:** 1–4 (`store` не читается, зовётся `save`), 5, 9, 11. Зелёные сразу — 6–8, 10, случаи без событий и изменённых, случай 12 про production, 13 (проверка типом). Поломки руками: любое исключение `commit` проглочено — упали 5 и 6; проглочено исключение `writeOf` — 7; сверка `emits` после `commit` — 8; снят пропуск повторной регистрации — 10; патч после `markStored` — 10 (патч); разные базы уходят в `onViolation` — 11 и 12 (production).

**Места правки:** `grep -rniE "отката|не атомарн|записанн(ых|ые) до" docs src --include=*.md --include=*.ts`. Исправлены `docs/concepts/aggregate-lifecycle.md`, `docs/reference/errors-result.md`, описание `UnitOfWork`. Оставлены: `docs/guides/job.md:41` (гайды — Ф4а), `docs/decisions.md:342` и `:419` (по брифу — Ф4а), `src/testing/example/platform/domain/todo/task-completion.dcs.ts:10` (пример на JSON), имена тестов `unit-of-work.test.ts` (путь без базы).

**Документы (`bun run docs:impact`):**

- docs/concepts/aggregate-lifecycle.md — обновлён.
- docs/concepts/caller.md — не затронут, потому что об UoW там только запрет записи из query, он прежний.
- docs/concepts/uc-path.md — не затронут, потому что фиксацию описывает ссылкой на жизненный цикл, сказанное верно для обоих путей.
- docs/guides/repo.md — не затронут, потому что репозиторий с базой появится у платформы в Ф1б–Ф1в, гайд — Ф4а.
- docs/guides/use-case.md — не затронут, потому что порядок шагов UC и `uow.register` прежние.
- docs/guides/events.md — не затронут, потому что о сбое outbox в нём ничего нет.
- docs/guides/event-reaction.md — не затронут, потому что события уходят в `Outbox` при фиксации у обоих путей; «outbox в хранилище — у проекта» (раздел 8) верно до Ф1б, правится в Ф4а.
- docs/concepts/errors.md — обновлён (ревью, № 2).
- docs/reference/errors-result.md, docs/reference/oplog.md — обновлены.
- docs/concepts/domain.md — не затронут, потому что в `aggregate.ts` изменён только комментарий `markStored`.
- docs/guides/aggregate.md — не затронут, потому что причина та же.

**Крайние случаи:** по таблице брифа закрыты все. **Лишние тесты:** нет — у каждого своя ветка.

**Мутации:** `dmg-core mutate --base 45ea63f --tests` (`unit-of-work.store`, `unit-of-work`, `repository`, `operation-from-def`), отчёт вне репо. 54 мутанта: убито 52, отсеяно типами 1, выжил 1 — снят `readonly` в типе параметра `commitOneByOne` (шум).

**Пробелы:** закрыты. В первом прогоне выжил разделитель имён событий в тексте `error` — закрыт тестом сбоя outbox с двумя событиями. Ревью нашло ещё один: `writeOf` без `this` репозитория не ронял ничего (мутатор такого не делает) — закрыт проверкой в поддельном репозитории, поломка роняет 10 тестов.

**Сомнения:**

- `src/app/events/outbox.ts`, описание `Outbox`: «сбой `put` — исключение фиксации» неверно для пути с базой. Файл вне «Границ»; правку внёс менеджер в этой фазе, как и слово «база» о `baselineState` в `aggregate-lifecycle.md`: рядом с базой модуля оно двусмысленно.
- Бросающий `ctx.error` выйдет исключением после записи. У `createUow` это логгер; обёртка — код на случай, которого не было.

**После ревью** ([отчёт](../reviews/1a-uow-store.md)): возражения 1 и 2 исправлены; замечания 3 и 4 — тексты; № 1 — запрет повтора описан у `commit`, правило ожидания и № 6 — в плане § 3; № 2 и 5 правки не требуют.
