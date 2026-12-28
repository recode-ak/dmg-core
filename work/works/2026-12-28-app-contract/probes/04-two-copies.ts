// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/04-two-copies.ts < /dev/null
// Пакет договора в двух копиях (в package.json пакетов монорепо разошлись теги):
// домен зовёт Def из одной копии, сборка подключает модуль из другой. Содержание одно и то же.
import * as v from 'valibot';
import { ModuleFacades } from '#core/app/facade/module-facades';
import { ModuleFacade } from '#core/app/facade/module-facade';
import { DefIndex } from '#core/graph/def-index';
import { AggregateDef, allowAll, BaseEntityFields, ErrorDef, F, ModuleDef, UseCaseDef } from '#core/index';

const copy = () => {
  const aggregate = AggregateDef.define({
    name: 'item', label: 'Вещь', description: 'Вещь.', state: v.object(BaseEntityFields),
    events: {}, errors: ErrorDef.define('ITEM', {}),
  });
  const uc = UseCaseDef.define({
    name: 'act', label: 'Дело', description: 'Дело.', type: 'query', callers: ['system'],
    aggregate, policy: allowAll, input: v.object({}), output: v.object({ x: F.string('Икс') }), errors: [],
  });
  const module = ModuleDef.define({
    name: 'stock', label: 'Склад', description: 'Склад.', external: true, dependsOn: [],
    aggregates: [aggregate], useCases: [uc], reactions: [], jobs: [],
  });
  return { uc, module };
};
const domain = copy();
const assembly = copy();
const facades = new ModuleFacades([new ModuleFacade({ def: assembly.module } as never) as never]);
await facades
  .call(domain.uc as never, {} as never, {} as never, {} as never)
  .catch((e: Error) => console.log('вызов:', e.message));
console.log('DefIndex.moduleOf(UC другой копии):', DefIndex.from([assembly.module]).moduleOf(domain.uc));
