/**
 * Приложение примера отдельным процессом — раннер, как его написал бы продукт:
 * `bun feed-example.process.test-kit.ts <users|tasks|bot> <каталог> <шина>
 * <порт> [<адрес users> [<адрес tasks>]]`. Готов — строка `READY <адрес>`;
 * сообщение бота — `SENT <JSON>`. Команды stdin: `assign <userId>` (tasks:
 * новая задача Анны на него, ответ `ASSIGNED <id>`) и `minute` (часы
 * приложения — на минуту вперёд). `SIGTERM` и `SIGINT` (его шлёт pm2) —
 * прощание с шиной и код 0; stdin закрыт — запустивший умер: выход сразу.
 */

import { HttpFeed } from '#core/app/feed/http-feed';
import { ConsoleLogger } from '#core/app/logger/console-logger';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { expectOk } from '#core/testing/expect-result';
import { testUuid } from '#core/testing/test-uuid';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
} from '../platform/domain/todo/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FEED_EXAMPLE_APP, FeedTodoModuleDef } from './feed-example.app';
import { FeedExampleApp } from './feed-example.assembly';
import { FEED_BOT_APP, FeedBotApp } from './feed-example.bot';
import { UsersServiceApp } from './feed-example.service';

const [ANNA, BORIS, VERA] = [testUuid(1), testUuid(2), testUuid(3)];

/** Запись на занятый диск бывает дольше срока клиента, 3 с. */
const PATIENT_MS = 25_000;

let skew = 0;
const clock = () => Date.now() + skew;

type Server = ReturnType<typeof Bun.serve>;

type Runner = {
  readonly url: string;
  stop(): Promise<void>;
  command?(line: string): Promise<void>;
};

/** Сосед с терпеливым сроком команды: у клиента по умолчанию — 3 с. */
const neighbour = (app: string, url: string) => ({
  transport: new HttpCommandTransport({
    url,
    app,
    logger: new ConsoleLogger(),
    timeoutMs: PATIENT_MS,
  }),
});

const say = (line: string) => process.stdout.write(`${line}\n`);

function serve(
  port: number,
  fetch: (request: Request) => Promise<Response>,
): { readonly server: Server; readonly url: string } {
  const server = Bun.serve({ hostname: '127.0.0.1', port, fetch });
  return { server, url: `http://127.0.0.1:${server.port}` };
}

function users(dataDir: string, bus: HttpFeed, port: number): Runner {
  const app = new UsersServiceApp(
    { mode: 'test', dataDir, users: [ANNA, BORIS, VERA], feed: bus },
    { clock },
  );
  const off = app.start();
  const { server, url } = serve(port, app.handle);
  app.sender.start();
  return {
    url,
    // Вход, реакции, отправитель: их события ещё уйдут.
    stop: async () => {
      await server.stop();
      await off();
      await app.sender.stop();
    },
  };
}

function tasks(
  dataDir: string,
  bus: HttpFeed,
  port: number,
  usersUrl: string,
): Runner {
  const app = new FeedExampleApp(
    {
      mode: 'test',
      dataDir,
      users: neighbour(FEED_EXAMPLE_APP, usersUrl),
      feed: bus,
    },
    { clock },
  );
  const off = app.start();
  const { server, url } = serve(port, app.handle);
  app.sender.start();
  app.listen();
  const anna = new UserCaller<AppUser>({ uuid: ANNA, hasRole: () => false });
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  return {
    url,
    stop: async () => {
      await app.stop();
      await server.stop();
      await off();
      await app.sender.stop();
    },
    command: async (line) => {
      const [, assigneeId = ''] = line.split(' ');
      const { taskId } = expectOk(
        await app.api.dispatch(
          FeedTodoModuleDef,
          CreateTaskUcDef.command({ title: 'Хлеб' }),
          anna,
          trace(),
        ),
      );
      expectOk(
        await app.api.dispatch(
          FeedTodoModuleDef,
          AssignTaskUcDef.command({ taskId, assigneeId }),
          anna,
          trace(),
        ),
      );
      say(`ASSIGNED ${taskId}`);
    },
  };
}

function bot(
  dataDir: string,
  bus: HttpFeed,
  usersUrl: string,
  tasksUrl: string,
): Runner {
  const app = new FeedBotApp(
    {
      mode: 'test',
      dataDir,
      feed: bus,
      users: neighbour(FEED_BOT_APP, usersUrl),
      tasks: neighbour(FEED_BOT_APP, tasksUrl),
      send: async (chat, text) => {
        say(`SENT ${JSON.stringify([chat, text])}`);
      },
    },
    { clock },
  );
  app.start();
  app.listen();
  return { url: '-', stop: () => app.stop() };
}

async function main([role, dir, busUrl, port, first, second]: string[]) {
  const bus = new HttpFeed({ url: busUrl ?? '' }, PATIENT_MS);
  const at = dir ?? '';
  const runner =
    role === 'users'
      ? users(at, bus, Number(port))
      : role === 'tasks'
        ? tasks(at, bus, Number(port), first ?? '')
        : bot(at, bus, first ?? '', second ?? '');
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      void runner.stop().then(() => process.exit(0));
    });
  }
  say(`READY ${runner.url}`);
  for await (const line of console) {
    if (line === 'minute') {
      skew += 61_000;
      say('MINUTE');
    } else {
      await runner.command?.(line);
    }
  }
  process.exit(1);
}

if (import.meta.main) await main(process.argv.slice(2));
