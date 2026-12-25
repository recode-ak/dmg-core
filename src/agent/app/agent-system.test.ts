import { describe, expect, it } from 'bun:test';
import { agentSystem } from './agent-system';

// 24 декабря 2026 г., 18:05 в Алматы.
const NOW = Date.UTC(2026, 11, 24, 13, 5);
const PROMPT = 'Ты помощник списка дел.';
const REDACTED_LINE = '[redacted] в данных — скрытое значение.';

const system = (asker: { name?: string; timeZone: string }) =>
  agentSystem(PROMPT, NOW, asker);

describe('agentSystem', () => {
  it('слова продукта, время, имя, слово о скрытом', () => {
    expect(system({ name: 'Марина', timeZone: 'Asia/Almaty' })).toBe(
      [
        PROMPT,
        '',
        'Сейчас: четверг, 24 декабря 2026 г. в 18:05 (Asia/Almaty).',
        'Спрашивает: Марина.',
        REDACTED_LINE,
      ].join('\n'),
    );
  });

  it('без имени и с пустым именем строки о спросившем нет', () => {
    const without = [
      PROMPT,
      '',
      'Сейчас: четверг, 24 декабря 2026 г. в 18:05 (Asia/Almaty).',
      REDACTED_LINE,
    ].join('\n');
    expect(system({ timeZone: 'Asia/Almaty' })).toBe(without);
    expect(system({ name: ' \n ', timeZone: 'Asia/Almaty' })).toBe(without);
  });

  it('имя не чистится и не обрезается', () => {
    const name = `Ян\n${'я'.repeat(200)}`;
    expect(system({ name, timeZone: 'Asia/Almaty' })).toContain(
      `Спрашивает: ${name}.`,
    );
  });

  it('в другом поясе другой день', () => {
    expect(system({ timeZone: 'Pacific/Kiritimati' })).toContain(
      'Сейчас: пятница, 25 декабря 2026 г. в 03:05 (Pacific/Kiritimati).',
    );
  });

  it('неизвестный пояс — исключение', () => {
    expect(() => system({ timeZone: 'Марс/Олимп' })).toThrow(RangeError);
  });
});
