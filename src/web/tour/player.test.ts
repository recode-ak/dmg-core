import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { moveOf, Player } from './player';
import type { Tour, TourStep } from './tour.types';

const step = (title: string): TourStep => ({
  lens: 'map',
  subject: '',
  title,
  text: 'Слова шага',
});
const first: Tour = {
  title: 'Первый',
  steps: [step('1'), step('2')],
  next: { lens: 'path', subject: 'way', text: 'Второй' },
};
const second: Tour = { title: 'Второй', steps: [step('3')] };

/** Показ, который записывает, что было на экране и чем кончился. */
function played() {
  const shown: string[] = [];
  const stopped: string[] = [];
  const player = new Player({
    tour: (lens, subject) => (lens + subject === 'pathway' ? second : first),
    draw: () => undefined,
    present: ({ title }) => shown.push(title),
    stop: ({ title }) => stopped.push(title),
  });
  player.start(first);
  return { player, shown, stopped };
}

describe('ход показа', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('вперёд — по шагам, с последнего — в продолжение; без него стоит; «назад» возвращает', () => {
    const { player, shown } = played();
    for (let i = 0; i < 4; i++) player.move('forward');
    expect(shown).toEqual(['1', '2', '3']);
    expect(player.tour).toBe(second);
    player.move('back');
    expect(shown.at(-1)).toBe('2');
    expect(player.tour).toBe(first);
  });

  test('следующий рассказ — по выбору; «назад» с его начала возвращает на конец прежнего', () => {
    const { player, shown } = played();
    player.move('forward');
    player.follow();
    expect(player.tour).toBe(second);
    expect(player.canBack).toBe(true);
    player.move('back');
    expect(shown).toEqual(['1', '2', '3', '2']);
    expect(player.tour).toBe(first);
    player.move('back');
    expect(player.canBack).toBe(false);
  });

  test('назад — на шаг, до первого', () => {
    const { player, shown } = played();
    player.move('forward');
    player.move('back');
    player.move('back');
    expect(shown).toEqual(['1', '2', '1']);
  });

  test('выход называет шаг, на котором остановились; закрытие — молча', () => {
    const { player, stopped } = played();
    player.move('forward');
    player.move('stop');
    expect(stopped).toEqual(['2']);
    expect(player.tour).toBeUndefined();
    player.start(first);
    player.close();
    expect(stopped).toEqual(['2']);
    expect(player.tour).toBeUndefined();
  });

  test('«само» доходит до конца и останавливается', () => {
    const { player, shown } = played();
    jest.advanceTimersByTime(60_000);
    expect(shown).toEqual(['1']);
    player.toggleAuto();
    jest.advanceTimersByTime(60_000);
    expect(shown).toEqual(['1', '2']);
    expect(player.isAuto).toBe(false);
  });

  test('после выхода и после остановки «само» шагов больше нет', () => {
    const { player, shown } = played();
    player.toggleAuto();
    player.toggleAuto();
    jest.advanceTimersByTime(60_000);
    player.toggleAuto();
    player.move('stop');
    jest.advanceTimersByTime(60_000);
    expect(shown).toEqual(['1']);
  });
});

test('клавиши показа: стрелки, пульт, Esc; сочетания — не его', () => {
  const press = (key: string, more = {}) =>
    moveOf({ key, altKey: false, ctrlKey: false, metaKey: false, ...more });
  expect(['ArrowRight', 'PageDown', ' ', 'Enter'].map((k) => press(k))).toEqual(
    ['forward', 'forward', 'forward', 'forward'],
  );
  expect([press('PageUp'), press('ArrowLeft')]).toEqual(['back', 'back']);
  expect(press('Escape')).toBe('stop');
  expect(press('k')).toBeUndefined();
  expect(press('ArrowLeft', { altKey: true })).toBeUndefined();
  expect(press('ArrowRight', { metaKey: true })).toBeUndefined();
  expect(press('Enter', { ctrlKey: true })).toBeUndefined();
});
