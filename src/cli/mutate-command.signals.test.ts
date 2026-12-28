import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

// Сигнал посреди прогона `dmg-core mutate`: код 130, исходник не тронут
// (мутанты — в копии проекта), идущий `bun test` снят. Срез `mutate-command`
// — гонится на его мутантах.
const MAIN = join(import.meta.dir, 'main.ts');
const temp = useTempDir('dmg-core-mutate-signal-');

function sh(...cmd: string[]) {
  const proc = Bun.spawnSync(cmd, { cwd: temp().path });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
}

const BEFORE = 'export const adult = (age: number) => age > 17;\n';
const AFTER = 'export const adult = (age: number) => age >= 18;\n';
/** Тест отмечает старт и, если его не сняли, конец — файлами по путям из окружения */
const TEST = [
  "import { writeFileSync } from 'node:fs';",
  "import { expect, test } from 'bun:test';",
  "import { adult } from './age';",
  "test('18 — взрослый, 17 — нет', async () => {",
  "  if (!adult(18) || adult(17)) throw new Error('мутант');",
  "  writeFileSync(process.env.MARK + '.' + Date.now(), '');",
  '  await Bun.sleep(800);',
  "  writeFileSync(process.env.MARK + '.done', '');",
  '  expect(adult(18)).toBe(true);',
  '});',
  '',
].join('\n');

describe('dmg-core mutate: сигнал', () => {
  test.concurrent.each(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const)(
    '%s посреди прогона — код 128 + номер, исходник цел, тест и копия сняты',
    async (signal) => {
      const dir = join(temp().path, signal);
      sh('mkdir', dir);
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
      sh('mkdir', tmp);
      const proc = Bun.spawn(['bun', MAIN, 'mutate'], {
        cwd: dir,
        stdout: 'ignore',
        env: { ...process.env, MARK: mark, TMPDIR: tmp },
      });
      // Первый запуск теста — без мутаций; ждём его старта и шлём сигнал.
      const deadline = Date.now() + 20_000;
      while (
        !Bun.spawnSync(['sh', '-c', `ls ${mark}.* 2>/dev/null`]).stdout.length
      ) {
        if (Date.now() > deadline) throw new Error('тест так и не стартовал');
        await Bun.sleep(20);
      }
      proc.kill(signal);
      expect(await proc.exited).toBe(128 + constants.signals[signal]);
      expect(readFileSync(join(dir, 'age.ts'), 'utf8')).toBe(AFTER);
      expect(readdirSync(tmp)).toEqual([]);
      await Bun.sleep(1000);
      expect(existsSync(`${mark}.done`)).toBe(false);
    },
  );
});
