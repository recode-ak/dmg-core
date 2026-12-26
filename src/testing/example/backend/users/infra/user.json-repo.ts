import * as v from 'valibot';
import { JsonFile } from '#core/app/storage/json-file';
import {
  type StoredRecord,
  VersionedRepository,
} from '#core/app/uow/repository';
import {
  UserAr,
  UserArDef,
  UserState,
} from '#core/testing/example/platform/domain/users/index';
import type { UserRepo } from '../user/user.repo';

const Rows = v.array(UserState);

/**
 * Пользователи в JSON-файле: массив снапшотов. `seed` — содержимое, пока файла
 * нет; первая запись кладёт его в файл вместе с изменённым.
 */
export class UserJsonRepo
  extends VersionedRepository<UserAr>
  implements UserRepo
{
  readonly aggregate = UserArDef;
  private readonly file: JsonFile;

  constructor(
    filePath: string,
    private readonly seed: readonly UserState[] = [],
  ) {
    super();
    this.file = new JsonFile(filePath);
  }

  async findById(uuid: string): Promise<UserAr | undefined> {
    const row = await this.stored(uuid);
    return row && UserAr.restore(row);
  }

  protected async stored(
    uuid: string,
  ): Promise<(UserState & StoredRecord) | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }

  protected async write(ar: UserAr): Promise<void> {
    const next = (await this.rows()).filter((r) => r.uuid !== ar.uuid);
    next.push(ar.snapshot());
    await this.file.write(next);
  }

  private async rows(): Promise<readonly UserState[]> {
    const raw = await this.file.read();
    return raw === undefined ? this.seed : v.parse(Rows, raw);
  }
}
