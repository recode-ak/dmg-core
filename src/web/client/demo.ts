import { button, h } from './dom';

/** Пометка у легенды: рисунок бывает неточен — и что делать, если видишь ошибку. */
export class DemoNote {
  readonly root: HTMLElement;
  private readonly details: HTMLDetailsElement;
  private readonly copy: HTMLElement;
  private readonly spare = h('textarea', { hidden: true });

  /** `chosen` — что сейчас выбрано на рисунке, словами. */
  constructor(private readonly chosen: () => string | undefined) {
    this.copy = button('Скопировать место', () => void this.take(), 'main');
    this.details = h(
      'details',
      {},
      h(
        'summary',
        {},
        h('b', {}, 'Демо-режим'),
        h('span', {}, ' · видишь ошибку?'),
      ),
      h(
        'div',
        {},
        h(
          'p',
          {},
          'Рисунок собран из описания программы. Он может быть неточным или ошибочным.',
        ),
        h('p', {}, 'Видишь ошибку или сомневаешься:'),
        h(
          'ol',
          {},
          h('li', {}, 'Нажми на это место рисунка.'),
          h('li', {}, 'Скопируй ссылку на него: ', this.copy),
          h(
            'li',
            {},
            'Отправь тому, кто дал тебе эту страницу, и допиши, что не так.',
          ),
        ),
        this.spare,
      ),
    ) as HTMLDetailsElement;
    this.details.addEventListener('toggle', () => this.reset());
    this.root = h('div', { class: 'demo' }, this.details);
  }

  /** Закрывает пояснение; `false` — оно и не было открыто. */
  close(): boolean {
    const { open } = this.details;
    this.details.open = false;
    return open;
  }

  private reset(): void {
    this.copy.textContent = 'Скопировать место';
    this.spare.hidden = true;
  }

  private async take(): Promise<void> {
    const chosen = this.chosen();
    const text = [
      document.title,
      ...(chosen ? [`Выбрано: ${chosen}`] : []),
      location.href,
      'Что не так: ',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.copy.textContent = 'Скопировано';
    } catch {
      // Буфер закрыт браузером — текст остаётся выделить самому.
      const spare = this.spare as HTMLTextAreaElement;
      spare.value = text;
      spare.hidden = false;
      spare.select();
    }
  }
}
