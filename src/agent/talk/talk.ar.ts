import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { TalkState } from './talk.state';

export const TalkArDef = AggregateDef.define({
  name: 'talk',
  label: 'Разговор',
  description:
    'Разговор человека с агентом: по нему агент понимает следующий вопрос.',
  state: TalkState,
  events: {},
  errors: {},
});
