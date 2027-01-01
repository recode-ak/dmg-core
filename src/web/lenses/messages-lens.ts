import {
  type Audience,
  audiences,
  isGuessed,
  sharedNotes,
} from '../graph/audiences';
import { EDGE, NODE } from '../graph/kinds';
import type { WebNode } from '../graph/web-graph.types';
import type { Lens } from './lens.types';
import { item, reasonWords, section } from './lens-kit';
import { recipientKey, recipientsScene } from './recipients-scene';
import { count } from './words';

const FEW = ['', 'одно', 'два', 'три', 'четыре'];

/** «42 сообщения, два из них — двоим»: карточек на рисунке больше, чем сообщений. */
export function totalWords(people: readonly Audience[], total: number): string {
  const all = count(total, 'сообщение', 'сообщения', 'сообщений');
  const shared = sharedNotes(people);
  if (shared.length === 0) return all;
  const isPair = shared.every(
    (n) => people.filter((a) => a.notifications.includes(n)).length === 2,
  );
  return `${all}, ${FEW[shared.length] ?? shared.length} из них — ${isPair ? 'двоим' : 'нескольким людям'}`;
}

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
    const notes = g.ofKind(NODE.notification);
    const total = notes.length;
    return {
      scene: recipientsScene(ctx, people, reason),
      lines: { solid: { message: 'кому придёт' } },
      brief: {
        lead: `${totalWords(people, total)}. Заголовок — кому, под ним — что и когда приходит.`,
        sections: people.flatMap((a) =>
          section(
            a.label,
            a.notifications.map((n) => item(n, reason(n))),
            'message',
          ).map((s) => ({ ...s, key: recipientKey(a) })),
        ),
        caveats: [
          ...(isGuessed(notes)
            ? ['Получатель назван словами из описания сообщения.']
            : []),
          ...(sharedNotes(people).length > 0
            ? ['Сообщение нескольким людям стоит у каждого из них.']
            : []),
          'Повод — событие; сообщение о нём может прийти не каждый раз.',
        ],
      },
    };
  },
};
