import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { Trace } from '#core/kernel/trace/trace';
import type { Clock, Logger } from '../context';
import type { Lock } from '../uow/lock';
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
  /** Очередь прогонов, общая для заданий одного планировщика (D-164). */
  readonly queue: Lock;
  /** Задержка первого прогона после старта (мс), по умолчанию 3 минуты. */
  readonly startDelayMs?: number;
};

/** Прогон дольше этого держит очередь заметно: предупреждение в лог (D-164). */
export const LONG_RUN_WARN_MS = 10 * 60_000;

/** Наибольшая задержка таймера: дольше — срабатывает сразу. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Источник записей раннера в логгере. */
const SOURCE = 'job-runner';

/**
 * D-71: владеет жизнью одного задания — читает историю, считает следующий
 * запуск, прогоняет через `runJob` в общей очереди `queue` (D-164), ждёт записи
 * `lastRunAt` и армит следующий. `stop()` ждёт идущий прогон с записью истории
 * (D-149); стоящий в очереди не начинается.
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
  /** Прогон в очереди или идущий, с записью истории; исход — чем сорван. */
  private running: Promise<string | undefined> | undefined;
  /** `running` ещё стоит в очереди: второй прогон не нужен. */
  private queued = false;
  /**
   * Срок следующего прогона по часам приложения; у идущего — следующее окно
   * после его начала. До первого взвода — нет.
   */
  private dueAt: Timestamp | undefined;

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
    this.queued = false;
    this.planning = this.plan(this.epoch).catch((err) => {
      this.failed(err);
    });
  }

  /** Разрешается, когда история прочитана и срок задания известен. */
  async planned(): Promise<void> {
    await this.planning;
  }

  /**
   * Часы приложения сдвинуты (`InProcJobScheduler.runDueJobs`): срок наступил —
   * прогон сразу, тем же путём, что по таймеру; нет — таймер заново на остаток.
   * Разрешается после прогона, стоящего или идущего; исход — чем он сорван.
   */
  async runDue(): Promise<string | undefined> {
    const { dueAt } = this;
    if (this.started && !this.queued && dueAt !== undefined) {
      if (dueAt <= this.deps.clock()) {
        this.clearTimer();
        this.fire(this.epoch);
      } else if (this.timer !== undefined) {
        this.clearTimer();
        this.arm(dueAt, this.epoch);
      }
    }
    return this.running;
  }

  /**
   * Останавливает задание: снимает таймер, новых прогонов нет — и стоящий в
   * очереди не начнётся; разрешается после идущего прогона и записи его
   * истории. Повтор — без ошибки.
   */
  async stop(): Promise<void> {
    this.started = false;
    this.clearTimer();
    await this.planning;
    await this.running;
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  get name(): string {
    return this.job.name;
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
    // До чтения истории: от этого момента считает окно `runDue()`.
    const startedAt = this.deps.clock();
    let lastRun: Timestamp | undefined;
    try {
      lastRun = await this.deps.store.getLastRunAt(this.job.name);
    } catch (err) {
      this.warn('История прогонов не читается', String(err));
    }
    if (!this.live(epoch)) return;
    // Срок и задержка — от одного чтения часов: таймеры заданий с общим
    // сроком взведены вровень, а не вразнобой.
    const current = this.deps.clock();
    // runAtStart без истории и упущенный запуск (misfire, один догоняющий
    // прогон) — через стартовую задержку, одну на все задания.
    const first = lastRun === undefined && this.isRunAtStart();
    const next = first
      ? current
      : this.deps.planner.nextRunAfter(this.job.schedule, lastRun ?? current);
    if (next <= current) {
      this.dueAt = startedAt + this.startDelayMs;
      this.wait(this.startDelayMs, epoch);
    } else {
      this.dueAt = next;
      this.wait(next - current, epoch);
    }
    // Для `runDue()` окно считается от момента `start()`: сдвиг часов во время
    // чтения истории его не отодвигает и не съедает. Таймера это не касается.
    // Первый прогон `runAtStart` окна не ждёт — только стартовую задержку.
    const opened = this.deps.planner.nextRunAfter(
      this.job.schedule,
      lastRun ?? startedAt,
    );
    if (!first && opened > startedAt && opened < this.dueAt) {
      this.dueAt = opened;
    }
  }

  /** Срок `dueAt` и таймер до него. */
  private arm(dueAt: Timestamp, epoch: number): void {
    this.dueAt = dueAt;
    this.wait(Math.max(0, dueAt - this.deps.clock()), epoch);
  }

  private wait(delayMs: number, epoch: number): void {
    // Таймер дольше 2^31−1 мс (≈ 24,8 суток) срабатывает сразу: длинная
    // задержка — перевзводом по частям, а не прогоном.
    if (delayMs > MAX_TIMER_MS) {
      this.timer = setTimeout(
        () => this.wait(delayMs - MAX_TIMER_MS, epoch),
        MAX_TIMER_MS,
      );
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.fire(epoch);
    }, delayMs);
  }

  /**
   * Ставит прогон в очередь. Место у задания одно: таймер взводится только
   * после прогона, `runDue()` стоящему второго не добавляет.
   */
  private fire(epoch: number): void {
    this.queued = true;
    const run = this.deps.queue
      .run(() => this.runOnce(epoch))
      .catch(this.failed)
      .finally(() => {
        if (this.running === run) this.running = undefined;
      });
    this.running = run;
  }

  /** Прогон, дождавшийся очереди: после `stop()` не начинается. */
  private async runOnce(epoch: number): Promise<string | undefined> {
    if (!this.live(epoch)) {
      this.log('info', `Прогон job '${this.job.name}' не начат: остановка`);
      return undefined;
    }
    this.queued = false;
    this.dueAt = this.next();
    const longRun = setTimeout(this.onLongRun, LONG_RUN_WARN_MS);
    let failure: string | undefined;
    try {
      failure = await this.runAndRecord();
    } finally {
      clearTimeout(longRun);
    }
    // Уже стоит ещё один прогон (`runDue`) — таймер взведёт он.
    if (this.live(epoch) && !this.queued) {
      const missed = this.dueAt;
      this.arm(this.next(), epoch);
      // Часы сдвинули во время прогона, а `runDue()` ещё не звали: окно
      // остаётся сроком — его прогонит `runDue()`. Таймер взведён по новым.
      if (missed !== undefined && missed <= this.deps.clock()) {
        this.dueAt = missed;
      }
    }
    return failure;
  }

  /** Ближайший запуск расписания после текущего момента. */
  private next(): Timestamp {
    return this.deps.planner.nextRunAfter(this.job.schedule, this.deps.clock());
  }

  /**
   * Что происходит, когда прогон перешёл порог: очередь ждёт его, в лог —
   * предупреждение (D-164).
   */
  private readonly onLongRun = (): void => {
    this.log(
      'warn',
      `Прогон job '${this.job.name}' идёт дольше ${LONG_RUN_WARN_MS / 60_000} мин: остальные задания ждут`,
    );
  };

  /** Прогон и запись истории; возвращает, чем прогон сорван. */
  private async runAndRecord(): Promise<string | undefined> {
    let failure: string | undefined;
    try {
      const res = await this.deps.api.runJob(
        this.deps.module,
        this.job,
        Trace.forJob(this.job),
      );
      if (!res.ok) {
        failure = res.error.code;
        this.warn('Ошибка прогона', failure);
      } else if (res.value.failed > 0) {
        failure = `не записано ${res.value.failed}`;
      }
    } catch (err) {
      failure = String(err);
      this.warn('Ошибка прогона', failure);
    }
    // lastRunAt фиксируем и при ошибке: рестарт не должен зацикливать догон
    try {
      await this.deps.store.setLastRunAt(this.job.name, this.deps.clock());
    } catch (err) {
      this.warn('История прогонов не пишется', String(err));
    }
    return failure;
  }

  /**
   * Сбой часов или расписания при взводе: задание до `start()` не взведено,
   * но `stop()` не отказывает (D-149) — отказ ловится у источника.
   */
  private readonly failed = (err: unknown): string => {
    this.warn('Сбой планирования', String(err));
    return String(err);
  };

  private warn(what: string, detail: string): void {
    this.log('warn', `${what} job '${this.job.name}': ${detail}`);
  }

  /**
   * Запись раннера в лог; сбой самого лога глотается — писать его некуда,
   * а задание должно жить: запись истории и перевзвод идут дальше.
   */
  private log(level: 'info' | 'warn', message: string): void {
    try {
      this.deps.logger[level](SOURCE, message);
    } catch {
      // лог недоступен
    }
  }
}
