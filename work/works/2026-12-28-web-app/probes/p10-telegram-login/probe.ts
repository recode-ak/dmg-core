// Проба входа через Telegram: что приходит на деле. Как запускать — README.md.
// Печатает имена полей, типы и «да/нет». Кода, токенов, секрета, имени и
// номера человека нет ни в выводе, ни на странице, ни в файлах.
import { type Jwk, verifyIdToken } from './id-token';

const TELEGRAM = 'https://oauth.telegram.org';
const EXCHANGE_MS = 10_000;
const ATTEMPT_S = 600;
/** Коды ошибок OAuth, которые можно печатать: прочее — «другая». */
const ERRORS = [
  'access_denied',
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'invalid_scope',
  'unauthorized_client',
  'unsupported_grant_type',
  'unsupported_response_type',
  'server_error',
  'temporarily_unavailable',
];

type Attempt = {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  /** Послать при обмене чужой verifier: Telegram обязан отказать. */
  readonly spoil: boolean;
};

export type ProbeSetup = {
  readonly clientId: string;
  readonly secret: string;
  /** Полный адрес возврата, как в BotFather. */
  readonly redirect: string;
  /** Номер, под которым человека знает бот; нет — равенство не сверяется. */
  readonly knownId?: string;
  readonly port: number;
  /** Подставной Telegram; без него — настоящий. */
  readonly telegram?: string;
  readonly say?: (line: string) => void;
};

const random = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const sha256 = async (text: string) =>
  Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  ).toString('base64url');
/** Объект из ответа; пустое тело `json()` в Bun отдаёт как `undefined`, без ошибки. */
const bodyOf = async (response: Response): Promise<Record<string, unknown>> => {
  const value: unknown = await response.json().catch(() => undefined);
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
};
const yes = (value: boolean) => (value ? 'да' : 'нет');
const errorName = (value: unknown) =>
  typeof value !== 'string'
    ? 'нет'
    : ERRORS.includes(value)
      ? value
      : 'другая, не из списка OAuth';
/** Имя поля пришло снаружи: печатаем только похожее на имя. */
const fieldName = (name: string) =>
  /^[\w:.-]{1,40}$/.test(name) ? name : '(странное имя)';
const typeOf = (value: unknown) =>
  value === null
    ? 'null'
    : value === ''
      ? 'пустая строка'
      : Array.isArray(value)
        ? 'список'
        : { number: 'число', string: 'строка', boolean: 'да/нет' }[
            typeof value as string
          ] ?? 'объект';

export const startProbe = (setup: ProbeSetup) => {
  const telegram = setup.telegram ?? TELEGRAM;
  const redirect = new URL(setup.redirect);
  const secure = redirect.protocol === 'https:';
  const guard = secure ? '; Secure' : '';
  const say = setup.say ?? console.log;
  const report: string[] = [];
  const attempts = new Map<string, Attempt>();
  const sessions = new Set<string>();
  /** Отпечаток прошлого человека: сменился ли он при повторном входе. */
  let lastId: number | undefined;
  let round = 0;

  const note = (line: string) => {
    report.push(line);
    say(line);
  };
  const cookie = (request: Request, name: string) =>
    (request.headers.get('cookie') ?? '')
      .split('; ')
      .find((pair) => pair.startsWith(`${name}=`))
      ?.slice(name.length + 1);
  const page = (body: string) =>
    new Response(
      `<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Проба входа</title>
<style>body{font:18px/1.5 system-ui;max-width:40em;margin:2em auto;padding:0 1em}
button{font:inherit;padding:.5em 1em;margin:.3em 0}pre{white-space:pre-wrap}</style>
${body}</html>`,
      {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'same-origin',
          // Та же строка, что понадобится каркасу: без адреса Telegram Chrome
          // останавливает переход после отправки формы.
          'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self' ${telegram}; base-uri 'none'; frame-ancestors 'none'`,
        },
      },
    );
  const go = (to: string, cookies: readonly string[] = []) => {
    const headers = new Headers({ Location: to, 'Cache-Control': 'no-store' });
    for (const one of cookies) headers.append('Set-Cookie', one);
    return new Response(null, { status: 303, headers });
  };

  const exchange = (code: string, verifier: string) =>
    fetch(`${telegram}/token`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(EXCHANGE_MS),
      headers: {
        Authorization: `Basic ${btoa(`${setup.clientId}:${setup.secret}`)}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: setup.redirect,
        client_id: setup.clientId,
        code_verifier: verifier,
      }),
    });
  const readKeys = async (): Promise<readonly Jwk[]> => {
    const response = await fetch(`${telegram}/.well-known/jwks.json`, {
      redirect: 'error',
      signal: AbortSignal.timeout(EXCHANGE_MS),
    });
    const { keys } = await bodyOf(response);
    return Array.isArray(keys) ? (keys as Jwk[]) : [];
  };

  const back = async (request: Request, url: URL): Promise<Response> => {
    round += 1;
    note(`— Возврат ${round} —`);
    note(
      `В адресе возврата: ${[...url.searchParams.keys()].map(fieldName).join(', ') || 'ничего'}`,
    );
    const state = cookie(request, 'probe_try');
    const attempt = state === undefined ? undefined : attempts.get(state);
    note(`Cookie попытки (Lax) вернулась: ${yes(state !== undefined)}`);
    if (attempt === undefined || url.searchParams.get('state') !== state) {
      note('state не совпал или попытки нет: дальше не идём, код не меняем');
      return go('/');
    }
    attempts.delete(attempt.state);
    const done = [`probe_try=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${guard}`];
    const code = url.searchParams.get('code');
    if (code === null) {
      note(`Кода нет. Ошибка: ${errorName(url.searchParams.get('error'))}`);
      return go('/', done);
    }
    const started = performance.now();
    const response = await exchange(
      code,
      attempt.spoil ? random() : attempt.verifier,
    );
    const answer = await bodyOf(response);
    note(
      `Обмен кода: HTTP ${response.status}, ${Math.round(performance.now() - started)} мс, ошибка: ${errorName(answer.error)}`,
    );
    if (attempt.spoil)
      note(
        `Чужой verifier отвергнут: ${yes(!response.ok && answer.id_token === undefined)}`,
      );
    if (typeof answer.id_token !== 'string') return go('/', done);
    note(`Поля ответа: ${Object.keys(answer).map(fieldName).join(', ')}`);
    const verified = await verifyIdToken(answer.id_token, {
      keys: await readKeys(),
      issuer: telegram,
      clientId: setup.clientId,
      nonce: attempt.nonce,
      nowS: Math.floor(Date.now() / 1000),
    });
    const [head = ''] = answer.id_token.split('.');
    try {
      const header = JSON.parse(
        Buffer.from(head, 'base64url').toString(),
      ) as Record<string, unknown>;
      note(
        `Алгоритм: ${fieldName(String(header.alg))}, ключ: ${fieldName(String(header.kid))}`,
      );
    } catch {
      note('Заголовок токена не разобран');
    }
    if (!verified.ok) {
      note(`Токен не прошёл проверку: ${verified.fail}`);
      return go('/', done);
    }
    const { claims, id } = verified;
    note('Подпись, iss, aud, exp: сошлись');
    note(
      `Поля токена: ${Object.entries(claims)
        .map(([name, value]) => `${fieldName(name)} (${typeOf(value)})`)
        .join(', ')}`,
    );
    note(`nonce вернулся: ${yes('nonce' in claims)}`);
    if (typeof claims.exp === 'number' && typeof claims.iat === 'number')
      note(`Срок токена: ${claims.exp - claims.iat} с`);
    note(
      setup.knownId === undefined
        ? 'Равен ли id номеру у бота: не сверяли, TG_KNOWN_ID не задан'
        : `Равен ли id номеру у бота: ${yes(String(id) === setup.knownId)}; равен ли sub: ${yes(claims.sub === setup.knownId)}`,
    );
    if (lastId !== undefined)
      note(`Тот же человек, что в прошлый раз: ${yes(lastId === id)}`);
    lastId = id;
    const again = await exchange(code, attempt.verifier);
    const second = await bodyOf(again);
    note(
      `Второй обмен того же кода отвергнут: ${yes(second.id_token === undefined)} (HTTP ${again.status}, ${errorName(second.error)})`,
    );
    const pass = random();
    sessions.add(pass);
    return go('/', [
      ...done,
      `probe_pass=${pass}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600${guard}`,
    ]);
  };

  const enter = async (request: Request, spoil: boolean) => {
    if (request.headers.get('origin') !== redirect.origin)
      return new Response('', { status: 403 });
    const attempt = {
      state: random(),
      nonce: random(),
      verifier: random(),
      spoil,
    };
    attempts.set(attempt.state, attempt);
    const query = new URLSearchParams({
      client_id: setup.clientId,
      redirect_uri: setup.redirect,
      response_type: 'code',
      scope: 'openid profile',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await sha256(attempt.verifier),
      code_challenge_method: 'S256',
    });
    return go(`${telegram}/auth?${query}`, [
      `probe_try=${attempt.state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ATTEMPT_S}${guard}`,
    ]);
  };

  const known = (request: Request) => {
    const pass = cookie(request, 'probe_pass');
    return pass !== undefined && sessions.has(pass);
  };
  const route = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const at = `${request.method} ${url.pathname}`;
    if (at === `GET ${redirect.pathname}`) return back(request, url);
    if (at === 'POST /enter') return enter(request, false);
    if (at === 'POST /enter-spoiled') return enter(request, true);
    if (at === 'POST /leave') {
      const pass = cookie(request, 'probe_pass');
      if (pass !== undefined) sessions.delete(pass);
      return go('/', [
        `probe_pass=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${guard}`,
      ]);
    }
    if (at === 'GET /me') return Response.json({ known: known(request) });
    if (at === 'POST /seen') {
      note(
        `Страница сразу после возврата видит вошедшего: ${yes(known(request))}`,
      );
      return new Response(null, { status: 204 });
    }
    if (at === 'GET /page.js')
      return new Response(
        `const me = await (await fetch('/me')).json();
document.querySelector('#me').textContent = me.known ? 'Страница видит: ты вошёл.' : 'Страница видит: ты не вошёл.';
if (document.querySelector('[data-round]')?.dataset.round !== sessionStorage.round) {
  sessionStorage.round = document.querySelector('[data-round]').dataset.round;
  if (sessionStorage.round !== '0') await fetch('/seen', { method: 'POST' });
}`,
        { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } },
      );
    if (at === 'GET /')
      return page(`<h1>Проба входа через Telegram</h1>
<p id="me" data-round="${round}">…</p>
<form method="post" action="/enter"><button>1. Войти через Telegram</button></form>
<form method="post" action="/enter-spoiled"><button>2. Войти с испорченной проверкой</button></form>
<form method="post" action="/leave"><button>3. Выйти</button></form>
<h2>Что получилось</h2><pre>${report.join('\n') || 'Пока ничего.'}</pre>
<script type="module" src="/page.js"></script>`);
    return new Response('', { status: 404 });
  };

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: setup.port,
    fetch: async (request) => {
      try {
        return await route(request);
      } catch (error) {
        // Только вид ошибки: в тексте мог оказаться адрес с кодом.
        note(`Сбой: ${error instanceof Error ? error.name : 'неизвестный'}`);
        return go('/');
      }
    },
  });
  return { port: server.port, report, stop: () => server.stop(true) };
};

if (import.meta.main) {
  const need = (name: string): string => {
    const value = process.env[name];
    if (value === undefined || value === '') {
      console.error(`Не задано: ${name}. Как задать — README.md`);
      process.exit(1);
    }
    return value;
  };
  const redirect = process.env.TG_REDIRECT ?? 'http://localhost:8787/back';
  const knownId = process.env.TG_KNOWN_ID;
  startProbe({
    clientId: need('TG_CLIENT_ID'),
    secret: need('TG_CLIENT_SECRET'),
    redirect,
    port: Number(process.env.TG_PORT ?? '8787'),
    ...(knownId ? { knownId } : {}),
  });
  console.log(`Открой ${new URL(redirect).origin} — остановить: Ctrl+C`);
}
