import { type CoreError, CoreErrors } from '#core/kernel/errors/core-errors';
import { serializeError } from '#core/kernel/errors/serialize-error';
import type { Result } from '#core/kernel/result/result';
import type { AppContext } from '../context';
import { ServiceUnavailable } from '../uow/repository';

/**
 * Исключение операции → отказ ответа и запись в лог (D-180):
 * `ServiceUnavailable` — `SERVICE_UNAVAILABLE` и `warn` без стека, прочее —
 * `SERVER_INTERNAL` и `error` с текстом `message`.
 */
export function caught(
  app: Pick<AppContext, 'logger'>,
  source: string,
  error: unknown,
  message: string,
): Result<never, CoreError> {
  if (error instanceof ServiceUnavailable) {
    const { stack: _stack, ...meta } = serializeError(error);
    app.logger.warn(source, error.message, meta);
    return CoreErrors.SERVICE_UNAVAILABLE.err({ service: error.service });
  }
  app.logger.error(source, message, serializeError(error));
  return CoreErrors.SERVER_INTERNAL.err();
}
