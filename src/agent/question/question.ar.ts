import { Aggregate } from '#core/domain/aggregate/aggregate';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { ok, type Result } from '#core/kernel/result/result';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { QuestionState } from './question.state';

export const QuestionArDef = AggregateDef.define({
  name: 'question',
  label: 'Вопрос',
  description:
    'Один вопрос агенту: кто спросил, чем кончилось и сколько стоил.',
  state: QuestionState,
  events: {},
  errors: {},
});

export type CreateQuestion = Pick<
  QuestionState,
  'uuid' | 'askedBy' | 'outcome' | 'cost'
>;

/** Заданный вопрос: записывается один раз и не меняется. */
export class QuestionAr extends Aggregate<typeof QuestionArDef> {
  private constructor(state: QuestionState) {
    super(QuestionArDef, state);
  }

  static create(
    input: CreateQuestion,
    at: Timestamp,
  ): Result<QuestionAr, never> {
    const { uuid, askedBy, outcome, cost } = input;
    return ok(
      new QuestionAr({
        ...QuestionAr.newState(uuid, at),
        askedBy,
        outcome,
        ...(cost === undefined ? {} : { cost }),
      }),
    );
  }

  static restore(snapshot: QuestionState): QuestionAr {
    return new QuestionAr(snapshot);
  }

  get askedBy() {
    return this.state.askedBy;
  }

  get outcome() {
    return this.state.outcome;
  }

  get createdAt() {
    return this.state.createdAt;
  }
}
