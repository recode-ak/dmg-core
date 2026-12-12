import type { StateOf } from '#core/domain/aggregate/aggregate.types';
import {
  TaskAr,
  TaskArDef,
} from '#core/testing/example/platform/domain/todo/index';
import { MemoryRepo } from '#core/testing/memory-repo';
import type { TaskRepo } from './task.repo';

/**
 * Фейк порта `TaskRepo` для тестов UC/ER/Job: запись — память базы,
 * выборки — `where` по ключам снимка и вопрос Ar, как у `TaskJsonRepo`
 * (сверяет `RepoContract`, D-128). `findActiveByParticipant` — ответ задаёт
 * тест присваиванием поля; присваивание заменяет и реализованную выборку.
 */
export class TaskRepoFake
  extends MemoryRepo<TaskAr, StateOf<typeof TaskArDef>>
  implements TaskRepo
{
  constructor() {
    super(TaskArDef, TaskAr.restore);
  }

  findById = async (uuid: string) => this.restored(uuid);
  findActiveByOwner = async (ownerId: string) =>
    this.where((s) => s.ownerId === ownerId).filter((t) => t.isActive());
  findActiveByParticipant = this.unanswered<[userId: string], TaskAr[]>(
    'findActiveByParticipant',
  );
  findActiveByAssignee = async (userId: string) =>
    this.where((s) => s.assignment?.assigneeId === userId).filter((t) =>
      t.isActive(),
    );
  findDone = async () => this.where(() => true).filter((t) => t.isDone());
  findOpenAssigned = async () =>
    this.where((s) => s.assignment !== undefined).filter((t) => t.isOpen());
}
