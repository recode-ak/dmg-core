import type { Tour, TourStep } from './tour.types';

export interface PlayerEvents {
  tour(lens: string, subject: string): Tour;
  /** Шаг, рассказ или «само» сменились — перерисовать полосу. */
  draw(step: TourStep): void;
  /** Новый шаг на экране. */
  present(step: TourStep): void;
  /** Показ окончен на этом шаге. */
  stop(step: TourStep): void;
}

export type Move = 'forward' | 'back' | 'stop';

/** Откуда пришли: рассказ и шаг, к которым вернёт «назад». */
interface Place {
  readonly tour: Tour;
  readonly at: number;
}

/** Нажатая клавиша — то, что о ней нужно показу. */
export interface Press {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

const MOVES: Readonly<Record<Move, readonly string[]>> = {
  forward: ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'],
  back: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'],
  stop: ['Escape'],
};
/** Сколько шаг стоит на экране, когда показ идёт сам: перелёт и чтение вслух, мс. */
const PAUSE = 2600;
const PER_LETTER = 48;

/** Что клавиша делает с показом; сочетания с Alt, Ctrl и ⌘ — не его. */
export function moveOf(press: Press): Move | undefined {
  if (press.altKey || press.ctrlKey || press.metaKey) return undefined;
  const moves: readonly Move[] = ['forward', 'back', 'stop'];
  return moves.find((move) => MOVES[move].includes(press.key));
}

/** Ход показа без страницы: какой шаг, что дальше и когда листать самому. */
export class Player {
  tour: Tour | undefined;
  at = 0;
  isAuto = false;
  private readonly trail: Place[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly events: PlayerEvents) {}

  start(tour: Tour): void {
    this.trail.length = 0;
    this.tour = tour;
    this.go(0);
  }

  get isLast(): boolean {
    return this.at === (this.tour?.steps.length ?? 0) - 1;
  }

  get canBack(): boolean {
    return this.at > 0 || this.trail.length > 0;
  }

  /** Следующий рассказ; «назад» из него вернёт сюда же. */
  follow(): void {
    const { tour, at } = this;
    if (!tour?.next) return;
    this.trail.push({ tour, at });
    this.tour = this.events.tour(tour.next.lens, tour.next.subject);
    this.go(0);
  }

  go(at: number): void {
    const step = this.tour?.steps[at];
    if (!step) return;
    this.at = at;
    this.events.draw(step);
    this.events.present(step);
    this.wait(step);
  }

  move(move: Move): void {
    if (move === 'forward') this.forward();
    else if (move === 'back') this.back();
    else this.stop();
  }

  toggleAuto(): void {
    this.isAuto = !this.isAuto;
    const { step } = this;
    if (!step) return;
    this.events.draw(step);
    this.wait(step);
  }

  /** Заканчивает показ молча: страница уже занята другим. */
  close(): void {
    clearTimeout(this.timer);
    this.isAuto = false;
    this.tour = undefined;
    this.trail.length = 0;
  }

  private get step(): TourStep | undefined {
    return this.tour?.steps[this.at];
  }

  private stop(): void {
    const { step } = this;
    this.close();
    if (step) this.events.stop(step);
  }

  /** Вперёд; с последнего шага — в продолжение. Сам показ в него не уходит: останавливается. */
  private forward(): void {
    if (!this.isLast) this.go(this.at + 1);
    else if (this.isAuto) this.toggleAuto();
    else this.follow();
  }

  /** Назад; с первого шага — в рассказ, из которого пришли. */
  private back(): void {
    const from = this.at === 0 ? this.trail.pop() : undefined;
    if (from) this.tour = from.tour;
    this.go(from?.at ?? this.at - 1);
  }

  private wait({ title, text }: TourStep): void {
    clearTimeout(this.timer);
    if (!this.isAuto) return;
    const ms = PAUSE + (title.length + text.length) * PER_LETTER;
    this.timer = setTimeout(() => this.forward(), ms);
  }
}
