import { describe, expect, it } from 'bun:test';
import { expectOk, testUuid } from '#core/testing/index';
import { QuestionAr } from '../question/question.ar';
import { TalkAr } from './talk.ar';

const OWNER = testUuid(1);
const T0 = Date.UTC(2026, 11, 24);
const turn = (n: number) => ({
  question: `вопрос ${n}`,
  answer: `ответ ${n}`,
  at: T0 + n,
});

describe('TalkAr', () => {
  it('создан пустым, uuid — владелец', () => {
    const talk = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expect(talk.uuid).toBe(OWNER);
    expect(talk.turns).toEqual([]);
    expect(talk.storedVersion).toBeUndefined();
    expect(talk.view().ownerId).toBe(OWNER);
  });

  it('ход добавляется, с местом и без', () => {
    const talk = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expectOk(talk.add(turn(1), 10));
    expectOk(talk.add({ ...turn(2), place: 'tasks' }, 10));
    expect(talk.turns).toEqual([turn(1), { ...turn(2), place: 'tasks' }]);
    expect(talk.view().updatedAt).toBe(T0 + 2);
  });

  it('остаются последние keep ходов', () => {
    const talk = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    for (const n of [1, 2, 3]) expectOk(talk.add(turn(n), 2));
    expect(talk.turns).toEqual([turn(2), turn(3)]);
  });

  it('turns — копия: правка снаружи разговор не меняет', () => {
    const talk = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expectOk(talk.add(turn(1), 10));
    Object.assign(talk.turns[0]!, { question: 'подмена' });
    expect(talk.turns).toEqual([turn(1)]);
  });

  it('забыт — ходов нет, версия растёт', () => {
    const talk = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expectOk(talk.add(turn(1), 10));
    const before = talk.version;
    expectOk(talk.forget(T0 + 5));
    expect(talk.turns).toEqual([]);
    expect(talk.version).toBe(before + 1);
    expect(talk.view().updatedAt).toBe(T0 + 5);
  });

  it('забыт пустой — версия всё равно растёт: ответ, идущий к нему, не запишется', () => {
    const talk = TalkAr.restore({
      uuid: OWNER,
      ownerId: OWNER,
      turns: [],
      createdAt: T0,
      updatedAt: T0,
      version: 4,
    });
    expectOk(talk.forget(T0 + 5));
    expect(talk.version).toBe(5);
    expect(talk.view().updatedAt).toBe(T0 + 5);
  });
});

describe('TalkAr.expired', () => {
  const DAY = 86_400_000;
  const talk = () => {
    const created = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expectOk(created.add({ ...turn(1), at: T0 }, 10));
    expectOk(created.add({ ...turn(2), at: T0 + 10 }, 10));
    return created;
  };

  it('сутки без миллисекунды после последнего хода — не забыт', () => {
    expect(talk().expired(T0 + 10 + DAY - 1)).toBe(false);
  });

  it('ровно сутки после последнего хода и позже — забыт', () => {
    expect(talk().expired(T0 + 10 + DAY)).toBe(true);
    expect(talk().expired(T0 + 10 + DAY + 1)).toBe(true);
  });

  it('пустой разговор не протухает', () => {
    const empty = expectOk(TalkAr.create({ ownerId: OWNER }, T0));
    expect(empty.expired(T0 + 10 * DAY)).toBe(false);
  });
});

describe('QuestionAr', () => {
  it('создан с ценой и без неё', () => {
    const base = { uuid: testUuid(2), askedBy: OWNER };
    const paid = expectOk(
      QuestionAr.create({ ...base, outcome: 'answered', cost: 3 }, T0),
    );
    expect(paid.view()).toEqual({
      ...base,
      outcome: 'answered',
      cost: 3,
      createdAt: T0,
      updatedAt: T0,
      version: 0,
    });
    expect(paid.storedVersion).toBeUndefined();
    const unknown = expectOk(
      QuestionAr.create({ ...base, outcome: 'failed' }, T0),
    );
    expect('cost' in unknown.view()).toBe(false);
    expect(QuestionAr.restore(paid.view()).view()).toEqual(paid.view());
    expect(QuestionAr.restore(paid.view()).storedVersion).toBe(0);
  });
});
