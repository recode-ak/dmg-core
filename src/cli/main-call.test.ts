import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { put } from './cli.test-kit';

// `dmg-core call` процессом: окружение и коды выхода main.ts; поведение
// команды — call-command.test.ts.

const MAIN = join(import.meta.dir, 'main.ts');
const EXAMPLE_APP = join(
  import.meta.dir,
  '../testing/example/runners/assembly/example-app.ts',
);
const MEMORY_LOGGER = join(import.meta.dir, '../testing/memory-logger.ts');
const USER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const USAGE_CALL = 'dmg-core call <модуль>.<uc>';

const temp = useTempDir('dmg-core-call-cli-');

/** Учебное приложение, конфиг с живым `data` */
const PROJECT = {
  '.dmg/config.json': JSON.stringify({
    call: { app: 'call-app.ts', live: ['data'] },
  }),
  'call-app.ts': `import { ExampleApp } from '${EXAMPLE_APP}';
import { MemoryLogger } from '${MEMORY_LOGGER}';
export default (dataDir: string) =>
  new ExampleApp(
    { mode: 'test', dataDir, users: ['${USER}'] },
    { logger: new MemoryLogger() },
  );
`,
};

/** Процесс `bun main.ts call …` в корне временного проекта */
function run(env: Record<string, string>, ...args: string[]) {
  const { APP_DATA_DIR: _, ...rest } = process.env;
  const proc = Bun.spawnSync(['bun', MAIN, 'call', ...args], {
    cwd: temp().path,
    env: { ...rest, ...env },
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe('dmg-core call: процесс', () => {
  test('UC по имени — Result JSON в stdout, код 0', async () => {
    await put(temp().path, PROJECT);
    const done = run(
      { APP_DATA_DIR: 'copy' },
      'todo.createTask',
      '--input',
      '{"title":"Хлеб"}',
      '--user',
      USER,
    );
    expect(done.stderr).toBe('');
    expect(done.code).toBe(0);
    expect(JSON.parse(done.stdout).ok).toBe(true);
  });

  test('реакция дописывает после итога UC — процесс ждёт её, код сохранён', async () => {
    await put(temp().path, {
      ...PROJECT,
      'call-app.ts': `import { writeFileSync } from 'node:fs';
export default () => ({
  api: {
    async dispatchByName() {
      setTimeout(() => writeFileSync('reacted', ''), 50);
      return { ok: false, error: { code: 'X' } };
    },
  },
  callers: { resolve: async () => ({ ok: true, value: {} }) },
});
`,
    });
    const done = run({ APP_DATA_DIR: 'copy' }, 'todo.x');
    expect(done.code).toBe(1);
    expect(existsSync(join(temp().path, 'reacted'))).toBe(true);
  });

  test('Err домена — Result в stdout, код 1', async () => {
    await put(temp().path, PROJECT);
    const done = run({ APP_DATA_DIR: 'copy' }, 'todo.noSuch');
    expect(done.code).toBe(1);
    expect(JSON.parse(done.stdout).ok).toBe(false);
  });

  test('нет APP_DATA_DIR в окружении — отказ в stderr, код 1, без справки', async () => {
    await put(temp().path, PROJECT);
    const done = run({}, 'todo.createTask');
    expect(done.code).toBe(1);
    expect(done.stdout).toBe('');
    expect(done.stderr).toStartWith('call: задай APP_DATA_DIR');
    expect(done.stderr).not.toContain(USAGE_CALL);
  });

  test('живой каталог — отказ, код 1', async () => {
    await put(temp().path, PROJECT);
    const done = run({ APP_DATA_DIR: 'data' }, 'todo.createTask');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('— живой (call.live)');
  });

  test('ошибка ввода — код 2 и справка с call', async () => {
    await put(temp().path, PROJECT);
    const done = run({ APP_DATA_DIR: 'copy' }, 'todo');
    expect(done.code).toBe(2);
    expect(done.stderr).toContain('call: адрес «todo»');
    expect(done.stderr).toContain(USAGE_CALL);
  });
});
