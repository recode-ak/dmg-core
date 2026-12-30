import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GuestCaller, ok, UserCaller } from 'dmg-core';
import { ConsoleLogger, InProcEventBus } from 'dmg-core/app';
import { ApiAppDispatch, UiServer } from 'dmg-ui/server';
import type { AppUser } from '../../../platform/kernel/app-user';
import { LibraryUiSetDef } from '../../../platform/ui';
import { App } from '../../assembly/app';
import { LibraryWebUiAppDef } from '../library-web.ui-app';
import { PersonPasses } from '../sign-in/person-passes';
import { SIGN_IN_WORDS } from '../sign-in/sign-in-words.const';
import { PERSON, startStand } from '../sign-in-stand/telegram-stand';
import { pageAssets } from './page-assets';
import { servePage } from './page-server';

// Учебный вход: пропуск выдаётся каждому новому человеку; `Map` живёт до
// перезапуска, в продукте храни у себя. Настоящий вход — поле `signIn`.
const logger = new ConsoleLogger();
const context = { bus: new InProcEventBus(logger), logger };
const app = new App(
  { mode: 'development', dataDir: resolve('data') },
  { bus: context.bus, logger },
);
const passes = new Map<string, string>();

// до `servePage`; `known` — id в Telegram → uuid человека приложения
const known = new Map([[PERSON.id, '00000000-0000-4000-8000-000000000001']]);
const users = new Set(known.values());
const client = { id: '42', secret: 'stand-secret' };
const stand = await startStand({ ...client, redirect: [] });
mkdirSync(resolve('passes'), { recursive: true }); // впиши в `.gitignore`
const personPasses = PersonPasses.open(resolve('passes/person-passes.db'));

const server = await servePage<AppUser>({
  signIn: {
    clientId: client.id,
    clientSecret: client.secret,
    passes: personPasses,
    words: SIGN_IN_WORDS,
    telegram: stand.origin,
    person: async ({ id }) => {
      const uuid = known.get(id);
      return uuid === undefined ? { kind: 'unknown' } : { kind: 'known', uuid };
    },
  },
  app: LibraryWebUiAppDef,
  server: new UiServer({
    set: LibraryUiSetDef,
    dispatch: new ApiAppDispatch(app.api),
    context,
  }),
  passes: {
    cookie: 'library_pass',
    person: async (token) => passes.get(token),
    issue: async () => {
      const token = crypto.randomUUID();
      passes.set(token, crypto.randomUUID());
      return token;
    },
  },
  callers: {
    resolve: async (uuid) =>
      ok(
        users.has(uuid)
          ? new UserCaller<AppUser>({ uuid, hasRole: () => false })
          : new GuestCaller<AppUser>(),
      ),
  },
  places: {
    place: async () => ({ locale: 'ru-RU', timeZone: 'Asia/Almaty' }),
  },
  assets: await pageAssets({
    entry: join(import.meta.dir, '../client/main.ts'),
    sheets: ['../page-kit/page.css', '../client/app.css'].map((path) =>
      join(import.meta.dir, path),
    ),
  }),
  logger,
  title: 'Библиотека',
  port: 3000,
  off: app.start(),
});

// после `servePage`: порт известен только теперь
stand.redirect = server.origins.map((origin) => `${origin}/_enter/back`);
console.log(`Готов: ${server.origins[0]}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.stop().then(() => process.exit(0)));
}
