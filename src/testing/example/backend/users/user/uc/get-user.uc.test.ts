import { beforeEach, describe, expect, it } from 'bun:test';
import { ModuleFacades } from '#core/app/facade/module-facades';
import {
  type Caller,
  type OperationRef,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import {
  type UserState,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/index';
import type { ExampleUser } from '#core/testing/example/platform/kernel/app-user';
import { expectErr, expectOk, testAppContext } from '#core/testing/index';
import { UserRepoFake } from '../user.repo.fake';
import { GetUserUc } from './get-user.uc';

// Query для других модулей (system) и человека: ответ — «активна ли учётная
// запись», а не state; человеку — по праву canView (сам или администратор),
// системный вызов проходит без Policy.

const ACTIVE = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const OTHER = '1f2e3d4c-5b6a-4978-8a1b-2c3d4e5f6a7b';
const REMOVED = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const T0 = Date.UTC(2026, 9, 1);
const REQ = Trace.fromRequest({ requestId: 'r-1' });

const from: OperationRef = {
  kind: 'useCase',
  module: 'todo',
  name: 'assignTask',
};
const as = (uuid: string) =>
  new UserCaller<ExampleUser>({ uuid, hasRole: () => false });
const person = as(ACTIVE);
const system = new SystemCaller(from, person);

const row = (uuid: string, status: 'active' | 'removed'): UserState => ({
  uuid,
  status,
  createdAt: T0,
  updatedAt: T0,
  version: 0,
});

let users: UserRepoFake;
let ctx: ReturnType<typeof testAppContext>;
let uc: GetUserUc;

beforeEach(() => {
  users = new UserRepoFake().seed(
    row(ACTIVE, 'active'),
    row(REMOVED, 'removed'),
  );
  ctx = testAppContext({ at: T0 });
  uc = new GetUserUc(
    { app: ctx.app, facades: new ModuleFacades(), users },
    UsersModuleDef,
  );
});

const get = (userId: string, caller: Caller<ExampleUser> = system) =>
  uc.handle({ userId }, caller, REQ);

describe('GetUserUc', () => {
  it('активная учётная запись — active: true', async () => {
    expect(expectOk(await get(ACTIVE))).toEqual({
      userId: ACTIVE,
      active: true,
    });
  });

  // Вызов по умолчанию — системный с человеком без роли (о другом): Policy
  // не применяется, право решил вызывающий (D-58).
  it('удалённая учётная запись — active: false; системный вызов о другом — без Policy', async () => {
    expect(expectOk(await get(REMOVED))).toEqual({
      userId: REMOVED,
      active: false,
    });
  });

  it('нет пользователя — USER_NOT_FOUND', async () => {
    const missing = crypto.randomUUID();
    expect(expectErr(await get(missing), 'USER_NOT_FOUND').payload).toEqual({
      userId: missing,
    });
  });

  it('пользователь без роли о другом — ACCESS_DENIED правилом canView', async () => {
    expect(
      expectErr(await get(ACTIVE, as(OTHER)), 'ACCESS_DENIED').payload,
    ).toMatchObject({ rule: 'canView' });
  });
});
