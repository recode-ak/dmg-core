import { describe, expect, test } from 'bun:test';
import { TEST_NOW } from './app-context';
import { TaskEvents } from './example/platform/domain/todo/task/task.events';
import { testEnvelope } from './test-envelope';
import { testUuid } from './test-uuid';

const payload = { taskId: testUuid(1), ownerId: testUuid(2) };

describe('testEnvelope', () => {
  test('конверт события: имя и поля по Def, метаданные теста', () => {
    const envelope = testEnvelope(TaskEvents.completed, payload);

    expect(envelope).toEqual({
      name: TaskEvents.completed.name,
      payload,
      eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      occurredAt: TEST_NOW,
      aggregateId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      cause: { kind: 'request', requestId: 'r-1' },
      correlationId: 'c-1',
    });
  });

  test('у каждого вызова свой eventId', () => {
    const ids = [1, 2, 3].map(
      () => testEnvelope(TaskEvents.completed, payload).eventId,
    );

    expect(new Set(ids).size).toBe(3);
  });

  test('поля не по схеме — исключение с путями, без значений', () => {
    const bad = { taskId: 'секрет-не-uuid', ownerId: testUuid(2) };

    const call = () => testEnvelope(TaskEvents.completed, bad);

    expect(call).toThrow(
      `testEnvelope: ${TaskEvents.completed.name} — поля не по схеме: taskId`,
    );
    expect(call).not.toThrow('секрет');
  });

  test('пропущенное поле и чужой тип — ошибка tsc и исключение', () => {
    expect(() =>
      // @ts-expect-error поле пропущено
      testEnvelope(TaskEvents.completed, { taskId: testUuid(1) }),
    ).toThrow('ownerId');
    expect(() =>
      // @ts-expect-error тип поля чужой
      testEnvelope(TaskEvents.completed, { taskId: 1, ownerId: testUuid(2) }),
    ).toThrow('taskId');
  });
});
