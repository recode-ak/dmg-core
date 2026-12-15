import { describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

// Сигнал посреди прогона `dmg-core mutate`: файлы восстановлены, дочерний
// процесс снят, код 130. Срез `mutate-command` — гонится на его мутантах.
const MAIN = join(import.meta.dir, 'main.ts');
const temp = useTempDir('dmg-core-mutate-signal-');

function sh(...cmd: string[]) {
  const proc = Bun.spawnSync(cmd, { cwd: temp().path });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
}

const BEFORE = 'export const adult = (age: number) => age > 17;\n';
const AFTER = 'export const adult = (age: number) => age >= 18;\n';
const TEST = [
  "import { expect, test } from 'bun:test';",
  "import { adult } from './age';",
  "test('18 — взрослый, 17 — нет', () => {",
  '  expect(adult(18)).toBe(true);',
  '  expect(adult(17)).toBe(false);',
  '});',
  '',
].join('\n');

describe('dmg-core mutate: сигнал', () => {
  test.each(['SIGINT', 'SIGTERM'] as const)(
    '%s посреди прогона — файл восстановлен, код 130',
    async (signal) => {
      const dir = temp().path;
      sh('git', 'init', '-q', '-b', 'main');
      writeFileSync(join(dir, 'age.ts'), BEFORE);
      writeFileSync(
        join(dir, 'age.test.ts'),
        TEST.replace("test('18", "await Bun.sleep(5000);\ntest('18"),
      );
      sh('git', 'add', '.');
      sh(
        'git',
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
      const proc = Bun.spawn(['bun', MAIN, 'mutate'], {
        cwd: dir,
        stdout: 'ignore',
      });
      while (readFileSync(join(dir, 'age.ts'), 'utf8') === AFTER)
        await Bun.sleep(20);
      proc.kill(signal);
      expect(await proc.exited).toBe(130);
      expect(readFileSync(join(dir, 'age.ts'), 'utf8')).toBe(AFTER);
    },
    15_000,
  );
});
