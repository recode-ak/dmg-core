// nice bun work/works/2026-12-28-mutate-faster/probes/baseline-cost.ts <сколько раз> <файл>…
// Прогон без мутаций связанных тестов файла (нынешний граф): время по повторам, пик RSS
// процесса `bun test` и пик группы по `ps` раз в 200 мс. Гоняет в рабочей копии, исходники не трогает.
import { realpathSync } from 'node:fs';
import { ImportGraph } from '../../../../src/cli/mutate/import-graph';
import { relatedTests } from '../../../../src/cli/mutate/mutants';
import { ProcessRunner } from '../../../../src/cli/mutate-command';
const [times = '3', ...files] = process.argv.slice(2);
const root = realpathSync('.');
const runner = new ProcessRunner(root);
const listed = Bun.spawnSync(['git', 'ls-files']).stdout.toString().split('\n').filter(Boolean);
const graph = new ImportGraph(root, listed.filter((f) => /\.test\.tsx?$/.test(f)), (f) => runner.imports(f));
for (const file of files) {
  const tests = [...new Set([...relatedTests(file, listed), ...graph.testsOf(file)])];
  // без файлов `bun test` гоняет весь набор
  if (tests.length === 0) { console.log(`${file}: тестов нет`); continue; }
  const out: string[] = [];
  for (let i = 0; i < Number(times); i++) {
    const t = performance.now();
    const p = Bun.spawn(['bun', 'test', '--bail', '--timeout=30000', ...tests.map((f) => `./${f}`)], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true });
    let peak = 0;
    const timer = setInterval(() => {
      const rows = Bun.spawnSync(['ps', '-A', '-o', 'pgid=', '-o', 'rss=']).stdout.toString().split('\n');
      const sum = rows.map((r) => r.trim().split(/\s+/).map(Number)).filter(([g]) => g === p.pid).reduce((a, [, r = 0]) => a + r, 0);
      peak = Math.max(peak, sum / 1024);
    }, 200);
    const code = await p.exited;
    clearInterval(timer);
    out.push(`${((performance.now() - t) / 1000).toFixed(1)} с/код ${code}/процесс ${((p.resourceUsage()?.maxRSS ?? 0) / 1048576).toFixed(0)} МБ/группа ${peak.toFixed(0)} МБ`);
  }
  console.log(`${file} (${tests.length} тестов): ${out.join('; ')}`);
}
