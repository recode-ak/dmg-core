// Подставной Telegram: те же адреса и ответы, что описаны в
// https://core.telegram.org/bots/telegram-login. Наружу не смотрит (127.0.0.1).
// Ручка `mode` портит ответ — для проверки отказов.

export type StandMode =
  | 'good'
  | 'es256'
  | 'no-nonce' // не вернуть nonce
  | 'bad-nonce'
  | 'bad-iss'
  | 'bad-aud'
  | 'expired'
  | 'bad-signature'
  | 'alg-none'
  | 'no-id'
  | 'id-number' // id числом, как в документации
  | 'new-key' // ключ сменился, kid новый
  | 'silent' // /token не отвечает
  | 'down'; // /token отвечает 502

const b64 = (value: string | ArrayBuffer | Uint8Array) =>
  Buffer.from(value as string).toString('base64url');
const sha = async (text: string) =>
  b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const RSA = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
};
const EC = { name: 'ECDSA', namedCurve: 'P-256' };

export const PERSON = { id: 987654321, name: 'Анна Тестова', nick: 'anna_t' };
const CODE_TTL_MS = 60_000;

export const startStand = async (client: {
  readonly id: string;
  readonly secret: string;
  readonly redirect: string;
}) => {
  const pair = (kind: typeof RSA | typeof EC) =>
    crypto.subtle.generateKey(kind, true, [
      'sign',
      'verify',
    ]) as Promise<CryptoKeyPair>;
  let rsa = await pair(RSA);
  let rsaKid = 'oidc-1';
  const ec = await pair(EC);
  const codes = new Map<
    string,
    { challenge: string; nonce: string | null; at: number }
  >();
  const stand = { mode: 'good' as StandMode, tokenCalls: 0, keyCalls: 0 };

  const jwks = async () => ({
    keys: [
      {
        ...(await crypto.subtle.exportKey('jwk', rsa.publicKey)),
        kid: rsaKid,
        use: 'sig',
      },
      {
        ...(await crypto.subtle.exportKey('jwk', ec.publicKey)),
        alg: 'ES256',
        kid: 'oidc-es256-1',
        use: 'sig',
      },
    ],
  });

  const idToken = async (issuer: string, nonce: string | null) => {
    const { mode } = stand;
    if (mode === 'new-key') {
      rsa = await pair(RSA);
      rsaKid = `oidc-${stand.tokenCalls + 1}`;
    }
    const now = Math.floor(Date.now() / 1000);
    const es = mode === 'es256';
    const alg = es ? 'ES256' : mode === 'alg-none' ? 'none' : 'RS256';
    const claims = {
      iss: mode === 'bad-iss' ? 'https://evil.example' : issuer,
      aud: mode === 'bad-aud' ? '1' : client.id,
      sub: '1234123412341234123',
      iat: now,
      exp: mode === 'expired' ? now - 3600 : now + 30,
      // Настоящий Telegram отдаёт id строкой, family_name — пустой строкой.
      ...(mode === 'no-id'
        ? {}
        : { id: mode === 'id-number' ? PERSON.id : String(PERSON.id) }),
      name: PERSON.name,
      given_name: PERSON.name,
      family_name: '',
      preferred_username: PERSON.nick,
      ...(mode === 'no-nonce'
        ? {}
        : { nonce: mode === 'bad-nonce' ? 'other' : nonce }),
    };
    const head = { alg, kid: es ? 'oidc-es256-1' : rsaKid, typ: 'JWT' };
    const text = `${b64(JSON.stringify(head))}.${b64(JSON.stringify(claims))}`;
    const sign = await crypto.subtle.sign(
      es ? { name: 'ECDSA', hash: 'SHA-256' } : RSA.name,
      es ? ec.privateKey : rsa.privateKey,
      new TextEncoder().encode(mode === 'bad-signature' ? `${text}x` : text),
    );
    return `${text}.${b64(sign)}`;
  };

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      const q = url.searchParams;
      if (url.pathname === '/.well-known/jwks.json') {
        stand.keyCalls += 1;
        return Response.json(await jwks());
      }
      if (url.pathname === '/auth') {
        if (
          q.get('client_id') !== client.id ||
          q.get('redirect_uri') !== client.redirect ||
          q.get('response_type') !== 'code' ||
          q.get('code_challenge_method') !== 'S256'
        )
          return new Response('bad request', { status: 400 });
        const back = (extra: Record<string, string>) => {
          const to = new URL(client.redirect);
          to.search = String(
            new URLSearchParams({ ...extra, state: q.get('state') ?? '' }),
          );
          return to.href.replaceAll('&', '&amp;');
        };
        const code = crypto.randomUUID();
        codes.set(code, {
          challenge: q.get('code_challenge') ?? '',
          nonce: q.get('nonce'),
          at: Date.now(),
        });
        // Настоящий Telegram при отказе не возвращает вовсе: человек остаётся на
        // его странице. `access_denied` — по RFC 6749, 4.1.2.1.
        return new Response(
          `<!doctype html><meta charset="utf-8"><title>Подставной Telegram</title>
<h1>Подставной Telegram</h1>
<p><a id="yes" href="${back({ code })}">Войти как ${PERSON.name}</a></p>
<p><a id="no" href="${back({ error: 'access_denied' })}">Отказаться</a></p>`,
          { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      if (url.pathname === '/token' && request.method === 'POST') {
        stand.tokenCalls += 1;
        if (stand.mode === 'silent') await Bun.sleep(60_000);
        if (stand.mode === 'down') return new Response('', { status: 502 });
        const form = new URLSearchParams(await request.text());
        const basic = `Basic ${btoa(`${client.id}:${client.secret}`)}`;
        if (request.headers.get('authorization') !== basic)
          return Response.json({ error: 'invalid_client' }, { status: 401 });
        const code = form.get('code') ?? '';
        const issued = codes.get(code);
        codes.delete(code);
        if (
          issued === undefined ||
          Date.now() - issued.at > CODE_TTL_MS ||
          form.get('grant_type') !== 'authorization_code' ||
          form.get('redirect_uri') !== client.redirect ||
          (await sha(form.get('code_verifier') ?? '')) !== issued.challenge
        )
          // Статус 200, как у настоящего: ошибка только в теле.
          return Response.json({ error: 'invalid_grant' });
        return Response.json({
          access_token: 'stand-access',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'openid profile',
          id_token: await idToken(url.origin, issued.nonce),
        });
      }
      return new Response('', { status: 404 });
    },
  });
  return Object.assign(stand, {
    origin: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  });
};
