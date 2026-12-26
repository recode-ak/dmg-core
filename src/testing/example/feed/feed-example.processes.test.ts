// Пример настоящими процессами: `dmg-core feed` и три приложения, сроки
// настоящие.
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModuleApi } from '#core/app/client/module-api';
import { HttpFeed } from '#core/app/feed/http-feed';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { SystemCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { expectOk } from '#core/testing/expect-result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import { GetTaskAssigneeUcDef } from '../platform/domain/todo/contract';
import {
  ExternalUsersModuleDef,
  RemoveUserUcDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { ExternalTodoModuleDef, FEED_EXAMPLE_APP } from './feed-example.app';
import { USERS_APP } from './feed-example.users';

const BORIS = testUuid(2);
const KIT = join(import.meta.dir, 'feed-example.process.test-kit.ts');
const ORPHAN = join(import.meta.dir, 'feed-example.orphan.test-kit.ts');
const MAIN = join(import.meta.dir, '../../../cli/main.ts');

/** Срок ожидания: с настоящими паузами шины в 10 с и занятым диском. */
const WAIT_MS = 25_000;

async function eventually(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('условие не наступило');
    await Bun.sleep(20);
  }
}

/** Процесс со строками вывода. */
class Child {
  readonly lines: string[] = [];
  private readonly proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>;

  constructor(command: string[]) {
    this.proc = Bun.spawn(command, {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    void this.collect(this.proc.stdout);
    void this.collect(this.proc.stderr);
  }

  private async collect(stream: ReadableStream<Uint8Array>): Promise<void> {
    let rest = '';
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      const parts = (rest + decoder.decode(chunk, { stream: true })).split(
        '\n',
      );
      rest = parts.pop() ?? '';
      this.lines.push(...parts);
    }
  }

  /** Остаток первой строки, что начинается с `prefix`, — по порядку `from`. */
  async line(prefix: string, from = 0): Promise<string> {
    const find = () => this.lines.slice(from).find((l) => l.startsWith(prefix));
    await eventually(() => find() !== undefined);
    return find()?.slice(prefix.length) ?? '';
  }

  write(line: string): void {
    this.proc.stdin.write(`${line}\n`);
    this.proc.stdin.flush();
  }

  async kill(signal: 'SIGKILL' | 'SIGTERM' = 'SIGKILL'): Promise<number> {
    this.proc.kill(signal);
    return this.proc.exited;
  }
}

describe('учебный пример шины процессами', () => {
  const dir = useTempDir('feed-example-processes-');
  const children: Child[] = [];
  afterEach(async () => {
    for (const child of children.splice(0)) await child.kill();
  });

  const system = new SystemCaller<AppUser>({
    kind: 'app',
    module: 'test',
    name: 'admin',
  });
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });

  const spawn = (command: string[]) => {
    const child = new Child([process.execPath, ...command]);
    children.push(child);
    return child;
  };

  /** `dmg-core feed` над каталогом `bus`; порт 0 — любой. */
  const startBus = async (port = 0) => {
    mkdirSync(dir().file('bus'), { recursive: true });
    const child = spawn([
      '--preload',
      ORPHAN,
      MAIN,
      'feed',
      '--data',
      dir().file('bus'),
      '--port',
      String(port),
    ]);
    let url: string | undefined;
    await eventually(() => {
      url = /Шина слушает (http:\/\/127\.0\.0\.1:\d+)/.exec(
        child.lines.join('\n'),
      )?.[1];
      return url !== undefined;
    });
    return { child, url: url ?? '' };
  };

  /** Приложение; ответ — процесс и адрес его входа. */
  const start = async (role: string, ...args: string[]) => {
    mkdirSync(dir().file(role), { recursive: true });
    const [bus = '', port = '0', ...rest] = args;
    const child = spawn([KIT, role, dir().file(role), bus, port, ...rest]);
    return { child, url: await child.line('READY ') };
  };

  /** Издатель отметился на шине: читатель не уйдёт в паузу на 10 с. */
  const onAir = (bus: string, name: string) =>
    eventually(async () => {
      const health = await (await fetch(`${bus}/health`)).json();
      return (health as { publishers: { name: string }[] }).publishers.some(
        (p) => p.name === name,
      );
    });

  /** Читатель встал на конец журнала издателя. */
  const connected = (role: string, publisher: string) =>
    eventually(() => existsSync(dir().file(role, 'feed', `${publisher}.json`)));

  /** Клиент соседа по его договору — как у бота. */
  const client = <M extends AnyModuleDef>(def: M, url: string) => {
    const logger = new MemoryLogger();
    const transport = new HttpCommandTransport({
      url,
      app: 'test',
      logger,
      timeoutMs: WAIT_MS,
    });
    return new ModuleApi(def, transport, logger);
  };

  const remove = (users: string, userId: string) =>
    client(ExternalUsersModuleDef, users).dispatch(
      RemoveUserUcDef.command({ userId }),
      system,
      trace(),
    );

  const assignee = async (tasks: string, taskId: string) =>
    expectOk(
      await client(ExternalTodoModuleDef, tasks).dispatch(
        GetTaskAssigneeUcDef.command({ taskId }),
        system,
        trace(),
      ),
    ).assigneeId;

  /** Шина, `users` и задачи; задачи слушают `users`. */
  const pair = async () => {
    const bus = await startBus();
    const users = await start('users', bus.url);
    await onAir(bus.url, USERS_APP);
    const tasks = await start('tasks', bus.url, '0', users.url);
    await onAir(bus.url, FEED_EXAMPLE_APP);
    await connected('tasks', 'users');
    return { bus, users, tasks };
  };

  /** То же и бот с чатом Бориса. */
  const trio = async () => {
    const apps = await pair();
    mkdirSync(dir().file('bot'), { recursive: true });
    await Bun.write(
      dir().file('bot', 'chats.json'),
      JSON.stringify({ [BORIS]: 'chat-boris' }),
    );
    const bot = await start(
      'bot',
      apps.bus.url,
      '0',
      apps.users.url,
      apps.tasks.url,
    );
    await connected('bot', 'users');
    await connected('bot', FEED_EXAMPLE_APP);
    return { ...apps, bot };
  };

  const assign = async (tasks: Child) => {
    const from = tasks.lines.length;
    tasks.write(`assign ${BORIS}`);
    return tasks.line('ASSIGNED ', from);
  };

  const sent = (bot: Child) => bot.lines.filter((l) => l.startsWith('SENT '));

  it('назначили — бот написал; удалили — задача освобождена; SIGTERM — прощание', async () => {
    const at = await trio();

    const taskId = await assign(at.tasks.child);
    const [chat, text] = JSON.parse(await at.bot.child.line('SENT '));
    expect(chat).toBe('chat-boris');
    expect(text).toContain(taskId);

    expectOk(await remove(at.users.url, BORIS));
    await eventually(
      async () => (await assignee(at.tasks.url, taskId)) === undefined,
    );
    expect(sent(at.bot.child)).toHaveLength(1);

    expect(await at.users.child.kill('SIGTERM')).toBe(0);
    const health = await (await fetch(`${at.bus.url}/health`)).json();
    expect(health).toMatchObject({
      publishers: expect.arrayContaining([
        expect.objectContaining({ name: USERS_APP, absent: 'stopped' }),
      ]),
    });
  }, 30_000);

  it('users убит между users.json и исходящими — события на шине нет; поднят — задачу освободила сверка', async () => {
    const at = await pair();
    const taskId = await assign(at.tasks.child);
    const port = new URL(at.users.url).port;

    // Занятый файл исходящих держит запись события: `users.json` уже записан.
    const lock = new Database(dir().file('users', 'outgoing.db'));
    // Отправитель опрашивает тот же файл: замок может быть занят на миг.
    lock.run('PRAGMA busy_timeout = 10000');
    lock.run('BEGIN EXCLUSIVE');
    const removing = remove(at.users.url, BORIS).catch(() => undefined);
    const file = dir().file('users', 'users.json');
    await eventually(
      () => existsSync(file) && readFileSync(file, 'utf8').includes('removed'),
    );
    // Убит до исходящих: об отказе записи сервис сказать ещё не успел.
    await at.users.child.kill('SIGKILL');
    expect(at.users.child.lines.join('\n')).not.toContain(
      'Исходящие не записаны',
    );
    lock.run('COMMIT');
    lock.close();
    await removing;

    const onBus = async () => {
      const page = await new HttpFeed({ url: at.bus.url }, WAIT_MS)
        .from(USERS_APP)
        .read('test', null);
      return page.kind === 'page' ? page.events : undefined;
    };
    expect(await onBus()).toEqual([]);
    expect(await assignee(at.tasks.url, taskId)).toBe(BORIS);

    // Сверка не чаще раза в минуту: «проходит» минута приложения задач.
    at.tasks.child.write('minute');
    await at.tasks.child.line('MINUTE');
    await start('users', at.bus.url, port);
    await eventually(
      async () => (await assignee(at.tasks.url, taskId)) === undefined,
    );
    expect(await onBus()).toEqual([]);
  }, 30_000);

  it('шина остановлена, назначение прошло; поднята над тем же каталогом — бот написал один раз', async () => {
    const at = await trio();
    const port = Number(new URL(at.bus.url).port);
    expect(await at.bus.child.kill('SIGTERM')).toBe(0);

    const taskId = await assign(at.tasks.child);
    await eventually(() =>
      at.tasks.child.lines.some((l) => l.includes('Шина не принимает события')),
    );
    await startBus(port);

    expect(await at.bot.child.line('SENT ')).toContain(taskId);
    // Закладка прошла событие — повторной обработки уже не будет.
    await eventually(async () => {
      const saved = await Bun.file(
        dir().file('bot', 'feed', `${FEED_EXAMPLE_APP}.json`),
      ).json();
      return saved.cursor !== null && saved.event === undefined;
    });
    expect(sent(at.bot.child)).toHaveLength(1);
  }, 30_000);
});
