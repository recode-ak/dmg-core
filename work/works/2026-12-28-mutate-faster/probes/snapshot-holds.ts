// bun <…>/probes/snapshot-holds.ts <копия продукта> <сколько> — в копии, не в рабочем дереве продукта!
// Держит ли гейт мутанта «описание → ''» и «visible перевёрнут»: `docs gen --check` и `arch:check`.
import { readFileSync, writeFileSync } from 'node:fs';
import { mutantsOf } from '../../../../src/cli/mutate/mutants';

const [root = '', count = '40', only = ''] = process.argv.slice(2);
const files = Bun.spawnSync(['git', 'ls-files'], { cwd: root }).stdout.toString().split('\n')
  .filter((f) => /(?<!\.test|\.d|\.test-kit|\.fixture)\.tsx?$/.test(f) && !f.startsWith('work/'));
type M = { f: string; i: number; text: string; kind: string; src: string };
const all: M[] = [];
for (const f of files) {
  readFileSync(`${root}/${f}`, 'utf8').split('\n').forEach((line, i) => {
    for (const m of mutantsOf(line)) {
      const label = /\b(v\.description\(\s*|F\.\w+\((?:[\w$.]+,\s*)?)$/.exec(line.slice(0, line.split('').findIndex((_, k) => line[k] !== m.text[k]) - 1))?.[1];
      if (label !== undefined && m.change.endsWith("→ ''")) all.push({ f, i, text: m.text, kind: label.replace(/\(.*/, ''), src: line.trim() });
      else if (/^\s*visible: (true|false),?\s*$/.test(line)) all.push({ f, i, text: m.text, kind: 'visible', src: line.trim() });
    }
  });
}
const by = Object.groupBy(all, (m) => m.kind);
console.log('всего мутантов этого рода:', Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v?.length])));
// каждый k-й: выборка воспроизводима
const pool = all.filter((m) => only === '' || m.kind === only);
const step = Math.max(1, Math.floor(pool.length / Number(count)));
const picked = pool.filter((_, k) => k % step === 0).slice(0, Number(count));
const tally: Record<string, number> = {};
for (const m of picked) {
  const path = `${root}/${m.f}`;
  const old = readFileSync(path, 'utf8');
  const lines = old.split('\n');
  lines[m.i] = m.text;
  writeFileSync(path, lines.join('\n'));
  try {
    const run = (cmd: string[]) => Bun.spawn(cmd, { cwd: root, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).exited;
    const [snap, arch] = await Promise.all([run(['node_modules/.bin/dmg-core', 'docs', 'gen', '--check']), run(['bun', 'scripts/arch-check.ts'])]);
    const who = [snap ? 'снимок' : '', arch ? 'arch:check' : ''].filter(Boolean).join(' + ') || 'НИКТО';
    tally[`${m.kind}: ${who}`] = (tally[`${m.kind}: ${who}`] ?? 0) + 1;
    if (who === 'НИКТО') console.log(`никто: ${m.f}:${m.i + 1} ${m.src}`);
  } finally { writeFileSync(path, old); }
}
console.log(tally);
