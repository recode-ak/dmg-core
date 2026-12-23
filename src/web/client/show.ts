import { moveOf, Player, type PlayerEvents } from '../tour/player';
import type { Tour, TourStep } from '../tour/tour.types';
import { button, h } from './dom';

export type ShowEvents = Omit<PlayerEvents, 'draw'>;

/** Показ: полоса с фразой внизу страницы, шаги вперёд и назад. */
export class Show {
  private readonly player: Player;
  private hands: readonly HTMLElement[] = [];

  constructor(
    private readonly el: HTMLElement,
    events: ShowEvents,
  ) {
    this.player = new Player({
      tour: (lens, subject) => events.tour(lens, subject),
      draw: (step) => this.draw(step),
      present: (step) => events.present(step),
      stop: (step) => {
        this.el.hidden = true;
        events.stop(step);
      },
    });
  }

  get isOn(): boolean {
    return this.player.tour !== undefined;
  }

  start(tour: Tour): void {
    this.el.hidden = false;
    this.player.start(tour);
  }

  /** Заканчивает показ молча: страница уже идёт в другое место. */
  close(): void {
    this.player.close();
    this.el.hidden = true;
  }

  key(e: KeyboardEvent): boolean {
    const move = this.isOn ? moveOf(e) : undefined;
    if (!move || pressesButton(e)) return false;
    this.player.move(move);
    return true;
  }

  private draw(step: TourStep): void {
    const { player } = this;
    const { tour, at } = player;
    if (!tour) return;
    const last = at === tour.steps.length - 1;
    const marks = tour.steps.map((s, i) => {
      const mark = button('', () => player.go(i), i <= at ? 'done' : undefined);
      mark.title = s.title;
      mark.setAttribute('aria-label', `Шаг ${i + 1}: ${s.title}`);
      return mark;
    });
    const back = button('←', () => player.move('back'), 'step');
    back.title = 'Назад';
    back.toggleAttribute('disabled', at === 0);
    const next = button(
      last && tour.next ? `${tour.next.text} →` : '→',
      () => player.move('forward'),
      'step next',
    );
    next.title = 'Дальше';
    next.toggleAttribute('disabled', last && !tour.next);
    const auto = button(
      player.isAuto ? 'Остановить' : 'Листать само',
      () => player.toggleAuto(),
      'quiet',
    );
    const stop = button('Выйти · Esc', () => player.move('stop'), 'quiet');
    const hands = [back, next, auto, stop];
    // Полоса рисуется заново — фокус клавиатуры остаётся на той же кнопке.
    const held = this.hands.findIndex((el) => el.matches(':focus-visible'));
    this.hands = hands;
    this.el.replaceChildren(
      h('div', { class: 'marks' }, marks),
      h(
        'div',
        { class: 'said' },
        h('small', {}, `${tour.title} · ${at + 1} из ${tour.steps.length}`),
        h('h2', {}, step.title),
        h('p', {}, step.text),
      ),
      h(
        'div',
        { class: 'hands' },
        h('div', {}, back, next),
        h('div', {}, auto, stop),
      ),
    );
    hands[held]?.focus();
  }
}

/** Enter и пробел на кнопке, выбранной с клавиатуры, нажимают её. */
function pressesButton({ key, target }: KeyboardEvent): boolean {
  return (
    (key === 'Enter' || key === ' ') &&
    target instanceof Element &&
    target.matches('button:focus-visible')
  );
}
