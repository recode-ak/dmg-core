// Проверка id_token на WebCrypto, без библиотек. Образец для каркаса.
// Наружу — причина отказа словом из списка, без значений токена.

export type TokenFail =
  | 'shape' // не три части, не JSON, лишнее `crit`
  | 'alg' // алгоритм не из списка или не тот, что у ключа
  | 'no-key' // ключа с таким kid нет: перечитать ключи и повторить один раз
  | 'signature'
  | 'iss'
  | 'aud'
  | 'exp'
  | 'nonce'
  | 'no-id';

export type Claims = Readonly<Record<string, unknown>>;
export type Verified =
  | { readonly ok: true; readonly id: number; readonly claims: Claims }
  | { readonly ok: false; readonly fail: TokenFail; readonly alg?: string };

export type Jwk = Readonly<Record<string, unknown>>;

/** Допуск на расхождение часов. */
const SKEW_S = 60;
const B64URL = /^[A-Za-z0-9_-]+$/;

const ALGS = {
  RS256: {
    kty: 'RSA',
    fields: ['n', 'e'],
    key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    verify: { name: 'RSASSA-PKCS1-v1_5' },
  },
  ES256: {
    kty: 'EC',
    fields: ['crv', 'x', 'y'],
    key: { name: 'ECDSA', namedCurve: 'P-256' },
    verify: { name: 'ECDSA', hash: 'SHA-256' },
  },
} as const;

const isAlg = (alg: unknown): alg is keyof typeof ALGS =>
  typeof alg === 'string' && Object.hasOwn(ALGS, alg);

const json = (part: string): Claims | undefined => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.from(part, 'base64url'),
    );
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Claims)
      : undefined;
  } catch {
    return undefined;
  }
};

export const verifyIdToken = async (
  token: string,
  expect: {
    readonly keys: readonly Jwk[];
    readonly issuer: string;
    readonly clientId: string;
    readonly nonce: string;
    readonly nowS: number;
  },
): Promise<Verified> => {
  const parts = token.split('.');
  const [head, body, sign] = parts;
  if (parts.length !== 3 || !head || !body || !sign)
    return { ok: false, fail: 'shape' };
  if (!parts.every((part) => B64URL.test(part)))
    return { ok: false, fail: 'shape' };
  const header = json(head);
  if (header === undefined || 'crit' in header)
    return { ok: false, fail: 'shape' };
  const { alg, kid } = header;
  // Имя чужого алгоритма наружу — только если оно похоже на имя.
  if (!isAlg(alg))
    return {
      ok: false,
      fail: 'alg',
      ...(typeof alg === 'string' && /^\w{1,12}$/.test(alg) ? { alg } : {}),
    };
  const found = expect.keys.find((key) => key.kid === kid);
  if (typeof kid !== 'string' || found === undefined)
    return { ok: false, fail: 'no-key', alg };
  const spec = ALGS[alg];
  if (found.kty !== spec.kty || (found.alg ?? alg) !== alg)
    return { ok: false, fail: 'alg', alg };
  // Только нужные поля: чужие `key_ops` и `ext` импорту мешают, а не помогают.
  const jwk: Record<string, unknown> = { kty: spec.kty };
  for (const field of spec.fields) jwk[field] = found[field];
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, spec.key, false, [
      'verify',
    ]);
    const good = await crypto.subtle.verify(
      spec.verify,
      key,
      Buffer.from(sign, 'base64url'),
      new TextEncoder().encode(`${head}.${body}`),
    );
    if (!good) return { ok: false, fail: 'signature', alg };
  } catch {
    return { ok: false, fail: 'signature', alg };
  }
  const claims = json(body);
  if (claims === undefined) return { ok: false, fail: 'shape', alg };
  if (claims.iss !== expect.issuer) return { ok: false, fail: 'iss', alg };
  if (claims.aud !== expect.clientId) return { ok: false, fail: 'aud', alg };
  if (typeof claims.exp !== 'number' || claims.exp + SKEW_S <= expect.nowS)
    return { ok: false, fail: 'exp', alg };
  // Настоящий Telegram возвращает nonce (проба 2026-12-30), поэтому нет — отказ.
  if (claims.nonce !== expect.nonce)
    return { ok: false, fail: 'nonce', alg };
  // В документации id — число, настоящий Telegram отдаёт строку (проба 2026-12-30).
  const id =
    typeof claims.id === 'string' && /^[1-9]\d{0,15}$/.test(claims.id)
      ? Number(claims.id)
      : claims.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
    return { ok: false, fail: 'no-id', alg };
  return { ok: true, id, claims };
};
