# Хранилище за репозиторием не ответило — `SERVICE_UNAVAILABLE`

**Вид:** фича. **Масштаб:** малая работа. **Откуда:** agora R-159 (open-school), [DISC-137](../../../docs/roadmap/discussion.md); держит выпуск «Потоков в polis» школы.

**Слово на работу:** Нурболат, терминал, 2026-12-28, дословно: «что у тебя? есть запросы которые надо бы сделать, при это желательно без конфликтов с web.» Перед этим ему трижды предложен порядок R-159 → R-156 → R-139; прямого ответа о порядке нет. Читаем так: запросы делать, начать с этого. Выпуск и push — отдельным «да».

## Рамка

- **Боль.** Репозиторий школы читает часть записи из polis. polis молчит — человек видит «Внутренняя ошибка», экран с `catches: [SERVICE_UNAVAILABLE]` отказ не ловит, перезапуск соседа выглядит в журнале дефектом школы.
- **Что будет.** Репозиторий бросает исключение ядра с именем сервиса; UC, задание и реакция отвечают `SERVICE_UNAVAILABLE { service }`, в логе — `warn` без стека. Остальные исключения — как сейчас.
- **Граница.** Только чтение: `save` школы в polis не пишет (R-159, ответ 2026-12-28). Две фиксации в одном UC и их лог — отдельно, DISC-138. Пауза после сбоя — DISC-117.
- **Слома нет** — предположительно патч `0.34.x`, пара `dmg-ui` остаётся `0.63.0`.
- **С web не пересекается:** ветка `web-app` меняет в `dmg-core` только `work/`. В `work/index.md` при слиянии возможен конфликт, его разбирает `dmgweb`.

## Где в коде

- Образец — `VersionConflict` (`src/app/uow/repository.ts`): бросает репозиторий, экспорт — `src/app/index.ts`.
- `UseCaseFromDef.handle` (`src/app/use-case/use-case-from-def.ts`) — `catch` переводит всё в `SERVER_INTERNAL`.
- `runLogged` (`src/app/system/run-logged.ts`) — то же у заданий и реакций; любой отказ там пишется `error`.
- `CommandReplay` после отказа отпускает запрос; читатель шины повторяет реакцию при `internal`, это годится и здесь.

## Форма (D-180)

**Имя — `ServiceUnavailable`**, как `VersionConflict` → `VERSION_CONFLICT`: класс называется по коду отказа. Лежит рядом с ним (`src/app/uow/repository.ts`), экспорт — `dmg-core/app`.

```ts
// сосед ответил отказом связи: причину транспорт уже записал в `warn`
throw new ServiceUnavailable(res.error.payload.service);
// свой клиент бросил исключение: причина — в журнал
throw new ServiceUnavailable('polis', error instanceof Error ? { cause: error } : undefined);
```

`service` — имя внешнего модуля, как у `HttpCommandTransport`; есть `Err` соседа — берётся из его payload. `cause` — только `Error`: `DomainError` — простой объект, в журнале стал бы `[object Object]`. Пустое имя не проверяем: отказ в конструкторе подменил бы сбой соседа багом; `cause: undefined` — то же, что без неё.

1. **Кто переводит.** Одна функция `src/app/system/caught.ts` вместо двух одинаковых `catch` (`UseCaseFromDef.handle`, `runLogged`): `ServiceUnavailable` → `SERVICE_UNAVAILABLE { service }` и `warn`; прочее — как сейчас, со своим текстом лога у UC и у системной операции.
2. **Лог** — `warn`, «Сервис недоступен: <service>», meta — `serializeError` без `stack`; `cause` там — только текст причины.
3. **При фиксации — тот же отказ.** Кто бы ни бросил, ответ один: описание кода уже говорит «исполнена ли команда — неизвестно», а `SERVER_INTERNAL` не сказал бы больше. Записанное до сбоя видно в `writes` лога операций.
4. **Потеря событий — никогда не `ServiceUnavailable`.** Агрегаты записаны, а outbox события не принял — это `SERVER_INTERNAL` и `error` со стеком, кто бы что ни бросил. Два места в UoW: сбой самого outbox этим классом заворачивается в обычный `Error` с `cause` (прочие его исключения — как есть); после сбоя `save` классом `ServiceUnavailable` отказ outbox всегда даёт `AggregateError` (`withOutboxFailure`), а не ложится в `cause`.
5. **Задание и реакция** — тоже `warn`, как обещано школе. В обходе `forEach` запись идёт в `failed`, обход продолжается. Реакция на своё событие при сбое его теряет, как и сейчас: след — в логе операций; об этом строка гайда.
6. **Возвращённый `Err(SERVICE_UNAVAILABLE)` не трогаем:** у задания и реакции он остаётся `error`. Сюда же — отказ UC, который задание или реакция позвали через `this.call`: сам UC напишет `warn`, но `runLogged` следом — `error`, у обхода — на каждую запись. Уровень для всех продуктов патчем не меняем; школе сказать прямо, два уровня у одного сбоя — строкой в DISC-117.
7. **Вне операции — без правок.** `inbox.claim` идёт через `runLogged` и переводится сам. `replay.claim` и `remoteModule` — не репозитории, остаются `SERVER_INTERNAL`. **Резолвер вызывающего перевод не закрывает:** он может читать репозиторий через UC (образец — `getUser`), получить честный `SERVICE_UNAVAILABLE` и бросить обычный `Error` — человек увидит «Внутренняя ошибка» на каждом действии. Здесь — строка гайда, решение — DISC-139.

**Отвергнуто:** `Result` в порте репозитория — ломает каждый порт и каждый `load`; `StorageUnavailable` — второе слово для того же отказа; признак «временный» на любом исключении — отказ без имени сервиса; `SERVER_INTERNAL` при фиксации — второе правило ради случая, которого по гайду быть не должно.

**Что сломано:** ничего. **Подъём:** свой класс исключения заменить на `ServiceUnavailable`. Кто начал бросать: HTTP-клиенты продукта увидят в `service` имя его соседа, а не самого продукта, и своего `warn` транспорта не получат.

## Бриф

Случаи (тест раньше кода, красный — по делу):

| # | Случай | Итог |
|---|---|---|
| 1 | UC: репозиторий бросил в `load` | `SERVICE_UNAVAILABLE { service }`; один `warn` без `stack`, `error` нет; запись лога операций с этим кодом |
| 2 | то же с `cause` | текст причины в meta, стека нет |
| 3 | UC: `save` второго агрегата бросил при фиксации | тот же отказ; первый — в `writes`, его события ушли |
| 4 | то же, и outbox отказал | `SERVER_INTERNAL`, `error`, в журнале видны оба сбоя; с `cause` и без него |
| 4а | все `save` прошли, outbox бросил `ServiceUnavailable` | `SERVER_INTERNAL`, `error`; записанное — в `writes` |
| 4б | второй `save` — `VersionConflict`, outbox бросил `ServiceUnavailable` | `SERVER_INTERNAL`, `error` |
| 5 | реакция бросила | тот же отказ, `warn`; доставка снята (`release`), повтор исполняется |
| 6 | задание: бросила загрузка | `Err(SERVICE_UNAVAILABLE)`, `warn` |
| 7 | задание: бросила одна запись обхода | `failed` 1, остальные обработаны |
| 8 | прочее исключение; возвращённый `Err(SERVICE_UNAVAILABLE)` у реакции | как сейчас: `error` |
| 9 | команда с `requestId`, отказ, повтор | исполняется снова |

**Документы:** D-180 в `decisions.md`; `repo.md` — когда бросать, что `Err` соседа переводит в исключение сам репозиторий, из `save` в чужой сервис не писать, из `stored` — не читать; что писать в `service`; завёрнутый в другой `Error` остаётся `SERVER_INTERNAL`; резолвер вызывающего; `errors-result.md` § 2, § 3; `concepts/errors.md` — схема и п. 4; `external-service.md` § 4; `event-reaction.md` (строка о `SERVER_INTERNAL`; потеря своего события) и `job.md` — им же в `covers:` `src/app/system/**`; `CHANGELOG.md`, «Готовится»; JSDoc `handle`, `runLogged`, `JobFromDef.handle`; прочие — по `docs:impact`. DISC-137 закрыть, DISC-117 дополнить.

**Критерий:** `bun run check` зелёный; случаи 1–9 — тестами; `docs:impact --check` по сдаче.

## Ход

Форма — Opus high; реализация — Sonnet medium, тест раньше кода; ревью — Opus medium. Гейт — `check` под `flock "$HEAVY_RUN_LOCK"`; `e2e` — если тронут каркас, CLI или поставка. Школе в R-159 — имя класса, когда форма готова.

## Журнал

- 2026-12-28, база: `check` на `e44d0e9a` — 6884 теста, 0 падений, ≈ 59 с. Первый прогон ложно покраснел: `bun` под нагрузкой дописал в stderr «Slow filesystem detected», `main-init-provider.test.ts` сверяет stderr дословно.
- 2026-12-28, проверка формы (platform-architect, отдельная комната, Opus high): возврат, 8 находок, приняты все — потеря событий (п. 4), `cause`, резолвер (DISC-139), `this.call`, `covers:`, `service`, `stored`, плохие значения.
- 2026-12-28, ревью фазы (reviewer, Opus medium, отдельная комната): возврат только по документам, код принят; 6 находок, приняты все. Поломок руками 12, поймано 11 — двенадцатая, экспорт, закрыта.
- 2026-12-28, повторный взгляд ревьюера на правки (`81dc4202`): принято; просил показать в гайде, от чьего имени звать, — сделано.
- 2026-12-28, проба гайда: см. «После пробы гайда» в сдаче.

## Сдача

**Статус:** готово. `ServiceUnavailable` (`src/app/uow/repository.ts`, экспорт `dmg-core/app`), перевод — `src/app/system/caught.ts`, два места в `src/app/uow/unit-of-work.ts`; D-180; DISC-137 снята, DISC-117 дополнена.

**Отступления:**

- Кроме случаев брифа — три теста UoW: outbox бросил `ServiceUnavailable` с `error` в контексте и без (`unit-of-work.store.test.ts`), `save` и outbox отказали вместе (`unit-of-work.test.ts`). Причина: путь с базой модуля случаи 1–9 не проходят, а случай 4 `mutate` не видит.
- Текст обёртки outbox — «UoW: outbox не принял события: <сообщение>»: форма его не задаёт, а без сообщения в `AggregateError` не был бы виден сбой outbox.
- Коммитов несколько, первый из кодовых включает D-180: без записи реестра pre-commit (`docs --check`) не пропускает ссылки на неё в коде.
- `verified` — в `layer-access.md`, `use-case.md`, `module-store.md`; после ревью — и в `docs/concepts/errors.md`: предупреждение `docs:covers` о `src/kernel/errors/**` погасила правка листа, ревьюер сверил его с кодом — разошёлся бы только текст `UNAUTHORIZED`, лист его не приводит.

**Проверки:**

- `bun run check` на `5fcd42fb` — код 0, 6899 тестов, 0 падений. База: 6884 теста.
- Красные до кода — 11 тестов (после исправления импорта `TaskAr` в тесте).
- `bun run e2e` — не запущено: каркас, CLI и состав поставки фаза не правит.

**Случаи:** все в тестах. Зелёные до кода — 4 «с причиной», 4б и 8: нынешний код уже отвечал `SERVER_INTERNAL` и `error`. Поломка руками — в `UnitOfWork.put` `if (!(error instanceof ServiceUnavailable)) throw error;` → `throw error;`: упали 4а и 4б (`use-case-from-def.test.ts`, 2 из 86). У 4 «с причиной» своей поломки нет: при занятом `cause` `AggregateError` давало и прежнее правило. Случай 8 — характеризация. Тест UoW «save бросил ServiceUnavailable, затем сбой outbox» написан после кода: краснеет от снятия строки `!(error instanceof ServiceUnavailable) &&` — мутант убит вторым прогоном.

**Все ли крайние случаи:** по форме — да. Без своего теста: `inbox.claim`, бросивший `ServiceUnavailable` (тот же `runLogged`, ветвления нет). **Лишних тестов нет:** каждый держит своё — загрузка, причина, фиксация без базы и с базой, отказ outbox, реакция, задание, отсев повторов.

**docs:impact** (`bun run docs:impact` по изменённым `src/`):

- docs/concepts/aggregate-lifecycle.md — обновлён: `AggregateError` и обёртка outbox.
- docs/concepts/errors.md — обновлён: схема и п. 4.
- docs/concepts/uc-path.md — обновлён: п. 6.
- docs/guides/event-reaction.md — обновлён: § 3, § 8, `covers:`.
- docs/guides/job.md — обновлён: § 5, `covers:`.
- docs/guides/layer-access.md — не затронут, потому что перехват исключений не описывает; `verified`.
- docs/guides/module-store.md — не затронут, потому что сбой outbox после фиксации по-прежнему `error` в лог, а не отказ; `verified`.
- docs/guides/repo.md — обновлён: «Часть записи из другого сервиса».
- docs/guides/use-case.md — не затронут, потому что порядок шагов и `errors` прежние; `verified`.

Вне перечня обновлены: docs/reference/errors-result.md § 2, § 3; docs/guides/external-service.md § 4; docs/decisions.md; docs/roadmap/discussion.md; CHANGELOG.md. Искали по `SERVER_INTERNAL`, `SERVICE_UNAVAILABLE`, `VersionConflict`, `runLogged`, `DISC-137`.

**Места правки:** `catch`, переводящий исключение операции, был в двух местах — `UseCaseFromDef.handle` и `runLogged`, оба зовут `caught`. `CommandReplay`, `replay.claim`, `remoteModule`, резолвер — без правок (форма, п. 7).

**Пробелы:**

Выживших по делу нет. Первый прогон (`73c0f6f2`): 1 выживший, `unit-of-work.ts:380` — ложный (ловит случай 4, его тест вне графа `mutate`), закрыт тестом UoW; второй (`c610351f`): 21 мутант, убито 20, выжило 0, отсеяно типами 1 — [mutations.md](./mutations.md).

**Сомнения:**

- `dmg-core/app/sqlite` и JSON-репозиторий сами `ServiceUnavailable` не бросают и тестом с настоящей базой его не проверяли: `commitToStore` пропускает прочие исключения `store.commit` как есть. Альтернатива не нужна, сигнал.
- `outbox`, бросивший `ServiceUnavailable`, в `AggregateError` виден только текстом сообщения: `serializeError` не разворачивает `errors`. Так было и раньше для любого сбоя.

**После ревью (правил менеджер):** раздел `repo.md` переписан — образец проходит `tsc`, прочие отказы соседа, откуда клиент и от чьего имени звать (готового пути нет — DISC-140), молчание соседа в тесте; `external-service.md` § 4 — однозначно; экспорт `ServiceUnavailable` держит `job-from-def.test.ts` (импорт из `../index`).

**После пробы гайда:** агент без контекста (Sonnet medium, вход — `llms.txt`) собрал репозиторий и тест, код верен; 7 мест, где гадал. Закрыто в `repo.md` § 3, § 6 и `external-service.md` § 4: когда соседа зовёт операция, а когда репозиторий, полный вызов с `SystemCaller` и `Trace`, `dependsOn`, тест самого репозитория подменой `send`. Не закрыто: поля `testAppContext` в гайдах не названы — вне этой работы. Проба прошла после ревью, а не до него — отступление от [приёмки](../../../docs/product/processes/stages/acceptance.md).

**Хвосты:** четыре листа, отстававшие в `docs:covers --strict` до фазы, сверены менеджером с 2026-12-28: `guides/errors.md` — сменился только текст `UNAUTHORIZED`, лист его не приводит; `guides/layer-code.md`, `guides/layer-review.md`, `reference/example.md` — сменились сроки учебных тестов шины, листы о них не говорят. `verified` обновлён.
