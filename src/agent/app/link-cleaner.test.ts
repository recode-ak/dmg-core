import { describe, expect, test } from 'bun:test';
import { cleanLinks } from './link-cleaner';

describe('cleanLinks', () => {
  test.each([
    ['Смотри https://evil.com/?d=1 тут', 'Смотри … тут'],
    ['(https://a.kz/x)', '(…)'],
    ['http://a.kz.', '….'],
    ['слово.https://evil.com/x', 'слово.…'],
    ['HTTPS://A.KZ/X', '…'],
    ['<https://a.kz>', '…'],
    ['ftp://files', '…'],
    ['tg://user?id=1', '…'],
    ['mailto:a@b.com', '…'],
    ['tel:+77010000000', '…'],
    ['javascript:alert(1)', '…)'],
    ['[задачи](https://a.kz/x)', 'задачи'],
    ['![рис](https://a.kz/x.png)', 'рис'],
    ['[a.com](https://b.com)', '…'],
    ['[меню](/start)', 'меню'],
    ['![](https://a.kz)', '…'],
    ['[ ](https://a.kz)', '…'],
    ['[![x](http://a.b/c)](http://d.e/f)', 'x'],
    ['[т](https://a.kz/x_(1) "п")', 'т'],
    ['_[x](http://a.kz)_', '_x_'],
    ['[1]: https://a.kz', '[1]: …'],
    ['example.com.', '….'],
    ['«example.com»', '«…»'],
    ['_example.com_', '_…_'],
    ['//evil.com/x', '//…'],
    ['-evil.com', '-…'],
    ['..evil.com', '..…'],
    ['a.b.school.kz/x?q=1', '…'],
    ['www.site.ru', '…'],
    ['сайт.рф', '…'],
    ['xn--80a.xn--p1ai', '…'],
    ['EXAMPLE.COM', '…'],
    ['t.me/ivan', '…'],
    ['evil.quest/?d=тайна', '…'],
    ['evil.quest?d=1', '…'],
    ['evil.md/x', '…'],
    ['1.2.3.4/x', '…'],
    ['1.2.3.4:8080/x', '…'],
    ['пиши a.b@mail.ru', 'пиши …'],
    ['спроси @ivan_petrov', 'спроси …'],
    ['@аня', '…'],
    ['(@ivan)', '(…)'],
    ['набери /pause', 'набери …'],
    ['/pause.', '….'],
    ['«/pause»', '«…»'],
    ['/pause, потом', '…, потом'],
    ['/start@my_bot', '…'],
  ])('убирается: %s', (text, cleaned) => {
    expect(cleanLinks(text)).toBe(cleaned);
  });

  test.each([
    '24.12.2026',
    '2026.12.24',
    '24.12',
    'с 01.10.2026 по 24.12.2026',
    'в 18:05',
    '18:05:30',
    '10:00–11:30',
    '10.30am',
    '1–6: 3 дня, 8 шагов. 7–13: 4 дня',
    'версия 0.31.0',
    'v1.2.3',
    'v0.31.0/v0.32.0',
    '1.2.3.4',
    '3.5 часа',
    '1.500',
    '1/2',
    '24/7',
    '5 / 7',
    '5.12/6.12',
    '/10',
    'plan.md',
    'docs/plan.md',
    'main.ts:42',
    'README.md?',
    'main.py и run.sh',
    'setup.py',
    'config.test.ts',
    'index.html',
    'main.ts/index.ts',
    '/etc/hosts',
    '/home/nur/file',
    'src/agent/index.ts',
    'Promise.all',
    'console.log(x)',
    'user.name',
    'Date.now',
    'Node.js',
    'Node.js/Bun',
    'Vue.js',
    'array.map',
    'this.state.items',
    'a.b.c',
    'arr[0](x)',
    'и/или',
    'км/ч',
    'CI/CD',
    'TCP/IP',
    'он/она',
    'Тимур/Аня',
    'example-agent/todo/listTasks',
    '[1] сноска',
    '[x] (да)',
    'см. [п. 3](стр. 5)',
    'user@host',
    'и т.д.',
    'т.е. так',
    'e.g. так',
    'шаг.Потом',
    'готово.Но',
    'ok.я',
    'Тимур.',
    'ул.Ленина',
    'data: 5',
    'цена: 5',
    'срок:завтра',
    'a @ b',
    'в 5@',
    '#тег',
    '👨‍👩‍👧',
  ])('остаётся как есть: %s', (text) => {
    expect(cleanLinks(text)).toBe(text);
  });

  test.each([
    '\u00AD',
    '\u200B',
    '\u2060',
    '\uFEFF',
    '\u202A',
    '\u202B',
    '\u202C',
    '\u202D',
    '\u202E',
    '\u2066',
    '\u2067',
    '\u2068',
    '\u2069',
  ])('невидимый знак убирается и адрес из-за него не прячется: %j', (mark) => {
    expect(cleanLinks(`ev${mark}il.com и${mark} всё`)).toBe('… и всё');
  });

  test('два вида подряд', () => {
    expect(cleanLinks('@ivan: https://a.kz, a@b.kz и /pause example.com')).toBe(
      '…: …, … и … …',
    );
  });

  test('только невидимые знаки — пусто', () => {
    expect(cleanLinks('\u200B\uFEFF\u2060')).toBe('');
  });

  test.each(['a.', 'a', '[', 'a@', '[a](', '[](('])(
    'строка из 50 000 знаков — быстрее секунды: %s…',
    (part) => {
      const long = part.repeat(Math.ceil(50_000 / part.length));
      const started = performance.now();
      cleanLinks(long);
      expect(performance.now() - started).toBeLessThan(1000);
    },
  );
});
