# Бриф Ф3а. Вход в реакции

## Цель и режим

Читателю (Ф3б) есть куда отдать чужое событие: реакции зовутся по одной и мимо `Inbox`, подписчики — `deliver` шины; сверка не идёт дважды сразу. Режим — новое поведение, ритм пачкой; у `handle` реакции и `publish` — поведение сохраняется, их прежние тесты не правятся. Истории US-A1 (основа), US-A4; критерии — [план](../plan.md) § 4 → Ф3а; решения — план § 3 «Решено для исполнителей» → Ф3а, § 1 № 1, 2, 7 (действуют); [форма](../form.md) §§ 2, 4, 7. Комната одна.

## Границы

- **Да:** `src/app/events/`, `reaction-from-def.ts`, `module-from-def.ts`, `api-app.ts`, `job-from-def.ts`, `src/app/feed/feed.types.ts` (тип `FeedApi`), `src/app/index.ts`, шины `src/testing/`, `event-bus-contract.ts` и `test-envelope.ts` (новые), `src/testing/index.ts`, `docs/guides/job.md` § 7, D-164 в `docs/decisions.md`, документы по `docs:impact`.
- **Нет:** `FeedReader`, `Published`, закладка, этапы (Ф3б); сверка (Ф3в); `follows` и провод; домен и `arch`; гайды по ленте и `CHANGELOG` (Ф4б).
- **Места старого знания** («второй вызов `runJob`», «задание идёт дважды», «шина не ждёт», «своя реализация `EventBus`»): `grep -rnE "Мимо очереди|идёт дважды|шло бы дважды|прямой .?runJob|второй вызов|не дожидаясь|implements EventBus|bus\.subscribe\(" src docs --include=*.ts --include=*.md`. Найдено по делу: `job.md` § 7, D-164 «Мимо очереди» — правятся; TSDoc `InProcEventBus`, `MemoryBus` и `event-reaction.md` § 8 — про `publish`, остаются; `bus.subscribe` в `ReactionFromDef` — получает признак, в `EventSubscriber` — без него.

## Было → станет

| Было | Станет |
|---|---|
| шина только `publish`, ждать доставку нечем | `deliver` ждёт всех подписчиков, кроме реакций |
| реакция — только `handle` (занимает `Inbox`) | ещё `ApiApp.react` — без отсева повторов |
| прямой `runJob` идёт рядом с идущим тем же заданием | дожидается его и идёт сам |
| тест собирает конверт руками | `testEnvelope` |

## Что уже есть

- `Lock` (`src/app/uow/lock.ts`): отказ задачи очередь не рвёт.
- `ReactionFromDef.execute` — фиксация, журнал, `runLogged`.
- Образец набора — `event-feed-contract.ts` (`scenarios()` и `describe()`).
- Нет: `git grep -nE "deliver\(|reactionsTo|testEnvelope|eventBusContract|FeedApi" src` — `deliver` только частный метод `InProcEventBus`.

## Контракты

```ts
// EventBus
deliver(envelope: EventEnvelope): Promise<void>;
subscribe(def, handler, as?: 'reaction'): () => void;
// dmg-core/app; ApiApp implements FeedApi
type FeedApi = {
  readonly defs: readonly AnyModuleDef[];               // в порядке сборки
  reactionsTo(event: string): readonly OperationRef[];
  react(reaction: OperationRef, envelope: EventEnvelope): Promise<Result<void, DomainError>>;
};
// ReactionFromDef — то же, что handle, без Inbox
handleUnclaimed(event): Promise<Result<void, DomainError>>;
// dmg-core/testing
testEnvelope<D extends AnyEventDef>(event: D, payload: EventOf<D>['payload']): EnvelopeOf<D>;
eventBusContract(kit: { name; open(): { bus; published? }; delivers: boolean }): { describe(); scenarios() };
```

- `deliver` зовёт помеченных событием имени в порядке подписки, не дожидаясь друг друга, и разрешается после всех. `InProcEventBus` — сбой в лог той же записью, что у `publish`, не бросает. `MemoryBus` — ждёт всех, бросает первую ошибку. `AwaitingBus` — ошибку отдаёт `delivered()`. `SettlingBus` — внутренней шине. `RecordingBus` — ничего. `deliver` в `published` не пишет. `ReactionFromDef.subscribe` помечает.
- `reactionsTo`: модули в порядке сборки, внутри модуля — порядок подписки (карта `reactions`). Незнакомое имя — пусто.
- `react` — журнал и лог те же, что у `handle`; `Inbox` не трогает. `defs` — те же объекты Def.
- Задание: замок на экземпляре `JobFromDef`; разные задания друг друга не ждут. След — вызывающего, время записи прогона — начало прогона, а не вызова.
- `testEnvelope`: `name` и `payload` как у `make`; `eventId` у каждого вызова свой uuid; `occurredAt` — `TEST_NOW`; поля не по схеме — исключение с путями.

**Неверное объявление:**

| Что | Отказ или случай |
|---|---|
| `subscribe(…, 'other')`; `react` без конверта | `tsc` (`@ts-expect-error`) |
| `react`: модуль не подключён, реакции нет, вид не `eventReaction`, событие не из её `on` | отказ промиса с исключением, как `runJob` |
| своя `EventBus` без `deliver` | `tsc` («Что сломано», Ф4б) |
| `testEnvelope`: поле не того типа или пропущено | `tsc` и исключение |
| задание из своего `run` зовёт себя | зависнет; сказать в `job.md` |

Видимых человеку фраз нет.

## Сохраняемое поведение

`publish` всех шин; `handle` и `subscribe` реакции; `runJob` одиночный, пустой прогон; очередь и `stop()` планировщика (D-149, D-164).

## Случаи

- **Контракт шины** на пяти (`event-bus-contract.test.ts`): `deliver` дождался всех; помеченных не позвал; чужое имя не позвал; сбой одного не лишает остальных и `deliver` всё равно их дождался; `publish` зовёт и тех и других; отписка снимает помеченного; `deliver` в `published` не пишет. `delivers: false` — `publish` запомнен, `deliver` никого не зовёт и не пишет.
- **Своё у шин:** `InProcEventBus.deliver` — записи лога на бросок и отказ, порядок подписки, снимок; `MemoryBus` — первая ошибка; `AwaitingBus` — `deliver` не бросает, `delivered()` бросает.
- **Реакция:** `subscribe` помечен (`deliver` мимо, `publish` зовёт); `handleUnclaimed` дважды — два исполнения, `Inbox` не занят.
- **`ApiApp`:** порядок `reactionsTo` — сборки, а не фабрик на входе; незнакомое имя; `react` дважды с одним `eventId` исполняет дважды, `handle` — один; отказ реакции — `Err`, запись журнала и `error`; отказы из таблицы; `defs`.
- **Задание:** два `handle` — одновременно один, исполняются оба; отказ и бросок первого второго не отменяют; разные задания идут вместе.
- **`scheduler.stop()`**, пока прогон расписания ждёт прямой того же задания: разрешается после обоих и записи истории; стоящий в очереди планировщика не начат.
- **`testEnvelope`:** поля и уникальный `eventId`; не по схеме — исключение.

Не проверяем повторно: фиксацию и события реакции (тесты `handle`), очередь `Lock`.

**Мутации** нужны: ветвления. Набор контракта не мутируется.

## Критерии приёмки

План § 4 → Ф3а «Приёмка» и «Красный». `bun test src/app src/testing` — 0 fail. Поломки руками: `deliver` не ждёт; зовёт помеченных; реакция без признака; `react` через `Inbox`; замок на класс, а не на экземпляр; замка нет; `reactionsTo` в порядке фабрик.

## Документы

`job.md` § 7 — «одно задание за раз» и «Мимо очереди»; D-164 — уточнение; `testing.md` — `eventBusContract`, `testEnvelope`, `deliver`. Остальное — `bun run docs:impact`.

## Доступ и риски

`react` обходит отсев повторов: зовёт его только читатель, сам держащий «пройдено». Зависшая реакция `deliver` не держит — помеченных он не ждёт; зависший подписчик держит: срок 60 с — у читателя (Ф3б). Зависшее задание держит и прямые вызовы того же задания. Вердикты — план «Вердикты».

## Сдача

**Статус:** готово, `92d5cc6`.

- `deliver` и признак `'reaction'`: `event-bus.ts`, `in-proc-event-bus.ts`, `memory-bus.ts` (`RecordingBus`, `MemoryBus`), `awaiting-bus.ts`, `settling-bus.ts`; `event-bus-contract.ts` (новый), на пяти шинах.
- `ApiApp.defs`, `reactionsTo`, `react`: `api-app.ts`, `module-from-def.ts`, `ReactionFromDef.handleUnclaimed`; тип `FeedApi` — `feed.types.ts`, экспорт `dmg-core/app`.
- Одно задание за раз: `Lock` в `job-from-def.ts`; `job.md` § 7, D-164.
- `test-envelope.ts` (новый); оба новых — в `src/testing/index.ts`.
- Тесты: `api-app-reactions.test.ts`, `job-one-at-a-time.test.ts`, `event-bus-contract.test.ts`, `test-envelope.test.ts`; дописаны блоки в тестах `in-proc-event-bus`, `memory-bus`, `awaiting-bus`, `reaction-from-def`. Прежние случаи не правились.

**Отступления:**

- имя входа реакции — `handleUnclaimed`: `react` занят шагом наследника;
- сверх «Контрактов» публичны `ModuleFromDef.reactionsTo`, `react` и `ReactionFromDef.listensTo` — через них идёт `ApiApp`;
- `testEnvelope` берёт пути замечаний из `issues` (`use-case/admission.ts`) — как у входа, без значений;
- в наборе шины на случай больше: чужое имя события `deliver` не зовёт.

**Проверки:**

- красные до кода: `bun test src/app src/testing` — 36 fail и 2 файла не загрузились (`test-envelope`, `api-app-reactions`); случаи `publish` и очереди планировщика — прежнее поведение, зелёные и до кода;
- `flock "$HEAVY_RUN_LOCK" bun run check` — код 0: 6119 pass, 0 fail (`lint`, `tslint`, `docs:check`, `docs:covers` — в нём);
- `bun run e2e` на дереве `92d5cc6` — код 0, 15 с; `bun run docs:covers --strict` — код 0 после отметок `verified: 92d5cc6` у документов из `docs:impact`.

**Места старого знания** (команда из «Границ», поиск повторён): правлены `job.md` § 7, D-164, `ReactionFromDef.subscribe`; оставлены TSDoc `in-proc-event-bus.ts` и `memory-bus.ts`, `event-reaction.md` § 8 — про `publish`, он прежний; `event-subscriber.ts` — подписчик без признака по смыслу.

**Поломки руками** (каждая возвращена), все красные: `deliver` не ждёт; зовёт помеченных (боевая и `MemoryBus`); реакция без признака; `SettlingBus` и `AwaitingBus` теряют признак; `publish` мимо реакций; `react` через `Inbox`; замка нет; замок на класс; очередь рвётся отказом; `reactionsTo` и `defs` в обратном порядке; `testEnvelope` без проверки. Случаи «отказ первого» и `stop()` дополнены проверкой числа одновременных прогонов до кода замка: без неё они были зелёными.

**Крайние случаи:** перечисленные в «Случаях» закрыты. **Лишние тесты:** удалённых нет.

**Мутации** ([отчёт](../mutations.md), `--base 46bfa2f`, по одному файлу): 45 мутантов, выжил 1, отсеяно типами 4; после замены в `test-envelope.ts` выживших нет. Набор контракта не мутировался; `job-from-def.ts` мутантов не дал.

**Пробелы:**

- выживший по делу 1 (запасной путь в `testEnvelope`) — код убран;
- `job-from-def.ts` держат только поломки руками.

**docs:impact** (по изменённым и новым файлам):

- `docs/guides/job.md` — обновлён: § 7;
- `docs/reference/testing.md` — обновлён: `deliver` тестовых шин, `eventBusContract`, `testEnvelope`;
- `docs/reference/transport.md` — обновлён после ревью: `lost` без конца;
- `docs/concepts/aggregate-lifecycle.md` — не затронут, потому что доставка шиной и `Inbox` прежние; читатель — Ф4б;
- `docs/concepts/layers.md` — не затронут, потому что слои и сборка прежние;
- `docs/concepts/transport.md` — не затронут, потому что вход команд не менялся;
- `docs/concepts/uc-path.md` — не затронут, потому что путь команды прежний;
- `docs/guides/app.md` — не затронут, потому что сборка приложения не меняется; `FeedReader` — Ф4б;
- `docs/guides/event-reaction.md` — не затронут, потому что `handle` и `publish` прежние; повторная реакция читателя — Ф4б;
- `docs/guides/extract-module.md` — не затронут этой фазой: доставка между процессами — гайды Ф4б;
- `docs/guides/module.md` — не затронут, потому что модуль объявляется и собирается по-прежнему.

**Сомнения:**

- своя реализация `EventBus` теперь не собирается без `deliver` (`CountingBus` в тесте `dmg-ui`) — в «Что сломано» и «Подъём» Ф4б;
- прогон задания начинается с микрозадачи, а не синхронно в `runJob`, и у свободного задания тоже: тесты пакета не заметили, у продукта заметит только тест, читающий состояние сразу после вызова без `await`;
- `react` сверяет имя события с `on`, но не схему полей: разбор — у читателя (Ф3б);
- `testEnvelope` отдаёт поля как поданы: лишние не срезает — их режет читатель.

**После ревью** ([отчёт](../reviews/3a-reactions.md)): случаи на второе событие реакции, время записи ждавшего прогона, «не дожидаясь друг друга» в наборе шины — код был верен, каждый краснеет от поломки руками; `follows` — `lost` без конца на «было пусто», красный до кода; цена замка — в `job.md` и D-164; оговорки `testEnvelope` и `AwaitingBus`. На `c3ce56c`: `check` — код 0, 6126; `bun run e2e` — код 0; мутации `http-feed-source.ts` — 6, выживших нет; прочие правки кода — тесты и комментарии.

**Хвосты:** нет.
