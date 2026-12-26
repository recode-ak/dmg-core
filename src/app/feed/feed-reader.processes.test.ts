// Издатель и приложение — настоящими процессами: их убивают `SIGKILL` и
// поднимают из копий. Обещания — § 6 формы R-135.
import { afterEach, describe, expect, test } from 'bun:test';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { useTempDir } from '#core/testing/temp-dir';

const PUBLISHER = `${import.meta.dir}/feed-publisher.process.test-kit.ts`;
const READER = `${import.meta.dir}/feed-reader.process.test-kit.ts`;
/** Минута читателя — за секунду. */
const FAST = 60;

/** Что добить после случая, в том числе остановленное `SIGSTOP`. */
const started = new Set<Bun.Subprocess>();
async function killAll() {
  for (const process of started) process.kill('SIGKILL');
  await Promise.all([...started].map((process) => process.exited));
  started.clear();
}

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

function spawn(command: string[]) {
  const child = Bun.spawn(['bun', ...command], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
  });
  started.add(child);
  return child;
}

/** Штатная остановка: stdin закрыт. */
async function stop(child: ReturnType<typeof spawn>) {
  child.stdin.end();
  return child.exited;
}

async function startPublisher(dir: string, port = 0) {
  mkdirSync(dir, { recursive: true });
  const child = spawn([PUBLISHER, dir, String(port)]);
  const { value } = await child.stdout.getReader().read();
  const bound = Number(new TextDecoder().decode(value));
  const url = `http://127.0.0.1:${bound}`;
  const call = (path: string, body?: object) =>
    fetch(`${url}${path}`, {
      keepalive: false,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  return {
    dir,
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
    again: () => startPublisher(dir, bound),
  };
}

type Publisher = Awaited<ReturnType<typeof startPublisher>>;

/** Приложение в каталоге `dir`; журнал у всех запусков общий. */
function startApp(
  dir: string,
  publisher: Publisher,
  { die, speed = FAST }: { die?: string; speed?: number } = {},
) {
  mkdirSync(dir, { recursive: true });
  const journal = () => readLines(`${dir}/journal.log`);
  const before = journal().length;
  const child = spawn([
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

describe('читатель и издатель процессами', () => {
  // Раньше уборки каталога: в нём ещё пишут.
  afterEach(killAll);
  const temp = useTempDir('feed-reader-processes-');
  const dirs = () => ({
    board: temp().file('board'),
    reader: temp().file('reader'),
    copy: temp().file('copy'),
  });

  /** Издатель и приложение, уже подключённое к нему. */
  async function connected() {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const app = startApp(at.reader, publisher);
    await app.ready();
    return { ...at, publisher, app };
  }

  test('настоящие сроки: всё доходит меньше чем за 5 с; stdin закрыт — код 0', async () => {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const app = startApp(at.reader, publisher, { speed: 1 });
    await app.ready();

    const written = Date.now();
    const eventId = await publisher.write('X');
    await app.delivered('X');

    expect(Date.now() - written).toBeLessThan(5000);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
    expect(await app.stop()).toBe(0);
    expect(bookmarked(at.reader)).toEqual({ seq: 1, eventId });
  }, 20_000);

  test('издатель убит между записью и лентой: сверка по возвращении', async () => {
    const { publisher, app, reader } = await connected();

    await publisher.writeAndDie('X', 'before-feed');
    await app.wait('log:warn');
    const again = await publisher.again();
    await app.wait('resync-ok', 2);

    expect(app.steps('X')).toEqual([]);
    await converged(reader, again);
  }, 20_000);

  test('издатель убит между лентой и своей шиной: приложение узнаёт', async () => {
    const { publisher, app, reader, board } = await connected();

    await publisher.writeAndDie('X', 'after-feed');
    const again = await publisher.again();
    await app.delivered('X');
    await again.write('дальше');
    await app.delivered('дальше');

    expect(readLines(`${board}/own.log`)).toEqual(['дальше']);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(reader, again);
  }, 20_000);

  /** Приложение убито в точке `die` на событии X и запущено снова. */
  async function killedAt(die: string) {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const first = startApp(at.reader, publisher, { die });
    await first.ready();
    await publisher.write('X');
    await first.died();

    const app = startApp(at.reader, publisher);
    await app.delivered('X');
    await publisher.write('дальше');
    await app.delivered('дальше');
    await converged(at.reader, publisher);
    return app.steps('X');
  }

  test('убит во второй реакции: первая не повторяется, остальное доходит', async () => {
    expect(await killedAt('second:X')).toEqual(ONCE);
  }, 20_000);

  test('убит после реакции, до отметки: она исполняется дважды', async () => {
    expect(await killedAt('mark:X')).toEqual(['first:X', ...ONCE]);
  }, 20_000);

  test('убит среди уведомлений: первый подписчик зовётся второй раз', async () => {
    expect(await killedAt('b:X')).toEqual([
      'first:X',
      'second:X',
      'wide:X',
      'a:X',
      'a:X',
      'b:X',
    ]);
  }, 20_000);

  test('рассылка дольше срока, затем падение: остаток не повторяется', async () => {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const first = startApp(at.reader, publisher, { die: 'hang:b:X' });
    await first.ready();
    const eventId = await publisher.write('X');
    await first.wait('log:error');
    // Закладка на событии — пропуск записан.
    await until(
      () => Bun.deepEquals(bookmarked(at.reader), { seq: 1, eventId }),
      () => 'закладка на X',
    );
    await first.kill();

    const app = startApp(at.reader, publisher);
    await app.ready();
    await publisher.write('дальше');
    await app.delivered('дальше');

    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
  }, 20_000);

  test('убит во время сверки: после запуска она идёт снова', async () => {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    await publisher.write('X');
    await startApp(at.reader, publisher, { die: 'resync' }).died();

    const app = startApp(at.reader, publisher);
    await app.ready();

    expect(app.journal()).toEqual(['resync', 'resync', 'resync-ok']);
    await converged(at.reader, publisher);
  }, 20_000);

  test('падение по кругу на этапе: после трёх запусков пропуск и сверка', async () => {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const die = 'second:X';
    const first = startApp(at.reader, publisher, { die });
    await first.ready();
    await publisher.write('X');
    await first.died();
    await startApp(at.reader, publisher, { die }).died();
    await startApp(at.reader, publisher, { die }).died();

    const app = startApp(at.reader, publisher, { die });
    await app.delivered('X');
    await publisher.write('дальше');
    await app.delivered('дальше');
    // Сверка запуска и сверка после пропуска.
    await app.wait('resync-ok', 2);

    expect(app.count('log:error')).toBe(1);
    expect(app.steps('X')).toEqual(['first:X', 'wide:X', 'a:X', 'b:X']);
    await converged(at.reader, publisher);
  }, 20_000);

  test('издатель из копии: место потеряно, сверка, новое доходит', async () => {
    const at = dirs();
    const seed = await startPublisher(at.board);
    // X — до приложения: вставший на начало ленты исполнил бы его.
    await seed.write('X');
    await seed.stop();
    cpSync(at.board, at.copy, { recursive: true });
    const publisher = await seed.again();
    const app = startApp(at.reader, publisher);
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
  }, 20_000);

  test('читатель из копии: событие после копии исполняется заново', async () => {
    const at = dirs();
    const publisher = await startPublisher(at.board);
    const first = startApp(at.reader, publisher);
    await first.ready();
    await publisher.write('X');
    await first.delivered('X');
    await first.stop();
    cpSync(at.reader, at.copy, { recursive: true });
    // Журнал — свидетель всех запусков, из копии он не поднимается.
    rmSync(`${at.copy}/journal.log`);
    const second = startApp(at.reader, publisher);
    await publisher.write('Y');
    await second.delivered('Y');
    await second.stop();
    cpSync(at.copy, at.reader, { recursive: true });

    const app = startApp(at.reader, publisher);
    await app.delivered('Y');
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('X')).toEqual(ONCE);
    expect(app.steps('Y').filter((l) => l === 'first:Y')).toHaveLength(2);
    await converged(at.reader, publisher);
  }, 20_000);

  test('копия без feed.db: сверка, новое доходит', async () => {
    const { publisher, app, reader, board } = await connected();
    await publisher.write('X');
    await app.delivered('X');

    await publisher.stop();
    await app.wait('log:warn');
    const from = app.now();
    rmSync(`${board}/feed.db`);
    // Запись, о которой приложение узнает только сверкой.
    writeFileSync(`${board}/records.json`, JSON.stringify(['X', 'без ленты']));
    const restored = await publisher.again();
    await app.wait('resync-ok', 1, from);
    await restored.write('новое');
    await app.delivered('новое');

    expect(app.steps('без ленты')).toEqual([]);
    await converged(reader, restored);
  }, 20_000);

  test('копия без закладки: пропущенное — только сверкой, новое доходит', async () => {
    const { publisher, app: first, reader } = await connected();
    await first.stop();
    await publisher.write('за перерыв');
    rmSync(`${reader}/feed/board.json`);

    const app = startApp(reader, publisher);
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('за перерыв')).toEqual([]);
    await converged(reader, publisher);
  }, 20_000);
});
