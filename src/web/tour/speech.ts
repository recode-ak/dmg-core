/** Фразы показа: собираются из подписей графа, поэтому подписи стоят в кавычках и не склоняются. */
import { audiences, NO_AUDIENCE } from '../graph/audiences';
import { namedRoles } from '../graph/permissions';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { clipped, whoWords } from '../lenses/lens-kit';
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
  return whole.length > room * 1.5 ? `${clipped(whole, room)}.` : whole;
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

/** Кому разрешено действие: «ментор потока или организатор», «любой, кто вошёл»; правило не говорит — пусто. */
export function doer(operation: WebNode): string {
  const isLong = namedRoles(operation).length > 2;
  return whoWords(operation, isLong ? 1 : 2).replace(/ещё \d+$/, 'другие');
}

/** До стольких называем все: одно-два «ещё» вместо имён злят. */
export const NAMED = 4;

/** «Делают: «Записаться»; ментор потока — «Принять», «Отклонить»; ещё 3 действия»: сначала разные роли. */
export function actsWords(acts: readonly WebNode[], intro = 'Делают'): string {
  if (acts.length === 0) return '';
  const order = [...new Set([...uniqueBy(acts, doer), ...acts])];
  const shown = order.slice(0, order.length > NAMED ? NAMED - 1 : NAMED);
  // Без роли — первыми: после чужой роли их приняли бы за её дела.
  const roles = [...new Set(shown.map(doer))].sort(
    (a, b) => Number(a !== '') - Number(b !== ''),
  );
  const parts = roles.map((who) => {
    const names = shown
      .filter((op) => doer(op) === who)
      .map((op) => `«${op.label}»`);
    return `${who && `${who} — `}${names.join(', ')}`;
  });
  const rest = order.length - shown.length;
  if (rest > 0)
    parts.push(`ещё ${count(rest, 'действие', 'действия', 'действий')}`);
  return `${intro}: ${parts.join('; ')}.`;
}

export function upper(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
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
  const people = audiences(g).filter((a) => a.key !== NO_AUDIENCE);
  const names = notes.flatMap((n) =>
    people.filter((a) => a.notifications.includes(n)).map((a) => a.label),
  );
  const who = addressees([...new Set(names)]);
  const first = notes[0];
  const what =
    notes.length === 1 && first
      ? `Может прийти сообщение «${first.label}»`
      : `Могут прийти ${count(notes.length, 'сообщение', 'сообщения', 'сообщений')}`;
  return `${what}${who ? `: ${who}` : ''}.`;
}
