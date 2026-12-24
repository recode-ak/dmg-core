export type Child = Node | string | undefined | false;

interface Attrs {
  readonly class?: string | undefined;
  readonly type?: string;
  readonly title?: string;
  readonly hidden?: boolean;
  /** Цвет роли: переменная `--c` элемента. */
  readonly role?: string | undefined;
  readonly data?: Readonly<Record<string, string>>;
  readonly on?: Readonly<Record<string, (event: Event) => void>>;
}

/** Элемент с потомками; пустые потомки пропускаются. */
export function h(
  tag: string,
  attrs: Attrs = {},
  ...children: readonly (Child | readonly Child[])[]
): HTMLElement {
  const el = document.createElement(tag);
  if (attrs.class) el.className = attrs.class;
  if (attrs.type) el.setAttribute('type', attrs.type);
  if (attrs.title) el.title = attrs.title;
  if (attrs.hidden) el.hidden = true;
  if (attrs.role) el.style.setProperty('--c', `var(--${attrs.role})`);
  for (const [key, value] of Object.entries(attrs.data ?? {})) {
    el.dataset[key] = value;
  }
  for (const [event, listen] of Object.entries(attrs.on ?? {})) {
    el.addEventListener(event, listen);
  }
  for (const child of children.flat()) if (child) el.append(child);
  return el;
}

/** Кнопка со словами. */
export function button(
  text: string,
  press: () => void,
  className?: string,
): HTMLElement {
  return h(
    'button',
    { type: 'button', class: className, on: { click: press } },
    text,
  );
}

/** Обратные кавычки описаний — в `<code>`. */
export function prose(text: string): Child[] {
  return text
    .split('`')
    .map((part, i) => (i % 2 === 1 ? h('code', {}, part) : part));
}

/** Элемент разметки страницы; нет — ошибка сборки, а не данных. */
export function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Нет элемента ${selector}`);
  return el;
}
