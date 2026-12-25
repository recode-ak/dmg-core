import { describe, expect, it } from 'bun:test';
import { ScriptedAgentModel, testUuid } from '#core/testing/index';
import {
  agentApp,
  MARINA,
  NOW,
  OLEG,
  operations,
  text,
} from './agent.test-kit';

describe('ask: вопрос и ответ', () => {
  it('ответ отдаёт getAnswer', async () => {
    const model = new ScriptedAgentModel(text('Три задачи.'));
    const app = agentApp({ model });
    const marina = operations(app);

    expect(await marina.answer()).toEqual({});
    expect(await marina.ask('Что у меня?')).toEqual({ outcome: 'answered' });
    expect(await marina.answer()).toEqual({
      answer: { text: 'Три задачи.' },
    });
    expect(model.requests[0]?.messages).toEqual([
      { role: 'user', text: 'Что у меня?' },
    ]);
    expect(model.requests[0]?.system).toStartWith('Ты помощник.\n\nСейчас: ');
  });

  it('второй вопрос несёт историю, fresh — нет', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'), text('в'));
    const marina = operations(agentApp({ model }));
    await marina.ask('1');
    await marina.ask('2');
    expect(model.requests[1]?.messages).toEqual([
      { role: 'user', text: '1' },
      { role: 'agent', text: 'а' },
      { role: 'user', text: '2' },
    ]);
    await marina.ask('3', true);
    expect(model.requests[2]?.messages).toEqual([{ role: 'user', text: '3' }]);
    expect(await marina.answer()).toEqual({ answer: { text: 'в' } });
  });

  it('помнит десять ходов, не одиннадцать', async () => {
    const model = new ScriptedAgentModel();
    const app = agentApp({ model });
    const marina = operations(app);
    for (let n = 1; n <= 12; n++) {
      model.push(text(`о${n}`));
      await marina.ask(`в${n}`);
    }
    const sent = model.requests[11]?.messages ?? [];
    expect(sent).toHaveLength(21);
    expect(sent[0]).toEqual({ role: 'user', text: 'в2' });
    expect((await app.talks.findById(MARINA.uuid))?.turns).toHaveLength(10);
  });

  it('limits.history задаёт, сколько ходов помнить', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'), text('в'));
    const marina = operations(
      agentApp({
        model,
        limits: { history: 1 },
      }),
    );
    for (const n of ['1', '2', '3']) await marina.ask(n);
    expect(model.requests[2]?.messages).toEqual([
      { role: 'user', text: '2' },
      { role: 'agent', text: 'б' },
      { role: 'user', text: '3' },
    ]);
  });

  it('модель получает uuid спросившего строчными', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    const app = agentApp({ model });
    await operations(app, { uuid: testUuid(1, 'abcdefab').toUpperCase() }).ask(
      '?',
    );
    await operations(app, OLEG).ask('?');
    expect(model.requests.map((r) => r.askedBy)).toEqual([
      testUuid(1, 'abcdefab'),
      OLEG.uuid,
    ]);
  });

  it('ссылка, команда и имя в ответе доходят как есть', async () => {
    const answer = 'Смотри [тут](https://a.kz), /start, @name_bot и a@b.kz';
    const model = new ScriptedAgentModel(text(answer), text('да'));
    const marina = operations(agentApp({ model }));
    await marina.ask('1');
    expect(await marina.answer()).toEqual({ answer: { text: answer } });
    await marina.ask('2');
    expect(model.requests[1]?.messages[1]).toEqual({
      role: 'agent',
      text: answer,
    });
  });

  it('разговор двухдневной давности помнится', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    const app = agentApp({ model });
    const marina = operations(app);
    await marina.ask('1');
    app.setNow(NOW + 2 * 86_400_000);
    expect(await marina.answer()).toEqual({ answer: { text: 'а' } });
    await marina.ask('2');
    expect(model.requests[1]?.messages).toHaveLength(3);
  });

  it('длинный вопрос уходит модели целиком', async () => {
    const question = 'я'.repeat(5000);
    const model = new ScriptedAgentModel(text('а'));
    const marina = operations(agentApp({ model }));
    expect(await marina.ask(question)).toEqual({ outcome: 'answered' });
    expect(model.requests[0]?.messages).toEqual([
      { role: 'user', text: question },
    ]);
  });

  it('чужой разговор не виден и не уходит модели', async () => {
    const model = new ScriptedAgentModel(text('Марине'), text('Олегу'));
    const app = agentApp({ model });
    await operations(app).ask('секрет Марины');
    const oleg = operations(app, OLEG);
    expect(await oleg.answer()).toEqual({});
    await oleg.ask('а я?');
    expect(model.requests[1]?.messages).toEqual([
      { role: 'user', text: 'а я?' },
    ]);
    expect(await operations(app).answer()).toEqual({
      answer: { text: 'Марине' },
    });
  });

  it('endTalk забывает; без разговора — пусто', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    const marina = operations(agentApp({ model }));
    expect(await marina.end()).toEqual({});
    await marina.ask('1');
    expect(await marina.end()).toEqual({});
    expect(await marina.answer()).toEqual({});
    await marina.ask('2');
    expect(model.requests[1]?.messages).toEqual([{ role: 'user', text: '2' }]);
  });
});
