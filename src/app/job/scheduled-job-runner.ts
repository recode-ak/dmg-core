import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { Trace } from '#core/kernel/trace/trace';
import type { Clock, Logger } from '../context';
import type { JobRunRepo } from './job-run-repo';
import type { JobSchedulePlanner } from './job-schedule-planner';
import type { JobRunApi } from './job-scheduler';

/** Стартовая задержка по умолчанию: не конкурировать с кодом запуска приложения. */
export const DEFAULT_START_DELAY_MS = 3 * 60_000;

/** Зависимости раннера одного задания. */
export type ScheduledJobRunnerDeps = {
  readonly module: AnyModuleDef;
  readonly job: AnyJobDef;
  readonly api: JobRunApi;
  readonly planner: JobSchedulePlanner;
  /** Хранилище моментов прогонов (переживание перезагрузки — на приложении). */
  readonly store: JobRunRepo;
  /** Часы приложения: раннер читает только их (D-34). */
  readonly clock: Clock;
  readonly logger: Logger;
  /** Задержка первого прогона после старта (мс), по умолчанию 3 минуты. */
  readonly startDelayMs?: number;
};

/** Наибольшая задержка таймера: дольше — срабатывает сразу. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Источник записей раннера в логгере. */
const SOURCE = 'job-runner';

/**
 * D-71: владеет жизнью одного задания — читает историю, считает следующий
 * запуск, прогоняет через `runJob`, ждёт записи `lastRunAt` и армит следующий.
 * `stop()` ждёт идущий прогон с записью истории (D-149).
 * @see docs/guides/job.md
 */
export class ScheduledJobRunner {
  private readonly deps: ScheduledJobRunnerDeps;
  private readonly startDelayMs: number;

  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Номер запуска: план и взвод прежнего `start()` после `stop()` не армят. */
  private epoch = 0;
  private started = false;
  /** Чтение истории и первый взвод текущего запуска. */
  private planning: Promise<void> | undefined;
  /** Последний прогон с записью истории (идущий или завершённый). */
  private running: Promise<void> | undefined;

  constructor(deps: ScheduledJobRunnerDeps) {
    this.deps = deps;
    this.startDelayMs = deps.startDelayMs ?? DEFAULT_START_DELAY_MS;
  }

  /**
   * Запускает задание по расписанию: история читается асинхронно, взвод —
   * после чтения. Повторный вызов игнорируется.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.epoch++;
    this.planning = this.plan(this.epoch).catch(this.failed);
  }

  /**
   * Останавливает задание: снимает таймер, новых прогонов нет; разрешается
   * после идущего прогона и записи его истории. Повтор — без ошибки.
   */
  async stop(): Promise<void> {
    this.started = false;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.planning;
    await this.running;
  }

  private get job(): AnyJobDef {
    return this.deps.job;
  }

  private isRunAtStart(): boolean {
    const schedule = this.job.schedule;
    return schedule.kind === 'interval' && schedule.runAtStart === true;
  }

  private live(epoch: number): boolean {
    return this.started && this.epoch === epoch;
  }

  /** Первый взвод по истории; история не читается — план «без истории». */
  private async plan(epoch: number): Promise<void> {
    let lastRun: Timestamp | undefined;
    try {
      lastRun = await this.deps.store.getLastRunAt(this.job.name);
    } catch (err) {
      this.warn('История прогонов не читается', String(err));
    }
    if (!this.live(epoch)) return;
    const current = this.deps.clock();

    // runAtStart без истории: первый прогон через стартовую задержку
    if (lastRun === undefined && this.isRunAtStart()) {
      this.arm(this.startDelayMs, epoch);
      return;
    }

    const next = this.deps.planner.nextRunAfter(
      this.job.schedule,
      lastRun ?? current,
    );

    if (next <= current) {
      // Misfire: упущенный запуск — один догоняющий прогон
      this.arm(this.startDelayMs, epoch);
    } else {
      this.arm(next - current, epoch);
    }
  }

  private arm(delayMs: number, epoch: number): void {
    // Таймер дольше 2^31−1 мс (≈ 24,8 суток) срабатывает сразу: длинная
    // задержка — перевзводом по частям, а не прогоном.
    if (delayMs > MAX_TIMER_MS) {
      this.timer = setTimeout(
        () => this.arm(delayMs - MAX_TIMER_MS, epoch),
        MAX_TIMER_MS,
      );
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      // Таймер снимает `stop()`, взвод — только после прогона: здесь прогон
      // один; завершённый остаётся разрешённым обещанием — `stop()` не ждёт.
      this.running = this.runOnce(epoch).catch(this.failed);
    }, delayMs);
  }

  private async runOnce(epoch: number): Promise<void> {
    try {
      const res = await this.deps.api.runJob(
        this.deps.module,
        this.job,
        Trace.forJob(this.job),
      );
      if (!res.ok) this.warn('Ошибка прогона', res.error.code);
    } catch (err) {
      this.warn('Ошибка прогона', String(err));
    }
    // lastRunAt фиксируем и при ошибке: рестарт не должен зацикливать догон
    try {
      await this.deps.store.setLastRunAt(this.job.name, this.deps.clock());
    } catch (err) {
      this.warn('История прогонов не пишется', String(err));
    }
    if (this.live(epoch)) {
      const next = this.deps.planner.nextRunAfter(
        this.job.schedule,
        this.deps.clock(),
      );
      this.arm(Math.max(0, next - this.deps.clock()), epoch);
    }
  }

  /**
   * Сбой часов или расписания при взводе: задание до `start()` не взведено,
   * но `stop()` не отказывает (D-149) — отказ ловится у источника.
   */
  private readonly failed = (err: unknown): void => {
    this.warn('Сбой планирования', String(err));
  };

  /**
   * Предупреждение раннера; сбой самого лога глотается — писать его некуда,
   * а задание должно жить: запись истории и перевзвод идут дальше.
   */
  private warn(what: string, detail: string): void {
    try {
      this.deps.logger.warn(
        SOURCE,
        `${what} job '${this.job.name}': ${detail}`,
      );
    } catch {
      // лог недоступен
    }
  }
}
