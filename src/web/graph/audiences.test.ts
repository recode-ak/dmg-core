import { describe, expect, test } from 'bun:test';
import { messagesLens } from '../lenses/messages-lens';
import { arrivals } from '../tour/speech';
import { audiences, isGuessed, NO_AUDIENCE } from './audiences';
import { WebGraph } from './web-graph';
import type { NodeProps } from './web-graph.types';

const GUESS = 'Получатель назван словами из описания сообщения.';

const mail = (
  notes: readonly (readonly [description: string, props: NodeProps])[],
): WebGraph =>
  new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: notes.map(([description, props], i) => ({
      id: `n${i}`,
      kind: 'notification',
      label: `Сообщение ${i}`,
      description,
      props,
    })),
    edges: [],
  });
const whoOf = (g: WebGraph) =>
  audiences(g).map((a) => [a.label, a.notifications.map((n) => n.id)]);
const caveatsOf = (g: WebGraph) =>
  messagesLens.build(
    { g, measure: () => 10, dev: false, expanded: new Set() },
    '',
  ).brief.caveats;

describe('получатель назван полем audience', () => {
  test('поле сильнее описания; несколько получателей — сообщение у каждого', () => {
    const g = mail([
      ['Читателю сообщают о сроке.', { audience: ['Хранителю зала'] }],
      ['Сводка.', { audience: ['Хранителю зала', 'Читателю, если он ждёт'] }],
    ]);
    expect(whoOf(g)).toEqual([
      ['Хранителю зала', ['n0', 'n1']],
      ['Читателю, если он ждёт', ['n1']],
    ]);
    expect(arrivals(g, g.ofKind('notification'))).toBe(
      'Могут прийти 2 сообщения: хранителю зала и читателю, если он ждёт.',
    );
  });

  test('названный и угаданный получатель с одними словами — одна группа', () => {
    const g = mail([
      ['Читателю сообщают о сроке.', {}],
      ['Сводка.', { audience: ['Читателю'] }],
      ['Без адресата.', {}],
    ]);
    expect(whoOf(g)).toEqual([
      ['Читателю', ['n0', 'n1']],
      [NO_AUDIENCE, ['n2']],
    ]);
  });

  test('место с полем стоит под своими словами, а не «в общий чат»', () => {
    const g = mail([
      [
        'Объявление.',
        { recipients: { from: 'place' }, audience: ['Участникам потока'] },
      ],
    ]);
    expect(whoOf(g)).toEqual([['Участникам потока', ['n0']]]);
  });

  test('оговорка о догадке — только пока есть догадка', () => {
    const named = mail([
      ['Сводка.', { audience: ['Читателю'] }],
      ['Объявление.', { recipients: { from: 'place' } }],
    ]);
    const mixed = mail([
      ['Сводка.', { audience: ['Читателю'] }],
      ['Хранителю сообщают о полке.', {}],
    ]);
    expect(isGuessed(named.ofKind('notification'))).toBe(false);
    expect(caveatsOf(named)).not.toContain(GUESS);
    expect(caveatsOf(mixed)).toContain(GUESS);
  });
});
