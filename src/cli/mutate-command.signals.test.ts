import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { TempDir } from '#core/testing/index';

// Сигнал посреди прогона `dmg-core mutate`: код 130, исходник не тронут
// (мутанты — в копии проекта), идущий `bun test` снят. Срез `mutate-command`
// — гонится на его мутантах.
const MAIN = join(import.meta.dir, 'main.ts');
const BEFORE = 'export const adult = (age: number) => age > 17;\n';
const AFTER = 'export const adult = (age: number) => age >= 18;\n';
/**
 * Тест пишет свой pid (путь — из окружения) и сам за время случая не
 * кончается: пропасть его процесс может, только если сняли
 */
const TEST = [
  "import { renameSync, writeFileSync } from 'node:fs';",
  "import { expect, test } from 'bun:test';",
  "import { adult } from './age';",
  "test('18 — взрослый, 17 — нет', async () => {",
  "  if (!adult(18) || adult(17)) throw new Error('мутант');",
  "  writeFileSync(process.env.MARK + '.part', String(process.pid));",
  "  renameSync(process.env.MARK + '.part', process.env.MARK);",
  '  await Bun.sleep(120_000);',
  '  expect(adult(18)).toBe(true);',
  '}, 120_000);',
  '',
].join('\n');

/** Опрос без блокировки: случаи идут параллельно */
async function until(done: () => boolean, what: string) {
  const deadline = Date.now() + 30_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(what);
    await Bun.sleep(20);
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('dmg-core mutate: сигнал', () => {
  test.concurrent.each(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const)(
    '%s посреди прогона — код 128 + номер, исходник цел, тест и копия сняты',
    async (signal) => {
      // Каталог у случая свой: `useTempDir` общий на параллельные.
      using temp = TempDir.create('dmg-core-mutate-signal-');
      const dir = temp.path;
      const git = (...args: string[]) => {
        const proc = Bun.spawnSync(['git', ...args], { cwd: dir });
        if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
      };
      git('init', '-q', '-b', 'main');
      writeFileSync(join(dir, 'age.ts'), BEFORE);
      writeFileSync(join(dir, 'age.test.ts'), TEST);
      git('add', '.');
      git(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '-m',
        'base',
      );
      writeFileSync(join(dir, 'age.ts'), AFTER);
      const mark = join(dir, 'mark');
      // Своё TMPDIR: копия прогона — в нём, после сигнала его быть не должно.
      const tmp = join(dir, 'tmp');
      mkdirSync(tmp);
      const proc = Bun.spawn(['bun', MAIN, 'mutate'], {
        cwd: dir,
        stdout: 'ignore',
        env: { ...process.env, MARK: mark, TMPDIR: tmp },
      });
      let inner: number | undefined;
      try {
        // Первый запуск теста — без мутаций; ждём его старта и шлём сигнал.
        await until(() => existsSync(mark), 'тест так и не стартовал');
        inner = Number(readFileSync(mark, 'utf8'));
        const pid = inner;
        expect(alive(pid)).toBe(true);
        proc.kill(signal);
        expect(await proc.exited).toBe(128 + constants.signals[signal]);
        expect(readFileSync(join(dir, 'age.ts'), 'utf8')).toBe(AFTER);
        expect(readdirSync(tmp)).toEqual([]);
        await until(() => !alive(pid), 'тест не снят');
      } finally {
        // Случай упал — своё за собой: `mutate` и его `bun test`.
        proc.kill('SIGTERM');
        await proc.exited;
        if (inner !== undefined && alive(inner)) process.kill(inner, 'SIGKILL');
      }
    },
  );
});
