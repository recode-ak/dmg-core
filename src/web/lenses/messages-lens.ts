import { audiences } from '../graph/audiences';
import { EDGE, NODE } from '../graph/kinds';
import type { WebNode } from '../graph/web-graph.types';
import type { Lens } from './lens.types';
import { item, section } from './lens-kit';
import { recipientKey, recipientsScene } from './recipients-scene';
import { count } from './words';

export const messagesLens: Lens = {
  id: 'messages',
  tab: 'Сообщения',
  question: 'Кому программа пишет и по какому поводу',
  available: (g) => g.ofKind(NODE.notification).length > 0,
  build(ctx) {
    const { g } = ctx;
    const people = audiences(g);
    const reason = (n: WebNode): string =>
      g
        .targets(n.id, EDGE.notifiedBy)
        .map((e) => e.label)
        .join(', ');
    const total = g.ofKind(NODE.notification).length;
    return {
      scene: recipientsScene(
        ctx,
        people,
        (n) => `когда: ${reason(n) || 'повод не назван'}`,
      ),
      brief: {
        lead: `${count(total, 'сообщение', 'сообщения', 'сообщений')}. В середине — кому, по бокам — что и когда приходит.`,
        sections: people.flatMap((a) =>
          section(
            a.label,
            a.notifications.map((n) => item(n, `когда: ${reason(n)}`)),
            'message',
          ).map((s) => ({ ...s, key: recipientKey(a) })),
        ),
        caveats: [
          'Кому — по первым словам описания: роль получателя граф отдельным полем не хранит. Один и тот же человек может стоять под разными именами.',
          'Повод — событие. Уйдёт ли сообщение каждый раз, граф не говорит.',
        ],
      },
    };
  },
};
