// Запросы, которые пишут, у соседей: bun work/works/2026-12-25-query-writes-nothing/probes/scan.ts <каталог проекта>…
import { Glob } from 'bun';
const roots = process.argv.slice(2);
for (const root of roots) {
  const files: string[] = [];
  for await (const f of new Glob('**/*.{ts,tsx}').scan({ cwd: root, onlyFiles: true })) {
    if (/node_modules|\.stryker|\/dist\//.test(f)) continue;
    files.push(f);
  }
  const src = new Map<string, string>();
  for (const f of files) src.set(f, await Bun.file(`${root}/${f}`).text());
  // Имя Def -> вид
  const kind = new Map<string, string>();
  const emitting: string[] = [];
  for (const [f, t] of src) {
    for (const m of t.matchAll(/(?:const|let)\s+(\w+)(?::[^=]+)?\s*=\s*UseCaseDef\.define\(\s*\{([\s\S]*?)\n\}\s*\)/g)) {
      const ty = m[2]!.match(/\btype:\s*'(query|command)'/)?.[1] ?? '?';
      kind.set(m[1]!, ty);
      if (ty === 'query' && /\bemits:\s*\[\s*[^\]\s]/.test(m[2]!)) emitting.push(`${f}: ${m[1]}`);
    }
  }
  let impl = 0; const writes: string[] = []; const effects: string[] = []; const unknown: string[] = [];
  for (const [f, t] of src) {
    if (/\.test\.tsx?$/.test(f)) continue;
    for (const m of t.matchAll(/extends\s+(\w*UseCase\w*|\w*Uc\w*)<\s*typeof\s+(\w+)/g)) {
      const def = m[2]!; const k = kind.get(def);
      if (k === undefined || k === '?') { unknown.push(`${f}: ${def}`); continue; }
      if (k !== 'query') continue;
      impl++;
      const body = t.slice(m.index!);
      if (/\.register\(|\.commit\(/.test(body)) writes.push(`${f}: ${def}`);
      const e = body.match(/\.(save|write|put|append|remove|delete|send|publish|set|add|create|upsert|insert|update)\(/g);
      if (e) effects.push(`${f}: ${def} ${[...new Set(e)].join(' ')}`);
    }
  }
  const q = [...kind.values()].filter((x) => x === 'query').length;
  console.log(`\n== ${root}\nDef: ${kind.size}, query ${q}, неясный вид ${[...kind.values()].filter(x=>x==='?').length}; реализаций query ${impl}`);
  console.log('query с emits:', emitting); console.log('query с register/commit:', writes);
  console.log('query, похоже на побочный эффект:', effects); console.log('Def не найден:', unknown);
}
