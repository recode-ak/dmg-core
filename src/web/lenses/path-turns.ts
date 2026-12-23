import type { ProcessModel, Transition } from '../graph/process-model';
import type { WebNode } from '../graph/web-graph.types';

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

export interface Turns {
  /** Основной ход по порядку. */
  readonly main: readonly WebNode[];
  /** Этапы в стороне: на них только сворачивают, а дальше по пути они не ведут. */
  readonly aside: readonly WebNode[];
  readonly straight: readonly Transition[];
  readonly turns: readonly Turn[];
}

/**
 * Делит этапы и переходы пути на основной ход и повороты. Рисунок, панель и
 * рассказ берут их отсюда, поэтому числа и номера в них одни.
 */
export function turnsOf({ stages, transitions }: ProcessModel): Turns {
  const index = new Map(stages.map((s, i) => [s.id, i]));
  const at = (id: string): number => index.get(id) ?? 0;
  const main: WebNode[] = [];
  const aside: WebNode[] = [];
  for (const stage of stages) {
    const before = main.at(-1);
    const into = transitions.filter(
      (t) => t.to === stage.id && t.from !== stage.id,
    );
    const onwards = transitions.some(
      (t) => t.from === stage.id && t.to && at(t.to) > at(stage.id),
    );
    const isAside =
      before !== undefined &&
      into.length > 0 &&
      !into.some((t) => t.from === before.id) &&
      !onwards;
    (isAside ? aside : main).push(stage);
  }
  const next = new Map(main.map((s, i) => [s.id, main[i + 1]?.id]));
  const straight: Transition[] = [];
  const turns: Turn[] = [];
  for (const [n, step] of transitions.entries()) {
    const self = step.to === step.from;
    // Вложенный путь вернул туда же — человек никуда не свернул.
    if (self && step.nested) continue;
    if (step.to && step.to === next.get(step.from)) straight.push(step);
    else {
      const forward = !step.to || at(step.to) > at(step.from);
      turns.push({
        key: `exit:${step.from}:${n}`,
        step,
        self,
        side: forward ? 1 : -1,
      });
    }
  }
  return { main, aside, straight, turns };
}

/** Название этапа с номером; у этапа в стороне номера нет. */
export function stageTitle({ main }: Turns, stage: WebNode): string {
  const at = main.findIndex((s) => s.id === stage.id);
  return at < 0 ? stage.label : `${at + 1}. ${stage.label}`;
}
