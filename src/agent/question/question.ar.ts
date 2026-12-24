import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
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
