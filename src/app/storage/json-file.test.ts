import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonFile } from './json-file';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'json-file-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const BLOB = 4 * 1024 * 1024;
/**
 * Окно гонки: запись идёт столько времени (или до первой ошибки читателя), а
 * не заданное число раз — под нагрузкой гейта двух окон срок теста не растёт,
 * а без неё записей больше. Ловля неатомарной записи — вероятностная.
 */
const RACE_WINDOW_MS = 2_000;

/** Срок теста: окно гонки, старт Worker и последний разбор с запасом */
const RACE_TIMEOUT = 15_000;

/** Значение ≥ 1 МБ (одна длинная строка — дёшево разбирать); `n` отличает записи. */
const big = (n: number) => ({ n, blob: 'x'.repeat(BLOB) });

/**
 * Читатель в отдельном потоке: в одном потоке чтение не успевает попасть в
 * окно записи, и гонка не воспроизводится. Возвращает число прочитанных
 * значений и первую ошибку чтения (обрезанный файл → ошибка разбора).
 */
const READER = (path: string, module: string) => `
import { JsonFile } from ${JSON.stringify(module)};
const file = new JsonFile(${JSON.stringify(path)});
let stop = false;
self.onmessage = () => { stop = true; };
// Готов читать: окно гонки писатель отсчитывает от этого сообщения.
postMessage('ready');
let reads = 0;
let error;
while (!stop && !error) {
  try {
    const got = await file.read();
    if (got?.blob?.length !== ${BLOB}) throw new Error('неполное значение');
    reads++;
  } catch (e) { error = String(e); }
  await new Promise((r) => setTimeout(r, 0));
}
// Ошибка — сразу, не дожидаясь stop: писатель по ней заканчивает окно.
postMessage({ reads, error });
`;

test('запись, затем чтение — то же значение; файл — JSON с отступом 2', async () => {
  const file = new JsonFile(join(dir, 'a.json'));
  const value = { a: 1, list: [1, 2], nested: { b: 'x' } };
  await file.write(value);
  expect(await file.read()).toEqual(value);
  expect(await Bun.file(file.path).text()).toBe(
    JSON.stringify(value, undefined, 2),
  );
});

test('файла нет — read даёт undefined', async () => {
  expect(await new JsonFile(join(dir, 'нет.json')).read()).toBeUndefined();
});

test('каталога нет — write создаёт его', async () => {
  const file = new JsonFile(join(dir, 'a', 'b', 'c.json'));
  await file.write([1]);
  expect(await file.read()).toEqual([1]);
});

test('прерванная запись: BigInt — исключение, прежний файл цел, временных файлов нет', async () => {
  const file = new JsonFile(join(dir, 'a.json'));
  await file.write({ ok: true });
  const before = await Bun.file(file.path).text();
  await expect(file.write({ bad: 1n })).rejects.toThrow();
  expect(await Bun.file(file.path).text()).toBe(before);
  expect(await readdir(dir)).toEqual(['a.json']);
});

test('сбой после записи временного файла: исключение, временного файла не остаётся', async () => {
  const path = join(dir, 'a.json');
  await mkdir(join(path, 'занято'), { recursive: true });
  const file = new JsonFile(path);
  await expect(file.write({ a: 1 })).rejects.toThrow();
  expect(await readdir(dir)).toEqual(['a.json']);
});

test('брошенный временный файл не мешает чтению и следующей записи', async () => {
  const file = new JsonFile(join(dir, 'a.json'));
  await file.write({ v: 1 });
  const orphan = `${file.path}.99999.00000000-0000-0000-0000-000000000000.tmp`;
  await Bun.write(orphan, '{"обрезан":');
  expect(await file.read()).toEqual({ v: 1 });
  await file.write({ v: 2 });
  expect(await file.read()).toEqual({ v: 2 });
});

test(
  'чтение во время записи видит прежнее или новое значение целиком',
  async () => {
    const file = new JsonFile(join(dir, 'a.json'));
    await file.write(big(0));
    const url = URL.createObjectURL(
      new Blob([READER(file.path, join(import.meta.dir, 'json-file'))]),
    );
    const worker = new Worker(url);
    let started = (): void => {};
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const done = new Promise<{ reads: number; error?: string }>(
      (resolve, reject) => {
        worker.onmessage = (event) =>
          event.data === 'ready' ? started() : resolve(event.data);
        worker.onerror = (event) =>
          reject(new Error(`Worker чтения упал: ${event.message}`));
        worker.onmessageerror = () =>
          reject(new Error('сообщение Worker не разобрано'));
      },
    );
    let finished = false;
    const finish = () => {
      finished = true;
    };
    done.then(finish, finish);
    const writes = (async () => {
      await Promise.race([ready, done]);
      const deadline = Date.now() + RACE_WINDOW_MS;
      for (let n = 1; Date.now() < deadline && !finished; n++) {
        await file.write(big(n));
      }
      worker.postMessage('stop');
    })();
    try {
      const [, result] = await Promise.all([writes, done]);
      expect(result.error).toBeUndefined();
      expect(result.reads).toBeGreaterThan(0);
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
      // Незавершённая запись не создаст каталог заново после afterEach.
      await Promise.allSettled([writes]);
    }
  },
  RACE_TIMEOUT,
);

test('параллельные записи в одном процессе: без ошибок, итог — одно из значений, временных файлов нет', async () => {
  const file = new JsonFile(join(dir, 'a.json'));
  const values = Array.from({ length: 10 }, (_, n) => ({ n }));
  await Promise.all(values.map((value) => file.write(value)));
  expect(values).toContainEqual((await file.read()) as { n: number });
  expect(await readdir(dir)).toEqual(['a.json']);
});

test('битый JSON в файле: read бросает, файл не меняется', async () => {
  const path = join(dir, 'a.json');
  await Bun.write(path, '{"обрезан":');
  await expect(new JsonFile(path).read()).rejects.toThrow();
  expect(await Bun.file(path).text()).toBe('{"обрезан":');
});
