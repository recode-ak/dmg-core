import type { Repository } from '#core/app/uow/repository';
import type { Timestamp } from '#core/kernel/time/timestamp';
import type { TalkAr } from '../talk/talk.ar';

/** Разговоры агента; `uuid` разговора — его владелец. */
export type TalkRepo = Repository<TalkAr> & {
  findById(uuid: string): Promise<TalkAr | undefined>;
  /** Разговоры с ходами, последний из которых не позже `since`. */
  findIdle(since: Timestamp): Promise<readonly TalkAr[]>;
};
