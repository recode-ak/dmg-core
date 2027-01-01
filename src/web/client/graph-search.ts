import { entries } from '../graph/entries';
import { EDGE, NODE } from '../graph/kinds';
import { isNamed, search } from '../graph/search';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Place } from '../lenses/find';
import type { SubjectGroup } from '../lenses/lens.types';
import { lookOf } from '../lenses/words';
import type { Option, Question } from './picker';

/** Что ищут в графе: предмет взгляда, узел или место страницы. */
export interface GraphQuestion {
  readonly groups: readonly SubjectGroup[];
  readonly dev: boolean;
  choose(id: string): void;
  /** Места страницы под этот запрос: взгляды и роли в них. */
  places?(query: string): readonly Place[];
  visit?(place: Place): void;
}

const FOUND = 60;
const LISTED = 40;
const PLACES = 5;

/** Вопрос окну выбора об узлах графа: строки, поиск и подписи к ним. */
export class GraphSearch {
  private readonly aliases: ReadonlyMap<string, string>;

  constructor(private readonly g: WebGraph) {
    this.aliases = aliasesOf(g);
  }

  ask(question: GraphQuestion): Omit<Question, 'placeholder'> {
    const { groups, dev } = question;
    return {
      groups: groups.map(({ title, nodes }) => ({
        title,
        options: nodes
          .slice(0, LISTED)
          .map((node) => this.option(node, question)),
      })),
      find: (query) => this.find(query, question),
      nothing: `Ничего не нашлось. Попробуй другое слово${dev ? ' или часть id' : ''}.`,
    };
  }

  private find(query: string, question: GraphQuestion): Option[] {
    const found = search(
      question.groups.flatMap((group) => group.nodes),
      query,
      (node) => this.aliases.get(node.id) ?? '',
    ).slice(0, FOUND);
    const exact = found.filter((node) => isNamed(node, query));
    const rest = found.filter((node) => !exact.includes(node));
    const places = question.places?.(query) ?? [];
    return [
      ...exact.map((node) => this.option(node, question)),
      ...places.slice(0, PLACES).map((place) => ({
        role: 'plain',
        label: place.label,
        note: place.key ? `во взгляде «${place.note}»` : place.note,
        choose: () => question.visit?.(place),
      })),
      ...rest.map((node) => this.option(node, question)),
    ];
  }

  private option(node: WebNode, { dev, choose }: GraphQuestion): Option {
    const { role } = lookOf(this.g, node);
    const note = this.noteOf(node, dev);
    return { role, label: node.label, note, choose: () => choose(node.id) };
  }

  private noteOf(node: WebNode, dev: boolean): string {
    const { g } = this;
    if (dev) return `${node.kind} · ${node.id}`;
    const names =
      node.kind === NODE.useCase
        ? entries(g, node.id).map((entry) => entry.control.label)
        : [];
    const buttons = [...new Set(names)].slice(0, 2).join(', ');
    if (buttons) return `кнопка «${buttons}»`;
    const parent = node.parent ? g.node(node.parent) : undefined;
    return [lookOf(g, node).word, parent?.label].filter(Boolean).join(' · ');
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
