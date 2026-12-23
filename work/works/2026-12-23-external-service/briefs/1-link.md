# Ф1. Связь — бриф

Основа: код `f619077`; [план](../plan.md) — «Устройство», «Доступ».

## Цель и режим

Операция модуля из другого процесса вызывается обычным фасадом; сбой — `SERVICE_UNAVAILABLE`. Новое поведение, тест раньше кода; у `Admission` — прежнее. Сначала А.

## Границы

**Трогаем.** А: `src/kernel/errors/core-errors{.ts,.test.ts}`, `src/app/use-case/admission.ts` (новый), `use-case-from-def.ts`. Б: `src/app/remote/` (новый), `src/app/index.ts`. Документы — ниже.

**Не трогаем:** `ModuleApi`, `ModuleFromDef`, `ApiApp`, учебное приложение (на нём тесты `dmg-ui`); проверки и показ (Ф2); гайды, решения, CHANGELOG (Ф3).

## Что уже есть

- Клиент, порт и образец тестов — `src/app/client/module-api{.ts,.test.ts}`.
- Допуск — `checkCaller`, `checkDelegate`, `parseInput`, `issues` в `use-case-from-def.ts`.
- `Caller.fromJSON`, `Trace.fromJSON` бросают на неверной форме.

## Контракты

### А

**`CoreErrors.SERVICE_UNAVAILABLE`** — перед `SERVER_INTERNAL`; `kind: 'internal'`; label «Сервис недоступен»; description «Другое приложение не ответило или сбоит. Исполнена ли команда — неизвестно; повторите позже.»; payload `{ service: string }`, описание поля — «Внешний модуль».

**`Admission`** — объект из трёх функций, вне пакета не виден; туда же переезжает `issues`; `merge` остаётся. `kind(def, caller)` и `delegate(def, caller)` → `Result<void, CoreError>`, `input<D>(def: D, input: unknown)` → `Result<v.InferOutput<D['input']>, CoreError>`. Методы `UseCaseFromDef` сохраняют имена, видимость, JSDoc и зовут их.

### Б. `src/app/remote/`

**`command-wire.ts`** — внутренний:

- `CALLER_HEADER = 'dmg-caller'`, `TRACE_HEADER = 'dmg-trace'`, `MAX_BODY_BYTES = 4 * 1024 * 1024`; `STATUS: Record<ErrorKind, number>` — таблица `transport.md` § 2;
- схемы `WireCommand` `{ uc: string, input: unknown, meta? }` и `WireResult` — `v.variant('ok', …)`: `{ ok: true, value? }` или `{ ok: false, error: { code, kind, payload? } }`;
- `encodeHeader` — `encodeURIComponent(JSON.stringify(json))`; `decodeHeader` — обратно, бросает;
- `bare(raw)` — только `{ uuid }`; `callerJson(caller)` — форма `caller.toJSON()`, где `user`, `principal`, `actor` (и в `person` у системы) прошли через `bare`;
- `traceJson(trace, app)` — `trace.toJSON()`, `channel.name` — имя приложения, `visitorId`, если был, — `<прежний канал>:<visitorId>`: иначе гости разных каналов сольются (D-56);
- `readJson(message: Request | Response)` → `{ json }` или `{ fault: 'тело больше предела' | 'не JSON' }`. Размер — по мере чтения, не по `Content-Length`.

**`HttpCommandTransport<U>`** `implements CommandTransport<U>`

```ts
type HttpCommandTransportSpec = {
  readonly url: string; readonly app: string;
  readonly logger: Logger; readonly timeoutMs?: number }; // 3000
```

- Конструктор бросает на адрес не http/https и пустой `app`; хвостовые `/` срезает.
- `send` — `fetch` `POST ${url}/api/${module}`: `redirect: 'manual'`, `keepalive: false`, `signal: AbortSignal.timeout(timeoutMs)` (и на чтение тела); тело — команда как есть; `content-type` и два заголовка. Повторов нет.
- Сбой — `SERVICE_UNAVAILABLE { service: module }` и `logger.warn('<module>.<uc>', 'Сервис недоступен: <причина>', meta)`:
  - «нет ответа» — `fetch` или чтение тела бросили; meta — `serializeError`, у прочих — `status`;
  - `fault` из `readJson` (и редирект: у 3xx тело не JSON);
  - «ответ не по протоколу» — не `WireResult`;
  - «сбой в сервисе» — `SERVER_INTERNAL` или `OUTPUT_VALIDATION`; ещё `code`.
- Прочее — как есть, статус HTTP не смотрим; на `OPERATION_NOT_FOUND` ещё `warn` «Сервис не знает операцию» (`status`). Вход команды и тело ответа в лог не пишутся.

**`CommandEndpoint`** — `new CommandEndpoint(api: EndpointApi, modules: readonly AnyModuleDef[], logger: Logger)`; `modules` — договоры, открытые наружу; `readonly handle: (request: Request) => Promise<Response>` — стрелкой.

`EndpointApi` — `{ readonly dispatchByName: (module, command, caller: Caller<Identified>, trace) => Promise<Result<unknown, DomainError>> }`. **Свойство, а не метод**: субъект богаче `{ uuid }` не проходит `tsc`.

| Запрос | Ответ |
|---|---|
| путь не `/api/<module>` | 404, текст |
| не `POST` (и `OPTIONS`) | 405, `allow: POST` |
| `fault` тела; нет или неверны заголовки; не `WireCommand` | 400, текст; `warn` `api.<module>` «Запрос отклонён: …» |
| модуль или UC не из `modules` | `Err` `OPERATION_NOT_FOUND { module, uc }`, до `api` не доходит |
| `Ok` | 200, `Result` |
| `Err` | `STATUS[kind]`, `err(ErrorDef.serialize(error))` |
| `dispatchByName` бросил | 500, `SERVER_INTERNAL`; `error` |

Вызывающий — `Caller.fromJSON(json, bare)`. TSDoc, первая строка: вход верит вызывающему, раннер обязан задать `hostname: '127.0.0.1'` — без него `Bun.serve` слушает все адреса. Адрес и `Origin` не проверяет.

**`remoteModule`**

```ts
type ModuleClient<M, U> = Pick<ModuleApi<M, U>, 'dispatch'>;
function remoteModule<M extends AnyModuleDef, U extends Identified>(
  def: M, client: ModuleClient<M, U>, deps: ModuleDeps): AnyModuleFromDef<U>;
```

- Бросает «remoteModule: модуль <имя> — не внешний контракт: нужен external: true без ER и Job».
- Возвращает `ModuleFromDef` с прокси `{ def, handle }` на каждый UC. `handle`: `Admission.kind` → `.delegate` → `.input` (отказ — без сети) → `client.dispatch` с **исходным** входом → `Err` как есть, `Ok` через `v.safeParse(uc.output)`, наружу разобранное.
- Ответ не по схеме или клиент бросил — `SERVER_INTERNAL` и `logger.error('<module>.<uc>', …)`: «Ответ сервиса не по договору» (`issues: issues(uc.output, parsed)` из `admission.ts`, не `v.summarize`: тот печатает закрытые поля, D-86), «Непредвиденный сбой клиента».

**Экспорт `dmg-core/app`:** всё из `remote/`, кроме `command-wire.ts`.

## Случаи

1. `core-errors.test.ts`: список кодов (красный: нет пары).

(2–4 — в Ф2.)

`Admission` держат `use-case-from-def*.test.ts` и случай 17.

**`http-command-transport.test.ts`** — `Bun.serve` на `127.0.0.1`, порт 0:

5. запрос: метод, путь, тело, оба заголовка читаются `Caller.fromJSON`/`Trace.fromJSON`; приложение кириллицей; `visitorId` с прежним каналом и без него; адрес с `/` на конце.
6. субъект с ролями: в заголовке только `uuid` — у человека, заместителя (оба лица), системы с `person`.
7. `test.each`: порт закрыт; тайм-аут до ответа и посреди тела; HTML с 502; `null`; `{ ok: false }` без ошибки; тело больше предела; `SERVER_INTERNAL`; `OUTPUT_VALIDATION` → `SERVICE_UNAVAILABLE`, одна `warn` с причиной.
8. 307 на свой же адрес: отказ, счётчик запросов — 1. **8а.** `Bun.listen` рвёт соединение на втором запросе по нему: два `send` подряд — оба `ok`, соединений два (держит `keepalive`).
9. отказ из договора со статусом 409 и `SERVICE_UNAVAILABLE` от сервиса — как есть, лог пуст; `OPERATION_NOT_FOUND` — как есть, одна `warn`.
10. конструктор: `ftp://…`, не адрес, пустой `app` — бросает.

**`command-endpoint.test.ts`** — `handle(new Request(…))`, без сервера:

11. каждая строка таблицы; чужой модуль и UC вне договора — `api` не звали; `user` с ролями — до `api` дошёл `{ uuid }`.
12. статус на каждый `kind`.
13. ответ `Err` без `label` и `description`.
14. `@ts-expect-error`: `ApiApp` с субъектом богаче `uuid`.

**`remote-module.test.ts`** — клиент-заглушка со счётчиком:

15. не `external`; `external` с ER; с Job → бросает.
16. `Ok`: лишний ключ срезан, клиент получил исходный вход.
17. вид не из `callers`, заместитель `readOnly` на команде, неверный вход → отказ, клиента не звали.
18. ответ не по схеме, клиент бросил → `SERVER_INTERNAL`, `error`; значения поля `F.sensitive` в `logs` нет.
19. `Err` клиента как есть.
20. через `ApiApp`: операция другого модуля зовёт внешний фасадом, до клиента доходит `system` с `person`.

**`remote.processes.test.ts`** — сервис вторым процессом (`Bun.spawn(['bun', …])`):

21. человек: ответ, у сервиса канал — имя приложения, `visitorId` с прежним каналом, `requestId` тот же; отказ — с `label` из Def.
22. потерян ответ (тайм-аут 100 мс, операция 400 мс), повтор тем же `requestId`: сразу — `REQUEST_CONFLICT` (`in_progress`), после конца операции — прежний ответ с тем же номером вызова.
23. сервис убит `SIGKILL` → отказ; поднят на том же порту → тот же клиент снова отвечает.
24. закрыли stdin — процесс вышел сам, код 0.

Красный до кода у 5–24: нет модулей `./…`. Помощники — `notebook.test-kit.ts` (модуль `notebook`: запрос `readNote` — всем, команда `writeNote` — `user`, `system`; ответ — текст, `caller`, `trace`, номер вызова; субъект — `Identified`) и `notebook.service.test-kit.ts` (процесс: печатает порт, живёт до закрытия stdin). Договор и внутренний Def: `define({ ...parts, external: true })` и `define(parts)`, `parts` — `as const`.

## Ловушки

1. `{ ...ModuleDef, external: true }` теряет литералы, `ModuleMap` не сходится: только `parts`.
2. DEBT-2: «Место» — `src/app/use-case/admission.ts`, «Признак» — `` `person\.readOnly && def\.type === 'command'` ``; иначе ARC-12.
3. Тело — `TextDecoder` со `stream: true` (без `Buffer`, `Blob`), иначе буква на стыке кусков портится.
4. Карта прокси — из данных: `new ModuleFromDef(def as AnyModuleDef, … as never, deps)` неизбежно, `any` — нет.
5. Порт — первой строкой stdout процесса, не фиксированный. В `afterAll` — `kill`.

## Критерии приёмки

1. Случаи зелёные; прежние тесты без правок, кроме списка кодов. База — 4440/0.
2. `flock ~/.cache/heavy-run.lock bun run check`; после — `pgrep -f notebook.service` пусто.

Мутации нужны (второго процесса не видят, потому 5–20 — в одном): `dmg-core mutate --base <коммит до фазы> --report` в `mutations.md` работы.

## Документы

- `transport.md`: § 1 — «клиент выход не проверяет» → кроме `remoteModule`; § 2 — транспорт есть, `OPTIONS` — 405, заголовки, канал следа, пределы, сбои, коды 400/404/405; § 4 — снять «Реализаций транспорта нет», «Готового адаптера нет».
- `errors-result.md` § 2 — строка кода; `debt.md` — DEBT-2; прочее из `docs:impact` — строкой в сдаче.

## Комната и возврат

Одна; коммит один, менеджером. Контракт не выходит — возврат автору брифа.

## Вердикты

## Сдача

Коммиты: `b0a6a43` (код, тесты, документы), `96b8a0e` (тесты против выживших мутантов).

- **Тесты:** все случаи брифа; до кода — красные (нет пары `SERVICE_UNAVAILABLE`, нет модулей `./…`). Всего 4505/0 (база 4440/0); прежние тесты без правок, кроме списка кодов.
- **Гейт:** `bun run check` — зелёный на `96b8a0e`; процессов `notebook.service` после прогона нет.
- **Мутации** ([mutations.md](../mutations.md)): 175, убито 155, выжило 10, отсеяно типами 9, не разобрано 1.
- **Пробелы:** выживших по делу нет (первый прогон — 19; тексты отказов входа и конструктора и предел тела закрыты тестами `96b8a0e`). Оставшиеся 10 — шум: 3000 ± 1 мс по умолчанию; строки описаний и пауза 400 ± 1 мс в `notebook.test-kit.ts`; описание поля `service` в `core-errors.ts`. `notebook.service.test-kit.ts` пропущен — исполняется вторым процессом.
- **Отступления:** контрактов брифа нет. Сверх брифа и иначе, чем в черновике:
  - заголовки и тело запроса клиент строит до `try`: сбой их сборки — не «нет ответа», а исключение (`remoteModule` — `SERVER_INTERNAL`);
  - вход пишет в `warn` замечания только по заголовкам; у «не команда» meta нет — в замечаниях схемы были бы значения из тела;
  - из `dmg-core/app` экспортирован и тип `EndpointApi` (он — в сигнатуре конструктора);
  - тесты вне случаев: буква на стыке кусков тела, тело ровно в предел.

`docs:impact`:

- docs/concepts/errors.md — не затронут, потому что модель отказов и конвейер прежние, перечня базовых ошибок нет;
- docs/concepts/uc-path.md — не затронут, потому что порядок шагов тот же, `Admission` — внутренний;
- docs/guides/errors.md — не затронут, потому что как объявлять и возвращать ошибки не менялось;
- docs/guides/layer-access.md — не затронут, потому что границы слоёв и вход `dmg-core/app` как слой прежние;
- docs/guides/use-case.md — не затронут, потому что шаги `UseCaseFromDef` и их видимость прежние.

Обновлены вне `covers:` (в transport.md последняя правка строки о 500 — в этом коммите): docs/reference/transport.md, docs/reference/errors-result.md, docs/roadmap/debt.md (DEBT-2).

Искали по именам «Реализаций транспорта», «HTTP-транспорт», «Готового адаптера», `OPERATION_NOT_FOUND`, `DEBT-5`. Устарели и оставлены Ф3: docs/guides/extract-module.md (шаг 5, «Чего нет», строка про `OPTIONS`), DEBT-5 в docs/roadmap/debt.md, docs/roadmap/direction.md и docs/concepts/transport.md — проверить там же.

**Ревью** — принято с правками, внесены отдельным коммитом после сдачи Ф2: ответ 3xx — `SERVICE_UNAVAILABLE` «редирект» до чтения тела; в TSDoc `remoteModule` и `transport.md` § 4 — идемпотентность `v.transform` в выходе договора, отказ машиной — DISC-106; раздел «Клиент и вход пакета» — в конце § 2; короткий тайм-аут только у случаев тайм-аута (8 из 8 зелёных при 40 занятых процессах); вход и тело ответа в логе проверяются — мутант с `input: command.input` в meta красный (13 тестов). `bun run check` — зелёный, тестов 4531/0.

