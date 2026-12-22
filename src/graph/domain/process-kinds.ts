import * as v from 'valibot';
import type { GraphKinds } from '../kind-registry.types';

/** Имя поставщика процессов (D-156): есть в графе приложения, только если `def.processes` не пуст. */
export const PROCESS_PROVIDER = 'dmg-core-process';

const named = v.strictObject({ name: v.string(), label: v.string() });

// «Ровно одно из `to` и `outcome`» схема не требует: смысл процесса проверяет
// `arch:check`, а граф строится и по сломанному Def.
const target = {
  to: v.optional(v.string()),
  outcome: v.optional(v.string()),
};

export const PROCESS_SCHEMA = v.strictObject({
  outcomes: v.array(named),
  stages: v.array(v.string()),
});

export const PROCESS_STAGE_SCHEMA = v.strictObject({
  who: v.array(named),
  outside: v.boolean(),
  operations: v.array(v.string()),
  next: v.array(v.strictObject({ when: v.string(), ...target })),
  nested: v.array(
    v.strictObject({
      process: v.string(),
      outcomes: v.array(v.strictObject({ name: v.string(), ...target })),
    }),
  ),
});

/** Виды узлов и рёбер процессов; свойства — имена относительно приложения. */
export const PROCESS_KINDS: GraphKinds = {
  nodes: [
    {
      kind: 'process',
      label: 'Процесс',
      description: 'Путь людей: исходы и этапы по порядку, первый — начало.',
      props: PROCESS_SCHEMA,
    },
    {
      kind: 'processStage',
      label: 'Этап процесса',
      description:
        'Этап пути: участники, операции, переходы и вложенный процесс.',
      partOfParent: true,
      props: PROCESS_STAGE_SCHEMA,
    },
  ],
  edges: [
    {
      kind: 'performs',
      label: 'Выполняет',
      description: 'Этап выполняется операцией.',
      impact: 'depends',
    },
    {
      kind: 'nests',
      label: 'Вкладывает процесс',
      description: 'Этап вкладывает другой процесс.',
      impact: 'depends',
    },
  ],
};
