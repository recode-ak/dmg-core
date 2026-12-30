import { describe, expect, it } from 'bun:test';
import { JsonFile } from '#core/app/storage/json-file';
import { type OperationRef, SystemCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import {
  GetTaskUcDef,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/contract';
import { TaskArDef } from '#core/testing/example/platform/domain/todo/testing';
import {
  RemoveUserUcDef,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import { expectOk, TestWorld, testUuid, useTempDir } from '#core/testing/index';
import type { AppUser } from '../../platform/kernel/app-user';
import { App } from './app';

// Сценарий через модули на мире тестов: сборка учебного приложения над
// портами мира, люди по ключу, задачи — севом снимков в файл сборки.
// Удаление исполнителя доходит до реакции todo — `settled()` ждёт её без
// пауз и без ручного `delivered()`.

const dir = useTempDir('example-world-');
const admin: OperationRef = { kind: 'useCase', module: 'admin', name: 'purge' };
const req = (): Trace => Trace.fromRequest({ requestId: crypto.randomUUID() });
const persons = { olga: { name: 'Ольга' }, aliya: { name: 'Алия' } };
const BREAD = testUuid('task:bread');

function world() {
  return TestWorld.create({
    app: (ports) =>
      new App(
        {
          mode: 'test',
          dataDir: dir().path,
          users: Object.keys(persons).map((key) => testUuid(key)),
        },
        ports,
      ),
    at: Date.UTC(2026, 9, 1),
    persons,
    seed: async (w) => {
      const rows = w.rows(TaskArDef, [
        {
          uuid: BREAD,
          ownerId: w.person('olga').uuid,
          title: 'Хлеб',
          status: 'open',
          assignment: {
            assigneeId: w.person('aliya').uuid,
            assignedAt: w.time('T-2d'),
          },
          createdAt: w.time('T-3d'),
          updatedAt: w.time('T-2d'),
          version: 1,
        },
      ]);
      await new JsonFile(dir().file('tasks.json')).write(rows);
    },
    start: (app) => app.start(),
    caller: async (app, uuid) =>
      expectOk(await app.callers.resolve(uuid, req())),
  });
}

describe('учебное приложение на мире тестов', () => {
  it.each(['settled', 'stop'] as const)(
    'удаление исполнителя: после %s() задача без исполнителя',
    async (wait) => {
      const w = await world();
      try {
        const olga = await w.as('olga');
        expectOk(
          await w.app.api.dispatch(
            UsersModuleDef,
            RemoveUserUcDef.command({ userId: w.person('aliya').uuid }),
            new SystemCaller<AppUser>(admin),
            req(),
          ),
        );

        await w[wait]();

        const task = expectOk(
          await w.app.api.dispatch(
            TodoModuleDef,
            GetTaskUcDef.command({ taskId: BREAD }),
            new SystemCaller<AppUser>(admin, olga),
            req(),
          ),
        );
        expect(task.assignment).toBeUndefined();
      } finally {
        await w.stop();
      }
    },
  );
});
