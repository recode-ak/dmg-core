import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { AppContext } from '../context';
import { caught } from './caught';

/**
 * Прогон системной операции (ER, Job): отказ и исключение пишутся в лог —
 * вызвать её некому, иначе сбой пропал бы молча. Исключение — через
 * `caught`: `SERVICE_UNAVAILABLE` или `SERVER_INTERNAL`.
 */
export async function runLogged<T>(
  app: AppContext,
  source: string,
  operation: () => Promise<Result<T, DomainError>>,
): Promise<Result<T, DomainError>> {
  try {
    const res = await operation();
    if (!res.ok) {
      app.logger.error(source, `Отказ: ${res.error.code}`, {
        error: res.error,
      });
    }
    return res;
  } catch (error) {
    return caught(app, source, error, 'Непредвиденный сбой');
  }
}
