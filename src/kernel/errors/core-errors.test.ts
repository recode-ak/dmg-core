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
      ['SERVICE_REFUSED', 'conflict'],
      ['SERVER_INTERNAL', 'internal'],
    ]);
  });

  it.each([
    ['UNAUTHORIZED', 'Вызов не разрешён'],
    ['INPUT_VALIDATION', 'Некорректные данные'],
    ['ACCESS_DENIED', 'Доступ запрещён'],
    ['SERVICE_REFUSED', 'Сейчас это сделать нельзя'],
  ] as const)(
    '%s читает вызвавший: без слов об устройстве, label прежний',
    (code, label) => {
      expect(CoreErrors[code].label).toBe(label);
      expect(CoreErrors[code].description).not.toMatch(
        /полит|схем|callers|`personal`/i,
      );
    },
  );

  // Отказ сервиса, которого приложение на прежнем ядре не знает, оно читает
  // как «не сделано» (SERVICE_REFUSED): код, после которого дело может быть
  // записано, — только вида `internal`. Знает это автор кода, отсюда таблица.
  it('не internal, но дело может быть записано — только REQUEST_CONFLICT', () => {
    const outcomes: Record<keyof typeof CoreErrors, 'refused' | 'maybe-done'> =
      {
        UNAUTHORIZED: 'refused',
        DELEGATION_DENIED: 'refused',
        INPUT_VALIDATION: 'refused',
        ACCESS_DENIED: 'refused',
        OUTPUT_VALIDATION: 'refused',
        // Часть может быть записана (D-15), но повтор доводит.
        VERSION_CONFLICT: 'refused',
        OPERATION_NOT_FOUND: 'refused',
        REQUEST_CONFLICT: 'maybe-done',
        SERVICE_UNAVAILABLE: 'maybe-done',
        SERVICE_REFUSED: 'refused',
        SERVER_INTERNAL: 'maybe-done',
      };
    const risky = Object.values(CoreErrors)
      .filter((d) => d.kind !== 'internal')
      .map((d) => d.code as keyof typeof CoreErrors)
      .filter((code) => outcomes[code] !== 'refused');

    expect(risky).toEqual(['REQUEST_CONFLICT']);
  });

  // Один текст на все отказы: читает и гость, и заместитель, поэтому без
  // совета, «ты» и «вы»; подробности разработчику — в справочнике.
  it('UNAUTHORIZED: короткий текст, который можно показать человеку', () => {
    expect(CoreErrors.UNAUTHORIZED.description).toBe('Действие недоступно.');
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
