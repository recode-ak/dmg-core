import { NODE } from './kinds';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export interface Audience {
  readonly key: string;
  readonly label: string;
  readonly notifications: readonly WebNode[];
}

export const NO_AUDIENCE = 'Получатель не назван';
export const PLACE_AUDIENCE = 'В общий чат';
const DATIVE = /^([А-ЯЁ][а-яё]{3,}?)(ому|ему|ам|ям|у|ю)$/;
function wordStem(word: string): string {
  return word.toLowerCase().replace(/(ому|ему|ам|ям|у|ю|е|и|ы|а|я|ь)$/, '');
}

/** Автор назвал получателя полем `audience`. */
function isNamed(note: WebNode): boolean {
  return (note.props.audience ?? []).length > 0;
}

/** Хоть один получатель взят из слов описания, а не назван автором. */
export function isGuessed(notes: readonly WebNode[]): boolean {
  return notes.some(
    (note) => !isNamed(note) && note.props.recipients?.from !== 'place',
  );
}

/** Кому приходят сообщения: словами автора, без них — догадкой по описанию. */
export function audiences(g: WebGraph): Audience[] {
  const notes = g.ofKind(NODE.notification);
  const groups = new Map(
    guessed(notes.filter((note) => !isNamed(note))).map((a) => [
      a.label.toLowerCase(),
      a,
    ]),
  );
  for (const note of notes) {
    for (const label of new Set(note.props.audience)) {
      const key = label.toLowerCase();
      const group = groups.get(key) ?? { key, label, notifications: [] };
      groups.set(key, {
        ...group,
        notifications: [...group.notifications, note],
      });
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.key === NO_AUDIENCE) - Number(b.key === NO_AUDIENCE) ||
      b.notifications.length - a.notifications.length,
  );
}

/**
 * Без `audience` граф хранит получателя полем события, а не ролью, поэтому роль берётся из описания:
 * «Читателю сообщают…» → «Читателю». Описание без такого слова в начале разбирается по словам соседей;
 * не нашлось — получатель не назван.
 */
function guessed(notes: readonly WebNode[]): Audience[] {
  const lead = (note: WebNode): string =>
    note.description.split(/[\s,:—]+/)[0] ?? '';
  const labels = new Map<string, Map<string, number>>();
  for (const note of notes) {
    const word = lead(note);
    if (!DATIVE.test(word)) continue;
    const stem = wordStem(word);
    const forms = labels.get(stem) ?? new Map<string, number>();
    forms.set(word, (forms.get(word) ?? 0) + 1);
    labels.set(stem, forms);
  }
  const groups = new Map<string, WebNode[]>();
  for (const note of notes) {
    for (const key of audienceKeys(note, labels))
      groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  return [...groups].map(([key, notifications]): Audience => {
    const forms = [...(labels.get(key) ?? new Map<string, number>())].sort(
      (a, b) => b[1] - a[1],
    );
    return { key, label: forms[0]?.[0] ?? key, notifications };
  });
}

function audienceKeys(
  note: WebNode,
  labels: ReadonlyMap<string, unknown>,
): string[] {
  if (note.props.recipients?.from === 'place') return [PLACE_AUDIENCE];
  // До «сообщают» перечислены адресаты: «Читателю книги и хранителям зала сообщают…».
  const clause = note.description.split(/сообща|напомина|пишут|приш/)[0] ?? '';
  const words = clause.split(/[^А-Яа-яЁё]+/).filter(Boolean);
  const first = words[0] ? wordStem(words[0]) : '';
  const joined = words.flatMap((word, i) =>
    i > 0 && /^(и|или)$/.test(words[i - 1] ?? '') && i <= 5
      ? [wordStem(word)]
      : [],
  );
  const direct = [first, ...joined].filter((stem) => labels.has(stem));
  if (direct.length > 0) return [...new Set(direct)];
  // Дальше первой фразы не ищем: там названы уже не получатели.
  const any = (note.description.split(/[.:;—(]/)[0] ?? '')
    .split(/[^А-Яа-яЁё]+/)
    .filter((word) => /(ому|ему|ам|ям|у|ю)$/.test(word))
    .map(wordStem)
    .find((stem) => labels.has(stem));
  return [any ?? NO_AUDIENCE];
}

/** Сообщения, у которых получателей несколько: они стоят у каждого. */
export function sharedNotes(all: readonly Audience[]): WebNode[] {
  const notes = [...new Set(all.flatMap((a) => a.notifications))];
  return notes.filter(
    (n) => all.filter((a) => a.notifications.includes(n)).length > 1,
  );
}

export function audienceOf(all: readonly Audience[], noteId: string): string {
  return all
    .filter((a) => a.notifications.some((n) => n.id === noteId))
    .map((a) => a.label)
    .join(', ');
}
