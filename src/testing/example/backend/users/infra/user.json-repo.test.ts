import { describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  UserAr,
  type UserState,
} from '#core/testing/example/platform/domain/users/index';
import { RepoContract, useTempDir } from '#core/testing/index';
import { testUuid } from '#core/testing/test-uuid';
import type { UserRepo } from '../user/user.repo';
import { UserRepoFake } from '../user/user.repo.fake';
import { UserJsonRepo } from './user.json-repo';

const T0 = Date.UTC(2026, 9, 1);
const active = (uuid: string): UserState => ({
  uuid,
  status: 'active',
  createdAt: T0,
  updatedAt: T0,
  version: 0,
});

describe('UserJsonRepo: посев', () => {
  const files = useTempDir('user-json-repo-seed-');
  const [ANNA, BORIS] = [testUuid(1), testUuid(2)];

  it('файла нет — посев читается и первая запись кладёт весь список', async () => {
    const path = join(files().path, 'users.json');
    const repo = new UserJsonRepo(path, [active(ANNA), active(BORIS)]);

    const anna = await repo.findById(ANNA);
    expect(anna?.isActive()).toBe(true);
    expect(existsSync(path)).toBe(false);
    if (!anna) return;
    anna.remove(T0 + 1);
    await repo.save(anna);

    const again = new UserJsonRepo(path, []);
    expect((await again.findById(ANNA))?.isActive()).toBe(false);
    expect((await again.findById(BORIS))?.isActive()).toBe(true);
  });

  it('файл есть — посев не читается', async () => {
    const path = join(files().path, 'users.json');
    await Bun.write(path, '[]');

    const repo = new UserJsonRepo(path, [active(ANNA)]);

    expect(await repo.findById(ANNA)).toBeUndefined();
  });
});

new RepoContract<UserAr, UserState, UserRepo>({
  name: 'UserJsonRepo',
  real: (path) => new UserJsonRepo(path),
  fake: () => new UserRepoFake(),
  sample: (uuid) => active(uuid),
  restore: UserAr.restore,
}).describe();
