import type { DefSpec, DefTexts } from '#core/kernel/def/def';
import type { AnyOperationDef } from '../contracts/operation-def.types';
import type { ProcessDef } from './process-def';

/** Куда ведёт путь: этап этого процесса или его исход — ровно одно. */
export type ProcessTarget<
  St extends string = string,
  O extends string = string,
> =
  | { readonly to: St; readonly outcome?: never }
  | { readonly outcome: O; readonly to?: never };

/** Переход из этапа: при каком условии и куда (D-156). */
export type ProcessTransition<
  St extends string = string,
  O extends string = string,
> = { readonly when: string } & ProcessTarget<St, O>;

/** Вложенный процесс и продолжение каждого его исхода. */
export type NestedProcess<
  St extends string,
  O extends string,
  NO extends string,
> = {
  readonly process: ProcessDef<string, NO>;
  readonly outcomes: { readonly [K in NoInfer<NO>]: ProcessTarget<St, O> };
};

type StageCommon<A extends string, St extends string, O extends string> = {
  readonly label: string;
  readonly description: string;
  readonly who: readonly [A, ...A[]];
  readonly next?: readonly ProcessTransition<St, O>[];
};

/**
 * Спека этапа: вне программы, только вложенный процесс или операции (со
 * вложенным или без). Вариант с операциями — последним: по нему `tsc`
 * сообщает о пустом этапе, а не советует `outside`.
 */
export type StageSpec<
  A extends string,
  St extends string,
  O extends string,
  NO extends string,
> = StageCommon<A, St, O> &
  (
    | {
        readonly outside: true;
        readonly operations?: never;
        readonly nested?: never;
      }
    | {
        readonly nested: NestedProcess<St, O, NO>;
        readonly operations?: never;
        readonly outside?: never;
      }
    | {
        readonly operations: readonly [AnyOperationDef, ...AnyOperationDef[]];
        readonly nested?: NestedProcess<St, O, NO>;
        readonly outside?: never;
      }
  );

/**
 * Спека процесса (D-156): участники, исходы и этапы. `Nest` — по ключу этапа
 * исходы его вложенного процесса.
 */
export type ProcessSpec<
  N extends string,
  A extends string,
  O extends string,
  Nest,
> = DefSpec<N> & {
  readonly actors: { readonly [K in A]: string };
  readonly outcomes: { readonly [K in O]: string };
  /**
   * Этап — часть процесса без своего Def, подробности — вложенный процесс;
   * `label` — что происходит с человеком сейчас, нужен и при одном `nested`:
   * процесс стоит в разных местах с разным смыслом.
   */
  readonly stages: {
    readonly [K in keyof Nest]: StageSpec<
      NoInfer<A>,
      NoInfer<keyof Nest & string>,
      NoInfer<O>,
      Nest[K] & string
    >;
  };
};

/** Этап в Def: списки есть всегда, вложенный — один или ключа нет. */
export type ProcessStage = {
  readonly label: string;
  readonly description: string;
  readonly who: readonly string[];
  readonly operations: readonly AnyOperationDef[];
  readonly outside: boolean;
  readonly next: readonly ProcessTransition[];
  readonly nested?: {
    readonly process: AnyProcessDef;
    readonly outcomes: Readonly<Record<string, ProcessTarget>>;
  };
};

/** Любой Def процесса — структурный тип публичных членов. */
export type AnyProcessDef = {
  readonly [K in keyof ProcessDef]: ProcessDef[K];
};

/** Сериализуемая форма этапа: участники с названиями, ссылки — именами. */
export type NormalizedStage = {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly who: readonly { readonly name: string; readonly label: string }[];
  readonly outside: boolean;
  readonly operations: readonly string[];
  readonly next: readonly ProcessTransition[];
  /** Всегда список; пустой — вложенных нет. */
  readonly nested: readonly {
    readonly process: string;
    readonly outcomes: readonly ({ readonly name: string } & ProcessTarget)[];
  }[];
};

/** Сериализуемая форма процесса: исходы и этапы списками по порядку. */
export type NormalizedProcess = DefTexts & {
  readonly dmg: 'process';
  readonly visible: boolean;
  readonly outcomes: readonly {
    readonly name: string;
    readonly label: string;
  }[];
  readonly stages: readonly NormalizedStage[];
};
