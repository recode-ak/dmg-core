# Отчёт разведки dmg-core

Субагент Explore, Sonnet, 2026-12-24, `dmg-core` `653e22b`, школа `e3d607f5c`. Приглашение — `briefs/recon-core.md`. Координатором не перепроверен.

Пути ниже без префикса — от `/home/nur/dev/gis-expert/dmg/dmg-core/src`.

**1. JSON Schema**
- Строит `toJsonSchema`, `kernel/schema/json-schema.ts:31-39`: `typeMode: 'input'`, `errorMode: 'throw'`, `check`-действия игнорируются. Используется для входа и выхода UC (`domain/contracts/use-case-def.ts:160-161`), в `arch/def-checker.ts:104` (MAN-03), для payload ошибок и событий, для state.
- Выход тоже описан в режиме `input`.
- Проверено `bun -e`:
  - `transform` описывается как то, что принимает (`string`).
  - `brand`, `date`, `void` бросают исключение.
  - `F.uuid` даёт `format:"uuid"`, `F.day` — `format:"date"`, `F.timestamp` — `integer, minimum 0`; у всех есть `description`.
  - `required` заполнен. `additionalProperties:false` есть только у `v.strictObject`.
  - `$defs`/`$ref` появляются у `v.lazy`.
  - `variant` на верхнем уровне даёт `oneOf` без `type: object`.
  - `record` даёт `propertyNames` + `additionalProperties`.
- В схеме остаются `$schema` (draft-07) и нестандартные ключи из метаданных: `sensitive`, `secret`, `title`, `hint`, `examples`. `service` переносится, вероятно, так же, отдельно не проверял.
- Примет ли это API модели как `input_schema`, не проверял. На 48 операциях школы (см. ниже) верхний уровень везде `object`, `$ref` и `additionalProperties` нет.

**2. Диспетчер**
- `app/api-app/api-app.ts:46-51`: `dispatch<M, D>(module: M, command: Command<D>, caller: Caller<U>, trace: Trace): Promise<Result<OutputOf<D>, UseCaseErrorOf<D>>>`.
- `:61-66`: `dispatchByName<D>(module: string, command, caller, trace)` с тем же результатом. Команда — `{ uc, input, meta? }` (`use-case-def.ts:99-101`).
- Порядок шагов (`app/use-case/use-case-from-def.ts:312-334`): `callers` → ограничения заместителя → вход → `load` → Policy → `fetch` → rules → `execute` → выход.
- Отказы:
  - Неизвестный модуль или UC: `OPERATION_NOT_FOUND {module, uc}` (`api-app.ts:70`, `app/module/module-from-def.ts:162`).
  - Не тот вид вызывающего: `UNAUTHORIZED {callerKind}` (`admission.ts:16`).
  - Неверный вход: `INPUT_VALIDATION {issues:[{path,message}]}` (`admission.ts:50`).
  - Отказ Policy: `ACCESS_DENIED {rule, denyMessage}` (`use-case-from-def.ts:252`).
  - Исключение: `SERVER_INTERNAL` (`:181`).
- `load` идёт до Policy, поэтому его ошибка возвращается раньше отказа в доступе.
- Ответ диспетчера содержит объект ошибки с `label`. JSON даёт `UseCaseDef.serializeResult` (`use-case-def.ts:108`): `{ok:true,value}` или `{ok:false,error:{code,kind,payload}}` (`kernel/errors/error-def.ts:82`), без `label`.

**3. Caller и заместитель**
- Виды: `guest | user | delegate | system` (`kernel/caller/caller.types.ts:8`).
- Бот школы строит человека как `new UserCaller(subject)`: `/home/nur/dev/gis-expert/open-school/runners/assembly/src/open-school-caller-resolver.ts:102`. Канал идёт в `Trace.fromRequest({requestId, channel:{name}})`.
- Заместитель есть: `DelegateCaller(principal, actor, delegationId, readOnly)` (`caller.ts:225-236`). Субъект — `principal`, для `callers` он `user` (`:240`).
- `readOnly` запрещает команды: `if (person.readOnly && def.type === 'command')` → `UNAUTHORIZED reason:'readOnly'` (`app/use-case/admission.ts:34-38`). Проверяется и во вложенных вызовах. UC с `personal` заместителю закрыт совсем (`:28`).
- Заявку проверяет `DelegationCheck` через порт `DelegationStore.find` (`app/delegation/delegation-check.ts:30`, пара, срок, отзыв). Сам конструктор `DelegateCaller` хранилище не проверяет, это делает резолвер приложения (D-89).
- `actor` — субъект с `uuid`; отдельного вида «система за человека» среди `delegate` нет. `SystemCaller(from, origin)` — это операция приложения (`caller.ts:277`).
- В логе: `{kind:'delegate', subjectId, actorId, delegationId, readOnly}` (`caller.ts:251-258`). Лента пишет `X (через Y, только чтение)` (`app/oplog/operation-log-feed.ts:43-44`), фильтр по заместителю — `operation-log-reader.ts:188`.
- `DelegationStore` в сборке школы не нашёл (grep по `runners/assembly/src`).
- MAN-14: query вызывает только query. Запись из самого query фреймворк не запрещает (D-89, `docs/decisions.md:811` и далее, DEBT-2).

**4. Поля Def**
- `label`, `description`, `visible` (по умолчанию `false`) — `kernel/def/def.ts:36`.
- `callers`, `personal`, `exposed`, `policy` — `use-case-def.ts:61-64`.
- `visible` значит «виден пользователю приложения». `exposed` — «публичный контракт модуля» (D-94, `decisions.md:866-867`).
- D-94: «Только записываются: проверок и ветвлений по признакам в пакете нет». `exposed` читает только граф (`graph/domain/domain-provider.ts:111,140`), `visible` — граф и документы (`graph/docs/node-text.ts:54`). `personal` проверяет admission.
- `F.sensitive` и `F.secret` читают: маска лога (`app/oplog/record-mask.ts:116,139`), `field-diff`, тексты проблем ввода (`issue-text.ts`), документы графа (`mark-text.ts:47-48`). `F.secret` читает ещё `command-replay.ts:17`.
- `F.service` ничего не маскирует (`fields.ts:170`).
- Из ответа операции метки никто не вырезает: импорты `SensitiveMask` есть только в трёх перечисленных местах, `parseOutput` (`use-case-from-def.ts:297`) просто разбирает выход.

**5. Внешний сервис и зависимости**
- D-169 (`decisions.md:1217`): это модуль на dmg с `external: true`, `remoteModule` + `HttpCommandTransport`. Отказ связи — `SERVICE_UNAVAILABLE` (`kernel/errors/core-errors.ts:105`).
- Таймаут 3000 мс: `app/remote/http-command-transport.ts:68,86`. Повторов и редиректов нет.
- Порта для чужого API не на dmg нет. `docs/guides/external-service.md:15`: «для чужого API без манифестов — там порт и адаптер, как репозиторий».
- `dependencies`: `@dagrejs/dagre 3.1.5`. `peerDependencies`: `valibot ^1.5.0`, `@valibot/to-json-schema ^1.8.0` (`package.json:40-63`).
- Новая зависимость требует решения человека (`docs/product/people/common.md:64`, `developer.md:30`) и объявления в `package.json` (ARC-14).
- Отдельного правила про `fetch` не нашёл (grep по `docs`). В коде сетевой `fetch` только в HTTP-транспорте; `fetch` в UC — это шаг операции.

**6. Лог операций**
- Запись: `at, module, op, kind, caller, trace, input, result, events, writes, durationMs` (`app/oplog/operation-record.ts:30-53`).
- Вход пишется как пришёл, до схемы, с маской.
- У query выход не пишется, только размер: `{ok:true,size}` (`use-case-from-def.ts:184`, `operation-run.ts:236-237`). Ошибка пишется целиком.
- Место под канал есть: `trace.channel {name, visitorId?}` (`kernel/trace/trace.ts`, тип `TraceChannel`).
- Отсев на неизвестной операции происходит до UC, так что записи там, судя по коду, нет.

**7. Лимиты и хранение**
- Rate limit, квот и общего хранилища «ключ — значение» нет (grep `rate.?limit|throttl|quota|KvStore|KeyValue|лимит` по `src`).
- Порты хранения: репозитории (`app/uow/repository.ts`), `ReplayStore` (`app/replay/replay-store.ts`: `claim/complete/release`, TTL 24 ч, в памяти), `Inbox`, `Outbox`, `OperationLog`, `DelegationStore`, `JobRunRepo`. Есть помощник `app/storage/json-file.ts`.

**8. ErrorText**
- `ErrorText.of(error)` (`kernel/errors/error-text.ts:45-52`); `toString()` на `:55`.
- `validation`: `label` и поля `issues`. `access`: `denyMessage`, иначе `label`. Остальные виды: только `label`.
- Нужен `DomainError` с `label`, а не сериализованная форма.

**Школа** (`/home/nur/dev/gis-expert/open-school`, стоит dmg-core 0.30.0)
- Считал не по `docs/state`, а по манифесту: `bun -e`, импорт `platform/domain/src/open-school.app.ts`, обход `modules`, `normalize()`. Тесты не запускал, в репо не писал.
- 9 модулей, 136 UC, из них 81 query. Query с `visible` и `user` в `callers` — **48**. Для сравнения: query с `user` без учёта `visible` — 53.
- Компактный JSON в UTF-8:
  - схемы входа — 14,4 КБ;
  - каталог `name + label. description + input_schema` — **30,6 КБ**;
  - схемы выхода — 126 КБ.
- `personal` среди них нет, имена `модуль.uc` уникальны, самое длинное — 37 символов. Имена содержат точку.
