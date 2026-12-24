import { describe, expect, it } from 'bun:test';
import { AgentManifest } from '#core/agent/agent-manifest';
import { ScriptedAgentModel, useTempDir } from '#core/testing/index';
import { agentApp, operations, text } from './agent.test-kit';
import type { AgentReply } from './agent-model';

const offer = (...places: unknown[]): AgentReply => ({
  kind: 'calls',
  cost: 1,
  calls: places.map((place, i) => ({
    id: `c${i + 1}`,
    tool: 'offer_place',
    input: place === undefined ? null : { place },
  })),
});

const shown = 'Кнопка появится под ответом.';

const two = AgentManifest.define({
  operations: [],
  places: { tasks: 'Список задач', people: 'Люди' },
});

describe('обмен: offer_place', () => {
  const dir = useTempDir('agent-places-');

  it('описание и вход называют места', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    await operations(agentApp(dir(), { model })).ask('?');
    await operations(agentApp(dir(), { model, manifest: two })).ask('?');

    expect(model.requests[0]?.tools).toEqual([
      {
        name: 'offer_place',
        description:
          'Показать под ответом кнопку в место приложения. Места: tasks — Список задач.',
        input: {
          type: 'object',
          properties: { place: { type: 'string', enum: ['tasks'] } },
          required: ['place'],
        },
      },
    ]);
    expect(model.requests[1]?.tools[0]?.description).toBe(
      'Показать под ответом кнопку в место приложения. Места: tasks — Список задач; people — Люди.',
    );
  });

  it('точка в конце слов места не удваивается', async () => {
    const dotted = AgentManifest.define({
      operations: [],
      places: { tasks: 'Список задач.', people: 'Люди. ' },
    });
    const model = new ScriptedAgentModel(text('а'));
    await operations(agentApp(dir(), { model, manifest: dotted })).ask('?');
    expect(model.requests[0]?.tools[0]?.description).toBe(
      'Показать под ответом кнопку в место приложения. Места: tasks — Список задач; people — Люди.',
    );
  });

  it('верный ключ — место под ответом', async () => {
    const model = new ScriptedAgentModel(offer('tasks'), text('Вот.'));
    const marina = operations(agentApp(dir(), { model }));
    await marina.ask('?');
    expect(model.requests[1]?.messages.at(-1)).toEqual({
      role: 'tools',
      results: [{ id: 'c1', text: shown }],
    });
    expect(await marina.answer()).toEqual({
      answer: { text: 'Вот.', place: 'tasks' },
    });
  });

  it.each(['settings', 'toString', 7, undefined])(
    'неверный ключ %p — отказ, места нет',
    async (place) => {
      const model = new ScriptedAgentModel(offer(place), text('Вот.'));
      const marina = operations(agentApp(dir(), { model, manifest: two }));
      await marina.ask('?');
      expect(model.requests[1]?.messages.at(-1)).toEqual({
        role: 'tools',
        results: [
          {
            id: 'c1',
            text: 'Такого места нет. Есть: tasks, people.',
            refused: true,
          },
        ],
      });
      expect(await marina.answer()).toEqual({ answer: { text: 'Вот.' } });
    },
  );

  it('из нескольких вызовов в ход идёт последнее место', async () => {
    const model = new ScriptedAgentModel(
      offer('tasks', 'people'),
      offer('nope'),
      text('Вот.'),
    );
    const marina = operations(agentApp(dir(), { model, manifest: two }));
    await marina.ask('?');
    expect(await marina.answer()).toEqual({
      answer: { text: 'Вот.', place: 'people' },
    });
  });

  it('следующий вопрос места не наследует', async () => {
    const model = new ScriptedAgentModel(offer('tasks'), text('а'), text('б'));
    const marina = operations(agentApp(dir(), { model }));
    await marina.ask('1');
    await marina.ask('2');
    expect(await marina.answer()).toEqual({ answer: { text: 'б' } });
  });

  it('мест нет — инструмента нет', async () => {
    const manifest = AgentManifest.define({ operations: [] });
    const model = new ScriptedAgentModel(offer('tasks'), text('Вот.'));
    const marina = operations(agentApp(dir(), { model, manifest }));
    await marina.ask('?');
    expect(model.requests[0]?.tools).toEqual([]);
    expect(model.requests[1]?.messages.at(-1)).toEqual({
      role: 'tools',
      results: [{ id: 'c1', text: 'Такого инструмента нет.', refused: true }],
    });
  });
});
