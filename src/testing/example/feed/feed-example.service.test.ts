import { describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { MemoryFeed } from '#core/app/index';
import {
  APP_HEADER,
  CALLER_HEADER,
  callerJson,
  encodeHeader,
  TRACE_HEADER,
  traceJson,
} from '#core/app/remote/command-wire';
import {
  type Caller,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { Trace } from '#core/kernel/trace/trace';
import { TEST_NOW } from '#core/testing/app-context';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import {
  GetUserUcDef,
  RemoveUserUcDef,
  UserEvents,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FEED_EXAMPLE_APP } from './feed-example.app';
import { UsersServiceApp } from './feed-example.service';

const ANNA = testUuid(1);
const BORIS = testUuid(2);

describe('учебный пример ленты: издатель', () => {
  const dir = useTempDir('feed-example-service-');
  const clock = () => TEST_NOW;

  const service = () => {
    const logger = new MemoryLogger();
    const feed = new MemoryFeed({ clock });
    const app = new UsersServiceApp(
      { mode: 'test', dataDir: dir().path, users: [ANNA, BORIS], feed },
      { logger, clock },
    );
    app.start();
    return { app, feed, logger };
  };

  const remove = (app: UsersServiceApp, userId: string) =>
    app.api.dispatch(
      UsersModuleDef,
      RemoveUserUcDef.command({ userId }),
      new SystemCaller<AppUser>({ kind: 'app', module: 'app', name: 'admin' }),
      Trace.fromRequest({ requestId: 'r-remove' }),
    );

  /** Что шина получила от сервиса. */
  const published = async (feed: MemoryFeed) => {
    const page = await feed.from('users').read(FEED_EXAMPLE_APP, null);
    if (page.kind !== 'page') throw new Error('шина потеряла место');
    return page.events.map((e) => e.envelope);
  };

  it('удалили — в журнале одно событие с этим userId; повторный отказ его не добавляет', async () => {
    const { app, feed } = service();
    expect((await remove(app, BORIS)).ok).toBe(true);
    expect((await remove(app, BORIS)).ok).toBe(false);
    await app.sender.flush();
    expect(await published(feed)).toMatchObject([
      { name: UserEvents.removed.name, payload: { userId: BORIS } },
    ]);
  });

  it('файл исходящих не пишется — пользователь всё равно удалён, в логе error', async () => {
    // Каталог на месте базы: открыть её нельзя.
    mkdirSync(dir().file('outgoing.db'));
    const { app, logger } = service();
    expect((await remove(app, BORIS)).ok).toBe(true);
    expect((await remove(app, BORIS)).ok).toBe(false);
    expect(logger.records.filter((r) => r.level === 'error')).toMatchObject([
      { source: 'stored-outbox' },
    ]);
  });

  /** Кто спрашивает: имя — и в `dmg-app`, и в канале следа. */
  const headers = (named: boolean): Record<string, string> => {
    const trace = Trace.fromRequest({ requestId: 'r-1' });
    return named
      ? {
          [APP_HEADER]: FEED_EXAMPLE_APP,
          [TRACE_HEADER]: encodeHeader(traceJson(trace, FEED_EXAMPLE_APP)),
        }
      : { [TRACE_HEADER]: encodeHeader(trace.toJSON()) };
  };

  /** Команда по проводу, как её шлёт `HttpCommandTransport`. */
  const call = (
    app: UsersServiceApp,
    caller: Caller<AppUser>,
    userId: string,
    named = true,
  ) =>
    app.handle(
      new Request('http://users/api/users', {
        method: 'POST',
        headers: {
          [CALLER_HEADER]: encodeHeader(callerJson(caller)),
          ...headers(named),
        },
        body: JSON.stringify(GetUserUcDef.command({ userId })),
      }),
    );

  const person = new UserCaller<AppUser>({
    uuid: ANNA,
    hasRole: () => false,
  });

  it('handle: getUser от системы отвечает; без имени приложения — 401', async () => {
    const { app } = service();
    const system = new SystemCaller<AppUser>(
      { kind: 'useCase', module: 'todo', name: 'assignTask' },
      person,
    );
    const answer = await call(app, system, BORIS);
    expect(await answer.json()).toEqual({
      ok: true,
      value: { userId: BORIS, active: true },
    });
    expect((await call(app, system, BORIS, false)).status).toBe(401);
  });

  it('вызывающий по сети — без ролей: чужую карточку человек не видит', async () => {
    const { app } = service();
    const answer = await call(app, person, BORIS);
    expect(await answer.json()).toMatchObject({
      ok: false,
      error: { kind: CoreErrors.ACCESS_DENIED.kind },
    });
  });
});
