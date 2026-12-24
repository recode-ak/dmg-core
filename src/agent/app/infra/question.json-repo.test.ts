import { expectOk, RepoContract, testUuid } from '#core/testing/index';
import { QuestionAr } from '../../question/question.ar';
import type { QuestionState } from '../../question/question.state';
import type { QuestionRepo } from '../question.repo';
import { QuestionJsonRepo } from './question.json-repo';

const T0 = Date.UTC(2026, 11, 24);
const row = (n: number, createdAt: number): QuestionState => ({
  uuid: testUuid(n),
  askedBy: testUuid(9),
  outcome: 'answered',
  createdAt,
  updatedAt: createdAt,
  version: 0,
});

new RepoContract<QuestionAr, QuestionState, QuestionRepo>({
  name: 'QuestionJsonRepo',
  real: (path) => new QuestionJsonRepo(path),
  sample: (uuid) =>
    expectOk(
      QuestionAr.create(
        { uuid, askedBy: testUuid(9), outcome: 'answered', cost: 2 },
        T0,
      ),
    ),
  restore: QuestionAr.restore,
  queries: [
    {
      name: 'findSince — с момента и позже, граница входит',
      rows: [row(1, T0 - 1), row(2, T0), row(3, T0 + 1)],
      ask: (repo) => repo.findSince(T0),
      expect: [testUuid(2), testUuid(3)],
      order: 'any',
    },
    {
      name: 'findSince — файл без подходящих пуст',
      rows: [row(1, T0 - 1)],
      ask: (repo) => repo.findSince(T0),
      expect: [],
    },
  ],
}).describe();
