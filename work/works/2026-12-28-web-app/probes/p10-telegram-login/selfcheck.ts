// Проба на подставном Telegram, всё на этой машине: `bun selfcheck.ts`.
import { startProbe } from './probe';
import { PERSON, type StandMode, startStand } from './stand';

const PORT = 18787;
const client = {
  id: '123456789',
  secret: 'stand-secret',
  redirect: `http://localhost:${PORT}/back`,
};
const stand = await startStand(client);
const lines: string[] = [];
const probe = startProbe({
  clientId: client.id,
  secret: client.secret,
  redirect: client.redirect,
  knownId: String(PERSON.id),
  port: PORT,
  telegram: stand.origin,
  say: (line) => lines.push(line),
});

const origin = `http://localhost:${PORT}`;
/** Cookie браузера: имя → значение. SameSite здесь не проверяется. */
const jar = new Map<string, string>();
const visit = async (url: string, init: RequestInit = {}) => {
  const response = await fetch(url, {
    ...init,
    redirect: 'manual',
    headers: {
      ...(init.method === 'POST' ? { Origin: origin } : {}),
      ...(url.startsWith(origin)
        ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }
        : {}),
    },
  });
  for (const line of response.headers.getSetCookie()) {
    const [pair = ''] = line.split('; ');
    const at = pair.indexOf('=');
    if (line.includes('Max-Age=0')) jar.delete(pair.slice(0, at));
    else jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return response;
};
const login = async (mode: StandMode, button = 'yes', path = '/enter') => {
  stand.mode = mode;
  lines.length = 0;
  jar.clear();
  const start = await visit(`${origin}${path}`, { method: 'POST' });
  const html = await (await visit(start.headers.get('location') ?? '')).text();
  const href = new RegExp(`id="${button}" href="([^"]+)"`).exec(html)?.[1] ?? '';
  const url = href.replaceAll('&amp;', '&');
  await visit(url);
  const me = (await (await visit(`${origin}/me`)).json()) as { known: boolean };
  return { known: me.known, url, text: lines.join('\n') };
};

let failed = 0;
const check = (name: string, good: boolean) => {
  if (!good) failed += 1;
  console.log(`${good ? 'ok  ' : 'НЕТ '} ${name}`);
};

const good = await login('good');
check('удачный вход', good.known);
check('id равен, sub нет', good.text.includes('у бота: да; равен ли sub: нет'));
check('второй обмен отвергнут', good.text.includes('кода отвергнут: да'));
check('nonce вернулся и совпал', good.text.includes('nonce вернулся: да'));
const secrets = [
  String(PERSON.id),
  PERSON.name,
  PERSON.nick,
  client.secret,
  new URL(good.url).searchParams.get('code') ?? '-',
  new URL(good.url).searchParams.get('state') ?? '-',
];
check('в выводе нет личного и секретов', !secrets.some((s) => good.text.includes(s)));
check('ES256', (await login('es256')).known);
check('id числом — тоже вход', (await login('id-number')).known);
check('смена ключа', (await login('new-key')).known);
for (const [mode, fail] of [
  ['bad-nonce', 'nonce'],
  ['no-nonce', 'nonce'],
  ['bad-iss', 'iss'],
  ['bad-aud', 'aud'],
  ['expired', 'exp'],
  ['bad-signature', 'signature'],
  ['alg-none', 'alg'],
  ['no-id', 'no-id'],
] as const) {
  const { known, text } = await login(mode);
  check(`${mode} — отказ`, !known && text.includes(`проверку: ${fail}`));
}
const down = await login('down');
check('Telegram ответил 502', !down.known && down.text.includes('HTTP 502'));
const spoiled = await login('good', 'yes', '/enter-spoiled');
check('чужой verifier', !spoiled.known && spoiled.text.includes('отвергнут: да'));
const denied = await login('good', 'no');
check('отказ человека', !denied.known && denied.text.includes('access_denied'));

const calls = stand.tokenCalls;
lines.length = 0;
await visit(denied.url.replace('error=access_denied', 'code=x'));
check('повтор возврата кода не меняет', stand.tokenCalls === calls);
jar.set('probe_try', 'other');
await visit(good.url);
check('чужой state кода не меняет', stand.tokenCalls === calls);
const foreign = await fetch(`${origin}/enter`, {
  method: 'POST',
  headers: { Origin: 'https://evil.example' },
});
check('начало с чужого сайта — 403', foreign.status === 403);

if (process.argv.includes('--slow')) {
  const silent = await login('silent');
  check('Telegram молчит — срок 10 с', silent.text.includes('Сбой: TimeoutError'));
}
await probe.stop();
await stand.stop();
console.log(failed === 0 ? 'Всё сошлось' : `Не сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
