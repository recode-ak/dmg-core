// Запуск: cd <репо школы> && timeout 60 bun <этот файл>
// Только чтение: каталог операций чтения школы, открытых человеку, и помеченные личными поля их ответов.
const root = process.cwd();
const mod = await import(`${root}/platform/domain/src/open-school.app.ts`);
const core = await import(`${root}/node_modules/dmg-core/src/kernel/schema/json-schema.ts`);
const app = Object.values(mod).find(
  (x) => typeof x === 'object' && x !== null && 'modules' in x,
) as { modules: readonly any[] };

function walk(schema: any, path: string, out: { marked: string[]; free: string[] }) {
  if (schema === null || typeof schema !== 'object') return;
  if (schema.sensitive || schema.secret) out.marked.push(path);
  const leaf = path.split('.').at(-1) ?? '';
  if (/telegram|phone|email|contact|firstName|lastName|fullName|nickname|username|birth|city/i.test(leaf))
    out.free.push(path);
  for (const [k, s] of Object.entries(schema.properties ?? {})) walk(s, `${path}.${k}`, out);
  if (schema.items) walk(schema.items, `${path}[]`, out);
  for (const key of ['anyOf', 'oneOf', 'allOf']) for (const s of schema[key] ?? []) walk(s, path, out);
}

let count = 0;
for (const m of app.modules) {
  for (const uc of m.useCases) {
    if (uc.type !== 'query' || !uc.visible || !uc.callers.includes('user')) continue;
    count++;
    const out = { marked: [] as string[], free: [] as string[] };
    try {
      walk(core.toJsonSchema(uc.output), '', out);
    } catch (e) {
      console.log(`${m.name}.${uc.name}: схема выхода не строится — ${(e as Error).message}`);
      continue;
    }
    const uniq = (a: string[]) => [...new Set(a)].slice(0, 6).join(' ');
    console.log(`${m.name}.${uc.name} — ${uc.label} | помечено: ${uniq(out.marked) || '—'} | по имени: ${uniq(out.free) || '—'}`);
  }
}
console.log('всего', count);
