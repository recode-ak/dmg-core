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

/** Разбирает хеш; испорченная часть адреса — как не названная. */
export function readAddress(hash: string): Address {
  const [, lens = '', subject] = /^#?([^=]*)(?:=(.*))?$/s.exec(hash) ?? [];
  return { lens: decode(lens) ?? '', subject: decode(subject) || undefined };
}

function decode(text: string | undefined): string | undefined {
  try {
    return text === undefined ? undefined : decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
