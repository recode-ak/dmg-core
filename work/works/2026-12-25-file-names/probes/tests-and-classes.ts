// Тест вне каталога своего файла и классы видов под чужим суффиксом, только чтение:
// bun work/works/2026-12-25-file-names/probes/tests-and-classes.ts <каталог проекта>…
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const CLASS = /\bexport\s+(?:abstract\s+)?class\s+(\w+(Ar|Uc|Er|Job|Dcs|Dqs))\b/g;
for (const root of process.argv.slice(2)) {
  const { gen } = JSON.parse(readFileSync(join(root, '.dmg/config.json'), 'utf8'));
  const list = (d: string) =>
    [...new Bun.Glob(`${d}/**/*.ts`).scanSync({ cwd: root })].filter((f) => !f.includes('node_modules'));
  const modules = new Map<string, string[]>();
  for (const pattern of [gen.domain, gen.backend] as string[]) {
    const re = new RegExp(`^${pattern.replace('{m}', '([^/]+)')}/`);
    for (const f of list(pattern.replaceAll('{m}', '*'))) {
      const m = re.exec(f)?.[1];
      if (m) modules.set(m, [...(modules.get(m) ?? []), f]);
    }
  }
  const away: string[] = [];
  const classes: string[] = [];
  let names = 0;
  for (const files of modules.values()) {
    const code = files.filter((f) => !/\.(test|fixture|test-kit)\.ts$/.test(f));
    const at = new Map<string, string[]>();
    for (const f of code) at.set(basename(f), [...(at.get(basename(f)) ?? []), dirname(f)]);
    for (const f of files.filter((x) => x.endsWith('.test.ts'))) {
      const stem = basename(f).replace(/\.test\.ts$/, '');
      const own = [`${stem}.ts`, `${stem.replace(/\.[^.]+$/, '')}.ts`];
      const dirs = own.map((n) => at.get(n) ?? []);
      if (dirs.some((d) => d.includes(dirname(f)))) continue;
      const elsewhere = dirs.flat();
      if (elsewhere.length) away.push(`${f} <- ${elsewhere.join(', ')}`);
    }
    for (const f of code) {
      for (const m of readFileSync(join(root, f), 'utf8').matchAll(CLASS)) {
        names++;
        const suffix = m[2]!.toLowerCase();
        if (!f.endsWith(`.${suffix}.ts`)) classes.push(`${f}: ${m[1]}`);
      }
    }
  }
  console.log(`\n== ${root}: модулей ${modules.size}`);
  console.log(`тест вне каталога своего файла: ${away.length}\n  ${away.join('\n  ')}`);
  console.log(`класс вида под чужим суффиксом: ${classes.length} из ${names}\n  ${classes.slice(0, 15).join('\n  ')}`);
}
