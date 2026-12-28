// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/03-schema-keywords.ts < /dev/null
// 1) какие ключевые слова JSON Schema лежат в графах образцов пакета (вход, выход,
// поля события, поля ошибки); 2) что порождают поля F.* и виды valibot;
// 3) что сравнение по JSON Schema не увидит или увидит неверно.
import * as v from 'valibot';
import { AppGraph } from '#core/graph/domain/app-graph';
import { F } from '#core/index';
import { toJsonSchema } from '#core/kernel/schema/json-schema';

const KIDS = ['items', 'additionalItems', 'additionalProperties', 'propertyNames', 'not', 'contains'];
const LISTS = ['anyOf', 'oneOf', 'allOf', 'items', 'prefixItems'];
const MAPS = ['properties', '$defs', 'definitions'];
function words(schema: any, out: Map<string, number>): void {
  if (schema === null || typeof schema !== 'object') return;
  for (const key of Object.keys(schema)) out.set(key, (out.get(key) ?? 0) + 1);
  for (const k of KIDS) if (!Array.isArray(schema[k])) words(schema[k], out);
  for (const k of LISTS) if (Array.isArray(schema[k])) for (const s of schema[k]) words(s, out);
  for (const k of MAPS) for (const s of Object.values(schema[k] ?? {})) words(s, out);
}
const show = (m: Map<string, number>) =>
  [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');

console.log('## Графы образцов');
for (const file of ['example.graph.ts', 'feed/feed-example.graph.ts', 'agent/agent-example.graph.ts']) {
  const app = (await import(`#core/testing/example/${file.replace(/\.ts$/, '')}`)).default;
  const doc = new AppGraph(app).document('0').toJSON();
  for (const [kind, field] of [['useCase', 'input'], ['useCase', 'output'], ['event', 'payload'], ['error', 'payload']]) {
    const out = new Map<string, number>();
    let n = 0;
    for (const node of doc.nodes) {
      const schema = (node.props as any)[field as string];
      if (node.kind !== kind || schema === undefined) continue;
      n += 1;
      words(schema, out);
    }
    console.log(`${file} ${kind}.${field} (схем ${n}): ${show(out)}`);
  }
}

console.log('\n## Поля и виды');
const S: Record<string, () => v.GenericSchema> = {
  'F.uuid': () => F.uuid('х'), 'F.timestamp': () => F.timestamp('х'), 'F.day': () => F.day('х'),
  'F.string': () => F.string('х'), 'F.int': () => F.int('х'), 'F.boolean': () => F.boolean('х'),
  'F.picklist': () => F.picklist(['a', 'b'], 'х'), 'F.expectedVersion': () => F.expectedVersion('х'),
  'F.sensitive': () => F.sensitive(F.string('х')), 'F.secret': () => F.secret(F.string('х')),
  'F.service': () => F.service(F.string('х')),
  'v.object': () => v.object({ a: v.string() }), 'v.looseObject': () => v.looseObject({ a: v.string() }),
  'v.strictObject': () => v.strictObject({ a: v.string() }), 'v.optional': () => v.object({ a: v.optional(v.string()) }),
  'v.optional с умолчанием': () => v.object({ a: v.optional(v.string(), 'z') }),
  'v.undefinedable': () => v.object({ a: v.undefinedable(v.string()) }),
  'v.nullable': () => v.nullable(v.string()), 'v.nullish': () => v.object({ a: v.nullish(v.string()) }),
  'v.array': () => v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(5)),
  'v.tuple': () => v.tuple([v.string(), v.number()]), 'v.record': () => v.record(v.string(), v.number()),
  'v.variant': () => v.variant('k', [v.object({ k: v.literal('a') }), v.object({ k: v.literal('b') })]),
  'v.union': () => v.union([v.string(), v.number()]), 'v.intersect': () => v.intersect([v.object({ a: v.string() }), v.object({ b: v.string() })]),
  'v.literal': () => v.literal('a'), 'v.unknown': () => v.unknown(), 'v.never': () => v.never(),
  'v.lazy': () => v.object({ a: v.lazy(() => v.string()) }),
  'v.regex': () => v.pipe(v.string(), v.regex(/^\+7/)), 'v.maxLength': () => v.pipe(v.string(), v.maxLength(5)),
  'v.maxValue': () => v.pipe(v.number(), v.maxValue(5)), 'v.check': () => v.pipe(v.string(), v.check((s) => s !== 'x')),
  'v.trim': () => v.pipe(v.string(), v.trim(), v.nonEmpty()), 'v.transform': () => v.pipe(v.string(), v.transform(Number)),
  'v.date': () => v.date(), 'v.custom': () => v.custom<string>(() => true), 'v.void': () => v.void(),
  'v.record по uuid': () => v.record(F.uuid('х'), v.string()), 'v.record по списку': () => v.record(v.picklist(['a']), v.string()),
};
for (const [name, make] of Object.entries(S)) {
  let text: string;
  try {
    const { $schema, ...rest } = toJsonSchema(make()) as any;
    text = JSON.stringify(rest);
  } catch (error) {
    text = `БРОСАЕТ: ${(error as Error).message}`;
  }
  console.log(`${name}: ${text}`);
}
console.log(`$schema: ${(toJsonSchema(v.string()) as any).$schema}`);

console.log('\n## Чего сравнение не увидит');
const same = (a: v.GenericSchema, b: v.GenericSchema) =>
  JSON.stringify(toJsonSchema(a)) === JSON.stringify(toJsonSchema(b)) ? 'схемы равны' : 'схемы разные';
console.log('object против looseObject:', same(v.object({ a: v.string() }), v.looseObject({ a: v.string() })));
console.log('добавлен v.check:', same(v.string(), v.pipe(v.string(), v.check(() => false))));
console.log('добавлен transform:', same(v.string(), v.pipe(v.string(), v.transform(Number))));
console.log('сменилось описание:', same(v.pipe(v.string(), v.description('а')), v.pipe(v.string(), v.description('б'))));
console.log('поле выхода с умолчанием — required:', JSON.stringify((toJsonSchema(v.object({ a: v.optional(v.number(), 0) })) as any).required));
