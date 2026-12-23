// Проба DISC-114: пределы прогона теста и что `mutate` считает убитым мутантом.
// Запуск из корня пакета: bun work/works/2026-12-24-check-timeout/probes/timeout.ts
// До правки `ProcessRunner.test` отвечал «красные» (мутант «убит»), после — «зелёные».
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProcessRunner } from '../../../../src/cli/mutate-command';

const dir = mkdtempSync(join(tmpdir(), 'probe-timeout-'));

/** Тест `name` с телом `body`; `bun test` с аргументами, снаружи — 10 с */
function run(name: string, body: string, ...args: string[]) {
  writeFileSync(
    join(dir, `${name}.test.ts`),
    `import { test } from 'bun:test';\ntest('${name}', ${body});\n`,
  );
  const proc = Bun.spawnSync(
    ['bun', 'test', '--bail', ...args, `./${name}.test.ts`],
    { cwd: dir, timeout: 10_000 },
  );
  const end = proc.exitedDueToTimeout
    ? 'снят снаружи по 10 с'
    : `код ${proc.exitCode}`;
  console.log(`${name} ${args.join(' ')}: ${end}`);
}

try {
  run('slow', '() => Bun.sleep(6_000)');
  // Предел теста роняет асинхронное зависание, синхронный цикл не прерывает.
  run('hang', '() => new Promise(() => {})', '--timeout=1000');
  run('loop', '() => { for (;;) {} }', '--timeout=1000');
  // Свой предел теста — третьим аргументом — сильнее флага.
  run('own', '() => Bun.sleep(2_000), 5_000', '--timeout=1000');
  const slow = await new ProcessRunner(dir).test(dir, ['slow.test.ts']);
  console.log(`ProcessRunner.test(slow): ${slow}`);
} finally {
  rmSync(dir, { recursive: true });
}
