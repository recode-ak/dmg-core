// bun work/works/2026-12-28-mutate-faster/probes/graph-reach.ts <корень репо> [<файл>…]
// Сколько тестов связано с файлом: сейчас (2 шага); вход разобран по именам
// (файл из одних `export … from` — не шаг, а указатель имени): 2, 3, 4 шага.
// Файлов нет — сводка по всем файлам кода репо. Тесты не запускаются.
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { ImportGraph } from '../../../../src/cli/mutate/import-graph';
import { mutantsOf } from '../../../../src/cli/mutate/mutants';
import { ProcessRunner } from '../../../../src/cli/mutate-command';

const [rootArg = '.', ...asked] = process.argv.slice(2);
const root = realpathSync(rootArg);
const runner = new ProcessRunner(root);
const listed = Bun.spawnSync(['git', 'ls-files'], { cwd: root })
  .stdout.toString().split('\n').filter((f) => f && !/(^|\/)work\/works\//.test(f));
const tests = listed.filter((f) => /\.test\.[cm]?tsx?$/.test(f));
const code = listed.filter((f) => /(?<!\.test|\.d|\.test-kit|\.fixture)\.[cm]?tsx?$/.test(f));

type Link = { to: string; names: Set<string> | '*' };
const text = (f: string) => { try { return readFileSync(`${root}/${f}`, 'utf8'); } catch { return ''; } };
const own = (abs: string) => {
  const r = relative(root, abs);
  return r.startsWith('..') || r.split('/').includes('node_modules') ? undefined : r;
};
const resolveFrom = (f: string, spec: string) => {
  try { return own(realpathSync(Bun.resolveSync(spec, `${root}/${f}`.replace(/\/[^/]+$/, '')))); } catch { return undefined; }
};
const clean = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const REEXPORT = /export\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]\s*;?/g;
const list = (s: string) => s.replace(/[{}]/g, '').split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type '))
  .map((x) => { const [a = '', b] = x.split(/\s+as\s+/); return { from: a, as: b ?? a }; });
const entries = new Map<string, { star: string[]; named: Map<string, { to: string; from: string }> } | undefined>();
const entry = (f: string) => {
  if (!entries.has(f)) {
    const src = clean(text(f));
    let out: ReturnType<typeof entries.get>;
    if (/export/.test(src) && src.replace(REEXPORT, '').trim() === '') {
      out = { star: [], named: new Map() };
      for (const [, type, what = '', spec = ''] of src.matchAll(REEXPORT)) {
        if (type) continue;
        const to = resolveFrom(f, spec);
        if (!to) continue;
        if (what === '*') out.star.push(to);
        else if (what.startsWith('*')) out.named.set(what.split(/\s+/).at(-1) ?? '', { to, from: '*' });
        else for (const { from, as } of list(what)) out.named.set(as, { to, from });
      }
    }
    entries.set(f, out);
  }
  return entries.get(f);
};
/** Модули, которые дают имена через вход; имя не найдено — все звёзды */
const through = (f: string, names: Set<string> | '*', seen = new Set<string>()): string[] => {
  const e = entry(f);
  if (!e || seen.has(f)) return [f];
  seen.add(f);
  if (names === '*') return [...e.named.values()].map((x) => x.to).concat(e.star).flatMap((t) => through(t, '*', seen));
  const out: string[] = [];
  const rest = new Set<string>();
  for (const n of names) {
    const hit = e.named.get(n);
    if (hit) out.push(...through(hit.to, hit.from === '*' ? '*' : new Set([hit.from]), new Set(seen)));
    else rest.add(n);
  }
  if (rest.size > 0) for (const s of e.star) out.push(...through(s, rest, new Set(seen)));
  return out;
};
/** Один шаг из входа: модули, на которые он ссылается этими именами */
const oneHop = (f: string, names: Set<string> | '*'): string[] => {
  const e = entry(f);
  if (!e) return [];
  if (names === '*') return [...[...e.named.values()].map((x) => x.to), ...e.star];
  const hit = [...names].map((n) => e.named.get(n)?.to);
  return [...hit.filter((x) => x !== undefined), ...(hit.includes(undefined) ? e.star : [])];
};
const IMPORT = /import\s+(type\s+)?([^'"()]*?)\s*from\s*['"]([^'"]+)['"]/g;
const edges = new Map<string, [string, Set<string> | '*'][]>();
const edgesOf = (f: string): [string, Set<string> | '*'][] => {
  let out = edges.get(f);
  if (!out) {
    const names = namesOf(f);
    out = runner.imports(`${root}/${f}`).map(own).filter((x) => x !== undefined).map((to) => [to, names.get(to) ?? '*']);
    edges.set(f, out);
  }
  return out;
};
const cache = new Map<string, string[]>();
const namesOf = (f: string) => {
    const names = new Map<string, Set<string> | '*'>();
    const src = clean(text(f));
    for (const [, type, what = '', spec = ''] of src.matchAll(IMPORT)) {
      if (type) continue;
      const to = resolveFrom(f, spec);
      if (!to) continue;
      const braces = /\{[^}]*\}/.exec(what)?.[0];
      const plain = what.replace(/\{[^}]*\}/, '').replaceAll(',', '').trim();
      const prev = names.get(to);
      if (plain.startsWith('*') || prev === '*') names.set(to, '*');
      else names.set(to, new Set([...(prev ?? []), ...(plain ? ['default'] : []), ...(braces ? list(braces).map((x) => x.from) : [])]));
    }
    return names;
};
const direct = (f: string): string[] => {
  let out = cache.get(f);
  if (!out) {
    const names = namesOf(f);
    // то, что видит scanImports, но не регулярка (import(), side-effect), — целиком
    out = [];
    for (const abs of runner.imports(`${root}/${f}`)) {
      const to = own(abs);
      if (to) out.push(...through(to, names.get(to) ?? '*'));
    }
    out = [...new Set(out)];
    cache.set(f, out);
  }
  return out;
};
/** Прямые связи, где вход — сам шаг: до него 1, до модулей имён 2; иначе — как `direct` */
const viaEntry = (t: string): Map<string, number> => {
  const at = new Map<string, number>([[t, 0]]);
  const put = (f: string, d: number) => { if (d <= 2 && !at.has(f)) at.set(f, d); };
  const mid: [string, Set<string> | '*'][] = edgesOf(t);
  for (const [to] of mid) put(to, 1);
  for (const [to, names] of mid) {
    if (entry(to)) for (const f of oneHop(to, names)) put(f, 2);
    else for (const [f] of edgesOf(to)) put(f, 2);
  }
  return at;
};
const DEEP = 12;
const steps = new Map<string, Map<string, number>>();
for (const t of tests) {
  const at = new Map([[t, 0]]);
  let layer = [t];
  for (let d = 1; d <= DEEP; d++) {
    const next: string[] = [];
    for (const f of layer) for (const to of direct(f)) if (!at.has(to)) { at.set(to, d); next.push(to); }
    layer = next;
  }
  steps.set(t, at);
}
const near = new Map(tests.map((t) => [t, viaEntry(t)]));
const now = new ImportGraph(root, tests, (f) => runner.imports(f));
const row = (f: string) => {
  const by = [1, 2, 3, 4].map((d) => tests.filter((t) => (steps.get(t)?.get(f) ?? 99) <= d).length);
  const old = now.testsOf(f);
  const step = tests.filter((t) => near.get(t)?.has(f)).length;
  const lost = old.filter((t) => (steps.get(t)?.get(f) ?? 99) > 2).length;
  return { f, now: old.length, step, by, lost };
};
const rows = (asked.length ? asked : code).map(row);
/** Дальние (больше 2 шагов): ближе по шагам, затем по общему пути каталога */
const common = (a: string, b: string) => { const x = a.split('/').slice(0, -1); const y = b.split('/'); let n = 0; while (n < x.length && x[n] === y[n]) n++; return n; };
const far = (f: string, by: 'шаги' | 'путь') => tests.filter((t) => (steps.get(t)?.get(f) ?? 0) > 2).sort((a, b) => {
  const s = (steps.get(a)?.get(f) ?? 0) - (steps.get(b)?.get(f) ?? 0); const c = common(f, b) - common(f, a);
  return by === 'шаги' ? s || c : c || s;
});
if (asked.length) for (const r of rows) {
  for (const by of ['шаги', 'путь'] as const) console.log(`  дальние ${r.f} (${by}): ${far(r.f, by).slice(0, 10).map((t) => `${t.split('/').at(-1)}@${steps.get(t)?.get(r.f)}`).join(' ')}`);
}
if (asked.length) for (const r of rows) console.log(`${r.f}: сейчас ${r.now}; вход — шаг по именам, 2 — ${r.step}; вход по именам — 1 шаг ${r.by[0]}, 2 — ${r.by[1]}, 3 — ${r.by[2]}, 4 — ${r.by[3]}; ушло из нынешних ${r.lost}`);
else {
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * p)];
  const line = (name: string, xs: number[]) => console.log(`${name}: без тестов ${xs.filter((x) => x === 0).length}; медиана ${q(xs, 0.5)}, 90 % ${q(xs, 0.9)}, 99 % ${q(xs, 0.99)}, макс ${q(xs, 1)}; всего пар ${xs.reduce((a, b) => a + b, 0)}`);
  console.log(`${root}: тестов ${tests.length}, файлов кода ${code.length}, входов ${[...entries.values()].filter(Boolean).length}`);
  line('сейчас, 2 шага', rows.map((r) => r.now));
  line('вход — шаг по именам, 2', rows.map((r) => r.step));
  line('он же, добор дальними до 10', rows.map((r) => Math.max(r.step, Math.min(10, tests.filter((t) => steps.get(t)?.has(r.f)).length))));
  line('вход не шаг, 2, добор дальними до 10', rows.map((r) => Math.max(r.by[1] ?? 0, Math.min(10, tests.filter((t) => steps.get(t)?.has(r.f)).length))));
  // Только файлы, в которых есть что мутировать (нынешние операторы)
  const alive = rows.filter((r) => text(r.f).split('\n').some((l) => mutantsOf(l).length > 0));
  const second = (r: { f: string }) => Math.min(10, tests.filter((t) => (steps.get(t)?.get(r.f) ?? 0) > 2).length);
  console.log(`С мутантами файлов ${alive.length}; без тестов сейчас ${alive.filter((r) => r.now === 0).length}, станет ${alive.filter((r) => (r.by[1] ?? 0) + second(r) === 0).length}; первый круг, пар: сейчас ${alive.reduce((a, r) => a + r.now, 0)}, станет ${alive.reduce((a, r) => a + (r.by[1] || second(r)), 0)}; второй круг есть у ${alive.filter((r) => (r.by[1] ?? 0) > 0 && second(r) > 0).length}`);
  const chosen = (f: string, floor: number) => {
    const by = tests.filter((t) => (steps.get(t)?.get(f) ?? 99) <= 2 || (steps.get(t)?.has(f) && t.replace(/\/[^/]+$/, '') === f.replace(/\/[^/]+$/, '')));
    return Math.max(by.length, Math.min(floor, tests.filter((t) => steps.get(t)?.has(f)).length));
  };
  line('ИТОГ: вход не шаг, 2 шага + свой каталог на любом шаге', rows.map((r) => chosen(r.f, 0)));
  line('ИТОГ + добор до 10', rows.map((r) => chosen(r.f, 10)));
  for (const d of [1, 2, 3, 4]) line(`вход по именам, ${d}`, rows.map((r) => r.by[d - 1] ?? 0));
  console.log('больше всего сейчас:', [...rows].sort((a, b) => b.now - a.now).slice(0, 12).map((r) => `${r.f} ${r.now}→${r.step}`).join('; '));
}
