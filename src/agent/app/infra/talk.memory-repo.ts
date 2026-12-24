import {
  type StoredRecord,
  VersionedRepository,
} from '#core/app/uow/repository';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { TalkAr, TalkArDef } from '../../talk/talk.ar';
import type { TalkState } from '../../talk/talk.state';
import type { TalkRepo } from '../talk.repo';

/** Разговоры в памяти процесса: тексты вопросов на диск не пишутся. */
export class TalkMemoryRepo
  extends VersionedRepository<TalkAr>
  implements TalkRepo
{
  readonly aggregate = TalkArDef;
  private readonly rows = new Map<string, TalkState>();

  async findById(uuid: string): Promise<TalkAr | undefined> {
    const row = this.rows.get(uuid);
    return row && TalkAr.restore(row);
  }

  async findIdle(since: Timestamp): Promise<TalkAr[]> {
    return [...this.rows.values()]
      .filter((row) => {
        const last = row.turns.at(-1);
        return last !== undefined && last.at <= since;
      })
      .map((row) => TalkAr.restore(row));
  }

  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return this.rows.get(uuid);
  }

  protected async write(ar: TalkAr): Promise<void> {
    this.rows.set(ar.uuid, ar.snapshot());
  }
}
