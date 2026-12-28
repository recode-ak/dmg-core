import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { SystemCaller } from '#core/kernel/caller/caller';
import type { DomainError } from '#core/kernel/errors/error';
import { ok, type Result } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { ModuleDeps } from '../context';
import { OperationFromDef } from '../operation/operation-from-def';
import type { OperationRun } from '../oplog/operation-run';
import { runLogged } from '../system/run-logged';
import { Lock } from '../uow/lock';
import type { UnitOfWork } from '../uow/unit-of-work';

/** Итог прогона: сколько записей обработано и сколько сорвалось. */
export type JobReport = { readonly processed: number; readonly failed: number };

type Step<T> = (item: T, uow: UnitOfWork) => Promise<Result<void, DomainError>>;

/** Прогон Job: его след и обход записей (своя UoW на запись, API-06). */
export type JobRun = {
  readonly trace: Trace;
  forEach<T>(items: readonly T[], step: Step<T>): Promise<JobReport>;
};

/**
 * Реализация Job по Def (API-05). Наследник пишет `run`: пройти записи через
 * `job.forEach` — у каждой своя UoW, сбой записи не прерывает обход (API-06).
 * Вызывающий — `SystemCaller` без человека; прогон — одна запись лога
 * операций, пустой прогон — без записи (D-135). Одно задание одновременно
 * идёт один раз (на экземпляр): второй вызов ждёт идущий и идёт сам.
 * @see docs/guides/job.md
 */
export abstract class JobFromDef<
  D extends AnyJobDef,
  R extends ModuleDeps,
> extends OperationFromDef<D, R> {
  /** Вызывающий операций задания и его вызовов UC (`this.call`). */
  protected readonly caller: SystemCaller;
  /** Прогоны этого задания — по одному (D-164, уточнение R-135). */
  private readonly oneAtATime = new Lock();

  /**
   * `module` — Def модуля-владельца (передаёт `ModuleFromDef`); Job не из
   * его `jobs` — исключение.
   */
  constructor(def: D, resolve: R, module: AnyModuleDef) {
    super(def, resolve, module, 'job');
    this.caller = new SystemCaller(this.ref);
  }

  protected abstract run(job: JobRun): Promise<JobReport>;

  /**
   * Один прогон со следом вызывающего (`Trace.forJob` — свой `runId`): след —
   * причина и `correlationId` всех его событий. Сбой вне записей
   * (загрузка) — `SERVER_INTERNAL` или `SERVICE_UNAVAILABLE` + лог (D-180).
   * Пустой прогон в лог не пишется
   * (`isIdleRun`, D-135). Идёт прежний прогон — дожидается его конца с любым
   * исходом и идёт сам: начатый раньше повода мог его не увидеть.
   */
  handle(trace: Trace): Promise<Result<JobReport, DomainError>> {
    return this.oneAtATime.run(() => this.journaledRun(trace));
  }

  private journaledRun(trace: Trace): Promise<Result<JobReport, DomainError>> {
    const call = { input: null, caller: this.caller, trace };
    return this.journal(
      call,
      (run) => {
        const job: JobRun = {
          trace,
          forEach: (items, step) => this.forEach(items, step, trace, run),
        };
        return runLogged(this.resolve.app, this.def.name, async () =>
          ok(await this.run(job)),
        );
      },
      'full',
      isIdleRun,
    );
  }

  private async forEach<T>(
    items: readonly T[],
    step: Step<T>,
    trace: Trace,
    run: OperationRun,
  ): Promise<JobReport> {
    let failed = 0;
    for (const item of items) {
      const res = await runLogged(this.resolve.app, this.def.name, () =>
        this.commitStep(item, step, trace, run),
      );
      if (!res.ok) failed++;
    }
    return { processed: items.length - failed, failed };
  }

  private async commitStep<T>(
    item: T,
    step: Step<T>,
    trace: Trace,
    run: OperationRun,
  ): Promise<Result<void, DomainError>> {
    const uow = run.track(this.createUow(trace));
    const res = await step(item, uow);
    if (!res.ok) return res;
    const committed = await uow.commit();
    return committed.ok ? ok() : committed;
  }
}

/**
 * Пустой прогон (D-135): успех, обрабатывать было нечего, сбоев нет. Записей
 * агрегатов и событий тогда нет: UoW прогона — только у записей обхода.
 * Частый Job без работы не забивает лог; прогон, обработавший записи,
 * пишется, даже если ничего не изменил, — шаг мог сделать работу мимо UoW
 * (порт уведомлений).
 */
function isIdleRun(result: Result<JobReport, DomainError>): boolean {
  return result.ok && result.value.processed === 0 && result.value.failed === 0;
}
