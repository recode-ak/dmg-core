import { h } from './dom';

/** Строка окна выбора. */
export interface Option {
  readonly role: string;
  readonly label: string;
  readonly note: string;
  choose(): void;
}

/** О чём спрашивает окно выбора. */
export interface Question {
  readonly placeholder: string;
  /** Что в окне, пока не пишут. */
  readonly groups: readonly {
    readonly title: string;
    readonly options: readonly Option[];
  }[];
  /** Найденное, лучшее — первым. */
  find(query: string): readonly Option[];
  /** Ответ, когда не нашлось. */
  readonly nothing: string;
}

/** Окно выбора предмета и поиска: поле, группы, стрелки и Enter. */
export class Picker {
  private readonly field: HTMLInputElement;
  private readonly options: HTMLElement;
  private question: Question | undefined;
  private anchor: HTMLElement | undefined;

  constructor(private readonly el: HTMLElement) {
    this.field = document.createElement('input');
    this.field.type = 'search';
    this.field.autocomplete = 'off';
    this.field.spellcheck = false;
    this.options = h('div', { class: 'options' });
    el.replaceChildren(this.field, this.options);
    this.field.addEventListener('input', () => this.fill());
    this.field.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener(
      'pointerdown',
      (e) => {
        const inside = e.target instanceof Node && el.contains(e.target);
        if (this.isOpen && !inside) this.close();
      },
      true,
    );
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(question: Question, anchor: HTMLElement): void {
    this.question = question;
    this.anchor = anchor;
    this.field.placeholder = question.placeholder;
    this.field.value = '';
    this.el.hidden = false;
    const at = anchor.getBoundingClientRect();
    const right = innerWidth - this.el.offsetWidth - 12;
    this.el.style.top = `${at.bottom + 8}px`;
    this.el.style.left = `${Math.max(12, Math.min(at.left, right))}px`;
    this.fill();
    this.field.focus();
  }

  close(): void {
    const held = this.el.contains(document.activeElement);
    this.el.hidden = true;
    // Фокус возвращается туда, откуда окно открыли.
    if (held) this.anchor?.focus();
  }

  private fill(): void {
    const { groups = [], find, nothing = '' } = this.question ?? {};
    const query = this.field.value.trim();
    const listed = groups.flatMap(({ title, options }) => [
      h('h4', {}, title),
      ...options.map((option) => this.row(option)),
    ]);
    const found = query ? (find?.(query) ?? []) : [];
    const shown = found.map((option) => this.row(option));
    this.options.replaceChildren(
      ...(!query ? listed : shown.length > 0 ? shown : [h('p', {}, nothing)]),
    );
    this.options.scrollTop = 0;
    this.mark(this.rows()[0]);
  }

  private row({ role, label, note, choose }: Option): HTMLElement {
    const press = () => {
      this.close();
      choose();
    };
    const el = h(
      'button',
      { type: 'button', on: { click: press } },
      h('i', { role }),
      h('span', {}, label),
      h('small', {}, note),
    );
    el.addEventListener('mousemove', () => this.mark(el));
    return el;
  }

  private rows(): HTMLElement[] {
    return [...this.options.querySelectorAll<HTMLElement>('button')];
  }

  private mark(el: HTMLElement | undefined): void {
    for (const row of this.rows()) row.toggleAttribute('data-on', row === el);
  }

  private key(e: KeyboardEvent): void {
    const rows = this.rows();
    const at = rows.findIndex((row) => row.hasAttribute('data-on'));
    if (e.key === 'Enter') {
      // Выбор вернёт фокус на кнопку, и то же нажатие открыло бы окно снова.
      e.preventDefault();
      rows[at]?.click();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + step))];
    this.mark(next);
    next?.scrollIntoView({ block: 'nearest' });
  }
}
