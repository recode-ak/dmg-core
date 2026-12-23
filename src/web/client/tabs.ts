import type { Lens } from '../lenses/lens.types';
import { button, h } from './dom';

/** Вкладки: главные вопросы на виду, остальные — под «Ещё». */
export class Tabs {
  private readonly more = h('details', { class: 'more' });
  private readonly title = h('summary');
  private readonly buttons = new Map<Lens, HTMLElement>();

  constructor(
    nav: HTMLElement,
    lenses: readonly Lens[],
    go: (l: Lens) => void,
  ) {
    for (const lens of lenses) {
      const tab = button(lens.tab, () => {
        this.close();
        go(lens);
      });
      this.buttons.set(lens, tab);
    }
    const at = (more: boolean): HTMLElement[] =>
      [...this.buttons].flatMap(([l, b]) =>
        (l.more ?? false) === more ? b : [],
      );
    this.more.append(this.title, h('div', {}, ...at(true)));
    nav.append(...at(false), ...(at(true).length > 0 ? [this.more] : []));
    document.addEventListener('pointerdown', ({ target }) => {
      if (target instanceof Node && !this.more.contains(target)) this.close();
    });
  }

  mark(open: Lens): void {
    for (const [lens, tab] of this.buttons)
      tab.toggleAttribute('aria-current', lens === open);
    this.title.textContent = open.more ? `Ещё: ${open.tab}` : 'Ещё';
    this.title.toggleAttribute('aria-current', open.more ?? false);
  }

  close(): void {
    this.more.toggleAttribute('open', false);
  }
}
