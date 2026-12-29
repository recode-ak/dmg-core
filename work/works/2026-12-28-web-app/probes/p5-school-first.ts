// Вес первого экрана школы: bun school-first.ts <корень open-school> (только чтение)
import { gzipSync, Glob } from 'bun';
import { resolve } from 'node:path';
const root = resolve(process.argv[2]!);
const files = [...new Glob('frontend/*/logic/src/*-codes.ts').scanSync({ cwd: root })].sort();
const name = (p: string) => p.split('/').pop()!;
const make = async (label: string, inline: boolean, minify: boolean) => {
  const virtual = `${root}/frontend/app/src/__probe-entry.ts`;
  const src = files.map((f, i) => `import * as m${i} from ${JSON.stringify(`${root}/${f}`)};`).join('\n')
    + `\nimport * as ui from '@o-scl/ui';\n(globalThis as any).__p=[ui,${files.map((_, i) => `m${i}`).join(',')}];`;
  const r = await Bun.build({ entrypoints: [virtual], files: { [virtual]: src }, target: 'browser', splitting: true, minify, metafile: true, throw: false,
    plugins: [{ name: 'one', setup(b: any) { if (!inline) return; b.onLoad({ filter: /-codes\.ts$/ }, async ({ path }: any) => {
      let s = await Bun.file(path).text(); let n = 0; const h: string[] = [];
      s = s.replace(/await\s+import\(\s*('[^']+')\s*,?\s*\)/g, (_: string, p: string) => { const v = `__c${n++}`; h.push(`import * as ${v} from ${p};`); return v; });
      return { contents: h.join('\n') + '\n' + s, loader: 'ts' }; }); } }] } as any);
  if (!r.success) { console.log(label, r.logs.slice(0, 5).map(String)); return; }
  const meta = new Map(Object.entries((r as any).metafile.outputs).map(([p, o]: any) => [name(p), o]));
  const size = new Map<string, number>();
  for (const o of r.outputs) size.set(name(o.path), gzipSync(new Uint8Array(await o.arrayBuffer())).length / 1024);
  const closure = (start: string) => { const seen = new Set<string>(); const todo = [start];
    while (todo.length) { const at = todo.pop()!; if (seen.has(at) || !size.has(at)) continue; seen.add(at);
      for (const i of meta.get(at)?.imports ?? []) if (i.kind !== 'dynamic-import') todo.push(name(i.path)); }
    return seen; };
  const sum = (s: Iterable<string>) => [...s].reduce((a, k) => a + size.get(k)!, 0);
  const entry = [...meta].find(([, o]: any) => o.entryPoint?.includes('__probe'))![0];
  const base = closure(entry);
  const rows = [...meta].filter(([k, o]: any) => o.entryPoint && k !== entry && size.has(k)).map(([k, o]: any) => {
    const extra = [...closure(k)].filter((c) => !base.has(c));
    return { code: name(o.entryPoint), kb: sum(extra), n: extra.length }; }).sort((a, b) => a.kb - b.kb);
  console.log(`\n${label}: всего ${size.size} кусков, ${sum(size.keys()).toFixed(0)} КБ; вход ${base.size} кусков, ${sum(base).toFixed(1)} КБ`);
  if (rows.length) { const at = (q: number) => rows[Math.floor((rows.length - 1) * q)]!;
    console.log(`  сверх входа на экран (${rows.length}): мин ${at(0).kb.toFixed(1)}/${at(0).n}, середина ${at(.5).kb.toFixed(1)}/${at(.5).n}, 90% ${at(.9).kb.toFixed(1)}/${at(.9).n}, макс ${at(1).kb.toFixed(1)}/${at(1).n} (${at(1).code})`);
    for (const row of rows.filter((x) => /home|main|start|menu/i.test(x.code))) console.log('   ', row.code, row.kb.toFixed(1), 'КБ,', row.n, 'запросов'); }
};
for (const minify of [false, true]) { await make(`лениво${minify ? ', сжато' : ''}`, false, minify); await make(`статически${minify ? ', сжато' : ''}`, true, minify); }
