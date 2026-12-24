import { describe, expect, it } from 'bun:test';
import { AgentManifest } from '#core/agent/agent-manifest';
import { ListTasksUcDef } from '#core/testing/example/platform/domain/todo/contract';
import { useTempDir } from '#core/testing/index';
import { agentApp } from './agent.test-kit';
import type { AgentTool } from './agent-model';
import type { AgentLimits } from './create-agent-module';
import type { ToolSet } from './tool-set';

const tool = (name: string): AgentTool => ({
  name,
  description: 'Инструмент',
  input: { type: 'object', properties: {} },
});

const set = (name: string, ...tools: string[]): ToolSet => ({
  name,
  open: () => true,
  tools: () => tools.map(tool),
  call: async () => ({ text: '' }),
});

describe('createAgentModule: отказы сборки', () => {
  const dir = useTempDir('agent-deps-');
  const build = (over: Parameters<typeof agentApp>[1]) => () =>
    agentApp(dir(), over);

  it('годные зависимости собираются', () => {
    expect(
      build({
        sets: [set('a', 'x', 'y_1-Z', 'n'.repeat(128)), set('b', 'z')],
        limits: { perMonth: 1, perDay: 1, history: 1, timeZone: 'UTC' },
      }),
    ).not.toThrow();
  });

  it.each(['', '  \n '])('пустой prompt «%s»', (prompt) => {
    expect(build({ prompt })).toThrow(
      new Error(
        'createAgentModule: пустой prompt — опиши роль и манеру агента',
      ),
    );
  });

  it.each([
    ['perMonth', 0],
    ['perMonth', Number.NaN],
    ['perDay', 1.5],
    ['history', -1],
    ['history', 0],
  ])('предел %s = %p', (field, value) => {
    const limits = { perMonth: 10, timeZone: 'UTC', [field]: value };
    expect(build({ limits })).toThrow(
      new Error(
        `createAgentModule: limits.${field} — нужно целое больше нуля, получено ${value}`,
      ),
    );
  });

  it('нет такого пояса', () => {
    expect(build({ limits: { perMonth: 1, timeZone: 'Марс/Олимп' } })).toThrow(
      new Error(
        'createAgentModule: limits.timeZone «Марс/Олимп» — такого часового пояса нет',
      ),
    );
  });

  it('набор дважды', () => {
    expect(build({ sets: [set('a', 'x'), set('a', 'y')] })).toThrow(
      new Error('createAgentModule: набор a подключён дважды'),
    );
  });

  it.each(['', 'два слова', 'a.b', 'задачи', 'n'.repeat(129)])(
    'имя инструмента «%s»',
    (name) => {
      expect(build({ sets: [set('a', name)] })).toThrow(
        new Error(
          `createAgentModule: инструмент «${name}» набора a — нужны латиница, цифры, «_» и «-», до 128 знаков`,
        ),
      );
    },
  );

  it.each([
    ['в одном наборе', [set('a', 'x', 'x')], 'x'],
    ['в двух наборах', [set('a', 'x'), set('b', 'x')], 'x'],
    ['offer_place — своё', [set('a', 'offer_place')], 'offer_place'],
  ])('имя занято: %s', (_, sets, name) => {
    const manifest = AgentManifest.define({ operations: [] });
    expect(build({ sets, manifest })).toThrow(
      new Error(`createAgentModule: имя инструмента ${name} занято`),
    );
  });

  describe('паспорт с операциями', () => {
    const manifest = AgentManifest.define({ operations: [ListTasksUcDef] });
    const refusal = new Error(
      'createAgentModule: в паспорте есть операции, а набора operations нет: добавь new OperationTools(…) или убери операции',
    );

    it.each([
      ['наборов нет', []],
      ['есть только чужой', [set('a', 'x')]],
    ])('без набора operations — отказ: %s', (_, sets) => {
      expect(build({ manifest, sets })).toThrow(refusal);
    });

    it('свой набор с тем же именем годится', () => {
      expect(build({ manifest, sets: [set('operations', 'x')] })).not.toThrow();
    });

    it('без операций набор не нужен', () => {
      const empty = AgentManifest.define({ operations: [] });
      expect(build({ manifest: empty, sets: [] })).not.toThrow();
    });
  });

  it('без обязательного поля — ошибка типов и отказ сборки', () => {
    // @ts-expect-error perMonth обязателен
    const limits: AgentLimits = { timeZone: 'UTC' };
    const over = { limits };
    expect(build(over)).toThrow(
      new Error(
        'createAgentModule: limits.perMonth — нужно целое больше нуля, получено undefined',
      ),
    );
  });
});
