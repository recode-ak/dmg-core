/** Код, который можно писать в лог: иное может нести ключ. */
const SAFE = /^[\w.-]{1,30}$/;

export function safeCode(value: unknown): string {
  try {
    const text = String(value);
    return SAFE.test(text) ? text : '[скрыто]';
  } catch {
    return '[скрыто]';
  }
}

/**
 * `name` и `code` (или `status`) ошибки; текста, `stack` и `cause` нет. Не
 * бросает: бросившее чтение — `[скрыто]`.
 */
export function errorMeta(error: unknown): Record<string, string> {
  if (typeof error !== 'object' || error === null) return {};
  const fields = error as Record<string, unknown>;
  return {
    ...coded('name', () => fields.name),
    ...coded('code', () => fields.code ?? fields.status),
  };
}

function coded(key: string, read: () => unknown): Record<string, string> {
  try {
    const value = read();
    return value === undefined ? {} : { [key]: safeCode(value) };
  } catch {
    return { [key]: '[скрыто]' };
  }
}
