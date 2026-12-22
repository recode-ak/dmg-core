import { Def } from '#core/kernel/def/def';
import type {
  NormalizedProcess,
  NormalizedStage,
  ProcessSpec,
  ProcessStage,
  ProcessTarget,
} from './process-def.types';

export type {
  AnyProcessDef,
  NestedProcess,
  NormalizedProcess,
  NormalizedStage,
  ProcessSpec,
  ProcessStage,
  ProcessTarget,
  ProcessTransition,
  StageSpec,
} from './process-def.types';

/** Спека после `define`: проверенные литералы уже не нужны. */
type AnyProcessSpec<N extends string, O extends string> = ProcessSpec<
  N,
  string,
  O,
  Record<string, string>
>;

/**
 * Цель по полям: в форму не должны попасть лишние ключи автора, их порядок и
 * ключ со значением `undefined` — читатель различает цель по наличию ключа.
 */
function targetOf(target: ProcessTarget): ProcessTarget {
  return target.to === undefined
    ? { outcome: target.outcome }
    : { to: target.to };
}

/**
 * Процесс — путь людей, манифест в своём файле; `label` — название пути
 * (D-168). Этапы — в порядке ключей, начало — первый. Проверок в `define`
 * нет, как у `AppDef`: нарушения ищет `arch:check`.
 */
export class ProcessDef<
  N extends string = string,
  O extends string = string,
> extends Def<N> {
  readonly dmg = 'process';
  /** Участники пути: ключ — имя, значение — название. */
  readonly actors: Readonly<Record<string, string>>;
  /** Чем путь может закончиться. */
  readonly outcomes: { readonly [K in O]: string };
  readonly stages: Readonly<Record<string, ProcessStage>>;

  protected constructor(spec: AnyProcessSpec<N, O>) {
    super(spec);
    this.actors = spec.actors;
    this.outcomes = spec.outcomes;
    this.stages = Object.fromEntries(
      Object.entries(spec.stages).map(([name, s]) => [
        name,
        {
          label: s.label,
          description: s.description,
          who: s.who,
          operations: s.operations ?? [],
          outside: s.outside ?? false,
          next: s.next ?? [],
          ...(s.nested === undefined ? {} : { nested: s.nested }),
        },
      ]),
    );
  }

  static define<
    const N extends string,
    const A extends string,
    const O extends string,
    const Nest,
  >(spec: ProcessSpec<N, A, O, Nest>): ProcessDef<N, O> {
    return new ProcessDef<N, O>(spec as unknown as AnyProcessSpec<N, O>);
  }

  normalize(): NormalizedProcess {
    return {
      dmg: this.dmg,
      ...this.texts(),
      visible: this.visible,
      outcomes: Object.entries<string>(this.outcomes).map(([name, label]) => ({
        name,
        label,
      })),
      stages: Object.entries(this.stages).map(
        ([name, stage]): NormalizedStage => {
          // Имя `process` в коде домена запрещено: сборка клиента ищет `process.`.
          const nested = stage.nested === undefined ? [] : [stage.nested];
          return {
            name,
            label: stage.label,
            description: stage.description,
            who: stage.who.map((actor) => ({
              name: actor,
              // `toString` — тоже имя участника: метод прототипа не подпись.
              label: Object.hasOwn(this.actors, actor)
                ? (this.actors[actor] ?? actor)
                : actor,
            })),
            outside: stage.outside,
            operations: stage.operations.map((op) => op.name),
            next: stage.next.map((t) => ({ when: t.when, ...targetOf(t) })),
            nested: nested.map(({ process: inner, outcomes }) => ({
              process: inner.name,
              outcomes: Object.entries(outcomes).map(([outcome, target]) => ({
                name: outcome,
                ...targetOf(target),
              })),
            })),
          };
        },
      ),
    };
  }
}
