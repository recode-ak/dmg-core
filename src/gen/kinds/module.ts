/**
 * `gen module <m>` — домен модуля (naming.md §2, D-42). Фасада нет: это
 * рантайм-граница, его тип пишется руками по потребителю.
 */
import { join } from 'node:path';
import type { GenArgs } from '../cli';
import { toPascal } from '../naming';
import type { GenPlan } from '../plan';

export function planDomainModule(args: GenArgs): GenPlan {
  const { module: m } = args;
  const P = toPascal(m);
  const dir = args.layout.domainDir(m);

  const moduleSrc = `import { ModuleDef } from 'dmg-core';
// gen:defs:imports

export const ${P}ModuleDef = ModuleDef.define({
  name: '${m}',
  label: 'TODO: название модуля',
  description: 'TODO: что делает модуль',
  dependsOn: [
    // gen:defs:dependsOn
  ],
  aggregates: [
    // gen:defs:aggregates
  ],
  useCases: [
    // gen:defs:useCases
  ],
  reactions: [
    // gen:defs:reactions
  ],
  jobs: [
    // gen:defs:jobs
  ],
});
`;

  // Контракт пополняется руками: что видно снаружи — решение автора.
  const contractSrc = `/**
 * Контракт модуля ${m} (D-45) — вход для остального кода: паспорт модуля,
 * Def внешних операций, события и ошибки. Ar, Policy, DCS/DQS, ArDef и
 * схемы entity сюда не входят.
 */

/** Кто: сборка приложения и \`dependsOn\` других модулей. Зачем: паспорт модуля. */
export { ${P}ModuleDef } from './${m}.module';
`;

  const indexSrc = `// API домена модуля ${m} для своего пакета реализации (включая контракт).

export * from './contract';
// gen:exports
`;

  // Теста паспорта нет: декларацию держат тип, arch:check и снимок (D-126).
  return {
    files: [
      { path: join(dir, `${m}.module.ts`), content: moduleSrc },
      { path: join(dir, 'contract.ts'), content: contractSrc },
      { path: join(dir, 'index.ts'), content: indexSrc },
    ],
    edits: [],
  };
}
