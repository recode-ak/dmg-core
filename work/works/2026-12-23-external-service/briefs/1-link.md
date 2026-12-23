# Ф1. Связь — бриф

Основа: код `f619077`; [план](../plan.md) — «Устройство», «Доступ». Spec читать не нужно.

## Цель и режим

Операция модуля из другого процесса вызывается обычным фасадом; сбой — `SERVICE_UNAVAILABLE`. Новое поведение, тест раньше кода; у `Admission` — прежнее. Комната одна; порядок А, Б.

## Границы

**Трогаем.** А: `src/kernel/errors/core-errors{.ts,.test.ts}`, `src/app/use-case/admission.ts` (новый), `use-case-from-def.ts`, `src/arch/file-checker{.ts,.test.ts}`. Б: `src/app/remote/` (новый), `src/app/index.ts`. Документы — ниже.

**Не трогаем:** `ModuleApi`, `ModuleFromDef`, `ApiApp`, учебное приложение (на нём тесты `dmg-ui`); гайды, `decisions.md`, CHANGELOG (Ф2).

## Что уже есть

- Клиент, порт и образец тестов — `src/app/client/module-api{.ts,.test.ts}`.
- Допуск — `use-case-from-def.ts`: `checkCaller`, `checkDelegate`, `parseInput`, `issues`.
- `Caller.fromJSON`, `Trace.fromJSON` бросают на неверной форме.
- `testAppContext()` — `app`, `logs` с `meta`.
- `file-checker.test.ts`, «внешний модуль: только контракт в домене».

## Контракты

### А

**`CoreErrors.SERVICE_UNAVAILABLE`** — перед `SERVER_INTERNAL`; `kind: 'internal'`; label «Сервис недоступен»; description «Другое приложение не ответило или сбоит. Исполнена ли команда — неизвестно; повторите позже.»; payload `{ service: string }`, описание поля — «Внешний модуль».

**`Admission`** — объект из трёх функций, из пакета не экспортируется. Туда же, экспортом, переезжает `issues` (`use-case-from-def.ts` зовёт её ещё раз); `merge` остаётся.

```ts
kind(def: AnyUseCaseDef, caller: Caller): Result<void, CoreError>
delegate(def: AnyUseCaseDef, caller: Caller): Result<void, CoreError>
input<D extends AnyUseCaseDef>(def: D, input: unknown): Result<v.InferOutput<D['input']>, CoreError>
```

Методы `UseCaseFromDef` сохраняют имена, видимость, JSDoc и зовут `Admission`.

**`FileChecker.check()`** — пропускает модуль, если он `external`, в его каталоге домена нет `<m>.module.ts` и `operationFiles(domain)` пуст.

### Б. `src/app/remote/`

**`command-wire.ts`** — внутренний:

- `CALLER_HEADER = 'dmg-caller'`, `TRACE_HEADER = 'dmg-trace'`, `MAX_BODY_BYTES = 4 * 1024 * 1024`; `STATUS: Record<ErrorKind, number>` — таблица `transport.md` § 2;
- схемы `WireCommand` `{ uc: string, input: unknown, meta? }` и `WireResult` — `v.variant('ok', …)`: `{ ok: true, value? }` или `{ ok: false, error: { code, kind, payload? } }`;
- `encodeHeader(json)` — `encodeURIComponent(JSON.stringify(json))`; `decodeHeader(raw)` — обратно, бросает;
- `callerJson(caller)` — форма `caller.toJSON()`, но `user`, `principal`, `actor` (и внутри `person` у системы) — только `{ uuid }`;
- `traceJson(trace, app)` — `trace.toJSON()`, `channel.name` — имя приложения, `visitorId` прежний;
- `readJson(message: Request | Response)` → `{ json }` или `{ fault: 'тело больше предела' | 'не JSON' }`. Размер — по мере чтения, не по `Content-Length`.

**`HttpCommandTransport<U>`** `implements CommandTransport<U>`

```ts
type HttpCommandTransportSpec = {
  readonly url: string; readonly app: string;
  readonly logger: Logger; readonly timeoutMs?: number }; // 3000
```

- Конструктор бросает: адрес не http/https; пустой `app`. Хвостовые `/` срезает.
- `send` — `fetch` `POST ${url}/api/${module}`: `redirect: 'manual'`, `keepalive: false`, `signal: AbortSignal.timeout(timeoutMs)` — на запрос вместе с чтением тела; тело — команда как есть; `content-type: application/json` и два заголовка. Повторов нет.
- Сбой — `SERVICE_UNAVAILABLE { service: module }` и `logger.warn('<module>.<uc>', 'Сервис недоступен: <причина>', meta)`:
  - `нет ответа` — `fetch` или чтение тела бросили; meta — `serializeError`;
  - `fault` из `readJson` (и редирект: у 3xx тело не JSON) — `status`;
  - `ответ не по протоколу` — не `WireResult`; `status`;
  - `сбой в сервисе` — код `SERVER_INTERNAL` или `OUTPUT_VALIDATION`; `status`, `code`.
- Прочее — как есть, статус HTTP не смотрим. Вход команды и тело ответа в лог не пишутся.

**`CommandEndpoint`** — `new CommandEndpoint(api: EndpointApi, logger: Logger)`, `readonly handle: (request: Request) => Promise<Response>` — стрелкой: её отдают в `Bun.serve({ fetch })`.

`EndpointApi` — `{ readonly dispatchByName: (module, command, caller: Caller<Identified>, trace) => Promise<Result<unknown, DomainError>> }`. **Свойство, а не метод**: приложение с субъектом богаче `{ uuid }` не проходит `tsc`.

| Запрос | Ответ |
|---|---|
| путь не `/api/<module>` | 404, текст |
| не `POST` (и `OPTIONS`) | 405, `allow: POST` |
| `fault` тела; нет или неверны заголовки; не `WireCommand` | 400, текст; `warn` `api.<module>` «Запрос отклонён: …» |
| `Ok` | 200, `Result` |
| `Err` | `STATUS[kind]`, `err(ErrorDef.serialize(error))` |
| `dispatchByName` бросил | 500, `SERVER_INTERNAL`; `error` |

TSDoc: вход верит заголовкам, раннер обязан слушать `hostname: '127.0.0.1'`.

**`remoteModule`**

```ts
type ModuleClient<M, U> = Pick<ModuleApi<M, U>, 'dispatch'>;
function remoteModule<M extends AnyModuleDef, U extends Identified>(
  def: M, client: ModuleClient<M, U>, deps: ModuleDeps): AnyModuleFromDef<U>;
```

- Бросает `remoteModule: модуль <имя> — не внешний контракт: нужен external: true без ER и Job`.
- Возвращает `ModuleFromDef` с прокси `{ def, handle }` на каждый UC. `handle`: `Admission.kind` → `.delegate` → `.input` (отказ — сразу, без сети) → `client.dispatch({ uc, input }, caller, trace)`, вход **исходный**, не разобранный → `Err` как есть → `Ok` через `v.safeParse(uc.output)`, наружу разобранное.
- Ответ не по схеме или клиент бросил — `SERVER_INTERNAL` и `logger.error('<module>.<uc>', …)`: «Ответ сервиса не по договору» (`issues` — `v.summarize`), «Непредвиденный сбой клиента».

**Экспорт `dmg-core/app`:** `CommandEndpoint`, `HttpCommandTransport`, `HttpCommandTransportSpec`, `ModuleClient`, `remoteModule`.

## Случаи

1. `core-errors.test.ts`: список кодов (красный: нет пары).
2. `file-checker.test.ts`, внешний модуль: каталога нет → `[]` (красный: ARC-06).
3. То же, один `contract.ts` → `[]` (красный: ARC-06).
4. То же, операции без паспорта → ARC-06 (зелёный и до кода).

`Admission` держат прежние тесты `use-case-from-def*.test.ts` и случай 17.

**`http-command-transport.test.ts`** — `Bun.serve` на `127.0.0.1`, порт 0:

5. запрос: метод, путь, тело, оба заголовка читаются `Caller.fromJSON`/`Trace.fromJSON`; приложение кириллицей; адрес с `/` на конце.
6. субъект с ролями: в заголовке только `uuid` — у человека, заместителя (оба лица), системы с `person`.
7. `test.each`: порт закрыт; тайм-аут до ответа и посреди тела; HTML с 502; `null`; `{ ok: false }` без ошибки; тело больше предела; `SERVER_INTERNAL`; `OUTPUT_VALIDATION` → `SERVICE_UNAVAILABLE`, одна `warn` с причиной.
8. 307 на свой же адрес: отказ, счётчик запросов — 1.
9. отказ из договора со статусом 409 и `SERVICE_UNAVAILABLE` от сервиса — как есть, лог пуст.
10. конструктор: `ftp://…`, не адрес, пустой `app` — бросает.

**`command-endpoint.test.ts`** — `handle(new Request(…))`, без сервера:

11. каждая строка таблицы запросов.
12. статус на каждый `kind`.
13. ответ `Err` без `label` и `description`.
14. `// @ts-expect-error`: `ApiApp` с субъектом богаче `uuid`.

**`remote-module.test.ts`** — клиент-заглушка со счётчиком:

15. не `external` → бросает.
16. `Ok`: лишний ключ срезан, клиент получил исходный вход.
17. вид не из `callers`, заместитель `readOnly` на команде, неверный вход → отказ, клиента не звали.
18. ответ не по схеме, клиент бросил → `SERVER_INTERNAL`, `error`.
19. `Err` клиента как есть.
20. через `ApiApp`: операция другого модуля зовёт внешний фасадом, до клиента доходит `system` с `person`.

**`remote.processes.test.ts`** — сервис вторым процессом (`Bun.spawn(['bun', …])`):

21. человек: ответ, у сервиса канал — имя приложения, `requestId` тот же; отказ — с `label` из Def.
22. потерян ответ (тайм-аут 100 мс, операция 400 мс), повтор тем же `requestId` — прежний ответ, операция исполнена один раз.
23. сервис убит `SIGKILL` → отказ; поднят на том же порту → тот же клиент снова отвечает.
24. закрыли stdin — процесс вышел сам, код 0.

Красный до кода у 5–24: нет модулей `./…`. Помощники — `notebook.test-kit.ts` (модуль `notebook`: запрос `readNote` — всем, команда `writeNote` — `user`, `system`; ответ — текст, `caller`, `trace`, номер вызова; субъект — `Identified`) и `notebook.service.test-kit.ts` (процесс: печатает порт, живёт, пока открыт stdin). Договор и внутренний Def — из общего `parts as const`: `define(parts)` и `define({ ...parts, external: true })`.

Мутации нужны; второго процесса `mutate` не видит — 5–20 в одном.

## Ловушки

1. `{ ...ModuleDef, external: true }` из готового Def теряет литералы, `ModuleMap` не сходится: только через `parts`.
2. DEBT-2: «Место» — `src/app/use-case/admission.ts`, «Признак» — `` `person\.readOnly && def\.type === 'command'` ``; иначе ARC-12.
3. Тело — `TextDecoder` со `stream: true` (без `Buffer`, `Blob`), иначе буква на стыке кусков портится.
4. Карта прокси собирается из данных: `new ModuleFromDef(def as AnyModuleDef, … as never, deps)` неизбежно; `any` — нет.
5. Порт — первой строкой stdout процесса, не фиксированный. В `afterAll` — `kill`.

## Критерии приёмки

1. Случаи 1–24 зелёные; прежние тесты без правок, кроме списка кодов. База — 4440/0.
2. `flock ~/.cache/heavy-run.lock bun run check` — зелёный.
3. После прогона `pgrep -f notebook.service` — пусто.

e2e — в Ф2. Мутации: `dmg-core mutate --base <коммит до фазы> --report` в `mutations.md` работы.

## Документы

- `transport.md`: § 1 — «клиент выход не проверяет» → кроме `remoteModule`; § 2 — транспорт есть, `OPTIONS` — 405, заголовки, канал следа, пределы, сбои, коды 400/404/405; § 4 — снять «Реализаций транспорта нет», «Готового адаптера нет».
- `errors-result.md` § 2 — строка кода; `rules.md` — ARC-06, MAN-10: внешний модуль из пакета.
- `debt.md` — DEBT-2. Прочее из `docs:impact` — строкой в сдаче.

## Комната и возврат

Коммит один, менеджером. Контракт не выходит — возврат автору брифа.

## Вердикты

## Сдача
