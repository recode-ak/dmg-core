import { button, type Child, h } from './dom';

/** Строка списка: `key` — что она называет на рисунке. */
export interface SheetItem {
  readonly key?: string;
  readonly text: string;
  readonly note?: string;
}

export interface SheetEvents {
  /** Щелчок по строке. */
  follow(key: string): void;
  /** Строка под указателем; ушёл — `undefined`. */
  point(key: string | undefined): void;
  back(): void;
}

/** Лист панели: заголовки с числом, списки и возврат — общие у всех страниц. */
export class Sheet {
  constructor(
    private readonly el: HTMLElement,
    private readonly events: SheetEvents,
    /** Куда возвращает «назад». */
    private readonly home: string,
  ) {}

  fill(parts: readonly Child[]): void {
    this.el.replaceChildren(...parts.flatMap((part) => (part ? [part] : [])));
    this.el.scrollTop = 0;
  }

  back(): HTMLElement {
    return button(this.home, () => this.events.back(), 'back');
  }

  heading(title: string, n: number, role?: string): HTMLElement {
    return h('h3', {}, role && h('i', { role }), title, h('b', {}, String(n)));
  }

  /** Строки списка; длинный хвост — под «ещё N». */
  rows(items: readonly SheetItem[], max = 12): HTMLElement[] {
    const row = (item: SheetItem) => h('li', {}, this.press(item));
    const fits = items.length <= max + 2;
    const head = fits ? items : items.slice(0, max);
    const list = h('ul', { class: 'items' }, head.map(row));
    if (fits) return [list];
    const rest = items.slice(max);
    return [
      list,
      h(
        'details',
        {},
        h('summary', {}, `ещё ${rest.length}`),
        h('ul', { class: 'items' }, rest.map(row)),
      ),
    ];
  }

  /** Кнопка, которая ведёт к своему месту рисунка и подсвечивает его. */
  press({ key, text, note }: SheetItem): HTMLElement {
    const on = () => this.events.point(key);
    const off = () => this.events.point(undefined);
    return h(
      'button',
      {
        type: 'button',
        on: {
          click: () => key && this.events.follow(key),
          mouseenter: on,
          mouseleave: off,
          focus: on,
          blur: off,
        },
      },
      text,
      note && h('small', {}, note),
    );
  }
}
