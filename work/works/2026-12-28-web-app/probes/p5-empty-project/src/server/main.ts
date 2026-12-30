import { GuestCaller, ok } from 'dmg-core';
import { ConsoleLogger, InProcEventBus } from 'dmg-core/app';
import { UiServer } from 'dmg-ui/server';
import { PageGate, PageHost, PageSockets, type PageAdmission } from 'dmg-ui/web-ui';
import { TrialUiAppDef, TrialUiSetDef } from '../platform/app';
import { SvelteBuild } from './svelte-build';

const port = Number(process.env.PORT ?? 5199);
const COOKIE = 'trial_pass';

const svelte = new SvelteBuild();
const built = await Bun.build({
  entrypoints: [`${import.meta.dir}/../client/main.ts`],
  target: 'browser',
  splitting: true,
  minify: true,
  conditions: ['browser'],
  define: { 'process.env.NODE_ENV': '"production"' },
  naming: { entry: '_app.js', chunk: '_c-[hash].js' },
  plugins: [svelte.plugin()],
});
const scripts = new Map(
  built.outputs.map((out) => [`/${out.path.split('/').pop()}`, out]),
);
const parts = await Bun.file(
  Bun.fileURLToPath(import.meta.resolve('dmg-ui/web-ui/parts.css')),
).text();
const styles = `${parts}\n${svelte.styles()}`;

const logger = new ConsoleLogger({ level: 'warn' });
const server = new UiServer({
  set: TrialUiSetDef,
  dispatch: {
    dispatch: async () => {
      throw new Error('в пробе нет use case');
    },
  },
  context: { bus: new InProcEventBus(logger), logger },
});
const host = new PageHost({
  app: TrialUiAppDef,
  server,
  tokens: async (token) => token,
  callers: { resolve: async () => ok(new GuestCaller()) },
  places: {
    place: async () => ({ locale: 'ru-RU', timeZone: 'Asia/Oral' }),
  },
  logger,
});
const sockets = new PageSockets({ host, logger });
const origins = [`http://localhost:${port}`, `http://127.0.0.1:${port}`, ...(process.env.ORIGIN ? [process.env.ORIGIN] : [])];
const gate = new PageGate({ origins, cookie: COOKIE });

const page = [
  '<!doctype html>',
  '<html lang="ru">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<meta name="color-scheme" content="light dark">',
  '<title>Проба</title>',
  '<link rel="stylesheet" href="/_app.css">',
  '</head>',
  '<body><p>Загружаем</p><script type="module" src="/_app.js"></script></body>',
  '</html>',
].join('\n');
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  `connect-src 'self' ws://localhost:${port} ws://127.0.0.1:${port}`,
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

Bun.serve<PageAdmission>({
  hostname: '127.0.0.1',
  port,
  fetch(request, bound) {
    const { pathname } = new URL(request.url);
    if (pathname === '/_socket') {
      const admitted = gate.admit(request.headers);
      if (!admitted.ok) return new Response(null, { status: 403 });
      return bound.upgrade(request, { data: admitted.value })
        ? undefined
        : new Response(null, { status: 400 });
    }
    const script = scripts.get(pathname);
    if (script !== undefined) {
      return new Response(script, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      });
    }
    if (pathname === '/_app.css') {
      return new Response(styles, {
        headers: { 'Content-Type': 'text/css; charset=utf-8' },
      });
    }
    if (pathname.startsWith('/_') || pathname === '/favicon.ico') {
      return new Response(null, { status: 404 });
    }
    return new Response(page, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': CSP,
        'Set-Cookie': `${COOKIE}=${crypto.randomUUID()}; HttpOnly; SameSite=Strict; Path=/`,
      },
    });
  },
  websocket: {
    maxPayloadLength: 196_608,
    backpressureLimit: 3 * 1_048_576,
    closeOnBackpressureLimit: true,
    sendPings: true,
    idleTimeout: 90,
    open: (socket) => sockets.open(socket),
    message: (socket, data) => sockets.message(socket, data),
    close: (socket) => sockets.close(socket),
  },
});
console.log(`Готов: http://localhost:${port}`);
