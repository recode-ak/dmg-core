/** Разбор аргументов `dmg-core gen <kind> <m>[.<agg>] <name> [опции]`. */
import { GenError } from './gen-error';
import { GenFlags } from './gen-flags';
import type { GenLayout } from './layout';
import { kindNames } from './naming';

export { GenError };

/**
 * Дефект поставки пакета dmg-core (нет версии зависимости в его
 * package.json): не ошибка ввода, но CLI сообщает о нём без стека.
 */
export class PackageDefectError extends Error {
  override name = 'PackageDefectError';
}

export type GenKind =
  | 'module'
  | 'aggregate'
  | 'uc'
  | 'er'
  | 'job'
  | 'dcs'
  | 'dqs';

export interface GenArgs {
  kind: GenKind;
  module: string;
  aggregate?: string;
  name?: string;
  write: boolean;
  /** Режим перевода legacy-модуля: существующие точки входа не перезаписываются. */
  adopt: boolean;
  /** Раскладка проекта (`.dmg/config.json`, `gen`) */
  layout: GenLayout;
  /**
   * Спецификаторы внешних зависимостей пакета модуля (`gen.package`): имя →
   * спецификатор; нужны `dmg-core` и `valibot` (JSON-репозитории `gen aggregate`)
   */
  dependencies?: Readonly<Record<string, string>>;
  /** `gen er --calls <модуль>.<uc>`: UC чужих модулей, которые зовёт реакция (D-43) */
  calls?: readonly CalledUc[];
  /** `gen job --schedule <расписание>`: вид расписания заготовки; нет — `dailyAt` */
  schedule?: ScheduleKind;
  /** `gen uc`: заготовка — `--as` или первое слово имени; у прочих видов нет */
  as?: UcTemplate;
}

/** Вид расписания `JobSchedule` для заготовки `gen job` */
export type ScheduleKind = 'dailyAt' | 'interval' | 'weeklyAt' | 'monthlyAt';

const SCHEDULES: readonly ScheduleKind[] = [
  'dailyAt',
  'interval',
  'weeklyAt',
  'monthlyAt',
];

/**
 * Заготовка `gen uc`: `create` — команда создания, `update` — команда над
 * существующим агрегатом, `get` — чтение одного по id, `list` — чтение списка
 */
export type UcTemplate = 'create' | 'update' | 'get' | 'list';

export const UC_TEMPLATES: readonly UcTemplate[] = [
  'create',
  'update',
  'get',
  'list',
];

/** UC чужого модуля из `--calls`: модуль и имя UC в kebab-case, как у `gen uc` */
export type CalledUc = { readonly module: string; readonly uc: string };

/** Что ожидает вид: цель (`m` или `m.agg`) и нужно ли имя. */
const SHAPE: Record<
  GenKind,
  { target: 'module' | 'aggregate'; name: boolean }
> = {
  module: { target: 'module', name: false },
  aggregate: { target: 'aggregate', name: false },
  uc: { target: 'aggregate', name: true },
  er: { target: 'aggregate', name: true },
  job: { target: 'aggregate', name: true },
  dcs: { target: 'module', name: true },
  dqs: { target: 'module', name: true },
};

/** Свои виды `dmg-core gen` — владелец `dmg-core`; каталог видов — `GenKinds` */
export const OWN_KINDS = Object.keys(SHAPE) as readonly GenKind[];

/** Подсказка своих видов; с видами поставщиков её дополняет `GenKinds` */
export const USAGE =
  'Использование: dmg-core gen <вид> <модуль>[.<агрегат>] [<имя>] [--write] ' +
  '[--dry-run] [--adopt] [--as create|update|get|list] ' +
  '[--calls <модуль>.<uc>] [--schedule <расписание>]\n' +
  `Виды: ${OWN_KINDS.join(', ')}`;

export function parseArgs(argv: readonly string[], layout: GenLayout): GenArgs {
  const { positional, write, adopt, calls, schedule, as } = GenFlags.parse(
    argv,
    USAGE,
  );
  const [kind, target, name, ...rest] = positional;
  if (kind === undefined) throw new GenError(USAGE);
  if (!(kind in SHAPE)) {
    throw new GenError(`Неизвестный вид «${kind}»\n${USAGE}`);
  }
  const shape = SHAPE[kind as GenKind];
  if (target === undefined) {
    throw new GenError(
      `Не указан ${shape.target === 'module' ? 'модуль' : 'модуль.агрегат'}\n${USAGE}`,
    );
  }

  const [module = '', aggregate, ...tail] = target.split('.');
  if (shape.target === 'aggregate') {
    if (aggregate === undefined || tail.length > 0) {
      throw new GenError(
        `Для «${kind}» цель задаётся как <модуль>.<агрегат>, получено «${target}»`,
      );
    }
  } else if (aggregate !== undefined) {
    throw new GenError(
      `Для «${kind}» указывается только имя модуля, получено «${target}»`,
    );
  }

  if (shape.name && name === undefined) {
    throw new GenError(`Для «${kind}» нужно имя (kebab-case)\n${USAGE}`);
  }
  const extra = shape.name ? rest : [name, ...rest].filter((x) => x);
  if (extra.length > 0) {
    throw new GenError(`Указан лишний аргумент «${extra[0]}»\n${USAGE}`);
  }

  const called = parseCalls(kind as GenKind, module, calls);
  const scheduled = parseSchedule(kind as GenKind, schedule);
  const template = parseAs(kind as GenKind, name, as);

  return {
    kind: kind as GenKind,
    module,
    ...(called !== undefined && { calls: called }),
    ...(scheduled !== undefined && { schedule: scheduled }),
    ...(template !== undefined && { as: template }),
    ...(aggregate !== undefined && { aggregate }),
    ...(shape.name && name !== undefined && { name }),
    write,
    adopt,
    layout,
  };
}

/** Отказ `--schedule` у вида не `job` — своего и поставщика */
export const SCHEDULE_ONLY_JOB =
  '--schedule — только у gen job: вид расписания задания';

/** Значение `--schedule`: только у `job`, один из видов `JobSchedule` */
function parseSchedule(
  kind: GenKind,
  value: string | undefined,
): ScheduleKind | undefined {
  if (value === undefined) return undefined;
  if (kind !== 'job') throw new GenError(SCHEDULE_ONLY_JOB);
  const found = SCHEDULES.find((s) => s === value);
  if (found === undefined) {
    throw new GenError(
      `--schedule: ожидается ${SCHEDULES.slice(0, -1).join(', ')} или ${SCHEDULES.at(-1)}, получено «${value}»`,
    );
  }
  return found;
}

/** Отказ `--as` у вида не `uc` — своего и поставщика */
export const AS_ONLY_UC = '--as — только у gen uc: какую заготовку создать';

/**
 * Заготовка `gen uc`: `--as`, без него — первое слово имени (`create`, `get`,
 * `list`), прочие имена — `update`.
 */
function parseAs(
  kind: GenKind,
  name: string | undefined,
  value: string | undefined,
): UcTemplate | undefined {
  if (kind !== 'uc') {
    if (value !== undefined) throw new GenError(AS_ONLY_UC);
    return undefined;
  }
  const word = value ?? name?.split('-')[0];
  const found = UC_TEMPLATES.find((t) => t === word);
  if (found === undefined && value !== undefined) {
    throw new GenError(
      `--as: ожидается create, update, get или list, получено «${value}»`,
    );
  }
  return found ?? 'update';
}

/** Отказ `--calls` у вида не `er` — своего и поставщика */
export const CALLS_ONLY_ER =
  '--calls — только у gen er: UC чужого модуля зовёт реакция';

/** Значения `--calls`: только у `er`, форма `<модуль>.<uc>`, модуль чужой */
function parseCalls(
  kind: GenKind,
  module: string,
  values: readonly string[],
): CalledUc[] | undefined {
  if (values.length === 0) return undefined;
  if (kind !== 'er') throw new GenError(CALLS_ONLY_ER);
  const seen = new Map<string, string>();
  return values.map((value) => {
    const [called = '', uc = '', ...tail] = value.split('.');
    if (called === '' || uc === '' || tail.length > 0) {
      throw new GenError(
        `--calls: ожидается <модуль>.<uc>, получено «${value}»`,
      );
    }
    if (called === module) {
      throw new GenError(
        `--calls: «${called}» — свой модуль; UC своего модуля реакция не зовёт — операция домена (D-43)`,
      );
    }
    if (TAKEN_IN_REACT.includes(uc)) {
      throw new GenError(
        `--calls: UC «${uc}» — имя занято в react заготовки; вызов — руками`,
      );
    }
    const def = kindNames('uc', uc).defName;
    const before = seen.get(def);
    if (before === value) {
      throw new GenError(`--calls: «${value}» указан дважды`);
    }
    if (before !== undefined) {
      throw new GenError(
        `--calls: ${def} — у ${before} и ${value}; одно имя Def в реакции — по одному вызову`,
      );
    }
    seen.set(def, value);
    return { module: called, uc };
  });
}

/** Имена в `react` заготовки (`ok`, параметры): переменная вызова их затенила бы */
const TAKEN_IN_REACT = ['ok', 'caller', 'trace'];
