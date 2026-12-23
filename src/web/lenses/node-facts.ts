import { type Audience, audienceOf } from '../graph/audiences';
import { entries } from '../graph/entries';
import { NODE } from '../graph/kinds';
import type { WebGraph } from '../graph/web-graph';
import type { SchemaFields, WebNode } from '../graph/web-graph.types';
import { scheduleWords } from './words';

/** Строка «что — ответ» в панели узла; `код` — в обратных кавычках. */
export type Fact = readonly [title: string, text: string];

const CALLERS: Readonly<Record<string, string>> = {
  user: 'человек',
  guest: 'гость',
  system: 'программа',
};

function two(n: number | undefined): string {
  return String(n ?? 0).padStart(2, '0');
}

/** Факты узла: кто вправе, когда, кому, что спросят. */
export function factsOf(
  g: WebGraph,
  node: WebNode,
  people: readonly Audience[],
  dev: boolean,
): Fact[] {
  const { confirm, confirmDescription, effect, hint } = node.props;
  const facts: (readonly [string, unknown])[] = [
    ...kindFacts(g, node, people),
    [
      'Перед нажатием спросят',
      typeof confirm === 'string' &&
        [confirm, confirmDescription].filter(Boolean).join(' '),
    ],
    ['Человеку обещают', effect],
    ['Подсказка', hint],
    ...(dev ? devFacts(node) : []),
  ];
  return facts.flatMap(([title, text]): Fact[] =>
    typeof text === 'string' && text ? [[title, text]] : [],
  );
}

function kindFacts(
  g: WebGraph,
  node: WebNode,
  people: readonly Audience[],
): (readonly [string, string | undefined])[] {
  const p = node.props;
  switch (node.kind) {
    case NODE.useCase: {
      const names = entries(g, node.id).map((e) => `«${e.control.label}»`);
      const buttons = [...new Set(names)];
      const anyone =
        p.policy?.op === 'allowAll' ? 'ограничений нет' : undefined;
      return [
        ['Кто вправе', p.policy?.label ?? anyone],
        [
          'Кто вызывает',
          (p.callers ?? []).map((who) => CALLERS[who] ?? who).join(', '),
        ],
        [buttons.length > 1 ? 'Кнопки' : 'Кнопка', buttons.join(', ')],
      ];
    }
    case NODE.notification:
      return [['Кому', audienceOf(people, node.id)]];
    case NODE.story:
      return [['Зачем человеку', p.goal]];
    case NODE.job: {
      const { kind, hour, minute } = p.schedule ?? {};
      const zone = `${two(hour)}:${two(minute)} — часовой пояс не назван, с описанием может расходиться`;
      return [
        ['Когда', scheduleWords(node)],
        ['Час в графе', kind === 'dailyAt' ? zone : undefined],
      ];
    }
    case NODE.stage:
      return [
        ['Кто участвует', (p.who ?? []).map((who) => who.label).join(', ')],
        ['Где', p.outside ? 'вне программы' : undefined],
      ];
    default:
      return [];
  }
}

function devFacts(node: WebNode): (readonly [string, string | undefined])[] {
  const p = node.props;
  return [
    ['Имя', p.name && `\`${p.name}\``],
    ['Вид ошибки', node.kind === NODE.error ? `\`${p.kind}\`` : undefined],
    ['Получатели', p.recipients && `\`${JSON.stringify(p.recipients)}\``],
    ['Вход', fieldsOf(p.input)],
    ['Данные события', fieldsOf(p.payload)],
  ];
}

function fieldsOf(schema: SchemaFields | undefined): string {
  return Object.entries(schema?.properties ?? {})
    .map(([name, field]) => `\`${name}\` ${field.description ?? ''}`)
    .join('; ');
}
