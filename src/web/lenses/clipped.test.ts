import { expect, test } from 'bun:test';
import { clipped } from './lens-kit';

test('короткое — как есть; длинное кончается на конце фразы, а не на полуслове', () => {
  expect(clipped('Три слова тут.', 40)).toBe('Три слова тут.');
  const text =
    'Студенту пишут, что занятие закрыто: времени вышло много (два часа).';
  for (let room = 20; room < text.length; room++) {
    const cut = clipped(text, room);
    expect(cut.length).toBeLessThanOrEqual(room + 1);
    const at = cut.replace(/[.…]+$/, '');
    expect(text).toStartWith(at);
    expect(text.slice(at.length)).toMatch(/^[\s,:;.(]/);
    expect(cut).not.toMatch(/пишут[.…]*$/);
  }
});
