import * as v from 'valibot';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';

/** Вопрос человека — личные данные; та же схема во входе `ask`. */
export const TalkQuestion = F.sensitive(
  v.pipe(F.string('Вопрос человека'), v.maxLength(2000)),
);

/** Ответ агента — личные данные; та же схема в выходе `getAnswer`. */
export const TalkAnswer = F.sensitive(F.string('Ответ агента'));

/** Ключ места приложения из `AgentManifest.places`. */
export const TalkPlace = F.string('Ключ места приложения, куда ведёт ответ');

/** Разговор человека с агентом: вопросы и ответы по порядку. */
export const TalkState = v.object({
  ...BaseEntityFields,
  ownerId: F.uuid('владельца'),
  turns: v.pipe(
    v.array(
      v.object({
        question: TalkQuestion,
        answer: TalkAnswer,
        place: v.optional(TalkPlace),
        at: F.timestamp('вопроса'),
      }),
    ),
    v.description('Вопросы и ответы разговора по порядку'),
  ),
});

export type TalkState = v.InferOutput<typeof TalkState>;
