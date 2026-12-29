import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { Clock, Logger } from '../context';
import { Lock } from '../uow/lock';
import { type JobRunRepo, MemoryJobRunRepo } from './job-run-repo';
import { JobSchedulePlanner } from './job-schedule-planner';
import type { JobRunApi, JobScheduler } from './job-scheduler';
import { ScheduledJobRunner } from './scheduled-job-runner';

/** Зависимости планировщика в текущем процессе (D-71). */
export type InProcJobSchedulerDeps = {
  /** Исполнитель прогона — `runJob` приложения. */
  readonly api: JobRunApi;
  /** Def подключённых модулей: задания берутся из их `jobs`. */
  readonly modules: readonly AnyModuleDef[];
  /** Часы приложения (D-34). */
  readonly clock: Clock;
  readonly logger: Logger;
  /** История прогонов; по умолчанию — память, до рестарта процесса. */
  readonly store?: JobRunRepo;
  /** Задержка первого прогона после старта, мс (по умолчанию 3 минуты). */
  readonly startDelayMs?: number;
};

/** Источник записей планировщика в логгере. */
const SOURCE = 'job-scheduler';

/**
 * Планировщик заданий в текущем процессе (D-71): на каждое задание из `jobs`
 * модулей — свой `ScheduledJobRunner`; история прогонов — по имени задания.
 * Прогоны одного планировщика идут по одному (D-164).
 * @see docs/guides/job.md
 */
export class InProcJobScheduler implements JobScheduler {
  private readonly api: JobRunApi;
  private readonly modules: readonly AnyModuleDef[];
  private readonly clock: Clock;
  private readonly logger: Logger;
  private readonly store: JobRunRepo;
  private readonly startDelayMs: number | undefined;

  /** Одна на все задания: прогоны по одному (D-164). */
  private readonly queue = new Lock();
  private runners: ScheduledJobRunner[] = [];
  private started = false;
  /** Остановка, которая ещё не разрешилась: `start()` до неё — ошибка. */
  private stopping: Promise<void> | undefined;

  constructor(deps: InProcJobSchedulerDeps) {
    this.api = deps.api;
    this.modules = deps.modules;
    this.clock = deps.clock;
    this.logger = deps.logger;
    this.store = deps.store ?? new MemoryJobRunRepo();
    this.startDelayMs = deps.startDelayMs;
  }

  /** Запускает задания всех модулей по расписанию. */
  start(): void {
    if (this.stopping !== undefined) {
      throw new Error(
        'Планировщик ещё останавливается: дождитесь остановки (await stop()) перед start()',
      );
    }
    if (this.started) {
      throw new Error(
        'Планировщик уже запущен: вызовите stop() перед повторным start()',
      );
    }

    const tasks = this.tasks();
    this.started = true;

    const planner = new JobSchedulePlanner();

    for (const { module, job } of tasks) {
      this.logger.info(
        SOURCE,
        `Зарегистрирован job '${job.name}' (${describeSchedule(job)}): ${job.label}`,
      );

      const runner = new ScheduledJobRunner({
        module,
        job,
        api: this.api,
        planner,
        store: this.store,
        clock: this.clock,
        logger: this.logger,
        queue: this.queue,
        startDelayMs: this.startDelayMs,
      });
      runner.start();
      this.runners.push(runner);
    }
  }

  /**
   * Останавливает все задания: новых прогонов нет, стоящие в очереди не
   * начинаются; разрешается после идущего прогона и записи его истории
   * (D-149). Повтор до разрешения — то же обещание.
   */
  stop(): Promise<void> {
    if (this.stopping !== undefined) return this.stopping;
    const runners = this.runners;
    this.runners = [];
    this.started = false;
    const stopping = Promise.all(runners.map((r) => r.stop()))
      .then(() => {})
      .finally(() => {
        this.stopping = undefined;
      });
    this.stopping = stopping;
    return stopping;
  }

  /**
   * После сдвига часов приложения прогоняет наступившие задания по одному, в
   * порядке Def; пропущенных окон несколько — прогон один. Ждёт прогонов и
   * записи истории (её сбой — только `warn`), не реакций. Отказ, исключение и
   * `failed > 0` — одним исключением в конце; не запущен — исключение. Из
   * самого задания не звать — зависнет.
   * @see docs/guides/job.md
   */
  async runDueJobs(): Promise<void> {
    if (!this.started) {
      throw new Error(
        'Планировщик не запущен: runDueJobs() — после start() и до stop()',
      );
    }
    const { runners } = this;
    await Promise.all(runners.map((r) => r.planned()));
    const outcomes = await Promise.all(
      runners.map(async (r) => ({ name: r.name, failure: await r.runDue() })),
    );
    const failed = outcomes.filter((o) => o.failure !== undefined);
    if (failed.length > 0) {
      throw new Error(
        `Задания после сдвига часов: ${failed.map((o) => `'${o.name}': ${o.failure}`).join('; ')}`,
      );
    }
  }

  /** Пары «модуль — задание»; повтор имени задания — ошибка конфигурации. */
  private tasks(): { module: AnyModuleDef; job: AnyJobDef }[] {
    const owners = new Map<string, string>();
    const tasks: { module: AnyModuleDef; job: AnyJobDef }[] = [];

    for (const module of this.modules) {
      for (const job of module.jobs) {
        const owner = owners.get(job.name);
        if (owner !== undefined) {
          throw new Error(
            `Задание '${job.name}' объявлено и в модуле ${owner}, и в модуле ${module.name}: имена заданий должны быть уникальны (история прогонов — по имени)`,
          );
        }
        owners.set(job.name, module.name);
        tasks.push({ module, job });
      }
    }

    return tasks;
  }
}

/** Человекочитаемое описание расписания для логов. */
function describeSchedule(job: AnyJobDef): string {
  const schedule = job.schedule;
  switch (schedule.kind) {
    case 'interval':
      return schedule.alignUtc
        ? `каждые ${schedule.intervalMs}мс по сетке UTC`
        : `интервал ${schedule.intervalMs}мс`;
    case 'dailyAt':
      return `ежедневно ${pad(schedule.hour)}:${pad(schedule.minute)} UTC`;
    case 'weeklyAt':
      return `еженедельно пн-вс[${schedule.weekday}] ${pad(schedule.hour)}:${pad(schedule.minute)} UTC`;
    case 'monthlyAt':
      return `ежемесячно ${schedule.day}-го ${pad(schedule.hour)}:${pad(schedule.minute)} UTC`;
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
