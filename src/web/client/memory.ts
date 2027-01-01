/** Память браузера о выборе человека. Страница с диска может её не иметь. */
export function recall(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Без значения — забывает. */
export function remember(key: string, value?: string): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Хранилища нет — помнить негде.
  }
}
