import { describe, expect, test } from 'bun:test';
import { audiences } from '../graph/audiences';
import { changers } from '../graph/changers';
import { namedRoles } from '../graph/permissions';
import { WebGraph } from '../graph/web-graph';
import type { NodeProps } from '../graph/web-graph.types';
import type { View } from '../lenses/lens.types';
import { LENSES } from '../lenses/lenses';
import { library } from '../library.test-kit';
import { tourOf } from './tours';

const measure = (text: string, px: number): number => text.length * px * 0.45;

function viewOf(g: WebGraph, lens: string, id = ''): View {
  const found = LENSES.find((l) => l.id === lens);
  if (!found) throw new Error(`Нет взгляда ${lens}`);
  return found.build({ g, measure, dev: false, expanded: new Set() }, id);
}

const role = (label: string): NodeProps => ({
  type: 'command',
  callers: ['user'],
  policy: { label },
});
const either = (...labels: string[]): NodeProps => ({
  type: 'command',
  callers: ['user'],
  policy: { op: 'anyOf', rules: labels.map((label) => ({ label })) },
});

/** Этап с делами разных ролей и вложенным путём, который возвращает на него же. */
const club = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    ['way', 'process', { stages: ['run', 'end'], outcomes: [] }] as const,
    [
      'way/run',
      'processStage',
      {
        next: [{ when: 'всё', to: 'end' }],
        nested: [{ process: 'pause', outcomes: [{ name: 'back', to: 'run' }] }],
      },
    ] as const,
    ['way/end', 'processStage', { next: [] }] as const,
    [
      'pause',
      'process',
      { stages: [], outcomes: [{ name: 'back', label: 'Вернулся' }] },
    ] as const,
    ['accept', 'useCase', role('Ведущий')] as const,
    ['refuse', 'useCase', role('Ведущий')] as const,
    ['join', 'useCase', { type: 'command', callers: ['user'] }] as const,
    ['stop', 'useCase', either('Ведущий', 'Модератор')] as const,
    ['close', 'useCase', either('Ведущий', 'Модератор', 'Автор')] as const,
  ].map(([id, kind, props]) => ({
    id,
    kind,
    label: id,
    description: '',
    props,
    ...(id.includes('/') ? { parent: 'way' } : {}),
  })),
  edges: [
    ...['accept', 'refuse', 'join', 'stop', 'close'].map((to) => ({
      from: 'way/run',
      kind: 'performs',
      to,
    })),
    { from: 'way/run', kind: 'nests', to: 'pause' },
  ],
});

describe('слова показа — те же, что у взглядов', () => {
  const g = library();
  const overview = tourOf(g, 'map', '').steps;
  const textOf = (lens: string): string =>
    overview.find((s) => s.lens === lens)?.text ?? '';

  test('сценариев в обзоре столько же, сколько на панели карты', () => {
    const number = /\d+ сценари[а-я]*/;
    expect(textOf('map')).toMatch(number);
    expect(number.exec(textOf('map'))?.[0]).toBe(
      number.exec(viewOf(g, 'map').brief.lead)?.[0] ?? '',
    );
  });

  test('сообщений в обзоре столько же, сколько во взгляде, и получатель — его первый', () => {
    const { brief } = viewOf(g, 'messages');
    const total = /^\d+ сообщени[а-я]*/.exec(brief.lead)?.[0] ?? '?';
    expect(textOf('messages')).toStartWith(total);
    const first = audiences(g)[0]?.label.toLowerCase() ?? '?';
    expect(textOf('messages')).toContain(`Больше всего — ${first}`);
  });

  test('способов изменить — столько, сколько меняют, без просмотра', () => {
    const step = overview.find((s) => s.lens === 'changes');
    const { people } = changers(g, step?.subject ?? '');
    expect(step?.text).toContain(`Люди — ${people.length} способ`);
  });

  test('роль стоит у своих действий; кого правило не называет — без роли и первым', () => {
    const steps = tourOf(club, 'path', 'way').steps;
    const text = steps.map((s) => s.text).join('\n');
    expect(text).toContain(
      'Человек может: «join»; ведущий — «accept»; ведущий или модератор — «stop»; ещё 2 действия.',
    );
    const near = steps.find((s) => s.title === '1. way/run')?.text ?? '';
    expect(near).toContain(
      'Делают: «join»; ведущий — «accept»; ведущий или модератор — «stop»; ещё 2 действия',
    );
    const close = club.node('close');
    expect(close && namedRoles(close)).toHaveLength(3);
  });

  test('роль на карточке крупного плана — та же, что в словах', () => {
    const { nodes } = viewOf(club, 'path', 'way/run').scene;
    expect(nodes.find((n) => n.key === 'accept')?.sub).toContain('ведущий');
    expect(nodes.find((n) => n.key === 'join')?.sub).not.toContain('ведущий');
  });

  test('вложенный путь вернул на свой этап — панель пути это говорит', () => {
    const { sections } = viewOf(club, 'path', 'way').brief;
    const stay = sections.find((s) => s.title === 'Другой путь внутри этапа');
    expect(stay?.items.map((x) => [x.key, x.note])).toEqual([
      [
        'way/run',
        '«pause» кончится так — путь остаётся на этом этапе: «Вернулся»',
      ],
    ]);
  });
});
