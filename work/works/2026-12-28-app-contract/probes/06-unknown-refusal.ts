// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/06-unknown-refusal.ts < /dev/null
// Что приложение знает о незнакомом ответе: код, вид и payload на проводе — и что отдаёт restoreResult.
// Провод собран руками: это то, что HttpCommandTransport передаёт в ModuleApi.restore.
import * as v from 'valibot';
import { ModuleApi } from '#core/app/client/module-api';
import {
  AggregateDef,
  allowAll,
  BaseEntityFields,
  ErrorDef,
  ModuleDef,
  UseCaseDef,
} from '#core/index';

const Errors = ErrorDef.define('ITEM', {
  TAKEN: { kind: 'conflict', label: 'Занято', description: 'Занято.' },
});
const item = AggregateDef.define({
  name: 'item', label: 'Вещь', description: 'Вещь.',
  state: v.object(BaseEntityFields), events: {}, errors: Errors,
});
const act = UseCaseDef.define({
  name: 'act', label: 'Дело', description: 'Дело.', type: 'command',
  aggregate: item, policy: allowAll, callers: ['user', 'system'],
  input: v.object({}), output: v.object({}), errors: [Errors.TAKEN],
});
const stock = ModuleDef.define({
  name: 'stock', label: 'Склад', description: 'Склад.', external: true,
  dependsOn: [], aggregates: [item], useCases: [act], reactions: [], jobs: [],
});

const CASES: [string, { code: string; kind: string; payload?: unknown }][] = [
  ['новый отказ', { code: 'ITEM_FROZEN', kind: 'conflict' }],
  ['прежний отказ, другой payload', { code: 'ITEM_TAKEN', kind: 'conflict', payload: { by: 'им' } }],
  ['незнакомый сбой: новая ошибка ядра', { code: 'STORE_BROKEN', kind: 'internal' }],
  ['REQUEST_CONFLICT с новой причиной', { code: 'REQUEST_CONFLICT', kind: 'conflict', payload: { requestId: 'r', reason: 'done_before' } }],
  ['REQUEST_CONFLICT executed — знакомый', { code: 'REQUEST_CONFLICT', kind: 'conflict', payload: { requestId: 'r', reason: 'executed' } }],
];
for (const [title, error] of CASES) {
  const logs: unknown[] = [];
  const logger = { warn: (...a: unknown[]) => logs.push(a) } as never;
  const api = new ModuleApi(stock, {} as never, logger);
  const res = api.restore(act.command({}), { ok: false, error } as never);
  console.log(`${title}: на проводе ${error.code}/${error.kind} → ${res.ok ? 'Ok' : `${res.error.code}/${res.error.kind}`}; в журнале ${JSON.stringify(logs)}`);
}
