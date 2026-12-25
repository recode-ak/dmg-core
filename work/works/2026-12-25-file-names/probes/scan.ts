// Имена файлов и Def у соседей, только чтение: bun work/works/2026-12-25-file-names/probes/scan.ts <каталог проекта>…
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** База Def -> суффикс файла и окончание имени. */
const KINDS: Record<string, { suffix: string; ending: string }> = {
  ModuleDef: { suffix: 'module', ending: 'ModuleDef' },
  AggregateDef: { suffix: 'ar', ending: 'ArDef' },
  UseCaseDef: { suffix: 'uc', ending: 'UcDef' },
  EventReactionDef: { suffix: 'er', ending: 'ErDef' },
  JobDef: { suffix: 'job', ending: 'JobDef' },
  PolicyDef: { suffix: 'policy', ending: 'Policy' },
  RulesDef: { suffix: 'rules', ending: 'Rules' },
  ProcessDef: { suffix: 'process', ending: 'ProcessDef' },
  AppDef: { suffix: 'app', ending: 'AppDef' },
  EventDef: { suffix: 'events', ending: 'Events' },
  ErrorDef: { suffix: 'errors', ending: 'Errors' },
};
const DEF = /(\bexport\s+)?\bconst\s+(\w+)\s*(?::[^=;]+)?=\s*(\w+Def)\s*\.define\b/g;
const pascal = (s: string) => s.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, (c) => c.replace(/[^\n]/g, ' '));

for (const root of process.argv.slice(2)) {
  const config = JSON.parse(readFileSync(join(root, '.dmg/config.json'), 'utf8'));
  const dirs = [config.gen.domain, config.gen.backend].map((d: string) => d.replaceAll('{m}', '*'));
  const found: Record<string, string[]> = {};
  const add = (k: string, v: string) => (found[k] ??= []).push(v);
  let defs = 0;
  let tests = 0;
  const files = new Set(dirs.flatMap((d) => [...new Bun.Glob(`${d}/**/*.ts`).scanSync({ cwd: root })]));
  for (const f of [...files].filter((x) => !x.includes('node_modules')).sort()) {
    const slash = f.lastIndexOf('/');
    const dir = f.slice(0, slash);
    const base = f.slice(slash + 1);
    if (base.endsWith('.test.ts')) {
      tests++;
      const stem = base.replace(/\.test\.ts$/, '');
      const own = existsSync(join(root, dir, `${stem}.ts`));
      const facet = existsSync(join(root, dir, `${stem.replace(/\.[^.]+$/, '')}.ts`));
      const parts = stem.split('.')[0]!.split('-');
      const topic = parts.some((_, i) => i > 0 && [...files].some((x) => x.startsWith(`${dir}/${parts.slice(0, i).join('-')}.`) && !x.endsWith('.test.ts')));
      if (!own && !facet) add(topic ? 'тест темы' : 'тест без своего файла', f);
      continue;
    }
    if (/\.(fixture|test-kit)\.ts$/.test(base) || base === 'testing.ts') continue;
    const text = strip(readFileSync(join(root, f), 'utf8'));
    const [name, ...rest] = base.replace(/\.ts$/, '').split('.');
    const suffix = rest.join('.');
    const seen: string[] = [];
    for (const m of text.matchAll(DEF)) {
      const kind = KINDS[m[3]!];
      if (!kind) continue;
      defs++;
      seen.push(m[2]!);
      const at = `${f}: ${m[2]} (${m[3]})${m[1] ? '' : ' без export'}`;
      if (suffix !== kind.suffix) add(`суффикс ${m[3]}`, at);
      else if (m[2] !== `${pascal(name!)}${kind.ending}`) add(`имя ${m[3]}`, at);
    }
    if (seen.length > 1) add('несколько Def', `${f}: ${seen.join(', ')}`);
    const expected = Object.values(KINDS).find((k) => k.suffix === suffix);
    if (expected && !seen.length && f.startsWith(dirs[0]!.split('*')[0]!)) add('суффикс без Def в домене', f);
  }
  console.log(`\n== ${root}: файлов ${files.size}, Def ${defs}, тестов ${tests}`);
  for (const [k, v] of Object.entries(found)) console.log(`${k}: ${v.length}\n  ${v.slice(0, 12).join('\n  ')}`);
}
