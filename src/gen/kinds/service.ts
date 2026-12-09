/** `gen dcs|dqs <m> <topic>` — доменные сервисы модуля (naming.md §2). */
import { join } from 'node:path';
import type { GenArgs } from '../cli';
import { kindNames } from '../naming';
import type { GenPlan } from '../plan';

const NOTES = {
  dcs: '// TODO: операции над несколькими агрегатами; возвращают Result (DOM-06)',
  dqs: '// TODO: вычисления на чтение поверх агрегатов; без мутаций (DOM-07)',
} as const;

export function planDomainService(args: GenArgs): GenPlan {
  const kind = args.kind as 'dcs' | 'dqs';
  const topic = args.name ?? '';
  const { className, fileName } = kindNames(kind, topic);
  const dir = args.layout.domainDir(args.module);
  const base = fileName.replace(/\.ts$/, '');

  const src = `export class ${className} {
  ${NOTES[kind]}
}
`;

  // Теста-заготовки нет: у пустого класса нет сценария; тест пишется с
  // первой веткой решения (testing.md §3 «DCS / DQS»).
  return {
    files: [{ path: join(dir, fileName), content: src }],
    edits: [
      {
        path: join(dir, 'index.ts'),
        marker: '// gen:exports',
        line: `export { ${className} } from './${base}';`,
      },
    ],
  };
}
