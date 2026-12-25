// bun run work/works/2026-12-25-secret-refused-input/probes/refused-input.ts
import * as v from 'valibot';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { F } from '#core/kernel/fields/fields';
import { TaskArDef } from '#core/testing/example/platform/domain/todo/index';
import { Admission } from '#core/app/use-case/admission';
import { RecordMask } from '#core/app/oplog/record-mask';

const uc = (input: any) => UseCaseDef.define({ name: 'accept', label: 'Приём', description: 'Проба.', type: 'command', aggregate: TaskArDef, callers: ['user'], policy: allowAll, input, output: v.object({}), errors: [] } as any) as any;
const run = (name: string, schema: any, input: unknown) => {
  const def = uc(schema);
  const r = Admission.input(def, input) as any;
  const rec: any = RecordMask.of(def, (m) => console.log('  warn', m)).apply({ input, result: r.ok ? { ok: true, output: {} } : { ok: false, error: r.error } } as any);
  const line = JSON.stringify({ input: rec.input, result: rec.result });
  console.log(name, '| ok =', r.ok, '| УТЕЧКА =', line.includes('СЕКРЕТ'), '\n   ', line);
};
const Text = F.secret(v.string());
run('1 незнакомое поле, object', v.object({ part: v.number(), text: Text }), { part: 1, txt: 'СЕКРЕТ' });
run('1б незнакомое поле, strict', v.strictObject({ part: v.number(), text: Text }), { part: 1, txt: 'СЕКРЕТ' });
run('1в незнакомое, секрет необязателен', v.object({ part: v.number(), text: v.optional(Text) }), { part: 1, txt: 'СЕКРЕТ' });
run('2 не в то поле, число', v.object({ part: v.number(), text: Text }), { part: 'СЕКРЕТ', text: 'x' });
run('2б не в то поле, picklist', v.object({ part: v.picklist(['a', 'b']), text: Text }), { part: 'СЕКРЕТ', text: 'x' });
run('3 ключ record под меткой', v.object({ files: F.secret(v.record(v.string(), v.pipe(v.string(), v.url()))) }), { files: { 'СЕКРЕТ': 'не адрес' } });
run('3б метка в ключе record', v.object({ files: v.record(F.secret(v.string()), v.pipe(v.string(), v.url())) }), { files: { 'СЕКРЕТ': 'не адрес' } });
run('4 вход не объект', v.object({ text: Text }), 'СЕКРЕТ');
run('5 sensitive, незнакомое', v.object({ text: F.sensitive(v.string()) }), { txt: 'СЕКРЕТ' });
