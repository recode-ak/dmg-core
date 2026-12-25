import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { ArchChecker } from '../arch/arch-checker';
import { REDACTED, SensitiveMask } from '../kernel/schema/sensitive-mask';
import { AgentModuleDef } from './agent.module';
import { AskUcDef } from './talk/uc/ask.uc';
import { GetAnswerUcDef } from './talk/uc/get-answer.uc';

describe('AgentModuleDef', () => {
  it('проверки Def чисты: тексты, описания полей, схемы', () => {
    const checker = ArchChecker.defsOf([AgentModuleDef]);
    expect(checker.report()).toEqual([]);
    expect(checker.todos()).toEqual([]);
  });

  it('поставлен пакетом dmg-core, без зависимостей и реакций', () => {
    expect(AgentModuleDef.suppliedBy).toBe('dmg-core');
    expect(AgentModuleDef.external).toBe(false);
    expect(AgentModuleDef.dependsOn).toEqual([]);
    expect(AgentModuleDef.reactions).toEqual([]);
  });

  it('вопрос любой длины, пустой — нет', () => {
    const ask = (text: string) =>
      v.safeParse(AskUcDef.input, { text, fresh: false }).success;
    expect(ask('а'.repeat(100_000))).toBe(true);
    expect(ask('')).toBe(false);
    // Пробелы не срезаются: текст уходит модели как написан.
    expect(v.parse(AskUcDef.input, { text: ' а ', fresh: true }).text).toBe(
      ' а ',
    );
  });

  it('маска скрывает вопрос и ответ', () => {
    const mask = new SensitiveMask();
    expect(
      mask.apply(AskUcDef.input, { text: 'секретное', fresh: true }),
    ).toEqual({ text: REDACTED, fresh: true });
    expect(
      mask.apply(GetAnswerUcDef.output, {
        answer: { text: 'ответ', place: 'tasks' },
      }),
    ).toEqual({ answer: { text: REDACTED, place: 'tasks' } });
  });

  it('итоги ask: answered и failed', () => {
    const parse = (outcome: string) =>
      v.safeParse(AskUcDef.output, { outcome }).success;
    expect(['answered', 'failed', 'иное'].map(parse)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('один агрегат — разговор, заданий нет', () => {
    expect(AgentModuleDef.aggregates.map((a) => a.name)).toEqual(['talk']);
    expect(AgentModuleDef.jobs).toEqual([]);
  });
});
