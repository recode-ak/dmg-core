// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/07-one-bad-record.ts < /dev/null
// Список, где незнакомый вид записи не рушит ответ: v.fallback на элементе. Видит ли это JSON Schema.
import * as v from 'valibot';
import { toJsonSchema } from '#core/index';

const Known = v.object({ kind: v.literal('a'), x: v.string() });
const Unknown = v.object({ kind: v.literal('unknown') });
const Records = v.array(
  v.fallback(v.variant('kind', [Known, Unknown]), { kind: 'unknown' }),
);
const res = v.safeParse(Records, [{ kind: 'a', x: '1' }, { kind: 'b', y: 2 }]);
console.log('ответ разобран:', res.success, JSON.stringify(res.output));
console.log('схема:', JSON.stringify(toJsonSchema(Records as never)));
