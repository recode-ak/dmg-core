import type { Timestamp } from '#core/kernel/time/timestamp';

/**
 * Порт истории прогонов (D-71): момент последнего прогона по имени задания.
 * Планировщик по нему считает первый запуск и догон упущенного и ждёт записи
 * (D-149) — файловое хранилище пишет через `JsonFile`. Время — `Timestamp`
 * (D-34), хранилище со строковыми датами конвертирует на своей границе.
 * @see docs/guides/job.md
 */
export type JobRunRepo = {
  getLastRunAt(jobName: string): Promise<Timestamp | undefined>;

  setLastRunAt(jobName: string, at: Timestamp): Promise<void>;
};

/** История прогонов в памяти: рестарт процесса её забывает (D-71). */
export class MemoryJobRunRepo implements JobRunRepo {
  private readonly lastRuns = new Map<string, Timestamp>();

  async getLastRunAt(jobName: string): Promise<Timestamp | undefined> {
    return this.lastRuns.get(jobName);
  }

  async setLastRunAt(jobName: string, at: Timestamp): Promise<void> {
    this.lastRuns.set(jobName, at);
  }
}
