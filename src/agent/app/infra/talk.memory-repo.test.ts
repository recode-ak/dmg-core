import { describe, expect, it } from 'bun:test';
import { VersionConflict } from '#core/app/uow/repository';
import { expectOk, testUuid } from '#core/testing/index';
import { TalkAr } from '../../talk/talk.ar';
import { TalkMemoryRepo } from './talk.memory-repo';

const OWNER = testUuid(1);
const T0 = Date.UTC(2026, 11, 24);
const turn = { question: 'в', answer: 'о', at: T0 };
const created = () => expectOk(TalkAr.create({ ownerId: OWNER }, T0));

describe('TalkMemoryRepo', () => {
  it('записанный читается тем же снимком; нет записи — undefined', async () => {
    const repo = new TalkMemoryRepo();
    expect(await repo.findById(OWNER)).toBeUndefined();
    const talk = created();
    expectOk(talk.add(turn, 10));
    await repo.save(talk);
    expect((await repo.findById(OWNER))?.view()).toEqual(talk.view());
  });

  it('второй новый разговор того же человека — VersionConflict', async () => {
    const repo = new TalkMemoryRepo();
    await repo.save(created());
    await expect(repo.save(created())).rejects.toThrow(VersionConflict);
  });

  it('устаревший разговор — VersionConflict', async () => {
    const repo = new TalkMemoryRepo();
    await repo.save(created());
    const [first, second] = [
      await repo.findById(OWNER),
      await repo.findById(OWNER),
    ];
    expectOk(first!.add(turn, 10));
    expectOk(second!.add(turn, 10));
    await repo.save(first!);
    await expect(repo.save(second!)).rejects.toThrow(VersionConflict);
  });

  it('снимок — копия: правка без записи хранилище не меняет', async () => {
    const repo = new TalkMemoryRepo();
    const talk = created();
    expectOk(talk.add(turn, 10));
    await repo.save(talk);
    expectOk(talk.add(turn, 10));
    expectOk((await repo.findById(OWNER))!.forget(T0));
    expect((await repo.findById(OWNER))?.turns).toEqual([turn]);
  });
});

describe('TalkMemoryRepo.findIdle', () => {
  const talkOf = (n: number, ...at: number[]) => {
    const talk = expectOk(TalkAr.create({ ownerId: testUuid(n) }, T0));
    for (const moment of at) expectOk(talk.add({ ...turn, at: moment }, 10));
    return talk;
  };

  it('последний ход не позже момента: граница входит; пустой и свежий — нет', async () => {
    const repo = new TalkMemoryRepo();
    await repo.save(talkOf(1, T0 - 1));
    await repo.save(talkOf(2, T0));
    await repo.save(talkOf(3, T0 + 1));
    await repo.save(talkOf(4));
    await repo.save(talkOf(5, T0 - 5, T0 + 1));
    const found = await repo.findIdle(T0);
    expect(found.map((t) => t.uuid).sort()).toEqual([testUuid(1), testUuid(2)]);
  });

  it('пустое хранилище — пусто', async () => {
    expect(await new TalkMemoryRepo().findIdle(T0)).toEqual([]);
  });
});
