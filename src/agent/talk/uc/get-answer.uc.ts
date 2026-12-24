import * as v from 'valibot';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { TalkArDef } from '../talk.ar';
import { TalkAnswer, TalkPlace } from '../talk.state';

export const GetAnswerUcDef = UseCaseDef.define({
  name: 'getAnswer',
  label: 'Ответ агента',
  description: 'Последний ответ агента в разговоре вызывающего.',
  type: 'query',
  aggregate: TalkArDef,
  callers: ['user'],
  personal: true,
  visible: true,
  policy: allowAll,
  input: v.object({}),
  output: v.object({
    answer: v.optional(
      v.pipe(
        v.object({ text: TalkAnswer, place: v.optional(TalkPlace) }),
        v.description('Последний ответ; разговора нет — пусто'),
      ),
    ),
  }),
  errors: [],
});
