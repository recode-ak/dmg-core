import type { Repository } from '#core/app/uow/repository';
import type { QuestionAr } from '../question/question.ar';

/** Заданные вопросы — для счёта пределов и расхода. */
export type QuestionRepo = Repository<QuestionAr> & {
  findById(uuid: string): Promise<QuestionAr | undefined>;
};
