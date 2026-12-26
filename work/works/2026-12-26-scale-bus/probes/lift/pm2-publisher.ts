// Издатель под pm2: сервис людей примера, раннер — блок гайда `external-events-publish.md` § 4 дословно.
import { HttpFeed, Trace } from 'dmg-core/app';
import { SystemCaller } from 'dmg-core';
import { UsersServiceApp } from 'dmg-core/testing/example/feed/feed-example.service';
import { RemoveUserUcDef, UsersModuleDef } from 'dmg-core/testing/example/platform/domain/users/contract';

const [dataDir = 'data', url = '', given = '0', ...users] = process.argv.slice(2);
const port = Number(given);
const app = new UsersServiceApp({ mode: 'test', dataDir, users, feed: new HttpFeed({ url }) });
const { sender } = app;
app.start();
const handle = async (request: Request) => {
  const id = new URL(request.url).searchParams.get('remove');
  if (!id) return app.handle(request);
  const res = await app.api.dispatch(UsersModuleDef, RemoveUserUcDef.command({ userId: id }),
    new SystemCaller({ kind: 'app', module: 'app', name: 'admin' }), Trace.fromRequest({ requestId: crypto.randomUUID() }));
  return Response.json(res);
};

const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: handle });
sender.start(); // сервис уже слушает: читатель, получив весть, сразу спрашивает издателя
for (const signal of ['SIGTERM', 'SIGINT'] as const) { // pm2 шлёт SIGINT
  process.on(signal, () => {
    void sender.stop().then(() => process.exit(0));
  });
}
console.log('слушаю', server.port);
