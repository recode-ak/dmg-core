import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { App } from '../testing/example/runners/assembly/app';
import { MemoryLogger } from '../testing/memory-logger';
import { CallCommand } from './call-command';
import type { CallApp } from './call-command.types';

// `dmg-core call`: временный проект с фабрикой поверх учебного приложения;
// фабрика пишет метки `imported` (модуль загружен) и `factory` (вызвана с
// каталогом данных) — по ним видно, исполнялся ли код приложения.

const USER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const REPO = join(import.meta.dir, '../..');
const EXAMPLE_APP = join(REPO, 'src/testing/example/runners/assembly/app.ts');
const MEMORY_LOGGER = join(REPO, 'src/testing/memory-logger.ts');

// Форма учебного приложения подходит `CallApp` — проверка компилятором.
const shape: CallApp = new App(
  { mode: 'test', dataDir: tmpdir(), users: [] },
  { logger: new MemoryLogger() },
);
void shape;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'call-command-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** Конфиг проекта с секцией `call` */
function config(call: unknown): void {
  put('.dmg/config.json', JSON.stringify({ call }));
}

/** Фабрика поверх `App`; `body` — тело фабрики вместо обычного */
function factory(body?: string): void {
  put(
    'call-app.ts',
    `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from '${EXAMPLE_APP}';
import { MemoryLogger } from '${MEMORY_LOGGER}';
writeFileSync(join(${JSON.stringify(root)}, 'imported'), '');
export default ${
      body ??
      `(dataDir: string) => {
  writeFileSync(join(${JSON.stringify(root)}, 'factory'), dataDir);
  return new App(
    { mode: 'test', dataDir, users: ['${USER}'] },
    { logger: new MemoryLogger() },
  );
}`
    };
`,
  );
}

function run(
  argv: readonly string[],
  env: Record<string, string | undefined> = { APP_DATA_DIR: 'copy' },
) {
  return new CallCommand(root, env).run(argv);
}

const CREATE = [
  'todo.createTask',
  '--input',
  '{"title":"Хлеб"}',
  '--user',
  USER,
];

describe('CallCommand: вызов', () => {
  beforeEach(() => {
    config({ app: 'call-app.ts', live: ['data'] });
    factory();
  });

  test('UC по имени — Result в out, код 0; фабрика получила каталог данных от корня', async () => {
    const done = await run(CREATE);

    expect(done.ok).toBe(true);
    expect(done.usage).toBeUndefined();
    expect(done.messages).toEqual([]);
    const result = JSON.parse(done.out?.[0] ?? '');
    expect(result.ok).toBe(true);
    expect(typeof result.value.taskId).toBe('string');
    expect(await Bun.file(join(root, 'factory')).text()).toBe(
      join(root, 'copy'),
    );
    expect(existsSync(join(root, 'copy/tasks.json'))).toBe(true);
  });

  test('--user заглавными — тот же пользователь и тот же ответ (К6)', async () => {
    const upper = USER.toUpperCase();
    const created = await run([...CREATE.slice(0, -1), upper]);
    const { taskId } = JSON.parse(created.out?.[0] ?? '').value;

    const byLower = await run(['todo.listTasks', '--user', USER]);
    const byUpper = await run(['todo.listTasks', '--user', upper]);
    const done = await run([
      'todo.completeTask',
      '--input',
      JSON.stringify({ taskId: taskId.toUpperCase() }),
      '--user',
      upper,
    ]);

    expect(created.ok).toBe(true);
    expect(byUpper).toEqual(byLower);
    expect(JSON.parse(byLower.out?.[0] ?? '').value).toMatchObject([
      { ownerId: USER },
    ]);
    expect(done.ok).toBe(true);
  });

  test('абсолютный APP_DATA_DIR — как есть', async () => {
    const dir = join(root, 'elsewhere');
    const done = await run(CREATE, { APP_DATA_DIR: dir });

    expect(done.ok).toBe(true);
    expect(await Bun.file(join(root, 'factory')).text()).toBe(dir);
  });

  test('Err домена: неизвестный UC — Result в out, код 1 (не ввод)', async () => {
    const done = await run(['todo.noSuch', '--user', USER]);

    expect(done.ok).toBe(false);
    expect(done.usage).toBeUndefined();
    expect(done.messages).toEqual([]);
    const result = JSON.parse(done.out?.[0] ?? '');
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('OPERATION_NOT_FOUND');
  });

  test('Err домена: вход не по схеме — код 1', async () => {
    const done = await run([
      'todo.createTask',
      '--input',
      '{}',
      '--user',
      USER,
    ]);

    expect(done.ok).toBe(false);
    expect(done.usage).toBeUndefined();
    expect(JSON.parse(done.out?.[0] ?? '').ok).toBe(false);
  });

  test('UC получает адрес, вход {} без --input, вызывающего резолвера и след канала cli', async () => {
    factory(`() => ({
  api: {
    async dispatchByName(module, command, caller, trace) {
      writeFileSync(
        join(${JSON.stringify(root)}, 'dispatched'),
        JSON.stringify({ module, command, caller, channel: trace.channel, requestId: trace.cause.requestId }),
      );
      return { ok: true, value: null };
    },
  },
  callers: { resolve: async (user) => ({ ok: true, value: { who: user ?? 'guest' } }) },
})`);

    const guest = await run(['todo.createTask']);
    const seen = JSON.parse(await Bun.file(join(root, 'dispatched')).text());
    await run(['todo.createTask']);
    const again = JSON.parse(await Bun.file(join(root, 'dispatched')).text());

    expect(guest).toEqual({
      ok: true,
      messages: [],
      out: ['{"ok":true,"value":null}'],
    });
    expect(seen.module).toBe('todo');
    expect(seen.command).toEqual({ uc: 'createTask', input: {} });
    expect(seen.caller).toEqual({ who: 'guest' });
    expect(seen.channel).toEqual({ name: 'cli' });
    expect(seen.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(again.requestId).not.toBe(seen.requestId);
  });

  test('UC бросил — исключение наружу, реакции остановлены', async () => {
    factory(`() => ({
  api: { dispatchByName: async () => { throw new Error('сбой хранилища'); } },
  callers: { resolve: async () => ({ ok: true, value: {} }) },
  start: () => () => writeFileSync(join(${JSON.stringify(root)}, 'stopped'), ''),
})`);

    await expect(run(CREATE)).rejects.toThrow('сбой хранилища');
    expect(existsSync(join(root, 'stopped'))).toBe(true);
  });

  test('остановки ждут: вызов кончается после неё', async () => {
    factory(`() => ({
  api: { dispatchByName: async () => ({ ok: true, value: 1 }) },
  callers: { resolve: async () => ({ ok: true, value: {} }) },
  start: () => async () => {
    await Bun.sleep(20);
    writeFileSync(join(${JSON.stringify(root)}, 'stopped'), '');
  },
})`);

    await run(CREATE);
    expect(existsSync(join(root, 'stopped'))).toBe(true);
  });

  test('start вернул не функцию — итог вызова не перекрыт', async () => {
    factory(`() => ({
  api: { dispatchByName: async () => ({ ok: true, value: 1 }) },
  callers: { resolve: async () => ({ ok: true, value: {} }) },
  start: () => undefined,
})`);

    const done = await run(CREATE);

    expect(done.ok).toBe(true);
  });
});

describe('CallCommand: каталог данных', () => {
  beforeEach(() => {
    config({ app: 'call-app.ts', live: ['data', join(root, 'srv/live')] });
    factory();
  });

  const LIVE =
    'живой (call.live): останови приложение, сделай копию и вызывай на копии, или добавь --live (гайд call.md)';

  test.each([
    ['нет', {}],
    ['пустой', { APP_DATA_DIR: '' }],
  ])(
    'APP_DATA_DIR %s — отказ, код 1, приложение не загружено',
    async (_, env) => {
      const done = await run(CREATE, env);

      expect(done).toEqual({
        ok: false,
        messages: [
          'call: задай APP_DATA_DIR — каталог данных приложения; живые данные — только с --live (гайд call.md)',
        ],
      });
      expect(existsSync(join(root, 'imported'))).toBe(false);
    },
  );

  test.each([
    ['равен живому от корня', 'data', 'data'],
    ['равен живому, путь не в нормальной форме', './data/../data/', 'data'],
    ['внутри живого', 'data/sub', 'data/sub'],
    ['внутри живого, каталога ещё нет', 'data/new/deep', 'data/new/deep'],
    ['равен живому абсолютному', 'srv/live', 'srv/live'],
  ])(
    '%s — отказ без --live, приложение не загружено',
    async (_, dir, shown) => {
      mkdirSync(join(root, 'data/sub'), { recursive: true });
      mkdirSync(join(root, 'srv/live'), { recursive: true });

      const done = await run(CREATE, { APP_DATA_DIR: dir });

      expect(done).toEqual({
        ok: false,
        messages: [`call: каталог данных ${join(root, shown)} — ${LIVE}`],
      });
      expect(existsSync(join(root, 'imported'))).toBe(false);
    },
  );

  test('симлинк на живой и каталог внутри симлинка — отказ', async () => {
    mkdirSync(join(root, 'data'));
    symlinkSync(join(root, 'data'), join(root, 'link'));

    const direct = await run(CREATE, { APP_DATA_DIR: 'link' });
    const inner = await run(CREATE, { APP_DATA_DIR: 'link/x' });

    expect(direct.messages).toEqual([
      `call: каталог данных ${join(root, 'link')} — ${LIVE}`,
    ]);
    expect(inner.ok).toBe(false);
    expect(existsSync(join(root, 'imported'))).toBe(false);
  });

  test('живой — симлинк, каталог данных — его цель: отказ', async () => {
    mkdirSync(join(root, 'real'));
    symlinkSync(join(root, 'real'), join(root, 'data'));

    const done = await run(CREATE, { APP_DATA_DIR: 'real' });

    expect(done.ok).toBe(false);
    expect(existsSync(join(root, 'imported'))).toBe(false);
  });

  test('родитель живого — не живой', async () => {
    const done = await run(CREATE, { APP_DATA_DIR: '.' });

    expect(done.ok).toBe(true);
  });

  test('соседний каталог с тем же началом имени — не живой', async () => {
    const done = await run(CREATE, { APP_DATA_DIR: 'data-copy' });

    expect(done.ok).toBe(true);
  });

  test('фабрика получает realpath каталога данных — и с --live, и без', async () => {
    mkdirSync(join(root, 'data'));
    mkdirSync(join(root, 'copy'));
    symlinkSync(join(root, 'data'), join(root, 'live-link'));
    symlinkSync(join(root, 'copy'), join(root, 'copy-link'));

    await run([...CREATE, '--live'], { APP_DATA_DIR: 'live-link' });
    const live = await Bun.file(join(root, 'factory')).text();
    await run(CREATE, { APP_DATA_DIR: 'copy-link' });
    const copy = await Bun.file(join(root, 'factory')).text();

    expect([live, copy]).toEqual([join(root, 'data'), join(root, 'copy')]);
  });

  test('--live — вызов на живом', async () => {
    const done = await run([...CREATE, '--live'], { APP_DATA_DIR: 'data' });

    expect(done.ok).toBe(true);
    expect(existsSync(join(root, 'data/tasks.json'))).toBe(true);
  });
});

describe('CallCommand: конфиг и фабрика', () => {
  test.each([
    ['нет конфига', undefined],
    ['нет секции call', {}],
  ])('%s — отказ, код 1', async (_, json) => {
    if (json !== undefined) put('.dmg/config.json', JSON.stringify(json));

    const done = await run(CREATE);

    expect(done).toEqual({
      ok: false,
      messages: [
        'call: задай call.app в .dmg/config.json — файл фабрики приложения (гайд call.md)',
      ],
    });
  });

  test('битый конфиг — отказ с полем', async () => {
    config({ app: '' });

    const done = await run(CREATE);

    expect(done).toEqual({
      ok: false,
      messages: [
        'call: .dmg/config.json: call.app — непустой путь файла фабрики приложения',
      ],
    });
  });

  test('нет файла фабрики — отказ', async () => {
    config({ app: 'call-app.ts', live: ['data'] });

    const done = await run(CREATE);

    expect(done).toEqual({
      ok: false,
      messages: ['call: нет файла call-app.ts'],
    });
  });

  test.each([
    [
      'default не функция',
      '{ api: {} }',
      'нужен export default (dataDir: string) => CallApp',
    ],
    [
      'нет api.dispatchByName',
      '() => ({ callers: { resolve() {} } })',
      'фабрика вернула не CallApp: нет api.dispatchByName',
    ],
    [
      'нет callers.resolve',
      '() => ({ api: { dispatchByName() {} } })',
      'фабрика вернула не CallApp: нет callers.resolve',
    ],
    [
      'start не функция',
      '() => ({ api: { dispatchByName() {} }, callers: { resolve() {} }, start: 1 })',
      'фабрика вернула не CallApp: start — функция',
    ],
    [
      'фабрика вернула undefined',
      'async () => undefined',
      'фабрика вернула не CallApp: нет api.dispatchByName',
    ],
  ])('%s — отказ с полем', async (_, body, text) => {
    config({ app: 'call-app.ts', live: ['data'] });
    factory(body);

    const done = await run(CREATE);

    expect(done).toEqual({
      ok: false,
      messages: [`call: call-app.ts — ${text}`],
    });
  });

  test('асинхронная фабрика и start: реакции подписаны и сняты после вызова', async () => {
    config({ app: 'call-app.ts', live: ['data'] });
    factory(`async (dataDir: string) => {
  const app = new App(
    { mode: 'test', dataDir, users: ['${USER}'] },
    { logger: new MemoryLogger() },
  );
  return {
    api: app.api,
    callers: app.callers,
    start() {
      writeFileSync(join(${JSON.stringify(root)}, 'started'), '');
      const stop = app.start();
      return () => {
        stop();
        writeFileSync(join(${JSON.stringify(root)}, 'stopped'), '');
      };
    },
  };
}`);

    const done = await run(CREATE);

    expect(done.ok).toBe(true);
    expect(existsSync(join(root, 'started'))).toBe(true);
    expect(existsSync(join(root, 'stopped'))).toBe(true);
  });

  test('резолвер отказал (Err) — Result в out, код 1, UC не вызван', async () => {
    config({ app: 'call-app.ts', live: ['data'] });
    factory(`() => ({
  api: { dispatchByName() { writeFileSync(join(${JSON.stringify(root)}, 'dispatched'), ''); } },
  callers: { resolve: async () => ({ ok: false, error: { code: 'DELEGATION_DENIED' } }) },
})`);

    const done = await run(CREATE);

    expect(done).toEqual({
      ok: false,
      messages: [],
      out: ['{"ok":false,"error":{"code":"DELEGATION_DENIED"}}'],
    });
    expect(existsSync(join(root, 'dispatched'))).toBe(false);
  });
});

describe('CallCommand: ошибки ввода — код 2', () => {
  beforeEach(() => {
    config({ app: 'call-app.ts', live: ['data'] });
    factory();
  });

  test.each([
    ['нет адреса', [], 'call: нужен адрес <модуль>.<uc>'],
    ['адрес — флаг', ['--live'], 'call: нужен адрес <модуль>.<uc>'],
    ['адрес — короткий флаг', ['-x'], 'call: нужен адрес <модуль>.<uc>'],
    [
      'адрес без точки',
      ['todo'],
      'call: адрес «todo» — ожидается <модуль>.<uc>',
    ],
    [
      'адрес из трёх частей',
      ['a.b.c'],
      'call: адрес «a.b.c» — ожидается <модуль>.<uc>',
    ],
    ['пустой uc', ['todo.'], 'call: адрес «todo.» — ожидается <модуль>.<uc>'],
    ['лишний аргумент', ['todo.x', 'y'], 'call: лишний аргумент y'],
    ['--input не JSON', ['todo.x', '--input', '{'], 'call: --input — не JSON'],
    [
      'нет значения у --input',
      ['todo.x', '--input'],
      'call: нет значения у --input',
    ],
    [
      '--user не uuid',
      ['todo.x', '--user', 'nur'],
      'call: --user — не uuid: nur',
    ],
    [
      'повтор флага',
      ['todo.x', '--user', USER, '--user', USER],
      'call: --user указан дважды',
    ],
    [
      'повтор --live',
      ['todo.x', '--live', '--live'],
      'call: --live указан дважды',
    ],
    [
      'неизвестный флаг',
      ['todo.x', '--on-behalf', USER],
      'call: неизвестный флаг --on-behalf',
    ],
    [
      '--live со значением',
      ['todo.x', '--live=yes'],
      'call: неизвестный флаг --live=yes',
    ],
  ])('%s', async (_, argv, text) => {
    const done = await run(argv);

    expect(done.ok).toBe(false);
    expect(done.usage).toBe(true);
    expect(done.messages[0]?.startsWith(text)).toBe(true);
    expect(existsSync(join(root, 'imported'))).toBe(false);
  });
});
