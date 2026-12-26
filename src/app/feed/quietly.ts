import type { Logger } from '../context';

/** Логгер бросил — писать некуда, а события ждать не должны. */
export function quietly(say: () => void): void {
  try {
    say();
  } catch {}
}

/** Тот же логгер, но не бросает. */
export function quiet(logger: Logger): Logger {
  return {
    debug: (...args) => quietly(() => logger.debug(...args)),
    info: (...args) => quietly(() => logger.info(...args)),
    warn: (...args) => quietly(() => logger.warn(...args)),
    error: (...args) => quietly(() => logger.error(...args)),
  };
}
