import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { AppContext, Logger } from '../context';
import { caught } from './caught';

/**
 * Прогон системной операции (ER, Job): отказ и исключение пишутся в лог —
 * вызвать её некому, иначе сбой пропал бы молча. Исключение — через
 * `caught`: `SERVICE_UNAVAILABLE` или `SERVER_INTERNAL`. `causes` — причины,
 * уже попавшие в лог прежними попытками: та же идёт `info`, новая — `error`,
 * первая — как обычно.
 */
export async function runLogged<T>(
  app: AppContext,
  source: string,
  operation: () => Promise<Result<T, DomainError>>,
  causes?: Set<string>,
): Promise<Result<T, DomainError>> {
  const logger =
    causes === undefined ? app.logger : unrepeated(app.logger, causes);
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

/** Тот же лог, где отказы разложены по причинам; `causes` пополняется. */
function unrepeated(logger: Logger, causes: Set<string>): Logger {
  const refusal =
    (first: 'warn' | 'error'): Logger['warn'] =>
    (source, message, meta) => {
      const cause = causeOf(message, meta);
      const again = causes.size > 0 ? 'error' : first;
      const level = causes.has(cause) ? 'info' : again;
      causes.add(cause);
      logger[level](source, message, meta);
    };
  return {
    debug: (source, message, meta) => logger.debug(source, message, meta),
    info: (source, message, meta) => logger.info(source, message, meta),
    warn: refusal('warn'),
    error: refusal('error'),
  };
}

/** По чему причины различаются; не бросает: бросок подменил бы отказ. */
function causeOf(message: string, meta: unknown): string {
  try {
    // Стек меняется от места вызова, причина — та же.
    return JSON.stringify([message, meta], (key, value) =>
      key === 'stack' ? undefined : value,
    );
  } catch {
    return message;
  }
}
