import type { ProcessModel, Transition } from '../graph/process-model';

/** Поворот пути: всё, что не ведёт на следующий этап. */
export interface Turn {
  /** Ключ фишки на рисунке. */
  readonly key: string;
  readonly step: Transition;
  /** Остаётся на том же этапе. */
  readonly self: boolean;
  /** Вправо — вперёд или конец, влево — возврат. */
  readonly side: -1 | 1;
}

/**
 * Делит переходы пути на основной ход и повороты. Рисунок и рассказ берут
 * повороты отсюда, поэтому числа в них одни.
 */
export function turnsOf({ stages, transitions }: ProcessModel): {
  readonly straight: readonly Transition[];
  readonly turns: readonly Turn[];
} {
  const index = new Map(stages.map((s, i) => [s.id, i]));
  const straight: Transition[] = [];
  const turns: Turn[] = [];
  for (const [n, step] of transitions.entries()) {
    const from = index.get(step.from) ?? 0;
    const to = step.to ? index.get(step.to) : undefined;
    const self = to === from;
    // Вложенный путь вернул туда же — человек никуда не свернул.
    if (self && step.nested) continue;
    if (to === from + 1) straight.push(step);
    else {
      const side = to === undefined || to > from ? 1 : -1;
      turns.push({ key: `exit:${step.from}:${n}`, step, self, side });
    }
  }
  return { straight, turns };
}
