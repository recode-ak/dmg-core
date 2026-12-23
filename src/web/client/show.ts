import type { Tour, TourStep } from '../tour/tour.types';
import { button, h } from './dom';

export interface ShowEvents {
  tour(lens: string, subject: string): Tour;
  present(step: TourStep): void;
  /** Показ окончен на этом шаге. */
  stop(step: TourStep): void;
}

const FORWARD = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
const BACK = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];
/** Сколько шаг стоит на экране, когда показ идёт сам: перелёт и чтение вслух, мс. */
const PAUSE = 2600;
const PER_LETTER = 48;

/** Показ: полоса с фразой внизу страницы, шаги вперёд и назад. */
export class Show {
  private tour: Tour | undefined;
  private at = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isAuto = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly events: ShowEvents,
  ) {}

  get isOn(): boolean {
    return this.tour !== undefined;
  }

  start(tour: Tour): void {
    this.tour = tour;
    this.el.hidden = false;
    this.go(0);
  }

  key(key: string): boolean {
    if (!this.isOn) return false;
    if (key === 'Escape') this.stop();
    else if (FORWARD.includes(key)) this.forward();
    else if (BACK.includes(key)) this.go(this.at - 1);
    else return false;
    return true;
  }

  private go(at: number): void {
    const step = this.tour?.steps[at];
    if (!step) return;
    this.at = at;
    this.draw(step);
    this.events.present(step);
    this.wait(step);
  }

  /** Вперёд; за последним шагом — следующий рассказ, если он назван. */
  private forward(): void {
    const { tour, at } = this;
    if (!tour) return;
    if (at < tour.steps.length - 1) this.go(at + 1);
    else if (tour.next) {
      this.start(this.events.tour(tour.next.lens, tour.next.subject));
    }
  }

  private stop(): void {
    const step = this.tour?.steps[this.at];
    clearTimeout(this.timer);
    this.isAuto = false;
    this.tour = undefined;
    this.el.hidden = true;
    if (step) this.events.stop(step);
  }

  private wait({ title, text }: TourStep): void {
    clearTimeout(this.timer);
    if (!this.isAuto) return;
    const ms = PAUSE + (title.length + text.length) * PER_LETTER;
    this.timer = setTimeout(() => this.forward(), ms);
  }

  private toggleAuto(): void {
    this.isAuto = !this.isAuto;
    const step = this.tour?.steps[this.at];
    if (!step) return;
    this.draw(step);
    this.wait(step);
  }

  private draw(step: TourStep): void {
    const { tour, at } = this;
    if (!tour) return;
    const last = at === tour.steps.length - 1;
    const marks = tour.steps.map((s, i) => {
      const mark = button('', () => this.go(i), i <= at ? 'done' : undefined);
      mark.title = s.title;
      mark.setAttribute('aria-label', `Шаг ${i + 1}: ${s.title}`);
      return mark;
    });
    const back = button('←', () => this.go(at - 1), 'step');
    back.title = 'Назад';
    back.toggleAttribute('disabled', at === 0);
    const next = button(
      last && tour.next ? `${tour.next.text} →` : '→',
      () => this.forward(),
      'step next',
    );
    next.title = 'Дальше';
    next.toggleAttribute('disabled', last && !tour.next);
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
        h(
          'div',
          {},
          button(
            this.isAuto ? 'Остановить' : 'Листать само',
            () => this.toggleAuto(),
            'quiet',
          ),
          button('Выйти · Esc', () => this.stop(), 'quiet'),
        ),
      ),
    );
  }
}
