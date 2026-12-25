import type { Repository } from '#core/app/uow/repository';
import type { TalkAr } from '../talk/talk.ar';

/** Разговоры агента; `uuid` разговора — его владелец. */
export type TalkRepo = Repository<TalkAr> & {
  findById(uuid: string): Promise<TalkAr | undefined>;
};
