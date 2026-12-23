import { describe, expect, it } from 'bun:test';
import { CoreErrors } from './core-errors';

describe('CoreErrors', () => {
  it('базовые ошибки ядра с закреплёнными кодами и kind', () => {
    const pairs = Object.values(CoreErrors).map((d) => [d.code, d.kind]);
    expect(pairs).toEqual([
      ['UNAUTHORIZED', 'unauthorized'],
      ['DELEGATION_DENIED', 'unauthorized'],
      ['INPUT_VALIDATION', 'validation'],
      ['ACCESS_DENIED', 'access'],
      ['OUTPUT_VALIDATION', 'internal'],
      ['VERSION_CONFLICT', 'conflict'],
      ['OPERATION_NOT_FOUND', 'not_found'],
      ['REQUEST_CONFLICT', 'conflict'],
      ['SERVICE_UNAVAILABLE', 'internal'],
      ['SERVER_INTERNAL', 'internal'],
    ]);
  });

  it.each([
    ['UNAUTHORIZED', 'Вызов не разрешён'],
    ['INPUT_VALIDATION', 'Некорректные данные'],
    ['ACCESS_DENIED', 'Доступ запрещён'],
  ] as const)(
    '%s читает вызвавший: без слов об устройстве, label прежний',
    (code, label) => {
      expect(CoreErrors[code].label).toBe(label);
      expect(CoreErrors[code].description).not.toMatch(
        /полит|схем|callers|`personal`/i,
      );
    },
  );

  // Один текст на все отказы: совет обязан быть верен каждому (В3).
  it('UNAUTHORIZED: совет гостю, заместителю и остальным', () => {
    expect(CoreErrors.UNAUTHORIZED.description).toBe(
      'Операция закрыта для того, кто её вызвал. Гостю нужно назвать себя: операции для вошедших откроются, служебные — нет. Заместителю закрыты личные операции, а с доступом только на чтение — и все изменения. В остальных случаях операция не для вас: обычно она служебная.',
    );
  });

  it('ACCESS_DENIED несёт правило и denyMessage', () => {
    const error = CoreErrors.ACCESS_DENIED.make({
      rule: 'todo.owner',
      denyMessage: 'Только автор задачи',
    });
    expect(error.payload.rule).toBe('todo.owner');
  });

  it('UNAUTHORIZED несёт вид вызывающего и сужение заместителя (D-43, D-89)', () => {
    const error = CoreErrors.UNAUTHORIZED.make({ callerKind: 'guest' });
    expect(error.payload).toEqual({ callerKind: 'guest' });
    expect(Object.keys(CoreErrors.UNAUTHORIZED.payload.entries)).toEqual([
      'callerKind',
      'reason',
    ]);
    CoreErrors.UNAUTHORIZED.make({
      callerKind: 'system',
      // @ts-expect-error `calls` проверяет тип — `from` в отказе не нужен
      from: 'notes.notifyTodo',
    });
  });

  it('OPERATION_NOT_FOUND несёт адрес: модуль и имя UC (D-49)', () => {
    const error = CoreErrors.OPERATION_NOT_FOUND.make({
      module: 'todo',
      uc: 'archiveTask',
    });
    expect(error.payload).toEqual({ module: 'todo', uc: 'archiveTask' });
  });

  it('REQUEST_CONFLICT несёт requestId и причину (D-56)', () => {
    const error = CoreErrors.REQUEST_CONFLICT.make({
      requestId: 'r-1',
      reason: 'in_progress',
    });
    expect(error.payload).toEqual({ requestId: 'r-1', reason: 'in_progress' });
    CoreErrors.REQUEST_CONFLICT.make({ requestId: 'r-1', reason: 'executed' });
    // @ts-expect-error причина — только input, in_progress или executed
    CoreErrors.REQUEST_CONFLICT.make({ requestId: 'r-1', reason: 'other' });
  });

  it('INPUT_VALIDATION несёт список проблем', () => {
    const error = CoreErrors.INPUT_VALIDATION.make({
      issues: [{ path: 'title', message: 'обязательно' }],
    });
    expect(error.payload.issues).toHaveLength(1);
  });
});
