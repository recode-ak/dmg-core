import { describe, expect, test } from 'bun:test';
import { ScriptedAgentModel, useTempDir } from '#core/testing/index';

import { agentApp, operations, text } from './agent.test-kit';

describe('ask: ссылки в ответе модели', () => {
  const dir = useTempDir();

  test('человек и модель в истории видят очищенное', async () => {
    const model = new ScriptedAgentModel(
      text('Смотри [тут](https://a.kz) и https://b.kz'),
      text('да'),
    );
    const person = operations(agentApp(dir(), { model }));
    await person.ask('раз');
    expect(await person.answer()).toEqual({
      answer: { text: 'Смотри тут и …' },
    });
    await person.ask('два');
    expect(model.requests[1]?.messages[1]).toEqual({
      role: 'agent',
      text: 'Смотри тут и …',
    });
  });

  test('после чистки пусто — неудача, хода нет', async () => {
    const model = new ScriptedAgentModel(text(' \u200B\u2060 '));
    const person = operations(agentApp(dir(), { model }));
    expect(await person.ask('раз')).toEqual({ outcome: 'failed' });
    expect(await person.answer()).toEqual({});
  });
});
