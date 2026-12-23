import { entries } from '../graph/entries';
import { EDGE, NODE } from '../graph/kinds';
import { isNamed, search } from '../graph/search';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Place } from '../lenses/find';
import type { SubjectGroup } from '../lenses/lens.types';
import { lookOf } from '../lenses/words';
import { h } from './dom';

/** О чём спрашивает окно выбора. */
export interface Question {
  readonly groups: readonly SubjectGroup[];
  readonly placeholder: string;
  readonly dev: boolean;
  choose(id: string): void;
  /** Места страницы под этот запрос: взгляды и роли в них. */
  places?(query: string): readonly Place[];
  visit?(place: Place): void;
}

const FOUND = 60;
const LISTED = 40;
const PLACES = 5;

/** Окно выбора предмета и поиска: поле, группы, стрелки и Enter. */
export class Picker {
  private readonly field: HTMLInputElement;
  private readonly options: HTMLElement;
  private readonly aliases: ReadonlyMap<string, string>;
  private question: Question | undefined;
  private anchor: HTMLElement | undefined;

  constructor(
    private readonly el: HTMLElement,
    private readonly g: WebGraph,
  ) {
    this.aliases = aliasesOf(g);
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
    const { groups = [] } = this.question ?? {};
    const query = this.field.value.trim();
    const found = query
      ? search(
          groups.flatMap((group) => group.nodes),
          query,
          (node) => this.aliases.get(node.id) ?? '',
        ).slice(0, FOUND)
      : [];
    const listed = groups.flatMap(({ title, nodes }) => [
      h('h4', {}, title),
      ...nodes.slice(0, LISTED).map((node) => this.option(node)),
    ]);
    const nothing = h(
      'p',
      {},
      `Ничего не нашлось. Попробуй другое слово${this.question?.dev ? ' или часть id' : ''}.`,
    );
    const places = query ? (this.question?.places?.(query) ?? []) : [];
    const exact = found.filter((node) => isNamed(node, query));
    const shown = [
      ...exact.map((node) => this.option(node)),
      ...places.slice(0, PLACES).map((place) => this.visit(place)),
      ...found
        .filter((node) => !exact.includes(node))
        .map((node) => this.option(node)),
    ];
    this.options.replaceChildren(
      ...(!query ? listed : shown.length > 0 ? shown : [nothing]),
    );
    this.options.scrollTop = 0;
    this.mark(this.rows()[0]);
  }

  private option(node: WebNode): HTMLElement {
    const { role } = lookOf(this.g, node);
    const press = () => this.question?.choose(node.id);
    return this.row(role, node.label, this.noteOf(node), press);
  }

  private visit(place: Place): HTMLElement {
    const note = place.key ? `во взгляде «${place.note}»` : place.note;
    return this.row('plain', place.label, note, () =>
      this.question?.visit?.(place),
    );
  }

  private row(
    role: string,
    label: string,
    note: string,
    choose: () => void,
  ): HTMLElement {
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

  private noteOf(node: WebNode): string {
    const { g } = this;
    if (this.question?.dev) return `${node.kind} · ${node.id}`;
    const names =
      node.kind === NODE.useCase
        ? entries(g, node.id).map((entry) => entry.control.label)
        : [];
    const buttons = [...new Set(names)].slice(0, 2).join(', ');
    if (buttons) return `кнопка «${buttons}»`;
    const parent = node.parent ? g.node(node.parent) : undefined;
    return [lookOf(g, node).word, parent?.label].filter(Boolean).join(' · ');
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

/**
 * Чем ещё находят узел: операцию — словами на её кнопках и событием, которое
 * она вызывает, кнопку — именем операции.
 */
function aliasesOf(g: WebGraph): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const op of g.ofKind(NODE.useCase)) {
    const controls = entries(g, op.id).map((entry) => entry.control);
    const words = [...controls, ...g.targets(op.id, EDGE.emits)];
    aliases.set(op.id, words.map((node) => node.label).join(' '));
    const name = op.id.slice(op.id.lastIndexOf('/') + 1);
    for (const { id } of controls) {
      aliases.set(id, `${aliases.get(id) ?? ''} ${name}`);
    }
  }
  return aliases;
}
