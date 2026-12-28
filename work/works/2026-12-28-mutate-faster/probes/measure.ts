// Замер «до» и «после»: из корня копии dmg-core
//   nice bun work/works/2026-12-28-mutate-faster/probes/measure.ts <проект> <файл[:строка,строка]>… > <итог>.tsv
//   … measure.ts --list <проект> <файл[:строки]>…   — только мутанты, тесты не идут
//   … measure.ts --diff <до>.tsv <после>.tsv        — чем разошлись исходы
// Гоняет `MutateCommand` этой копии на `--all` названных файлов (или строк). Строки TSV:
// файл:строка, замена, исход. Время — в stderr: прогон без мутаций и среднее на мутанта.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mutantsOf } from '../../../../src/cli/mutate/mutants';
import { MutateCommand, ProcessRunner } from '../../../../src/cli/mutate-command';

type Row = { file: string; line: number; change: string; outcome: string };
const argv = process.argv.slice(2);
if (argv[0] === '--diff') {
  const read = (f = '') => new Map(readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { const [at, change, outcome = ''] = l.split('\t'); return [`${at}\t${change}`, outcome]; }));
  const [a, b] = [read(argv[1]), read(argv[2])];
  const tally: Record<string, number> = {};
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const move = `${a.get(key) ?? 'нет'} → ${b.get(key) ?? 'нет'}`;
    tally[move] = (tally[move] ?? 0) + 1;
    if (a.get(key) !== b.get(key)) console.log(`${move}\t${key}`);
  }
  console.log(tally);
  process.exit();
}
const list = argv[0] === '--list';
const [project = '.', ...specs] = list ? argv.slice(1) : argv;
const root = resolve(project);
for (const spec of specs) {
  const [file = '', only] = spec.split(':');
  const lines = only?.split(',').map(Number);
  if (list) {
    readFileSync(`${root}/${file}`, 'utf8').split('\n').forEach((text, i) => {
      if (!lines || lines.includes(i + 1)) for (const m of mutantsOf(text)) console.log(`${file}:${i + 1}\t${m.change}`);
    });
    continue;
  }
  const calls: { ms: number; of: string }[] = [];
  const timed = async <T>(of: string, run: Promise<T>) => { const t = performance.now(); try { return await run; } finally { calls.push({ of, ms: performance.now() - t }); } };
  class Timed extends ProcessRunner {
    // названные строки — диффом: `--all` взял бы файл целиком
    override git(args: readonly string[]) {
      if (lines && args[0] === 'diff') return { code: 0, out: lines.map((n) => `@@ -${n} +${n} @@`).join('\n') };
      return super.git(args);
    }
    override baseline(...args: Parameters<ProcessRunner['baseline']>) { return timed('base', super.baseline(...args)); }
    override test(...args: Parameters<ProcessRunner['test']>) { return timed('test', super.test(...args)) as ReturnType<ProcessRunner['test']>; }
    override typecheck(...args: Parameters<ProcessRunner['typecheck']>) { return timed('tsc', super.typecheck(...args)); }
  }
  const command = new MutateCommand(root, 'замер', new Timed(root));
  const args = MutateCommand.parse([...(lines ? ['--base', 'HEAD'] : ['--all']), file]);
  const done = await (command as unknown as { mutate(root: string, args: unknown): Promise<{ rows: Row[] }> }).mutate(root, args);
  for (const { line, change, outcome } of done.rows) console.log(`${file}:${line}\t${change}\t${outcome}`);
  const base = calls[0]?.ms ?? 0;
  // прогон дальних без мутаций — в «остальном»: раньше его не было
  const far = calls.slice(1).filter((c) => c.of === 'base').reduce((a, { ms }) => a + ms, 0);
  const rest = calls.slice(1).reduce((a, { ms }) => a + ms, 0);
  const count = Object.entries(Object.groupBy(done.rows, (r) => r.outcome)).map(([k, v]) => `${k} ${v?.length}`).join(', ');
  const { rows, ...notes } = done as { rows: Row[] } & Record<string, unknown>;
  console.error(`${spec}: мутантов ${rows.length} (${count}); без мутаций ${(base / 1000).toFixed(1)} с, остальное ${(rest / 1000).toFixed(1)} с, на мутанта ${(rest / 1000 / Math.max(1, rows.length)).toFixed(1)} с (из остального дальние без мутаций ${(far / 1000).toFixed(1)} с); ${JSON.stringify(notes)}`);
}
