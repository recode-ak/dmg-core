import * as v from 'valibot';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';

/** Заданный вопрос — для счёта пределов и расхода; текста здесь нет. */
export const QuestionState = v.object({
  ...BaseEntityFields,
  askedBy: F.uuid('спросившего'),
  outcome: F.picklist(['answered', 'failed'], 'Чем кончился вопрос'),
  cost: v.optional(
    v.pipe(
      v.number(),
      // Не `v.finite()`: его нет в JSON Schema (MAN-03).
      v.check((cost) => Number.isFinite(cost)),
      v.minValue(0),
      v.description('Расход на вопрос; нет — неизвестен'),
    ),
  ),
});

export type QuestionState = v.InferOutput<typeof QuestionState>;
