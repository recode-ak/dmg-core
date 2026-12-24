import * as v from 'valibot';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { TalkArDef } from '../talk.ar';

export const EndTalkUcDef = UseCaseDef.define({
  name: 'endTalk',
  label: 'Закончить разговор',
  description: 'Следующий вопрос начнёт разговор заново.',
  type: 'command',
  aggregate: TalkArDef,
  callers: ['user'],
  personal: true,
  visible: true,
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [],
});
