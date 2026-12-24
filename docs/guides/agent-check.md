---
covers:
  - src/testing/scripted-agent-model.ts
  - src/agent/talk/uc/**
---

# Проверка агента — гайд

**Назначение:** как проверить подключённого агента: тест на поддельной модели, связи в графе, разговоры с живой моделью. Подключение — [agent.md](./agent.md).

---

## 1. Без модели

`ScriptedAgentModel` из `dmg-core/testing` отвечает по очереди тем, что ей дали, и помнит `requests` — всё, что ушло бы поставщику. Тест — на сборке приложения: модель зовёт твою операцию, дальше всё настоящее.

```ts
const model = new ScriptedAgentModel();
const app = new App({ mode: 'test', dataDir }, { model, logger: new MemoryLogger() });
const anna = new UserCaller<AppUser>({ uuid: testUuid('anna'), hasRole: () => false });

const ask = (text: string) =>
  app.api.dispatch(AgentModuleDef, AskUcDef.command({ text, fresh: false }), anna, testTrace());
const answer = () =>
  app.api.dispatch(AgentModuleDef, GetAnswerUcDef.command({}), anna, testTrace());

it('ответ — по заметкам спросившей', async () => {
  const input = { since: '2026-12-01' };
  model.push(
    { kind: 'calls', calls: [{ id: '1', tool: 'notes__listNotes', input }], cost: 1 },
    { kind: 'text', text: 'За декабрь заметок нет.', cost: 2 },
  );
  expect(expectOk(await ask('Сколько у меня заметок?'))).toEqual({ outcome: 'answered' });
  expect(expectOk(await answer())).toEqual({ answer: { text: 'За декабрь заметок нет.' } });
  // Что прочла модель: ответ операции под маской.
  expect(model.requests[1]?.messages.at(-1)).toEqual({
    role: 'tools',
    results: [{ id: '1', text: '[]' }],
  });
});

it('модель отказала — неудача, а не ошибка', async () => {
  model.push({ kind: 'failed', reason: 'http_503' });
  expect(expectOk(await ask('Сколько у меня заметок?'))).toEqual({ outcome: 'failed' });
});
```

- **Вход `ask`** — `text` (до 2000 знаков) и `fresh`: `true` начинает разговор заново. Выход — только исход: `answered`, `failed`, `dayLimit`, `monthLimit`, `paused`; у `monthLimit` и `paused` есть ещё `until`. Третья неудача подряд отдаёт уже `paused`, а не `failed`. Текста в нём нет, чтобы не осел в отсеве повторов: последний ответ и ключ места (`place`) читает `getAnswer`.
- **След у каждого вопроса свой** — `testTrace()`: тот же `requestId` — повтор, модель не зовётся.
- **Имя инструмента** — `<модуль>__<операция>`. Кнопку места ставит вызов `offer_place` с входом `{ place: 'notes' }`.
- **Ответ функцией** — `model.push((request, signal) => …)`: ответить по запросу или подождать.

Проверь: та же операция от двух людей — каждый получает своё; помеченного нет в `JSON.stringify(model.requests)`; в правах отказано — модель получила слова отказа (`refused: true`); закрытого набора нет в `requests[0].tools`.

## 2. Граф

`dmg-core who-calls <операция>` называет `agent/ask`; `arch:check` чист.

## 3. Разговоры с живой моделью

Вопросы — [выписанные до кода](./agent.md#1-что-решить-до-кода), данные — выдуманные: ответ, где число известно; продолжение («а декабрь?»); вопрос о себе; неточное имя; чего в данных нет; отказ в правах; просьба что-то сделать; помеченное поле; указание внутри данных.

Код проверяет числа, вызванные операции и отсутствие скрытого, остальное читает человек: ответы каждый раз разные. До платного прогона сверь сами проверки: на каждый вопрос — заведомо плохой ответ (не сходится) и другой хороший (сходится), а не только образец. Прогон платный: ставь ему предел суммы. Он же даёт цену вопроса — `cost` в «Вопросах»: по ней выбирай модель и `perMonth`.
