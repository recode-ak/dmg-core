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
import type { Brief, BriefItem } from '../scene/scene.types';
import { button, type Child, h, prose } from './dom';
import { Sheet, type SheetEvents } from './sheet';

/** Что делает панель со страницей. */
export interface PanelEvents extends SheetEvents {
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
  private readonly sheet: Sheet;

  constructor(
    el: HTMLElement,
    private readonly g: WebGraph,
    private readonly people: readonly Audience[],
    private readonly events: PanelEvents,
  ) {
    this.sheet = new Sheet(el, events, '← К ответу');
  }

  brief(brief: Brief, back = false): void {
    this.sheet.fill([
      back && this.sheet.back(),
      h('p', { class: 'lead' }, brief.lead),
      ...brief.sections.flatMap((s) => [
        this.sheet.heading(s.title, s.items.length, s.role),
        s.hint && h('p', { class: 'hint' }, s.hint),
        ...this.sheet.rows(s.items),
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
    this.sheet.fill([
      this.sheet.back(),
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
            this.sheet.heading(
              'Кнопки, которые что-то меняют',
              acts.length,
              'person',
            ),
            ...this.sheet.rows(acts),
          ]
        : []),
      ...this.links(node, dev),
      ...(parent
        ? [
            this.sheet.heading('Входит в', 1),
            ...this.sheet.rows([{ key: parent.id, text: parent.label }]),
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
          this.sheet.heading(edgeWords(g, kind, direction), nodes.length),
          dev && kind !== 'children' && h('small', {}, h('code', {}, arrow)),
          ...this.sheet.rows(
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
