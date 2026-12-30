import { describe, expect, test } from 'bun:test';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { ConsoleLogger } from './console-logger';
import type { LogConsole, LogLevel } from './console-logger.types';

/** Подмена `console`: строки по методу. */
class FakeConsole implements LogConsole {
  readonly lines: { method: LogLevel; line: string }[] = [];
  debug = (line: string) => this.lines.push({ method: 'debug', line });
  info = (line: string) => this.lines.push({ method: 'info', line });
  warn = (line: string) => this.lines.push({ method: 'warn', line });
  error = (line: string) => this.lines.push({ method: 'error', line });
}

function writeAll(logger: ConsoleLogger): void {
  logger.debug('s', 'd');
  logger.info('s', 'i');
  logger.warn('s', 'w');
  logger.error('s', 'e');
}

describe('ConsoleLogger', () => {
  test('по умолчанию порог info: debug не пишется', () => {
    const out = new FakeConsole();
    writeAll(new ConsoleLogger({ console: out }));
    expect(out.lines.map((l) => l.method)).toEqual(['info', 'warn', 'error']);
  });

  test('порог уровня — опция конструктора', () => {
    const debug = new FakeConsole();
    writeAll(new ConsoleLogger({ level: 'debug', console: debug }));
    expect(debug.lines.map((l) => l.method)).toEqual([
      'debug',
      'info',
      'warn',
      'error',
    ]);
    const warn = new FakeConsole();
    writeAll(new ConsoleLogger({ level: 'warn', console: warn }));
    expect(warn.lines.map((l) => l.method)).toEqual(['warn', 'error']);
  });

  test('формат строки: уровень, источник, сообщение; meta — JSON в конце', () => {
    const out = new FakeConsole();
    const logger = new ConsoleLogger({ console: out });
    logger.info('todo', 'задача создана');
    logger.error('event-bus', 'сбой', { event: 'todo.task.created', n: 1 });
    expect(out.lines).toEqual([
      { method: 'info', line: '[info] todo: задача создана' },
      {
        method: 'error',
        line: '[error] event-bus: сбой {"event":"todo.task.created","n":1}',
      },
    ]);
  });

  test('перевод строки в значении meta экранирован — запись остаётся одной строкой', () => {
    const out = new FakeConsole();
    const requestId = 'r-1\nforged\r[error] подмена';
    new ConsoleLogger({ console: out }).info('s', 'm', { requestId });
    expect(out.lines).toHaveLength(1);
    expect(out.lines[0]?.line).not.toMatch(/[\r\n]/);
    expect(out.lines[0]?.line).toBe(
      `[info] s: m ${JSON.stringify({ requestId })}`,
    );
  });

  test('несериализуемая meta не роняет запись', () => {
    const out = new FakeConsole();
    const meta: Record<string, unknown> = {};
    meta.self = meta;
    new ConsoleLogger({ console: out }).warn('s', 'm', meta);
    expect(out.lines).toEqual([
      { method: 'warn', line: '[warn] s: m [meta не сериализуется]' },
    ]);
  });
});

/** Поля записи, как их напечатал логгер. */
function printed(meta: Record<string, unknown>): string {
  const out = new FakeConsole();
  new ConsoleLogger({ console: out }).error('s', 'm', meta);
  return out.lines[0]?.line.slice('[error] s: m '.length) ?? '';
}

/** Выдуманный адрес Bot API: настоящих токенов в тестах нет. */
const URL_WITH_TOKEN = 'https://api.telegram.org/bot000:FAKE-TOKEN/getMe';

/** Как сетевой отказ Bun: адрес запроса — своим полем ошибки. */
function networkError(message = 'Unable to connect'): Error {
  return Object.assign(new Error(message), {
    code: 'ConnectionRefused',
    path: URL_WITH_TOKEN,
  });
}

describe('ConsoleLogger: ошибка в полях (DISC-165)', () => {
  test('ошибка пишется через serializeError: имя, текст, стек; своих полей нет', () => {
    const error = networkError();
    const line = printed({ error, n: 1 });
    expect(JSON.parse(line)).toEqual({ error: serializeError(error), n: 1 });
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('на любой глубине объектов и массивов', () => {
    const error = networkError();
    const line = printed({ a: { b: [{ error }, error] } });
    const flat = serializeError(error);
    expect(JSON.parse(line)).toEqual({ a: { b: [{ error: flat }, flat] } });
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('cause с опасным полем — только текст причины', () => {
    const error = new TypeError('снаружи', { cause: networkError('внутри') });
    const line = printed({ error });
    expect(JSON.parse(line).error).toMatchObject({
      name: 'TypeError',
      message: 'снаружи',
      cause: 'внутри',
    });
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('AggregateError: имя и текст, вложенные ошибки своими полями не печатаются', () => {
    const error = new AggregateError([networkError()], 'все попытки');
    const line = printed({ error });
    expect(JSON.parse(line).error).toMatchObject({
      name: 'AggregateError',
      message: 'все попытки',
    });
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('свой toJSON ошибки не обходит замену — и из toJSON объекта тоже', () => {
    const error = Object.assign(networkError(), {
      toJSON: () => ({ config: { url: URL_WITH_TOKEN } }),
    });
    const line = printed({ error, box: { toJSON: () => error } });
    expect(JSON.parse(line).box.message).toBe('Unable to connect');
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('ошибка вместо meta', () => {
    const line = printed(networkError() as unknown as Record<string, unknown>);
    expect(JSON.parse(line).message).toBe('Unable to connect');
    expect(line).not.toContain('FAKE-TOKEN');
  });

  test('цикл рядом с ошибкой — прежняя пометка', () => {
    const meta: Record<string, unknown> = { error: networkError() };
    meta.self = meta;
    expect(printed(meta)).toBe('[meta не сериализуется]');
  });

  test('Date, toJSON и обычные значения — как у JSON.stringify', () => {
    const meta = {
      at: new Date('2026-12-30T00:00:00.000Z'),
      own: { toJSON: () => 'своё' },
      list: [1, null, undefined, 'a', true],
      skip: undefined,
      like: { name: 'Error', message: 'не ошибка', path: '/a' },
    };
    expect(printed(meta)).toBe(JSON.stringify(meta));
  });

  test('ошибка, на которой бросает serializeError, не забирает соседние поля', () => {
    const bare = new Error('x', { cause: Object.create(null) });
    const getter = Object.defineProperty(new Error(), 'message', {
      get: (): string => {
        throw new Error('нет');
      },
    });
    for (const error of [bare, getter]) {
      expect(printed({ error, other: 1 })).toBe(
        '{"error":"[ошибка не сериализуется]","other":1}',
      );
    }
  });
});
