import { describe, expect, it } from 'bun:test';
import type { AgentMessage, AgentRequest } from '../agent/app/agent-model';
import { ScriptedAgentModel } from './scripted-agent-model';

const signal = new AbortController().signal;
const request = (messages: AgentMessage[] = []): AgentRequest => ({
  system: 's',
  askedBy: 'спросивший',
  messages,
  tools: [],
});

describe('ScriptedAgentModel', () => {
  it('отдаёт ответы по порядку, push дописывает', async () => {
    const model = new ScriptedAgentModel({ kind: 'text', text: 'раз' });
    model.push({ kind: 'text', text: 'два' }, { kind: 'failed', reason: 'x' });
    expect(await model.reply(request(), signal)).toEqual({
      kind: 'text',
      text: 'раз',
    });
    expect(await model.reply(request(), signal)).toEqual({
      kind: 'text',
      text: 'два',
    });
    expect(await model.reply(request(), signal)).toEqual({
      kind: 'failed',
      reason: 'x',
    });
  });

  it('функция получает запрос и signal', async () => {
    const model = new ScriptedAgentModel(async (asked, given) => ({
      kind: 'text',
      text: `${asked.system} ${given === signal}`,
    }));
    expect(await model.reply(request(), signal)).toEqual({
      kind: 'text',
      text: 's true',
    });
  });

  it('запрос запоминается копией на момент вызова', async () => {
    const model = new ScriptedAgentModel({ kind: 'text', text: 'а' });
    const messages: AgentMessage[] = [{ role: 'user', text: 'вопрос' }];
    await model.reply(request(messages), signal);
    messages.push({ role: 'agent', text: 'позже' });
    expect(model.requests).toEqual([
      request([{ role: 'user', text: 'вопрос' }]),
    ]);
  });

  it('ответы кончились — исключение с номером обращения', async () => {
    const model = new ScriptedAgentModel({ kind: 'text', text: 'а' });
    await model.reply(request(), signal);
    await expect(model.reply(request(), signal)).rejects.toThrow(
      new Error('ScriptedAgentModel: ответы кончились, обращение 2'),
    );
    expect(model.requests).toHaveLength(2);
  });
});
