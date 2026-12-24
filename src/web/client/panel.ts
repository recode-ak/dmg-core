import type { Audience } from '../graph/audiences';
import { controlsOfStory } from '../graph/entries';
import { EDGE, NODE } from '../graph/kinds';
import { neighbours } from '../graph/neighbours';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { hintOf } from '../lenses/lens-kit';
import type { LensLink } from '../lenses/lenses';
import { factsOf } from '../lenses/node-facts';
import { edgeWords, lookOf } from '../lenses/words';
import type { Brief, BriefItem, Role } from '../scene/scene.types';
import { button, type Child, h, prose } from './dom';

/** Что делает панель со страницей. */
export interface PanelEvents {
  /** Щелчок по строке. */
  follow(key: string): void;
  /** Строка под указателем; ушёл — `undefined`. */
  point(key: string | undefined): void;
  back(): void;
  go(link: LensLink): void;
}

/** Порядок связей: сначала то, о чём спрашивают чаще. */
const FIRST = [
  'invokes',
  'touches',
  'emits',
  'subscribes',
  'notifiedBy',
  'performs',
  'calls',
  'plugs',
  'children',
  'includes',
  'leads',
  'links',
  'leadsTo',
];
/** Связи только для разработчика; `parent` показан строкой «Входит в». */
const DEV_ONLY = ['failsWith', 'checks', 'catches', 'recipients'];

function rankOf(kind: string): number {
  return FIRST.indexOf(kind) + 1 || FIRST.length + 1;
}

/** Панель справа: ответ взгляда словами или всё об одном узле. */
export class Panel {
  constructor(
    private readonly el: HTMLElement,
    private readonly g: WebGraph,
    private readonly people: readonly Audience[],
    private readonly events: PanelEvents,
  ) {}

  brief(brief: Brief, back = false): void {
    this.fill([
      back && this.back(),
      h('p', { class: 'lead' }, brief.lead),
      ...brief.sections.flatMap((s) => [
        this.heading(s.title, s.items.length, s.role),
        s.hint && h('p', { class: 'hint' }, s.hint),
        ...this.rows(s.items),
      ]),
      brief.caveats.length > 0 &&
        h(
          'ul',
          { class: 'caveats' },
          brief.caveats.map((text) => h('li', {}, text)),
        ),
    ]);
  }

  node(node: WebNode, links: readonly LensLink[], dev: boolean): void {
    const look = lookOf(this.g, node);
    const facts = factsOf(this.g, node, this.people, dev);
    const parent = node.parent ? this.g.node(node.parent) : undefined;
    const acts = node.kind === NODE.story ? this.acts(node) : [];
    this.fill([
      this.back(),
      h('div', { class: 'kind', role: look.role }, look.word),
      h('h2', {}, node.label),
      dev && h('p', {}, h('code', {}, node.kind), ' ', h('code', {}, node.id)),
      h('p', {}, prose(node.description)),
      facts.length > 0 &&
        h(
          'dl',
          { class: 'facts' },
          facts.flatMap(([title, text]) => [
            h('dt', {}, title),
            h('dd', {}, prose(text)),
          ]),
        ),
      h(
        'div',
        { class: 'jump' },
        links.map((link) =>
          button(
            link.text,
            () => this.events.go(link),
            link.lens.id === 'node' ? undefined : 'main',
          ),
        ),
      ),
      ...(acts.length > 0
        ? [
            this.heading(
              'Кнопки, которые что-то меняют',
              acts.length,
              'person',
            ),
            ...this.rows(acts),
          ]
        : []),
      ...this.links(node, dev),
      ...(parent
        ? [
            this.heading('Входит в', 1),
            ...this.rows([{ key: parent.id, text: parent.label }]),
          ]
        : []),
      dev &&
        h(
          'details',
          {},
          h('summary', {}, 'Свойства узла'),
          h('pre', {}, JSON.stringify(node.props, undefined, 1)),
        ),
    ]);
  }

  private fill(parts: readonly Child[]): void {
    this.el.replaceChildren(...parts.flatMap((part) => (part ? [part] : [])));
    this.el.scrollTop = 0;
  }

  private back(): HTMLElement {
    return button('← К ответу', () => this.events.back(), 'back');
  }

  private heading(title: string, n: number, role?: Role): HTMLElement {
    return h('h3', {}, role && h('i', { role }), title, h('b', {}, String(n)));
  }

  /** Строки списка; длинный хвост — под «ещё N». */
  private rows(items: readonly BriefItem[], max = 12): HTMLElement[] {
    const row = (item: BriefItem) => this.row(item);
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

  private row({ key, text, note }: BriefItem): HTMLElement {
    const on = () => this.events.point(key);
    const off = () => this.events.point(undefined);
    const press = () => key && this.events.follow(key);
    return h(
      'li',
      {},
      h(
        'button',
        {
          type: 'button',
          on: {
            click: press,
            mouseenter: on,
            mouseleave: off,
            focus: on,
            blur: off,
          },
        },
        text,
        note && h('small', {}, note),
      ),
    );
  }

  private acts(story: WebNode): BriefItem[] {
    const { g } = this;
    return controlsOfStory(g, story.id).flatMap((control) =>
      g.targets(control.id, EDGE.invokes).map((op) => ({
        key: op.id,
        text: control.label,
        note: `${op.label} · ${hintOf(g, control, this.people) ?? ''}`,
      })),
    );
  }

  private links(node: WebNode, dev: boolean): Child[] {
    const { g } = this;
    const hidden = dev ? ['parent'] : ['parent', ...DEV_ONLY];
    return neighbours(g, node.id)
      .filter((group) => !hidden.includes(group.kind))
      .sort((a, b) => rankOf(a.kind) - rankOf(b.kind))
      .flatMap(({ kind, direction, nodes }) => {
        const arrow = direction === 'in' ? `← ${kind}` : `${kind} →`;
        return [
          this.heading(edgeWords(g, kind, direction), nodes.length),
          dev && kind !== 'children' && h('small', {}, h('code', {}, arrow)),
          ...this.rows(
            nodes.map((n) => ({
              key: n.id,
              text: n.label,
              note: dev
                ? n.id
                : (hintOf(g, n, this.people) ?? lookOf(g, n).word),
            })),
            7,
          ),
        ];
      });
  }
}
