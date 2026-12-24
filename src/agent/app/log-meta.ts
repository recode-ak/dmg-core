/** Код, который можно писать в лог: иное может нести ключ. */
const SAFE = /^[\w.-]{1,30}$/;

export function safeCode(value: unknown): string {
  const text = String(value);
  return SAFE.test(text) ? text : '[скрыто]';
}

/** `name` и `code` (или `status`) ошибки; текста, `stack` и `cause` нет. */
export function errorMeta(error: unknown): Record<string, string> {
  if (typeof error !== 'object' || error === null) return {};
  const { name, code, status } = error as Record<string, unknown>;
  const given = code ?? status;
  return {
    ...(name === undefined ? {} : { name: safeCode(name) }),
    ...(given === undefined ? {} : { code: safeCode(given) }),
  };
}
