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

  it('вопрос — до 2000 знаков', () => {
    const ask = (text: string) =>
      v.safeParse(AskUcDef.input, { text, fresh: false }).success;
    expect(ask('а'.repeat(2000))).toBe(true);
    expect(ask('а'.repeat(2001))).toBe(false);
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

  it('итоги ask: until — только у monthLimit и paused, again — только у paused', () => {
    const parse = (value: unknown) => v.safeParse(AskUcDef.output, value);
    for (const outcome of ['answered', 'dayLimit', 'failed']) {
      expect(parse({ outcome, again: true }).output).toEqual({ outcome });
    }
    for (const outcome of ['monthLimit', 'paused']) {
      expect(parse({ outcome }).success).toBe(false);
      expect(parse({ outcome, until: 1 }).output).toEqual({
        outcome,
        until: 1,
      });
    }
    const again = { until: 1, again: true };
    expect(parse({ outcome: 'paused', ...again }).output).toEqual({
      outcome: 'paused',
      ...again,
    });
    expect(parse({ outcome: 'monthLimit', ...again }).output).toEqual({
      outcome: 'monthLimit',
      until: 1,
    });
    expect(parse({ outcome: 'paused', until: 1, again: false }).success).toBe(
      false,
    );
  });

  it('расход вопроса — конечное число не меньше нуля', () => {
    const [, question] = AgentModuleDef.aggregates;
    const cost = (value: number) =>
      v.safeParse(question.state.entries.cost, value).success;
    expect(cost(0)).toBe(true);
    expect(cost(1.5)).toBe(true);
    expect(cost(-1)).toBe(false);
    expect(cost(Number.POSITIVE_INFINITY)).toBe(false);
    expect(cost(Number.NaN)).toBe(false);
  });

  it('forgetTalks — раз в час по разговорам', () => {
    const [job] = AgentModuleDef.jobs;
    expect(job?.schedule).toEqual({ kind: 'interval', intervalMs: 3_600_000 });
    expect(job?.scans.map((a) => a.name)).toEqual(['talk']);
  });
});
