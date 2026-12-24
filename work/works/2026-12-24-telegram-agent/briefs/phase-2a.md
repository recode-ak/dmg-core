# Бриф Ф2а. Разговор на поддельной модели

Ядро, новое поведение. Строки — на `aa6d43e`; «прототип» — копия репо, где это прошло `tsc` и тест.

## Цель

Модуль собирается в `ApiApp`: `ask` ведёт обмен с моделью и помнит разговор, `getAnswer` отдаёт ответ. Модель и набор — поддельные.

**Вне фазы.** [2б](./phase-2b.md): `OperationTools`, маска, чистка ссылок, отсев повторов, пример. Ф5: пределы, перерыв, минута на ответ, забывание по суткам. Ф6: готовые наборы, обрезка большого ответа. Ф7: образец промпта, подключение.

## Что уже есть

- Сборка: `ModuleFromDef`, карта `ModuleMap` (`src/app/module/module-from-def.ts:47`); образец — `src/testing/example/backend/todo/todo.module.ts:41-49`. UC — дженерики по субъекту, в карте `ask: AskUc<U>` (прототип).
- Def и state — `src/agent/{talk,question}/`; образец класса — `todo/task/task.ar.ts`.
- Репозитории — `user.memory-repo.ts`, `task.json-repo.ts`; `RepoContract`, `testAppContext`.
- `UnitOfWork.commit` пишет в порядке `register` (`unit-of-work.ts:135`).
- Исключение UC — `SERVER_INTERNAL`, текст ошибки в логе (`use-case-from-def.ts:178`), цены нет. Сбои обмена UC ловит сам.

## Контракты

Файлы — `src/agent/app/`, вход `dmg-core/agent/app`; классы Ar — рядом с Def, в `talk.ar.ts` и `question.ar.ts`.

### 1. Агрегаты и хранение

- `TalkAr`: **`uuid` = `ownerId`** — разговор у человека один. `create({ ownerId }, at)`, `restore`, `turns`, `add(turn, keep)` — оставляет последние `keep`; `forget(at)` — `turns: []`, у пустого версию не меняет.
- `QuestionAr`: `create({ uuid, askedBy, outcome, cost? }, at)`, `restore`.
- Порты `TalkRepo`, `QuestionRepo` — `Repository` и `findById(uuid)`. `TalkMemoryRepo()` — `infra/talk.memory-repo.ts`; `QuestionJsonRepo(filePath)` — `infra/question.json-repo.ts` (имена — DOM-17).

### 2. Порт модели

```ts
type AgentModel = { reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> };
type AgentRequest = { system: string; messages: readonly AgentMessage[]; tools: readonly AgentTool[] };
type AgentMessage =
  | { role: 'user'; text: string }
  | { role: 'agent'; text: string }
  | { role: 'agent'; calls: readonly AgentCall[]; carry?: unknown }
  | { role: 'tools'; results: readonly { id: string; text: string; refused?: true }[] };
type AgentCall = { id: string; tool: string; input: unknown };
type AgentReply = // cost — в единицах продукта; нет — неизвестна
  | { kind: 'text'; text: string; cost?: number }
  | { kind: 'calls'; calls: readonly AgentCall[]; cost?: number; carry?: unknown }
  | { kind: 'failed'; reason: string; cost?: number };
```

Поля — `readonly`. `carry` возвращается модели как пришёл и живёт до конца вопроса. `reason` — короткий код (`http_429`): скажи это в описании порта.

### 3. Порт набора

```ts
type ToolSet<U extends Identified = Identified> = {
  readonly name: string;
  open(caller: Caller<U>): boolean | Promise<boolean>;
  tools(): readonly AgentTool[]; // { name, description, input: JsonSchema }
  call(call: ToolCall<U>): Promise<ToolResult>; // { text, refused?: true }
};
type ToolCall<U> = { tool: string; input: unknown; caller: Caller<U>; trace: Trace; signal: AbortSignal };
```

В описании порта: набор только читает; маски у своего набора нет, вход уходит тому, к кому он ходит, — отвечает продукт.

### 4. `createAgentModule<U>(deps)`

`AgentModuleDeps<U>` = `ModuleDeps` и `{ model, prompt: string, manifest: AnyAgentManifest, sets, asker(caller, trace), limits, talks, questions }`. `asker` → `{ name?: string; timeZone: string }` или Promise. `limits: { perMonth: number; timeZone: string; perDay?: number; history?: number }`, умолчания — 20 и 10.

`limits` — сразу полной формой: проверяется всё, действует `history`, остальное — с Ф5.

| Неверно (нет поля — ошибка типов) | Отказ сборки, `Error` |
|---|---|
| пустой `prompt` | `createAgentModule: пустой prompt — опиши роль и манеру агента` |
| предел не целое больше нуля | `createAgentModule: limits.<поле> — нужно целое больше нуля, получено <значение>` |
| нет такого пояса | `createAgentModule: limits.timeZone «<пояс>» — такого часового пояса нет` |
| имя набора дважды | `createAgentModule: набор <имя> подключён дважды` |
| имя инструмента не `/^[A-Za-z0-9_-]{1,128}$/` | `createAgentModule: инструмент «<имя>» набора <набор> — нужны латиница, цифры, «_» и «-», до 128 знаков` |
| имя дважды или `offer_place` | `createAgentModule: имя инструмента <имя> занято` |

### 5. Обмен

`asker` → открытые наборы → до 8 обращений к модели.

- Сообщения: последние `history` ходов парами `user`, `agent`, затем вопрос. `fresh` — без истории.
- `open` зовётся раз на вопрос; бросил — набор закрыт, строка в лог. Инструмент закрытого набора — как несуществующий: `Такого инструмента нет.`
- Вызовы обращения идут параллельно, ответы — в их порядке. Девятый и дальше не исполняются: `Не больше 8 вызовов за одно обращение: повтори этот следующим.`
- `call` бросил — `Инструмент не ответил.`, строка в лог, обмен идёт дальше. У всех этих ответов `refused: true`.
- След чтений — та же причина и цепочка, канал `agent`: `Trace.fromJSON({ ...trace.toJSON(), channel: { name: 'agent' } })`.
- `offer_place` есть, когда `manifest.places` не пуст. Описание: `Показать под ответом кнопку в место приложения. Места: tasks — Список задач.` Вход: `{ place }`, `enum` ключей. Верный ключ — `Кнопка появится под ответом.`, в ход идёт последнее место; неверный — `Такого места нет. Есть: tasks.`

**Неудача** (`failed`): модель вернула `failed`, бросила или ответила пустым — пробелы, `calls: []`; восьмое обращение снова просит инструменты; бросили `asker`, `tools`.

**Цена** — сумма `cost`. Хоть одна неизвестна, не конечна, меньше нуля или модель бросила — поля нет: неполная сошла бы за полную. До модели не дошло — `0`.

**Лог** — `logger.warn('ask', 'Агент не ответил', { step, correlationId, reason?, name?, code? })`; `step`: `asker | tools | model | limit`. Сбой набора — `logger.error('ask', 'Набор инструментов не сработал', { set, step, … })`, `step`: `open | call`. Текста ошибки, `stack` и `cause` нет. `reason`, `name`, `code` (или `status`) — если `/^[\w.-]{1,30}$/`, иначе `[скрыто]`: там бывает ключ.

### 6. Операции

- `ask` отдаёт `answered` и `failed`; остальные итоги Def — с Ф5. `register` — «Вопрос», затем «Разговор».
- `fresh` забывает прежнее при любом итоге. Неудача хода не добавляет и разговора не создаёт.
- Разговор читается в `load`; изменился, пока шёл ответ, — `VERSION_CONFLICT`, «Вопрос» уже записан: ответ не попадёт в законченный разговор.
- `getAnswer` — последний ход: `{ text, place? }`; нет — `{}`. `endTalk` — `forget`; разговора нет — `{}`.
- UC создаёт `AbortController` и передаёт `signal` модели и наборам; прерывать начнёт Ф5.
- `forgetTalks` обязано быть в карте: класс с пустым прогоном `{ processed: 0, failed: 0 }`, наполнит Ф5.

### 7. `system` — собирает пакет, слова продукта первыми

```
<prompt продукта>

Сейчас: четверг, 24 декабря 2026 г. в 18:05 (Asia/Almaty).
Спрашивает: Марина.
[redacted] в данных — скрытое значение: скажи, что его не видишь, и не угадывай.
```

Часы приложения, `Intl` `ru-RU`, `dateStyle: 'full'`, `timeStyle: 'short'`, пояс спросившего. Имени нет — нет строки. В имени переводы строк и управляющие знаки — в пробел, до 100 знаков: его вводит человек.

### 8. Подделка

`src/testing/scripted-agent-model.ts`, вход `dmg-core/testing`: `new ScriptedAgentModel(...replies)`. Ответ — `AgentReply` или `(request, signal) => AgentReply | Promise<AgentReply>`; `requests` — копии на момент вызова; `push(...replies)` дописывает. Кончились — бросает `ScriptedAgentModel: ответы кончились, обращение <n>`.

### 9. Поставка

`package.json`, `exports`: `./agent/app` → `./src/agent/app/index.ts`. Вход отдаёт `createAgentModule`, Ar, их ArDef и state, репозитории и типы разделов 1–5. `scripts/consumer-e2e.sh`, `smoke.ts` — импорт `createAgentModule`.

## Случаи

Ритм — по одному. Юнит, 6–10 — через `ApiApp`.

1. `TalkAr`, `QuestionAr`: создан, ход, лишние ходы ушли, забыт; пустой забыт — версия прежняя.
2. `QuestionJsonRepo` — `RepoContract`; `TalkMemoryRepo` — запись, чтение, конфликт, снимок — копия.
3. Промпт: образец целиком; без имени; имя с переводом строки; другой пояс — другой день.
4. Отказы сборки — по строкам таблицы, текст целиком; `NaN`, `0`, `1.5`.
5. Подделка: порядок, функция, кончились.
6. Вопрос → ответ → `getAnswer`; второй несёт историю; двенадцатый — десять ходов, не одиннадцать; чужой разговор не виден.
7. Вызов → ответ → текст; `carry` тот же; два вызова завершились в обратном порядке; восьмое обращение с текстом — `answered`, с вызовами — `failed`, девятого нет; девятый вызов не исполнен.
8. Закрытый набор: нет в `tools`, вызов не доходит; `open` бросил; `call` бросил.
9. Места: верный ключ, неверный, два вызова, мест нет, следующий вопрос места не наследует.
10. Неудача — каждая причина: `failed`, «Вопрос», цена, лог без ключа, который ошибка несёт в `message`, `reason`, `name`. Неудача с `fresh` прежнее забывает, без него хранит.
11. Два вопроса нового человека разом — один `VERSION_CONFLICT`, в файле два «Вопроса» (прототип). `endTalk` посреди ответа в начатом разговоре — `VERSION_CONFLICT`, разговор пуст.
12. `signal` дошёл до модели и набора, не прерван.

**Мутации — да:** обмен, инструменты, `ask`, `TalkAr`, проверка `deps` — деньги и доступ.

## Приёмка

`bun run check`; после коммита `bun run e2e`.

## Документы

`README.md` («Подпути»), `CHANGELOG.md` (снять «исполнения агента нет»), `docs/reference/testing.md` (подделка). `docs:impact` ещё называет `example.md`, `layer-code.md`, `layer-review.md`. Гайд — Ф8.

## Решено в брифе

`ToolSet.call` берёт объект: новые поля не ломают чужие наборы. `manifest` — в `deps`: иначе модуль не знает мест. Восемь вызовов на обращение: иначе один ответ модели — сотня чтений.

**Риски:** до Ф5 молчащая модель держит вопрос без предела, выпуска между фазами нет; `endTalk` посреди первого в жизни вопроса его не отменит — в боте порядок держит очередь. **Комната** — одна, Sonnet medium.

## Сдача
