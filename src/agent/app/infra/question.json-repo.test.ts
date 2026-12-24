import { expectOk, RepoContract, testUuid } from '#core/testing/index';
import { QuestionAr } from '../../question/question.ar';
import type { QuestionState } from '../../question/question.state';
import type { QuestionRepo } from '../question.repo';
import { QuestionJsonRepo } from './question.json-repo';

new RepoContract<QuestionAr, QuestionState, QuestionRepo>({
  name: 'QuestionJsonRepo',
  real: (path) => new QuestionJsonRepo(path),
  sample: (uuid) =>
    expectOk(
      QuestionAr.create(
        { uuid, askedBy: testUuid(9), outcome: 'answered', cost: 2 },
        Date.UTC(2026, 11, 24),
      ),
    ),
  restore: QuestionAr.restore,
}).describe();
