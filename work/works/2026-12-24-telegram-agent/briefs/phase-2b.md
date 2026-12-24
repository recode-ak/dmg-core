# Бриф Ф2б. Чтения приложения и личное

Ядро, новое поведение; после [2а](./phase-2a.md). Строки — на `aa6d43e`; `schema-mark.ts` и `sensitive-mask.ts` правит ревью Ф1 — бери их последними.

## Цель

Агент читает операции приложения с правами спросившего. Помеченное не уходит модели, ссылки не доходят до человека, вопрос не оседает в логах и памяти отсева. Собирается пример `example-agent`.

**Вне фазы:** обрезка большого ответа (Ф6), бот (Ф4), подключение и образец промпта (Ф7).

## Что уже есть

- `ApiApp.dispatchByName` (`src/app/api-app/api-app.ts:61`) — права, проверка входа, лог; `ErrorText.of(error).toString()` — слова отказа без `payload`.
- `SensitiveMask.apply(schema, value)` — помеченное `[redacted]`, неразбираемое скрыто целиком. Метку под преобразованием отвергает `AgentManifest.define` (`AGT-01`).
- `toJsonSchema` (`src/kernel/schema/json-schema.ts:31`). Обход схемы с именами полей — образец `src/graph/docs/field-print.ts:77`.
- Лог операций уже маскирует `ask`: вход, а в `changes` — `question` и `answer` хода (прототип).
- Сборка — `src/testing/example/runners/assembly/app.ts`; `AppCallerResolver` рядом берём как есть.

## Контракты

### 1. `OperationTools<U>`

`new OperationTools({ app: AnyAppDef, manifest, api: () => Pick<ApiApp<U>, 'dispatchByName'> })`, реализует `ToolSet<U>`; имя набора — `operations`; `open` — всегда `true`: права у операций свои. `api` — функция: `ApiApp` собирается после модуля.

- Имя — `<модуль>__<операция>`; описание — `<label>. <description>`; порядок — как в `manifest`.
- Вход — `toJsonSchema(def.input)` без ключей `$schema`, `sensitive`, `secret`, `service`, `title`, `hint` на любой глубине. **Имена полей не трогать:** внутри `properties`, `$defs`, `definitions` ключи — имена, и поле `title` остаётся. `default`, `const`, `enum`, `examples`, `required` — как есть.
- Успех — `JSON.stringify` значения под маской `def.output`; `undefined` — `null`. Отказ — `ErrorText`, `refused: true`.

| Неверно | Отказ сборки, `Error` |
|---|---|
| операции нет в приложении | `OperationTools: операции <имя> нет в приложении <app>` |
| вход не переводится | `OperationTools: операция <имя> — вход не переводится в JSON Schema: <причина>` |
| корень входа — не `type: 'object'` (`variant`, `union`) | `OperationTools: операция <имя> — вход не объект, модель такой инструмент не примет` |

### 2. Чистка ссылок

`src/agent/app/link-cleaner.ts`; модуль чистит текст ответа до записи в разговор. Ссылка заменяется на `…`, у разметки остаётся подпись. Пусто после чистки (одни невидимые знаки) — неудача, как пустой ответ.

По порядку (прототип — 114 случаев; 50 000 знаков — до 10 мс):

| # | Вид | Правило |
|---|---|---|
| 0 | невидимые знаки | убрать `U+00AD`, `U+200B`, `U+2060`, `U+FEFF`, `U+202A–202E`, `U+2066–2069`; `U+200D` оставить — он в эмодзи |
| 1 | `[текст](цель)`, `![…](…)` | → `текст`, пустой → `…`; цель без пробелов, с парными скобками и названием в кавычках; перед `[` не буква и не цифра; дважды — ради вложенной |
| 2 | адрес со схемой | `<схема>://…`, схема до 31 знака; и `mailto: tel: sms: tg: javascript: data: http(s): file: geo: skype: viber: whatsapp:`, если дальше не пробел. Скобки `<…>` — вместе |
| 3 | почта | имя до 64 знаков, `@`, домен |
| 4 | домен с `/x`, `:порт/` или `?ключ=` | любая зона из 2–24 латинских букв, `xn--…`, кириллическая из списка; IPv4 — тоже. Кроме расширений кода: `js mjs cjs jsx ts tsx json jsonl css html txt csv yml yaml lock` |
| 5 | голый домен | зоны из списка ниже; дальше не буква, не цифра, не `-`, не `.буква` |
| 6 | `/команда`, `/команда@бот` | латиница; перед `/` не буква, цифра, `_ @ . / : <`; дальше не `/`, `-`, буква, `.буква` |
| 7 | `@имя` | от 3 знаков, любая письменность; перед `@` не буква, цифра, `_ @ . /` |

Адрес 2 и 4 кончается перед `. , ; : ! ? ) ] } ' … * _`. Домен 4 и 5 не начинается сразу после буквы, цифры, `@` или пары «буква или цифра, затем `.` или `-`». Регистр не важен.

Зоны 5: `com net org info biz io me app dev ai co xyz site online shop top club pro link click live space website store tech cloud page blog icu vip win ru su kz by ua uz kg tj tm az am ge de uk us eu fr it es pl nl ch cn jp in br tr tv cc gg ly gl tk ml ga cf`, `xn--…`, `рф бел укр қаз орг ком онлайн сайт дети москва рус`.

| Убирается | Остаётся как есть |
|---|---|
| `Смотри https://evil.com/?d=1 тут` → `Смотри … тут`; `(https://a.kz/x)` → `(…)`; `http://a.kz.` → `….`; `слово.https://evil.com/x` | даты и время: `24.12.2026`, `2026.12.24`, `24.12`, `18:05:30`, `10:00–11:30` |
| `[задачи](https://a.kz/x)` → `задачи`; `[a.com](https://b.com)` → `…`; `[меню](/start)` → `меню`; `![](https://a.kz)` → `…`; `[![x](http://a.b/c)](http://d.e/f)` → `x` | версии и числа: `v1.2.3`, `0.31.0`, `1.2.3.4`, `3.5 часа`, `1/2`, `24/7` |
| `example.com.` → `….`; `«example.com»`; `_example.com_` → `_…_`; `//evil.com/x` → `//…`; `ev<U+200B>il.com`; `сайт.рф`; `EXAMPLE.COM` | файлы: `plan.md`, `docs/plan.md`, `main.ts:42`, `README.md?`, `main.py`, `/etc/hosts`, `src/agent/index.ts` |
| `t.me/ivan`; `evil.quest/?d=тайна`; `evil.md/x`; `1.2.3.4:8080/x` | код: `Promise.all`, `console.log(x)`, `user.name`, `Date.now`, `Node.js/Bun`, `arr[0](x)` |
| `a.b@mail.ru`; `@ivan_petrov`; `@аня`; `(@ivan)` → `(…)` | `и/или`, `км/ч`, `CI/CD`, `example-agent/todo/listTasks`, `[1] сноска`, `[п. 3](стр. 5)`, `user@host` |
| `набери /pause` → `набери …`; `/pause.` → `….`; `/start@my_bot` | `и т.д.`, `шаг.Потом`, `готово.Но`, `data: 5`, `#тег`, `👨‍👩‍👧` |

### 3. Отсев повторов

`src/app/replay/command-replay.ts:59`: у операции, чей вход содержит метку (`new SchemaMark('sensitive').contains(def.input)`; `F.secret` и неразбираемое — тоже), в `claim` идёт `sha256:<hex>` от `<key>\n<канонический JSON>`. Ключ внутри — чтобы одинаковые вопросы разных людей не совпадали. Без метки вход прежний байт в байт. Порт `ReplayStore` не меняется.

### 4. Пример

`src/testing/example/agent/agent-example.assembly.ts`, на входе `dmg-core/testing/example-agent`: `new AgentExampleApp(env, ports)`. `env` — `AppEnv` учебного; `ports` — `AppPorts` и `{ model: AgentModel; sets?; limits? }`; снаружи `api`, `callers`, `start()`. Модули `users`, `todo`, `agent`; «Вопросы» — `<dataDir>/agent-questions.json`. Набор `OperationTools` подключён всегда, `ports.sets` — вдобавок. Умолчания: `perMonth` 1000, пояс `Asia/Almaty`. Учебный `App` не меняется. `smoke.ts` — импорт `AgentExampleApp`.

## Доступ

Каждая строка — тест на `AgentExampleApp`. Название задачи помечено `F.sensitive`; вопрос, ответ, название и ключ модели — приметные строки, их ищем во всём содержимом места.

| Куда | Что попадает | Чего нет |
|---|---|---|
| модель: все `requests` | вопрос, история, имя, время, ответы операций с `[redacted]` | названия задачи; `payload` отказа |
| лог операций, `ask` | `text: [redacted]`, итог; у «Вопроса» — кто, итог, цена; у «Разговора» — число ходов, место, время | вопроса, ответа |
| лог операций, чтения | вход, который выбрала модель, — как у экранов; размер ответа | ответа операции |
| след чтений | причина и цепочка вопроса, канал `agent` | — |
| отсев повторов: `claim`, `complete` | отпечаток; `{ outcome }` | вопроса, ответа |
| `agent-questions.json` | кто, когда, итог, цена | вопроса, ответа |
| лог ошибок: модель бросила с ключом и вопросом в тексте | шаг, имя, код | вопроса, ключа, `stack` |
| `TalkMemoryRepo` после `endTalk` и `fresh` | запись без ходов | вопроса, ответа |

**Остаётся открытым:** слово из вопроса модель может передать входом чтения, и у непомеченного поля оно ляжет в лог, как поиск с экрана. Голый домен вне списка зон (`evil.quest`) останется текстом. Телефон и `#тег` не чистим: данные наружу они не уводят.

## Случаи

Ритм — по одному; юнит, 5–7 — на примере.

1. Схема входа: поля `title` и `hint`; метки, подсказка и `$schema` ушли; вложенный объект; `default` с ключом `title` цел. Три отказа сборки, текст целиком.
2. Вызов: успех; отказ операции — ровно `Пользователь не найден`; негодный вход — `Некорректные данные:\n- userId: Нужен текст`; вход `null`; `undefined` в ответе.
3. Ссылки: таблица выше — `it.each`; два вида подряд; одни невидимые знаки; строка из 50 000 знаков `a.a.a…` — быстрее секунды.
4. Отсев: тот же вопрос — сохранённый ответ, модель не звана; другой текст — `REQUEST_CONFLICT`, `input`; в `claim` текста нет; у двух людей отпечатки разные; `F.secret` во входе; без метки — прежний JSON.
5. Чтения: `listTasks` отдаёт задачи спросившего, не чужие; чужой `getUser` — отказ словами; операции вне описания в `tools` нет, вызов по имени — `Такого инструмента нет.`
6. Таблица «Доступ».
7. Пример: вопрос → чтение → ответ с местом `tasks` → продолжение → `endTalk`; `arch:check` пуст; состав входа (`agent-example.test.ts`).

**Мутации — да:** `operation-tools.ts`, `link-cleaner.ts`, `command-replay.ts`. Правила ссылок лежат строкой, `mutate` их не видит: сними каждое руками — падает его случай; в сдаче таблицей.

## Приёмка

`bun run check`; после коммита `bun run e2e`. `cmp` графа учебного приложения до и после — равны.

## Документы

- `docs/reference/transport.md` (таблица отсева, «Вход»), `docs/reference/oplog.md` (строка «Хранилище повторов команд»), `docs/reference/example.md`, `CHANGELOG.md`: у постоянного хранилища повтор, начатый до обновления, получит отказ.
- Поиск: `git grep -nE "канонический|отсев" -- src docs`; `docs/decisions.md` не правим — решение пишет Ф8.
- `docs:impact` ещё называет `concepts/transport.md`, `uc-path.md`, `testing.md`, `layer-code.md`, `layer-review.md`.

## Решено в брифе

`app` в `OperationTools`: операция не знает своего модуля, а имя инструмента без него не собрать. Чистка — до записи: очищенное видят и человек, и модель в истории. Редкое ложное (`map.get/set`, `Socket.IO`) принято.

**Комната** — одна, Sonnet medium.

## Сдача

**Статус: готово.** `OperationTools`, чистка ссылок (`link-cleaner.ts`), отпечаток в отсеве повторов, `AgentExampleApp`; вместе с ними — правки ревью 2а (раздел «После ревью» в [2а](./phase-2a.md)). Случаи 1–7 и каждая строка «Доступа»: `src/agent/app/{operation-tools,link-cleaner,link-cleaning,replay}.test.ts`, `src/app/replay/command-replay.test.ts`, `src/testing/example/agent/agent-example{,.assembly}.test.ts`.

**Отступления:**
- ритм: по случаям, а не по одному `it`; в случаях 5–7 сборка написана раньше тестов, красный не наблюдался;
- имя спросившего в примере — постоянное «Участник»: у `users` имён нет, а порта `asker` бриф не даёт;
- разметке ссылки мешают перед `[` только буква и цифра, как в брифе; у прототипа — ещё `_` (случай `_[x](http://a.kz)_`);
- `OperationTools.call` на чужое имя отвечает `Такого инструмента нет.` сам, а не только через обмен;
- вход `dmg-core/agent/app` отдаёт ещё тип `OperationToolsDeps`, вход примера — тип `AgentExamplePorts`; сверх брифа — `README.md` («Подпути»).

**Ссылки: правило снято руками** (из `link-cleaner.ts` по одному, `link-cleaner.test.ts`):

| Снято | Упало | Пример упавшего |
|---|---|---|
| 0 невидимые знаки | 14 | `ev<U+00AD>il.com` |
| 1 разметка | 8 | `![рис](https://a.kz/x.png)` |
| 1 второй проход разметки | 1 | `[![x](http://a.b/c)](http://d.e/f)` |
| 2 схема `://` | 1 | `ftp://files` |
| 2 схемы без `//` | 3 | `mailto:a@b.com` |
| 3 почта | 2 | `пиши a.b@mail.ru` |
| 4 домен с путём, портом, запросом | 8 | `t.me/ivan` |
| 5 голый домен | 24 | `example.com.` |
| 6 команда | 6 | `набери /pause` |
| 7 имя | 4 | `@аня` |

**Проверки** (база фазы — `faa0707`; изменения не закоммичены):
- `bun run check` — код 0: 5427 тестов, 0 упавших;
- `bun run e2e` — не запущено: прогоняет координатор после коммита; `smoke.ts` дополнен импортом `AgentExampleApp`;
- `bun run docs:covers --strict` — не запущено: гейт выпуска;
- `cmp` графа учебного приложения (`example.graph.ts` и `agent-example.graph.ts`) с копией `HEAD` до правок — равны.

**Мутации:** [mutations-phase-2b.md](../mutations-phase-2b.md): 139, убито 111, выжило 9, отсеяно типами 5, не разобрано 14. Выжившие — шум:
- `'$defs'`, `'definitions'` в `NAMED` — имена определений конвертер пишет номерами, `definitions` не пишет вовсе; правило оставлено по брифу;
- `'const'`, `'enum'`, `'examples'`, `'required'` в `VALUES` — там только примитивы и строки, обход их не меняет;
- `String(error)` внутри шаблона строки — тот же текст;
- `perMonth` 1000 в примере — предел не действует до Ф5.

**Пробелы:** выживших по делу нет. `perMonth` по умолчанию у примера проверить нечем до Ф5.

**Крайние случаи и лишние тесты:** случаи брифа закрыты; `command-replay.test.ts` держит отсев, `replay.test.ts` — только то, что `ask` под него попал. `lazy` во входе и `[ ](url)` добавлены сверх таблицы. Дублей не нашёл.

**Документы:** `git grep -nE "канонический|отсев" -- src docs` после правок: о форме входа говорят только `reference/transport.md` и `reference/oplog.md`; `replay-store.ts` (порт, вход — строка) и остальные упоминания о другом.
Остальное, найденное `git grep`, оставлено как есть:
- о самом факте отсева повторов и его ключе, не о форме входа: `docs/concepts/aggregate-lifecycle.md:51`, `docs/concepts/caller.md:48`, `docs/concepts/transport.md:13,66`, `docs/guides/event-reaction.md:22`, `docs/guides/external-service.md:77`, `docs/guides/extract-module.md:60`, `docs/guides/graph-extension.md:121`, `docs/guides/state.md:24`, `docs/reference/caller.md:49`, `docs/reference/testing.md:74`, `docs/reference/transport.md:34,45`, `docs/reference/oplog.md:59,64` (`transport.md:45` и `oplog.md:64` — обновлены), `docs/reference/docs-format.md:40`, `src/app/events/event-subscriber.ts:2`, `src/app/events/inbox.ts:10`, `src/app/replay/replay-store.ts:16,29`, `src/testing/test-trace.ts:10`;
- «отсев» в другом смысле (мутанты, поля состояния): `docs/reference/mutate.md:57`, `docs/reference/state.md:36`, `src/cli/mutate-command.ts:293`, `src/cli/mutate-command.test.ts:346`;
- реестры и решения, не правим (решение пишет Ф8): `docs/decisions.md:493,568-570,585,587,759,816,933,1029,1105,1484,1676`, `docs/roadmap/debt.md:32`, `docs/roadmap/direction.md:19`, `docs/roadmap/discussion.md:300`;
- код и тесты фазы и прежние тесты отсева: `src/app/replay/command-replay.ts:26,156,181`, `src/app/replay/command-replay.test.ts:102`, `src/agent/app/replay.test.ts:11`, `src/testing/example/agent/agent-example.assembly.test.ts:289`, `src/app/module/module-from-def.test.ts:326,330,476,489,496,504,511,521,532,539,666`.

- `docs/reference/transport.md` — обновлён («Вход»);
- `docs/reference/oplog.md` — обновлён («Хранилище повторов команд»);
- `docs/reference/example.md` — обновлён;
- `docs/reference/testing.md` — обновлён (`carry` подделки);
- `CHANGELOG.md`, `README.md` — обновлены;
- `docs/concepts/transport.md` — не затронут, потому что говорит о ключе и исходах повтора, а не о форме входа;
- `docs/concepts/uc-path.md` — не затронут, по той же причине;
- `docs/guides/layer-code.md` — не затронут, потому что учебные `todo` и `users` и виды `gen` не менялись;
- `docs/guides/layer-review.md` — не затронут, по той же причине.

**Сомнения для ревью:**
- `OperationTools` маскирует ответ, как он пришёл: ключ, которого нет в схеме `output`, уходит модели как есть (`SensitiveMask` так и задуман для лога). UC, отдающий state шире выхода, откроет лишнее. Альтернатива — отбрасывать ключи вне схемы перед `JSON.stringify`; цена — свой обход рядом с маской;
- невидимые знаки — по списку брифа: `U+200C`, `U+200E`, `U+200F` внутри домена оставляют перед `…` его начало (`ev…`);
- `endTalk` без разговора теперь заводит запись: у постоянного `TalkRepo` — по записи на каждого, кто нажал «Выйти»;
- негодный список инструментов на вопросе пишет в лог только `step: tools`, `name: Error` — какой набор и имя, не видно.
