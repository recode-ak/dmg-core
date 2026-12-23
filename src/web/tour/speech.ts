/** Фразы показа: собираются из подписей графа, поэтому подписи стоят в кавычках и не склоняются. */
import { audienceOf, audiences, NO_AUDIENCE } from '../graph/audiences';
import { namedRoles } from '../graph/permissions';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { whoWords } from '../lenses/lens-kit';
import { count } from '../lenses/words';

/** Целые предложения, пока они помещаются. */
export function phrase(text: string, room = 170): string {
  const parts = text.replaceAll('`', '').match(/[^.!?]+[.!?]*\s*/g) ?? [];
  let said = '';
  for (const part of parts) {
    if (said && (said + part).trimEnd().length > room) break;
    said += part;
  }
  const whole = said.trim();
  return whole.length > room * 1.5
    ? `${whole.slice(0, room).trimEnd()}…`
    : whole;
}

/** «студенту, ментору и ещё 6 адресатам». */
export function addressees(names: readonly string[], limit = 4): string {
  const shown = names.length > limit + 1 ? names.slice(0, limit) : names;
  const rest = names.length - shown.length;
  const words = shown.map(lower);
  return rest > 0
    ? `${words.join(', ')} и ещё ${count(rest, 'адресату', 'адресатам', 'адресатам')}`
    : join(words);
}

/** Роль, которой разрешено действие: «ментор потока или организатор»; правило её не называет — пусто. */
export function doer(operation: WebNode): string {
  const isLong = namedRoles(operation).length > 2;
  return whoWords(operation, isLong ? 1 : 2).replace(/ещё \d+$/, 'другие');
}

/** «студент, ментор и программа». */
export function join(words: readonly string[]): string {
  const last = words.at(-1);
  return words.length < 2 || !last
    ? (last ?? '')
    : `${words.slice(0, -1).join(', ')} и ${last}`;
}

export function lower(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** «Может прийти 4 сообщения: студенту и ментору.» */
export function arrivals(g: WebGraph, notes: readonly WebNode[]): string {
  if (notes.length === 0) return '';
  const people = audiences(g);
  const names = new Set(
    notes.flatMap((n) => audienceOf(people, n.id).split(', ')),
  );
  names.delete(NO_AUDIENCE);
  const who = addressees([...names]);
  const first = notes[0];
  const what =
    notes.length === 1 && first
      ? `Может прийти сообщение «${first.label}»`
      : `Могут прийти ${count(notes.length, 'сообщение', 'сообщения', 'сообщений')}`;
  return `${what}${who ? `: ${who}` : ''}.`;
}
