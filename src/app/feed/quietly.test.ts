import { expect, test } from 'bun:test';
import { MemoryLogger } from '#core/testing/memory-logger';
import { quiet } from './quietly';

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;

test.each(LEVELS)('quiet: %s доходит до логгера, а бросок — нет', (level) => {
  const logger = new MemoryLogger();
  quiet(logger)[level]('источник', 'слова', { app: 'shop' });
  expect(logger.records).toMatchObject([
    { level, source: 'источник', message: 'слова', meta: { app: 'shop' } },
  ]);

  logger[level] = () => {
    throw new Error('лог закрыт');
  };
  expect(() => quiet(logger)[level]('источник', 'слова')).not.toThrow();
});
