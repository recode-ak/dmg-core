import { audiences } from '../graph/audiences';
import { EDGE, NODE } from '../graph/kinds';
import type { WebNode } from '../graph/web-graph.types';
import type { Lens } from './lens.types';
import { item, reasonWords, section } from './lens-kit';
import { recipientKey, recipientsScene } from './recipients-scene';
import { count } from './words';

export const messagesLens: Lens = {
  id: 'messages',
  tab: 'Сообщения',
  question: 'Кому программа пишет и по какому поводу',
  words: 'уведомления письма рассылка пишет приходит получатель',
  marks: (g) =>
    audiences(g).map((a) => ({ key: recipientKey(a), label: a.label })),
  available: (g) => g.ofKind(NODE.notification).length > 0,
  build(ctx) {
    const { g } = ctx;
    const people = audiences(g);
    const reason = (n: WebNode): string | undefined => {
      const causes = g.targets(n.id, EDGE.notifiedBy);
      return causes.length > 0
        ? reasonWords(n.label, causes)
        : 'повод не назван';
    };
    const total = g.ofKind(NODE.notification).length;
    return {
      scene: recipientsScene(ctx, people, reason),
      brief: {
        lead: `${count(total, 'сообщение', 'сообщения', 'сообщений')}. Заголовок — кому, под ним — что и когда приходит.`,
        sections: people.flatMap((a) =>
          section(
            a.label,
            a.notifications.map((n) => item(n, reason(n))),
            'message',
          ).map((s) => ({ ...s, key: recipientKey(a) })),
        ),
        caveats: [
          'Кому — по первым словам описания: роль получателя граф отдельным полем не хранит. Один и тот же человек может стоять под разными именами.',
          'Сообщение нескольким людям стоит у каждого из них.',
          'Повод — событие. Уйдёт ли сообщение каждый раз, граф не говорит.',
        ],
      },
    };
  },
};
