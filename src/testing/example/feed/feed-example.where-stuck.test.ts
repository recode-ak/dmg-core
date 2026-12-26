// Рецепт «где застряло» командами, как их вводит человек; `dmg-core` здесь —
// `bun src/cli/main.ts`. Сервис, шина и приложение — на диске и по HTTP.
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EventEnvelope } from '#core/app/events/event-envelope';
import { FeedSender } from '#core/app/feed/feed-sender';
import { HttpFeed } from '#core/app/feed/http-feed';
import { MemoryFeed } from '#core/app/feed/memory-feed';
import { route } from '#core/app/feed/route';
import { FeedEndpoint } from '#core/app/remote/feed-endpoint';
import { SqliteFeed } from '#core/app/sqlite/sqlite-feed';
import { SqliteStore } from '#core/app/sqlite/sqlite-store';
import { SystemCaller, UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { expectOk } from '#core/testing/expect-result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testEnvelope } from '#core/testing/test-envelope';
import { testUuid } from '#core/testing/test-uuid';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
  GetTaskAssigneeUcDef,
} from '../platform/domain/todo/contract';
import {
  ExternalUsersModuleDef,
  RemoveUserUcDef,
  UserEvents,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FeedTodoModuleDef } from './feed-example.app';
import { FeedExampleApp } from './feed-example.assembly';
import { UsersServiceApp } from './feed-example.service';

const [ANNA, BORIS, VERA] = [testUuid(1), testUuid(2), testUuid(3)];
const ROOT = join(import.meta.dir, '../../../..');
const CLI = join(ROOT, 'src/cli/main.ts');

/** Запись на занятый диск бывает дольше срока клиента, 3 с. */
const PATIENT_MS = 25_000;

/** События записи журнала — по строке: когда, операция, имя, `eventId`, цепочка. */
const EVENTS = `for await (const line of console) { if (!line) continue; const r = JSON.parse(line); for (const e of r.events) console.log(new Date(r.at).toISOString(), r.op, e.name, e.eventId, r.trace.correlationId) }`;

/** Исходящие сервиса по id записи или `eventId`: статус, причина, имя, `eventId`, цепочка. */
const STATUS = `import { Database } from "bun:sqlite"; const rows = new Database(process.argv[1], { readonly: true }).query("SELECT status, reason, name, event_id, envelope ->> ?2 AS chain FROM dmg_event WHERE event_id = ?1 OR aggregate_id = ?1 ORDER BY seq").all(process.argv[2], "correlationId"); for (const r of rows) console.log(r.status, r.reason ?? "-", r.name, r.event_id, r.chain); console.log("строк:", rows.length)`;

/** Строки шины по id записи или `eventId`: номер, когда, издатель, имя, кому, `eventId`, цепочка. */
const ROWS = `import { Database } from "bun:sqlite"; const rows = new Database(process.argv[1], { readonly: true }).query("SELECT seq, at, publisher, name, app, event_id, envelope ->> ?3 AS chain FROM events WHERE event_id = ?1 OR envelope ->> ?2 = ?1 ORDER BY seq").all(process.argv[2], "aggregateId", "correlationId"); for (const r of rows) console.log(r.seq, new Date(r.at).toISOString(), r.publisher, r.name, "кому:", r.app ?? "всем", r.event_id, r.chain); console.log("строк:", rows.length)`;

/** Команды гайда дословно; в `<…>` человек подставляет своё. */
const COMMANDS = {
  journal: `dmg-core oplog <данные сервиса>/oplog --aggregate <id записи> --json | bun -e '${EVENTS}'`,
  outgoing: `bun -e '${STATUS}' <данные сервиса>/outgoing.db <id записи или eventId>`,
  bus: `bun -e '${ROWS}' <каталог шины>/feed.db <id записи или eventId>`,
  bookmark: 'cat <данные приложения>/feed/<издатель>.json',
  reaction: 'dmg-core oplog <данные приложения>/oplog --request <цепочка>',
};

/** Вывод команды рецепта с подставленным своим; код не 0 — исключение. */
async function run(
  command: string,
  values: Record<string, string>,
): Promise<string> {
  const bun = process.execPath;
  let text = command
    .replaceAll('bun -e', `${bun} -e`)
    .replaceAll('dmg-core oplog', `${bun} ${CLI} oplog`);
  for (const [name, value] of Object.entries(values)) {
    text = text.replaceAll(`<${name}>`, value);
  }
  const child = Bun.spawn(['sh', '-c', text], {
    stdin: 'ignore',
    stdout: 'pipe',
  });
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`команда вышла с кодом ${code}`);
  return out.trim();
}

async function eventually(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + PATIENT_MS;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('условие не наступило');
    await Bun.sleep(10);
  }
}

describe('учебный пример шины: где застряло', () => {
  const dir = useTempDir('feed-example-stuck-');
  const stops: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop();
  });

  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  const anna = new UserCaller<AppUser>({ uuid: ANNA, hasRole: () => false });
  const system = new SystemCaller<AppUser>({
    kind: 'app',
    module: 'app',
    name: 'admin',
  });

  const serve = (fetch: (request: Request) => Promise<Response>) => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch });
    stops.push(() => server.stop(true));
    return `http://127.0.0.1:${server.port}`;
  };

  /** Шина, сервис и приложение; одно событие уже прошло, задача — на Борисе. */
  const world = async () => {
    const [service, shina, tasks] = ['users', 'bus', 'tasks'].map((name) => {
      mkdirSync(dir().file(name));
      return dir().file(name);
    }) as [string, string, string];
    const serviceLog = new MemoryLogger();
    const appLog = new MemoryLogger();

    const endpoint = new FeedEndpoint({
      feed: new SqliteFeed({
        path: join(shina, 'feed.db'),
        clock: Date.now,
        logger: new MemoryLogger(),
      }),
      logger: new MemoryLogger(),
    });
    let busDown = false;
    const busUrl = serve(async (request) =>
      busDown ? new Response('', { status: 503 }) : endpoint.handle(request),
    );
    const feed = () => new HttpFeed({ url: busUrl }, PATIENT_MS);

    const users = new UsersServiceApp(
      {
        mode: 'test',
        dataDir: service,
        users: [ANNA, BORIS, VERA],
        feed: feed(),
      },
      { logger: serviceLog },
    );
    stops.push(() => users.sender.stop());
    const usersUrl = serve(users.handle);

    /** Новый запуск приложения на тех же данных. */
    const launch = () => {
      const app = new FeedExampleApp(
        {
          mode: 'test',
          dataDir: tasks,
          users: { url: usersUrl },
          feed: feed(),
        },
        { logger: appLog },
      );
      stops.push(() => app.stop());
      return app;
    };
    const app = launch();

    const remove = async (userId: string) =>
      expectOk(
        await users.api.dispatch(
          UsersModuleDef,
          RemoveUserUcDef.command({ userId }),
          system,
          trace(),
        ),
      );

    // Сервис отметился на шине — приложению есть с кем встать на конец.
    await users.sender.flush();
    await app.feeds.catchUp();
    await remove(VERA);
    await users.sender.flush();
    await app.feeds.catchUp();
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
        AssignTaskUcDef.command({ taskId, assigneeId: BORIS }),
        anna,
        trace(),
      ),
    );

    return {
      service,
      shina,
      tasks,
      serviceLog,
      appLog,
      users,
      app,
      launch,
      remove,
      setBusDown: (value: boolean) => {
        busDown = value;
      },
      assignee: async (of: FeedExampleApp = app) =>
        expectOk(
          await of.api.dispatch(
            FeedTodoModuleDef,
            GetTaskAssigneeUcDef.command({ taskId }),
            system,
            trace(),
          ),
        ).assigneeId,
    };
  };

  type World = Awaited<ReturnType<typeof world>>;

  /** Шаг 1: было ли событие у сервиса. */
  const step1 = async ({ service }: World, id: string) => {
    const text = await run(COMMANDS.journal, {
      'данные сервиса': service,
      'id записи': id,
    });
    const [, , name, eventId, correlationId] = text.split(' ');
    expect(name).toBe('users.user.removed');
    if (!eventId || !correlationId) throw new Error(`не строка: ${text}`);
    return { eventId, correlationId };
  };

  /** Шаг 2, первый вопрос: что об отправке помнит сервис. */
  const outgoing = ({ service }: World, id: string) =>
    run(COMMANDS.outgoing, {
      'данные сервиса': service,
      'id записи или eventId': id,
    });

  /** Шаг 2, второй вопрос: есть ли строка на шине. */
  const onBus = ({ shina }: World, id: string) =>
    run(COMMANDS.bus, {
      'каталог шины': shina,
      'id записи или eventId': id,
    });

  /** Шаг 3: докуда дочитало приложение. */
  const step3 = async ({ tasks }: World): Promise<number> =>
    JSON.parse(
      await run(COMMANDS.bookmark, {
        'данные приложения': tasks,
        издатель: 'users',
      }),
    ).cursor.seq;

  /** Шаг 4: что делала реакция приложения. */
  const step4 = ({ tasks }: World, correlationId: string) =>
    run(COMMANDS.reaction, {
      'данные приложения': tasks,
      цепочка: correlationId,
    });

  const seqOf = (rows: string) => Number.parseInt(rows, 10);

  it('команды гайда — те же, что исполняет этот тест', () => {
    const guide = readFileSync(
      join(ROOT, 'docs/guides/external-events-stuck.md'),
      'utf8',
    );
    for (const command of Object.values(COMMANDS)) {
      expect(guide).toContain(`\n${command}\n`);
    }
  });

  it('исходящие не записаны: ни в файле, ни на шине, error сервиса называет eventId; перезапуск освобождает', async () => {
    const at = await world();
    const other = new Database(join(at.service, 'outgoing.db'));
    other.run('BEGIN EXCLUSIVE');
    try {
      await at.remove(BORIS);
    } finally {
      other.run('COMMIT');
      other.close();
    }
    await at.users.sender.flush();
    await at.app.feeds.catchUp();

    const { eventId } = await step1(at, BORIS);
    expect(await outgoing(at, BORIS)).toBe('строк: 0');
    expect(await onBus(at, BORIS)).toBe('строк: 0');
    expect(at.serviceLog.records).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'stored-outbox',
        meta: expect.objectContaining({ eventIds: [eventId] }),
      }),
    );
    expect(await at.assignee()).toBe(BORIS);

    await at.app.stop();
    const again = at.launch();
    await again.feeds.catchUp();
    expect(await at.assignee(again)).toBeUndefined();
  });

  it('ждёт отправки: new в исходящих, на шине нет, warn сервиса; шина поднялась — sent', async () => {
    const at = await world();
    at.setBusDown(true);
    await at.remove(BORIS);
    at.users.sender.start();
    const refusal = () =>
      at.serviceLog.records.find(
        (r) => r.level === 'warn' && r.source === 'feed-sender',
      );
    await eventually(() => refusal() !== undefined);

    const { eventId } = await step1(at, BORIS);
    expect(await outgoing(at, BORIS)).toStartWith(
      `new - users.user.removed ${eventId}`,
    );
    expect(await onBus(at, BORIS)).toBe('строк: 0');
    expect(refusal()?.message).toStartWith('Шина не принимает события: ');

    at.setBusDown(false);
    await at.users.sender.flush();
    expect(await outgoing(at, BORIS)).toStartWith('sent - ');
    expect(await onBus(at, BORIS)).toContain(`кому: всем ${eventId}`);
    await at.app.feeds.catchUp();
    expect(await at.assignee()).toBeUndefined();
  });

  it('наружу не ушло: own — маршрут ответил «никому», refused — с причиной', async () => {
    const service = dir().path;
    const clock = Date.now;
    const store = new SqliteStore({
      path: join(service, 'outgoing.db'),
      modules: [UsersModuleDef],
      clock,
      outgoing: {
        modules: [ExternalUsersModuleDef],
        routes: [
          route(UserEvents.removed, ({ payload }) => {
            if (payload.userId === ANNA) return null;
            throw new TypeError('маршрут сломан');
          }),
        ],
      },
    });
    const [nobody, broken] = [ANNA, BORIS].map((userId) =>
      testEnvelope(UserEvents.removed, { userId }),
    ) as [EventEnvelope, EventEnvelope];
    await store.commit([], [nobody, broken]);
    await new FeedSender({
      app: 'users',
      feed: new MemoryFeed({ clock }),
      stores: [store],
      api: { defs: [UsersModuleDef] },
      logger: new MemoryLogger(),
      clock,
    }).flush();

    const status = (id: string) =>
      run(COMMANDS.outgoing, {
        'данные сервиса': service,
        'id записи или eventId': id,
      });
    const [own, refused] = await Promise.all([
      status(nobody.eventId),
      status(broken.eventId),
    ]);
    expect(own).toStartWith(`own - users.user.removed ${nobody.eventId}`);
    expect(refused).toStartWith(
      `refused маршрут бросил TypeError users.user.removed ${broken.eventId}`,
    );
  });

  it('не забрано: sent, на шине есть, закладка меньше номера, warn приложения; перезапуск освобождает', async () => {
    const at = await world();
    await at.remove(BORIS);
    await at.users.sender.flush();
    at.setBusDown(true);
    await at.app.feeds.catchUp();

    const { eventId } = await step1(at, BORIS);
    expect(await outgoing(at, eventId)).toStartWith('sent - ');
    const row = await onBus(at, BORIS);
    expect(row).toContain(`users users.user.removed кому: всем ${eventId}`);
    expect(await step3(at)).toBeLessThan(seqOf(row));
    expect(at.appLog.records).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: expect.stringContaining('События издателя users не приходят'),
      }),
    );
    expect(await at.assignee()).toBe(BORIS);

    at.setBusDown(false);
    await at.app.stop();
    const again = at.launch();
    await again.feeds.catchUp();
    expect(await at.assignee(again)).toBeUndefined();
  });

  it('реакция отказала: закладка дошла, шаг 4 — код отказа, error о пропуске', async () => {
    const at = await world();
    const broken = new Database(join(at.tasks, 'todo.db'));
    broken.run(`UPDATE task SET state = '{'`);
    broken.close();
    await at.remove(BORIS);
    await at.users.sender.flush();
    await at.app.feeds.catchUp();

    const { eventId, correlationId } = await step1(at, BORIS);
    expect(await step3(at)).toBeGreaterThanOrEqual(
      seqOf(await onBus(at, BORIS)),
    );
    const journal = await step4(at, correlationId);
    expect(journal).toContain('releaseRemovedUserTasks');
    expect(journal).toContain('SERVER_INTERNAL');
    expect(at.appLog.records).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'feed-reader',
        meta: expect.objectContaining({
          eventId,
          reaction: 'todo/releaseRemovedUserTasks',
        }),
      }),
    );
  });
});
