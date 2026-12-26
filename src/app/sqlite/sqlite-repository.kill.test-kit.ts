// Писатель, которого убивают на шаге фиксации: `bun <файл> <база> <шаг>` —
// меняет два документа по 300 КБ с событиями и на шаге убивает себя.
import type { Database } from 'bun:sqlite';
import {
  AT,
  DOC_SCHEMA,
  type DocAr,
  DocRepo,
  docStore,
  U,
  unitOfWork,
} from './sqlite-repository.test-kit';

const [path = '', step = ''] = process.argv.slice(2);
const [A, B] = U;

const dieAt = (at: string) => {
  if (at === step) process.kill(process.pid, 'SIGKILL');
};

// Часы базы фиксация берёт дважды: перед вставкой событий и после неё.
let asked = 0;
const clock = () => {
  if (++asked === 2) dieAt('events');
  return AT;
};

class Killed extends DocRepo {
  override writeOf(ar: DocAr) {
    const write = super.writeOf(ar);
    return (db: Database) => {
      if (ar.uuid === A) dieAt('begin');
      write(db);
      dieAt(ar.uuid === A ? 'first' : 'second');
    };
  }
}

// Малый кеш: незафиксированные страницы уходят в файл ещё до `COMMIT`.
const repo = new Killed(
  docStore(path, clock),
  `${DOC_SCHEMA} PRAGMA cache_size = 5;`,
);
const uow = unitOfWork({
  async put() {
    dieAt('commit');
  },
});
for (const uuid of [A, B]) {
  const ar = await repo.findById(uuid);
  if (!ar) throw new Error(`нет записи ${uuid}`);
  ar.write('б'.repeat(150_000));
  uow.register(ar, repo);
}
await uow.commit();
