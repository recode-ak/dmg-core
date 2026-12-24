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
    ['evil.quest?тайна', '…'],
    ['evil.quest#тайна', '…'],
    ['смотри evil.quest?t', 'смотри …'],
    ['_https://a.kz/x', '_…'],
    ['__http://1.2.3.4__', '__…__'],
    ['словоhttps://a.kz', 'слово…'],
    ['1https://a.kz', '1…'],
    ['_tel:+77010000000', '_…'],
    ['пример.网址/x', '…'],
    ['evil.موقع/x', '…'],
    ['пример.भारत/x', '…'],
    ['пример.срб', '…'],
    ['пример.бг', '…'],
    ['пример.мон', '…'],
    ['мой.сайт', '…'],
    ['пример.москва', '…'],
    ['abc.дети', '…'],
    ['тайна.evil.Сайт', '…'],
    ['тайна.evil.Москва', '…'],
    ['тайна-маши.аб.сайт', '…'],
    ['тайна.аб.Сайт', '…'],
    ['г.Москва/x', '…'],
    ['г.москва?q=1', '…'],
    ['Готово.Сайт#x', '…'],
    ['т.к.дети/x', '…'],
    ['ASP.NET/x', '…'],
    ['МОЙСАЙТ.РФ', '…'],
    [`${'a'.repeat(70)}@mail.ru`, '…'],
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
    'г.Москва, ул.Ленина',
    'Готово.Сайт открыт',
    'т.к.дети болеют',
    'ASP.NET',
    'на asp.net и ASP.NET.',
    'мой.Сайт',
    'ab.дети',
    'hotel:5',
    'C#?',
    'почему?#',
    'README.md#',
    'a\u030Ab',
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
    '\u200C',
    '\u200E',
    '\u200F',
    '\u0333',
    '\u033F',
  ])('невидимый знак убирается и адрес из-за него не прячется: %j', (mark) => {
    expect(cleanLinks(`ev${mark}il.com и${mark} всё`)).toBe('… и всё');
  });

  test.each(['\u2028', '\u2029'])(
    'разделитель строк %j — перевод строки: слова не слипаются',
    (mark) => {
      expect(cleanLinks(`раз${mark}два evil.${mark}com`)).toBe(
        'раз\nдва evil.\ncom',
      );
    },
  );

  // Пробелы разметки — с пределом: без него чистка квадратична.
  test.each([
    ['перед целью', (gap: string) => `[т](${gap}/x)`],
    ['перед названием', (gap: string) => `[т](/x${gap}"п")`],
    ['перед скобкой', (gap: string) => `[т](/x "п"${gap})`],
  ])('разметка: %s — до 8 пробелов', (_, markup) => {
    expect(cleanLinks(markup(' '.repeat(8)))).toBe('т');
    expect(cleanLinks(markup(' '.repeat(9)))).toStartWith('[т](');
  });

  test.each(['a@abc.Сайт', 'https://abc.Сайт'])(
    'зона-слово с заглавной в адресе почты и со схемой не бережётся: %s',
    (address) => {
      expect(cleanLinks(address)).toBe('…');
    },
  );

  test('метка домена — до 63 знаков: длиннее домена не бывает', () => {
    expect(cleanLinks(`${'a'.repeat(63)}.com`)).toBe('…');
    expect(cleanLinks(`${'a'.repeat(64)}.com`)).toBe(`${'a'.repeat(64)}.com`);
  });

  test('два вида подряд', () => {
    expect(cleanLinks('@ivan: https://a.kz, a@b.kz и /pause example.com')).toBe(
      '…: …, … и … …',
    );
  });

  test('только невидимые знаки — пусто', () => {
    expect(cleanLinks('\u200B\uFEFF\u2060')).toBe('');
  });

  // Строки, на которых правило долго не совпадает; квадратичное шло секунды.
  test.each([
    ['', 'a.', ''],
    ['', 'a', ''],
    ['', '[', ''],
    ['', 'a@', ''],
    ['', '[a](', ''],
    ['', '[](', ''],
    ['[](', ' ', ''],
    ['[](', '\n', ''],
    ['[](', '\n', '='],
    ['[](x', ' ', ''],
    ['[](x "t"', ' ', ''],
    ['', 'a--', ''],
    ['', '-a-', ''],
    ['', '1--', ''],
    ['', 'я--', ''],
    ['', '--a', ''],
    ['', 'a.cc--', ''],
    ['', 'a.cc?', ''],
    ['', 'a@a.', ''],
    ['a@', 'a-', ''],
    ['', 'a://', '.'],
    ['tg:', '.', ''],
    ['', 'x.io/.', ''],
    ['/', 'a', '-'],
    ['@', 'a', ''],
  ])('50 000 знаков не подвешивают: %j + %j… + %j', (head, part, tail) => {
    const long = head + part.repeat(Math.ceil(50_000 / part.length)) + tail;
    const started = performance.now();
    cleanLinks(long);
    // Все правила разом; каждое — единицы миллисекунд, запас на нагрузку.
    expect(performance.now() - started).toBeLessThan(250);
  });
});
