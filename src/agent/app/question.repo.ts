import type { Repository } from '#core/app/uow/repository';
import type { Timestamp } from '#core/kernel/time/timestamp';
import type { QuestionAr } from '../question/question.ar';

/** Заданные вопросы — для счёта пределов и расхода. */
export type QuestionRepo = Repository<QuestionAr> & {
  findById(uuid: string): Promise<QuestionAr | undefined>;
  /** Вопросы с `createdAt >= from`; порядок не обещан. */
  findSince(from: Timestamp): Promise<readonly QuestionAr[]>;
};
