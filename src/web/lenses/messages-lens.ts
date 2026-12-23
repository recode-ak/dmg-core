import { type Audience, audiences } from '../graph/audiences';
import type { WebNode } from '../graph/web-graph.types';
import { hubScene } from './hub-scene';
import type { Lens } from './lens.types';
import { item, section } from './lens-kit';
import { count } from './words';

export const messagesLens: Lens = {
  id: 'messages',
  tab: 'Сообщения',
  question: 'Кто и по какому поводу получает сообщения',
  available: (g) => g.ofKind('notification').length > 0,
  build(ctx) {
    const { g } = ctx;
    const people = audiences(g);
    const key = (a: Audience): string => `who:${a.key}`;
    const reason = (n: WebNode): string =>
      g
        .targets(n.id, 'notifiedBy')
        .map((e) => e.label)
        .join(', ');
    const items = g.ofKind('notification').map((node) => ({
      node,
      sub: `когда: ${reason(node) || 'повод не назван'}`,
      hubs: people.filter((a) => a.notifications.includes(node)).map(key),
    }));
    return {
      scene: hubScene(
        ctx,
        people.map((a) => ({ key: key(a), title: a.label, role: 'message' })),
        items,
        286,
      ),
      brief: {
        lead: `${count(items.length, 'сообщение', 'сообщения', 'сообщений')}. В кругах — кому, по краям — что и когда приходит.`,
        sections: people.flatMap((a) =>
          section(
            a.label,
            a.notifications.map((n) => item(n, `когда: ${reason(n)}`)),
            'message',
          ).map((s) => ({ ...s, key: key(a) })),
        ),
        caveats: [
          'Кому — прочитано из описания сообщения: роль получателя граф отдельным полем не хранит. Один и тот же человек может быть в нескольких кругах.',
          'Повод — событие. Уйдёт ли сообщение каждый раз, граф не говорит.',
        ],
      },
    };
  },
};
