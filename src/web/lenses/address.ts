import type { WebGraph } from '../graph/web-graph';
import type { Lens } from './lens.types';
import { defaultSubject } from './lenses';

/** Адрес страницы: взгляд и предмет — `#path=lib/way`. */
export interface Address {
  readonly lens: string;
  readonly subject: string | undefined;
}

/** Хеш в том виде, в каком его вернёт браузер: иначе его не сравнить. */
export function addressOf(lens: string, subject = ''): string {
  if (!subject) return `#${lens}`;
  return `#${lens}=${encodeURIComponent(subject).replaceAll('%2F', '/')}`;
}

/** Разбирает хеш; испорченный предмет остаётся как написан — такого в графе нет. */
export function readAddress(hash: string): Address {
  const [, lens = '', subject] = /^#?([^=]*)(?:=(.*))?$/s.exec(hash) ?? [];
  return {
    lens: decode(lens) ?? '',
    subject: (decode(subject) ?? subject) || undefined,
  };
}

/** Что показать по адресу. */
export interface Place {
  readonly lens: Lens;
  readonly subject: string;
  /** Предмет назван, но у взгляда такого нет: показывать другой нельзя. */
  readonly missing?: string;
}

/** Взгляд и предмет по адресу; предмет не назван — лучший у взгляда. */
export function placeOf(
  g: WebGraph,
  lenses: readonly Lens[],
  hash: string,
): Place | undefined {
  const { lens: name, subject } = readAddress(hash);
  const lens = lenses.find((l) => l.id === name) ?? lenses[0];
  if (!lens?.subjects) return lens && { lens, subject: '' };
  // Взгляд не узнан — предмет относился не к тому, что показано.
  if (!subject || lens.id !== name)
    return { lens, subject: defaultSubject(g, lens) };
  return lens.subjects(g).some((x) => x.nodes.some((n) => n.id === subject))
    ? { lens, subject }
    : { lens, subject: '', missing: subject };
}

function decode(text: string | undefined): string | undefined {
  try {
    return text === undefined ? undefined : decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
