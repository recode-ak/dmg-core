import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { AppContext, Logger } from '../context';
import { caught } from './caught';

/**
 * Прогон системной операции (ER, Job): отказ и исключение пишутся в лог —
 * вызвать её некому, иначе сбой пропал бы молча. Исключение — через
 * `caught`: `SERVICE_UNAVAILABLE` или `SERVER_INTERNAL`. `repeat` — повтор
 * после отказа, уже записанного в лог: всё идёт `info`, об исходе скажет
 * вызывающий.
 */
export async function runLogged<T>(
  app: AppContext,
  source: string,
  operation: () => Promise<Result<T, DomainError>>,
  repeat = false,
): Promise<Result<T, DomainError>> {
  const logger = repeat ? asInfo(app.logger) : app.logger;
  try {
    const res = await operation();
    if (!res.ok) {
      logger.error(source, `Отказ: ${res.error.code}`, {
        error: res.error,
      });
    }
    return res;
  } catch (error) {
    return caught({ logger }, source, error, 'Непредвиденный сбой');
  }
}

/** Тот же лог, где `warn` и `error` — `info`. */
function asInfo(logger: Logger): Logger {
  const info: Logger['info'] = (source, message, meta) =>
    logger.info(source, message, meta);
  return {
    debug: (source, message, meta) => logger.debug(source, message, meta),
    info,
    warn: info,
    error: info,
  };
}
