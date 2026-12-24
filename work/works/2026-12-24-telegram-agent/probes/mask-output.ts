// Запуск из корня репо: bun work/works/2026-12-24-telegram-agent/probes/mask-output.ts
// Вопрос: годится ли маска лога (значение «как пришло») для ответа операции (значение после схемы).
import * as v from 'valibot';
import { F } from '#core/kernel/fields/fields';
import { SensitiveMask } from '#core/kernel/schema/sensitive-mask';
const m = new SensitiveMask();
const o = v.object({ phone: F.sensitive(F.string('Телефон')), name: F.string('Имя') });
const piped = v.pipe(o, v.transform((x) => `${x.name}: ${x.phone}`));
for (const [n, s, val] of [['object', o, { phone: '1', name: 'a' }], ['transform to string', piped, 'a: 1'], ['extra key', o, { phone: '1', name: 'a', tel: '1' }], ['union', v.union([o, v.object({ k: F.string('к') })]), { k: 'x' }]] as const)
  console.log(n, JSON.stringify(m.apply(s as never, val)));
