import * as v from 'valibot';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { F } from '#core/kernel/fields/fields';
import { TalkArDef } from '../talk.ar';
import { TalkQuestion } from '../talk.state';

const outcome = <const T extends string>(value: T, description: string) =>
  v.pipe(v.literal(value), v.description(description));

const until = F.timestamp('до которого агент не отвечает');

/**
 * Вопрос агенту. Текста ответа в выходе нет: его отдаёт `getAnswer`, чтобы
 * ответ не оседал там, где хранят результат команды.
 */
export const AskUcDef = UseCaseDef.define({
  name: 'ask',
  label: 'Спросить агента',
  description: 'Задаёт агенту вопрос в текущем или новом разговоре.',
  type: 'command',
  aggregate: TalkArDef,
  callers: ['user'],
  personal: true,
  visible: true,
  policy: allowAll,
  input: v.object({
    text: TalkQuestion,
    fresh: F.boolean('Начать разговор заново'),
  }),
  output: v.variant('outcome', [
    v.object({ outcome: outcome('answered', 'Ответ готов') }),
    v.object({ outcome: outcome('dayLimit', 'Вопросы на сегодня кончились') }),
    v.object({
      outcome: outcome('monthLimit', 'Вопросы на этот месяц кончились'),
      until,
    }),
    v.object({ outcome: outcome('failed', 'Ответить не получилось') }),
    v.object({
      outcome: outcome('paused', 'Агент приостановлен'),
      until,
      again: v.optional(
        v.pipe(
          v.literal(true),
          v.description('Перерыв уже шёл: модель не спрашивали'),
        ),
      ),
    }),
  ]),
  errors: [],
});
