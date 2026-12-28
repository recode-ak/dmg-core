// bun work/works/2026-12-28-mutate-faster/probes/red-name.ts — какой тест красен: stderr `bun test --bail` в файл
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const dir = mkdtempSync(`${tmpdir()}/red-name-`);
const T = "import { expect, test, describe } from 'bun:test';\n";
writeFileSync(`${dir}/ok.test.ts`, `${T}test('ок', () => { console.error('чужой.test.ts:'); });`);
writeFileSync(`${dir}/bad.test.ts`, `${T}describe('Замок', () => { test('снят', () => { expect(1).toBe(2); }); });`);
writeFileSync(`${dir}/load.test.ts`, `import './нет';\n${T}test('т', () => {});`);
writeFileSync(`${dir}/slow.test.ts`, `${T}test('ждёт', () => new Promise(() => {}));`);
// внук держит унаследованный stderr: у файла чтение не ждёт его, у pipe — ждало бы
writeFileSync(`${dir}/child.test.ts`, `${T}test('внук', () => { Bun.spawn(['sleep', '5'], { stderr: 'inherit' }).unref(); expect(1).toBe(2); });`);
for (const bad of ['bad', 'load', 'slow', 'child']) {
  // свой файл на прогон: запуск в старый файл его не укорачивает — хвост прежнего прогона остался бы
  const log = `${dir}/log-${bad}`;
  const at = performance.now();
  await Bun.spawn(['bun', 'test', '--bail', '--timeout=500', './ok.test.ts', `./${bad}.test.ts`], { cwd: dir, stdin: 'ignore', stdout: 'ignore', stderr: Bun.file(log) }).exited;
  const err = Bun.stripANSI(await Bun.file(log).text());
  const file = [...err.matchAll(/^(.+\.test\.[cm]?tsx?):$/gm)].at(-1)?.[1];
  const name = [...err.matchAll(/^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/gm)].at(-1)?.[1];
  console.log(bad, '→', file, '|', name, `| ${(performance.now() - at).toFixed(0)} мс`);
}
