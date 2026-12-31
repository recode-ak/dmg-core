import { button, h } from './dom';

/** Что открывает вкладка; `more` — под «Ещё». */
export interface Tab {
  readonly id: string;
  readonly tab: string;
  readonly more?: boolean;
}

/** Взгляды для разработчика — своей группой в «Ещё». */
const FOR_DEVELOPER: readonly string[] = ['modules', 'gaps', 'node'];

/** Вкладки: главные вопросы на виду, остальные — под «Ещё» двумя группами. */
export class Tabs<T extends Tab> {
  private readonly more = h('details', { class: 'more' });
  private readonly title = h('summary');
  private readonly buttons = new Map<T, HTMLElement>();

  constructor(nav: HTMLElement, lenses: readonly T[], go: (l: T) => void) {
    for (const lens of lenses) {
      const tab = button(lens.tab, () => {
        this.close();
        go(lens);
      });
      this.buttons.set(lens, tab);
    }
    const at = (fits: (l: T) => boolean): HTMLElement[] =>
      [...this.buttons].flatMap(([l, b]) => (fits(l) ? b : []));
    const group = (title: string, forDeveloper: boolean): HTMLElement[] => {
      const tabs = at(
        (l) => l.more === true && FOR_DEVELOPER.includes(l.id) === forDeveloper,
      );
      return tabs.length > 0 ? [h('small', {}, title), ...tabs] : [];
    };
    const more = [
      ...group('О продукте', false),
      ...group('Разработчику', true),
    ];
    this.more.append(this.title, h('div', {}, ...more));
    nav.append(...at((l) => !l.more), ...(more.length > 0 ? [this.more] : []));
    document.addEventListener('pointerdown', ({ target }) => {
      if (target instanceof Node && !this.more.contains(target)) this.close();
    });
  }

  mark(open: T): void {
    for (const [lens, tab] of this.buttons)
      tab.toggleAttribute('aria-current', lens === open);
    this.title.textContent = open.more ? `Ещё: ${open.tab}` : 'Ещё';
    this.title.toggleAttribute('aria-current', open.more ?? false);
  }

  close(): void {
    this.more.toggleAttribute('open', false);
  }
}
