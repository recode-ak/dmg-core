import * as v from 'valibot';
import { JsonFile } from '#core/app/storage/json-file';
import {
  type StoredRecord,
  VersionedRepository,
} from '#core/app/uow/repository';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { QuestionAr, QuestionArDef } from '../../question/question.ar';
import { QuestionState } from '../../question/question.state';
import type { QuestionRepo } from '../question.repo';

const Rows = v.array(QuestionState);

/** Вопросы агенту в JSON-файле: массив снимков; текстов в них нет. */
export class QuestionJsonRepo
  extends VersionedRepository<QuestionAr>
  implements QuestionRepo
{
  readonly aggregate = QuestionArDef;
  private readonly file: JsonFile;

  constructor(filePath: string) {
    super();
    this.file = new JsonFile(filePath);
  }

  async findById(uuid: string): Promise<QuestionAr | undefined> {
    const row = (await this.rows()).find((r) => r.uuid === uuid);
    return row && QuestionAr.restore(row);
  }

  async findSince(from: Timestamp): Promise<QuestionAr[]> {
    return (await this.rows())
      .filter((r) => r.createdAt >= from)
      .map((r) => QuestionAr.restore(r));
  }

  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }

  protected async write(ar: QuestionAr): Promise<void> {
    const next = (await this.rows()).filter((r) => r.uuid !== ar.uuid);
    next.push(ar.snapshot());
    await this.file.write(next);
  }

  private async rows(): Promise<QuestionState[]> {
    const raw = await this.file.read();
    return raw === undefined ? [] : v.parse(Rows, raw);
  }
}
