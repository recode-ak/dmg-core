// Издатель и приложение — настоящими процессами: их убивают `SIGKILL` и
// поднимают из копий. Обещания — § 6 формы R-135.
import { expect, test } from 'bun:test';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { TempDir } from '#core/testing/temp-dir';
import { Lock } from '../uow/lock';

const PUBLISHER = `${import.meta.dir}/feed-publisher.process.test-kit.ts`;
const READER = `${import.meta.dir}/feed-reader.process.test-kit.ts`;
/** Минута читателя — за секунду. */
const FAST = 60;

const readText = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8') : '';
const readLines = (path: string) => readText(path).split('\n').filter(Boolean);
const readJson = (path: string): unknown =>
  JSON.parse(readText(path) || 'null');

async function until(condition: () => boolean, what: () => string) {
  const deadline = Date.now() + 8000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what()}`);
    await Bun.sleep(5);
  }
}

/** Каталоги и процессы одного случая: случаи идут рядом. */
class Bench {
  private readonly temp = TempDir.create('feed-reader-processes-');
  private readonly started: Bun.Subprocess[] = [];
  readonly board = this.temp.file('board');
  readonly reader = this.temp.file('reader');
  readonly copy = this.temp.file('copy');

  spawn(command: string[]) {
    const child = Bun.spawn(['bun', ...command], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    });
    this.started.push(child);
    return child;
  }

  /** Добивает и остановленных `SIGSTOP`; каталог — после: в нём ещё пишут. */
  async [Symbol.asyncDispose]() {
    for (const child of this.started) child.kill('SIGKILL');
    await Promise.all(this.started.map((child) => child.exited));
    this.temp.dispose();
  }
}

/** Рядом идут не больше четырёх случаев: сроки этапов здесь — секунда. */
const lanes = Array.from({ length: 4 }, () => new Lock());
let next = 0;
function scenario(name: string, body: (at: Bench) => Promise<void>) {
  const lane = lanes[next++ % lanes.length] as Lock;
  test.concurrent(
    name,
    () =>
      lane.run(async () => {
        await using at = new Bench();
        await body(at);
      }),
    30_000,
  );
}

/** Штатная остановка: stdin закрыт. */
async function stop(child: ReturnType<Bench['spawn']>) {
  child.stdin.end();
  return child.exited;
}

async function startPublisher(at: Bench, port = 0) {
  mkdirSync(at.board, { recursive: true });
  const child = at.spawn([PUBLISHER, at.board, String(port)]);
  const { value } = await child.stdout.getReader().read();
  const bound = Number(new TextDecoder().decode(value));
  const url = `http://127.0.0.1:${bound}`;
  const call = (path: string, body?: object) =>
    fetch(`${url}${path}`, {
      keepalive: false,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  return {
    url,
    port: bound,
    child,
    async write(title: string): Promise<string> {
      const response = await call('/write', { title });
      return ((await response.json()) as { eventId: string }).eventId;
    },
    /** Запись, на которой издатель убивает себя. */
    async writeAndDie(title: string, die: 'before-feed' | 'after-feed') {
      await call('/write', { title, die }).catch(() => {});
      await child.exited;
      expect(child.signalCode).toBe('SIGKILL');
    },
    records: async () => (await (await call('/records')).json()) as string[],
    stop: () => stop(child),
    again: () => startPublisher(at, bound),
  };
}

type Publisher = Awaited<ReturnType<typeof startPublisher>>;

/** Приложение случая; журнал у всех запусков общий. */
function startApp(
  at: Bench,
  publisher: Publisher,
  { die, speed = FAST }: { die?: string; speed?: number } = {},
) {
  const dir = at.reader;
  mkdirSync(dir, { recursive: true });
  const journal = () => readLines(`${dir}/journal.log`);
  const before = journal().length;
  const child = at.spawn([
    READER,
    dir,
    publisher.url,
    String(speed),
    ...(die ? [die] : []),
  ]);
  const said = () => `запуск: ${journal().slice(before).join(' ')}`;
  /** Сколько раз строка была после `from`-й строки этого запуска. */
  const count = (line: string, from = 0) =>
    journal()
      .slice(before + from)
      .filter((l) => l === line).length;
  const wait = (line: string, times = 1, from = 0) =>
    until(
      () => count(line, from) >= times,
      () => `${line} ×${times}; ${said()}`,
    );
  return {
    child,
    count,
    wait,
    /** Место сохранено, первая сверка прошла. */
    ready: () => wait('resync-ok'),
    /** Подписчик `b` — последний шаг события. */
    delivered: (title: string) => wait(`b:${title}`),
    /** Конец журнала запуска — отсюда считать новое. */
    now: () => journal().length - before,
    /** Шаги события за все запуски. */
    steps: (title: string) => journal().filter((l) => l.endsWith(`:${title}`)),
    journal,
    async died() {
      await until(() => child.signalCode !== null, said);
      expect(child.signalCode).toBe('SIGKILL');
    },
    async kill() {
      child.kill('SIGKILL');
      await child.exited;
    },
    stop: () => stop(child),
  };
}

/** Своё приложения совпало с записями издателя. */
async function converged(appDir: string, publisher: Publisher) {
  const cards = (readJson(`${appDir}/cards.json`) ?? []) as string[];
  expect(cards.toSorted()).toEqual((await publisher.records()).toSorted());
}

const bookmarked = (appDir: string): unknown =>
  (readJson(`${appDir}/feed/board.json`) as { cursor?: unknown } | null)
    ?.cursor;

const ONCE = ['first:X', 'second:X', 'wide:X', 'a:X', 'b:X'];

/** Издатель и приложение, уже подключённое к нему. */
async function connected(at: Bench) {
  const publisher = await startPublisher(at);
  const app = startApp(at, publisher);
  await app.ready();
  return { publisher, app };
}

scenario(
  'настоящие сроки: всё доходит меньше чем за 5 с; stdin закрыт — код 0',
  async (at) => {
    const publisher = await startPublisher(at);
    const app = startApp(at, publisher, { speed: 1 });
    await app.ready();

    const written = Date.now();
    const eventId = await publisher.write('X');
    await app.delivered('X');

    expect(Date.now() - written).toBeLessThan(5000);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
    expect(await app.stop()).toBe(0);
    expect(bookmarked(at.reader)).toEqual({ seq: 1, eventId });
  },
);

scenario(
  'издатель убит между записью и лентой: сверка по возвращении',
  async (at) => {
    const { publisher, app } = await connected(at);

    await publisher.writeAndDie('X', 'before-feed');
    await app.wait('log:warn');
    const again = await publisher.again();
    await app.wait('resync-ok', 2);

    expect(app.steps('X')).toEqual([]);
    await converged(at.reader, again);
  },
);

scenario(
  'издатель убит между лентой и своей шиной: приложение узнаёт',
  async (at) => {
    const { publisher, app } = await connected(at);

    await publisher.writeAndDie('X', 'after-feed');
    const again = await publisher.again();
    await app.delivered('X');
    await again.write('дальше');
    await app.delivered('дальше');

    expect(readLines(`${at.board}/own.log`)).toEqual(['дальше']);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, again);
  },
);

/** Приложение убито в точке `die` на событии X и запущено снова. */
async function killedAt(at: Bench, die: string) {
  const publisher = await startPublisher(at);
  const first = startApp(at, publisher, { die });
  await first.ready();
  await publisher.write('X');
  await first.died();

  const app = startApp(at, publisher);
  await app.delivered('X');
  await publisher.write('дальше');
  await app.delivered('дальше');
  await converged(at.reader, publisher);
  return app.steps('X');
}

scenario(
  'убит во второй реакции: первая не повторяется, остальное доходит',
  async (at) => {
    expect(await killedAt(at, 'second:X')).toEqual(ONCE);
  },
);

scenario(
  'убит после реакции, до отметки: она исполняется дважды',
  async (at) => {
    expect(await killedAt(at, 'mark:X')).toEqual(['first:X', ...ONCE]);
  },
);

scenario(
  'убит среди уведомлений: первый подписчик зовётся второй раз',
  async (at) => {
    expect(await killedAt(at, 'b:X')).toEqual([
      'first:X',
      'second:X',
      'wide:X',
      'a:X',
      'a:X',
      'b:X',
    ]);
  },
);

scenario(
  'рассылка дольше срока, затем падение: остаток не повторяется',
  async (at) => {
    const publisher = await startPublisher(at);
    const first = startApp(at, publisher, { die: 'hang:b:X' });
    await first.ready();
    const eventId = await publisher.write('X');
    await first.wait('log:error');
    // Закладка на событии — пропуск записан.
    await until(
      () => Bun.deepEquals(bookmarked(at.reader), { seq: 1, eventId }),
      () => 'закладка на X',
    );
    await first.kill();

    const app = startApp(at, publisher);
    await app.ready();
    await publisher.write('дальше');
    await app.delivered('дальше');

    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
  },
);

scenario('убит во время сверки: после запуска она идёт снова', async (at) => {
  const publisher = await startPublisher(at);
  await publisher.write('X');
  await startApp(at, publisher, { die: 'resync' }).died();

  const app = startApp(at, publisher);
  await app.ready();

  expect(app.journal()).toEqual(['resync', 'resync', 'resync-ok']);
  await converged(at.reader, publisher);
});

scenario(
  'падение по кругу на этапе: после трёх запусков пропуск и сверка',
  async (at) => {
    const publisher = await startPublisher(at);
    const die = 'second:X';
    const first = startApp(at, publisher, { die });
    await first.ready();
    await publisher.write('X');
    await first.died();
    await startApp(at, publisher, { die }).died();
    await startApp(at, publisher, { die }).died();

    const app = startApp(at, publisher, { die });
    await app.delivered('X');
    await publisher.write('дальше');
    await app.delivered('дальше');
    // Сверка запуска и сверка после пропуска.
    await app.wait('resync-ok', 2);

    expect(app.count('log:error')).toBe(1);
    expect(app.steps('X')).toEqual(['first:X', 'wide:X', 'a:X', 'b:X']);
    await converged(at.reader, publisher);
  },
);

scenario(
  'издатель из копии: место потеряно, сверка, новое доходит',
  async (at) => {
    const seed = await startPublisher(at);
    // X — до приложения: вставший на начало ленты исполнил бы его.
    await seed.write('X');
    await seed.stop();
    cpSync(at.board, at.copy, { recursive: true });
    const publisher = await seed.again();
    const app = startApp(at, publisher);
    await app.ready();
    await publisher.write('Y');
    await publisher.write('Z');
    await app.delivered('Z');

    // Приложение замерло: пропажи издателя оно не видит, только потерю места.
    app.child.kill('SIGSTOP');
    const from = app.now();
    await publisher.stop();
    rmSync(at.board, { recursive: true });
    cpSync(at.copy, at.board, { recursive: true });
    const restored = await publisher.again();
    app.child.kill('SIGCONT');
    await app.wait('log:warn', 1, from);
    await app.wait('resync-ok', 1, from);
    await restored.write('новое');
    await app.delivered('новое');

    expect(app.steps('X')).toEqual([]);
    await converged(at.reader, restored);
  },
);

scenario(
  'читатель из копии: событие после копии исполняется заново',
  async (at) => {
    const publisher = await startPublisher(at);
    const first = startApp(at, publisher);
    await first.ready();
    await publisher.write('X');
    await first.delivered('X');
    await first.stop();
    cpSync(at.reader, at.copy, { recursive: true });
    // Журнал — свидетель всех запусков, из копии он не поднимается.
    rmSync(`${at.copy}/journal.log`);
    const second = startApp(at, publisher);
    await publisher.write('Y');
    await second.delivered('Y');
    await second.stop();
    cpSync(at.copy, at.reader, { recursive: true });

    const app = startApp(at, publisher);
    await app.delivered('Y');
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('X')).toEqual(ONCE);
    expect(app.steps('Y').filter((l) => l === 'first:Y')).toHaveLength(2);
    await converged(at.reader, publisher);
  },
);

scenario('копия без feed.db: сверка, новое доходит', async (at) => {
  const { publisher, app } = await connected(at);
  await publisher.write('X');
  await app.delivered('X');

  await publisher.stop();
  await app.wait('log:warn');
  const from = app.now();
  rmSync(`${at.board}/feed.db`);
  // Запись, о которой приложение узнает только сверкой.
  writeFileSync(`${at.board}/records.json`, JSON.stringify(['X', 'без ленты']));
  const restored = await publisher.again();
  await app.wait('resync-ok', 1, from);
  await restored.write('новое');
  await app.delivered('новое');

  expect(app.steps('без ленты')).toEqual([]);
  await converged(at.reader, restored);
});

scenario(
  'копия без закладки: пропущенное — только сверкой, новое доходит',
  async (at) => {
    const { publisher, app: first } = await connected(at);
    await first.stop();
    await publisher.write('за перерыв');
    rmSync(`${at.reader}/feed/board.json`);

    const app = startApp(at, publisher);
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('за перерыв')).toEqual([]);
    await converged(at.reader, publisher);
  },
);
