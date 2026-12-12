import * as v from 'valibot';
import { JsonFile } from '#core/app/storage/json-file';
import {
  type StoredRecord,
  VersionedRepository,
} from '#core/app/uow/repository';
import {
  TaskAr,
  TaskArDef,
  TaskState,
} from '#core/testing/example/platform/domain/todo/index';
import type { TaskRepo } from '../task/task.repo';

const Rows = v.array(TaskState);

/**
 * Задачи в JSON-файле (D-36, D-118): массив снапшотов. Только хранение —
 * состояние разбирает схема, агрегат восстанавливает `TaskAr.restore`. Запись —
 * под замком: чтение → сверка версии → запись атомарны в процессе; файл —
 * через `JsonFile`.
 */
export class TaskJsonRepo
  extends VersionedRepository<TaskAr>
  implements TaskRepo
{
  readonly aggregate = TaskArDef;
  private readonly file: JsonFile;

  constructor(filePath: string) {
    super();
    this.file = new JsonFile(filePath);
  }

  async findById(uuid: string): Promise<TaskAr | undefined> {
    const row = (await this.rows()).find((r) => r.uuid === uuid);
    return row && TaskAr.restore(row);
  }

  async findActiveByOwner(ownerId: string): Promise<TaskAr[]> {
    const owned = await this.where((r) => r.ownerId === ownerId);
    return owned.filter((task) => task.isActive());
  }

  async findActiveByParticipant(userId: string): Promise<TaskAr[]> {
    const involved = await this.where(
      (r) => r.ownerId === userId || r.assignment?.assigneeId === userId,
    );
    return involved.filter((task) => task.isActive());
  }

  async findActiveByAssignee(userId: string): Promise<TaskAr[]> {
    const assigned = await this.where(
      (r) => r.assignment?.assigneeId === userId,
    );
    return assigned.filter((task) => task.isActive());
  }

  async findDone(): Promise<TaskAr[]> {
    const all = await this.where(() => true);
    return all.filter((task) => task.isDone());
  }

  async findOpenAssigned(): Promise<TaskAr[]> {
    const assigned = await this.where((r) => r.assignment !== undefined);
    return assigned.filter((task) => task.isOpen());
  }

  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }

  protected async write(ar: TaskAr): Promise<void> {
    const next = (await this.rows()).filter((r) => r.uuid !== ar.uuid);
    next.push(ar.snapshot());
    await this.file.write(next);
  }

  /**
   * Кандидаты по ключам записи (владелец, исполнитель); признак — вопросом
   * Ar у вызывающего, а не условием по `status` (D-87).
   */
  private async where(match: (row: TaskState) => boolean): Promise<TaskAr[]> {
    return (await this.rows()).filter(match).map(TaskAr.restore);
  }

  private async rows(): Promise<TaskState[]> {
    const raw = await this.file.read();
    return raw === undefined ? [] : v.parse(Rows, raw);
  }
}
