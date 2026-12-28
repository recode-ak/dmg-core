import { describe, expect, test } from 'bun:test';
import type { Command } from '#core/domain/contracts/command';
import { type Caller, UserCaller } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { ErrorKind } from '#core/kernel/errors/error';
import { ok } from '#core/kernel/result/result';
import type {
  SerializedError,
  SerializedResult,
} from '#core/kernel/result/serialized-result.types';
import { Trace } from '#core/kernel/trace/trace';
import {
  CompleteTaskUcDef,
  GetTaskUcDef,
  TaskErrors,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import { RemoveUserUcDef } from '#core/testing/example/platform/domain/users/index';
import { type LogRecord, MemoryLogger } from '#core/testing/memory-logger';
import { OWNER, TASK, taskRow } from '../app.fixture';
import { type CommandTransport, ModuleApi } from './module-api';

const REQ = Trace.fromRequest({ requestId: 'r-1' });
const caller = new UserCaller({ uuid: OWNER });

type Sent = { module: string; command: Command; caller: Caller };

/** Wire-транспорт: запоминает отправленное и отвечает `answer` (простые данные). */
function transport(
  sent: Sent[],
  answer: SerializedResult = ok(taskRow(TASK)),
): CommandTransport {
  return {
    send: async (module, command, caller) => {
      sent.push({ module, command, caller });
      return answer;
    },
  };
}

function api(logs: LogRecord[] = []) {
  return new ModuleApi(TodoModuleDef, transport([]), new MemoryLogger(logs));
}

describe('ModuleApi.dispatch', () => {
  test('команда — по адресу модуля из Def, Ok ответа как есть', async () => {
    const sent: Sent[] = [];
    const todo = new ModuleApi(
      TodoModuleDef,
      transport(sent),
      new MemoryLogger(),
    );
    const command = GetTaskUcDef.command({ taskId: TASK });

    const res = await todo.dispatch(command, caller, REQ);

    expect(res).toEqual(ok(taskRow(TASK)));
    expect(sent).toEqual([{ module: 'todo', command, caller }]);
  });

  test('ошибка ответа восстанавливается по Def UC', async () => {
    const error = TaskErrors.NOT_FOUND.err({ taskId: TASK });
    const wire = overJson(GetTaskUcDef.serializeResult(error));
    const todo = new ModuleApi(
      TodoModuleDef,
      transport([], wire),
      new MemoryLogger(),
    );

    const res = await todo.dispatch(
      GetTaskUcDef.command({ taskId: TASK }),
      caller,
      REQ,
    );

    expect(res).toEqual(error);
  });

  test('команда UC другого модуля — ошибка типа', () => {
    const wrong = () =>
      api().dispatch(
        // @ts-expect-error removeUser — UC модуля users
        RemoveUserUcDef.command({ userId: OWNER }),
        caller,
        REQ,
      );
    expect(wrong).toBeFunction();
  });
});

describe('ModuleApi.restore', () => {
  const command = CompleteTaskUcDef.command({ taskId: TASK });

  test('Ok и ошибка контракта UC восстанавливаются, без warn', () => {
    const logs: LogRecord[] = [];
    const todo = api(logs);
    const error = TaskErrors.ALREADY_DONE.err();
    const wire = overJson(CompleteTaskUcDef.serializeResult(error));

    expect(todo.restore(command, { ok: true, value: {} })).toEqual(ok({}));
    expect(todo.restore(command, wire)).toEqual(error);
    expect(logs).toEqual([]);
  });

  test('незнакомый отказ — SERVICE_REFUSED без полей сервиса, warn с обоими кодами', () => {
    const logs: LogRecord[] = [];
    const wire: SerializedResult = {
      ok: false,
      error: {
        code: 'ALIEN_CODE',
        kind: 'conflict',
        payload: { phone: '+7 701 000' },
      },
    };

    const res = api(logs).restore(command, wire);

    expect(res).toEqual(
      CoreErrors.SERVICE_REFUSED.err({ service: 'todo', code: 'ALIEN_CODE' }),
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]?.level).toBe('warn');
    expect(logs[0]?.source).toBe('todo.completeTask');
    expect(logs[0]?.message).toContain('ALIEN_CODE');
    expect(logs[0]?.message).toContain('SERVICE_REFUSED');
    expect(logs[0]?.meta).toEqual({ code: 'ALIEN_CODE', kind: 'conflict' });
    const seen = JSON.stringify([res, logs]);
    expect(seen).not.toContain('701');
    expect(seen).not.toContain('phone');
  });

  test('знакомый отказ с другими полями — SERVICE_REFUSED с прежним кодом, warn', () => {
    const logs: LogRecord[] = [];
    const wire: SerializedResult = {
      ok: false,
      error: { code: 'TASK_NOT_FOUND', kind: 'not_found', payload: {} },
    };

    expect(api(logs).restore(command, wire)).toEqual(
      CoreErrors.SERVICE_REFUSED.err({
        service: 'todo',
        code: 'TASK_NOT_FOUND',
      }),
    );
    expect(logs[0]?.level).toBe('warn');
    expect(logs[0]?.message).toContain('TASK_NOT_FOUND');
  });

  test.each([
    ['незнакомый сбой', { code: 'STORE_BROKEN', kind: 'internal' }],
    ['незнакомый вид', { code: 'ALIEN_CODE', kind: 'teapot' as ErrorKind }],
    [
      'базовый отказ ядра с чужими полями',
      {
        code: 'REQUEST_CONFLICT',
        kind: 'conflict',
        payload: { requestId: 'r', reason: 'done_before' },
      },
    ],
    [
      'знакомый код, но сервис назвал его сбоем',
      { code: 'TASK_NOT_FOUND', kind: 'internal', payload: {} },
    ],
  ] satisfies [string, SerializedError][])(
    '%s — SERVER_INTERNAL и warn с исходным кодом',
    (_, error) => {
      const logs: LogRecord[] = [];

      expect(api(logs).restore(command, { ok: false, error })).toEqual(
        CoreErrors.SERVER_INTERNAL.err(),
      );
      expect(logs).toHaveLength(1);
      expect(logs[0]?.level).toBe('warn');
      expect(logs[0]?.message).toContain(error.code);
    },
  );

  test('SERVER_INTERNAL с сервера — как есть, без warn', () => {
    const logs: LogRecord[] = [];
    const wire = overJson(
      CompleteTaskUcDef.serializeResult(CoreErrors.SERVER_INTERNAL.err()),
    );

    expect(api(logs).restore(command, wire)).toEqual(
      CoreErrors.SERVER_INTERNAL.err(),
    );
    expect(logs).toEqual([]);
  });
});

function overJson(value: unknown): SerializedResult {
  return JSON.parse(JSON.stringify(value));
}
