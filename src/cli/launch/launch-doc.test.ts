import { describe, expect, test } from 'bun:test';
import { LaunchDoc } from './launch-doc';

const COMMON = `# Общий блок

**Основа:** [общий блок](../../../node_modules/dmg-core/docs/product/people/common.md)

## Знания проекта

- [Продукт](../about/product.md) — что за продукт

## Дополнительно к «Принципы»

- Своё правило.
`;

describe('LaunchDoc.names: назван ли путь листа', () => {
  test('ссылка считается от каталога файла; у файла в корне — от корня', () => {
    const doc = new LaunchDoc('docs/product/people/common.md', COMMON);
    expect(doc.names('docs/product/about/product.md')).toBe(true);
    expect(doc.names('docs/product/about/values.md')).toBe(false);
    const entry = new LaunchDoc('llms.txt', '- [Д](docs/index.md): когда\n');
    expect(entry.names('docs/index.md')).toBe(true);
  });

  test('путь кодом и ссылка в блоке кода — не названы', () => {
    const doc = new LaunchDoc(
      'docs/index.md',
      '`./a.md`\n\n```\n[а](./a.md)\n```\n',
    );
    expect(doc.names('docs/a.md')).toBe(false);
  });
});

describe('LaunchDoc.with: строка в конец раздела', () => {
  const LINE = '- [Ценности](../about/values.md) — всегда';

  test('под заголовком — после последней строки раздела, до следующего заголовка', () => {
    const doc = new LaunchDoc('docs/product/people/common.md', COMMON);
    expect(doc.with(LINE, 'Знания проекта')).toBe(
      COMMON.replace('— что за продукт\n', `— что за продукт\n${LINE}\n`),
    );
  });

  test('раздел пуст — строка через пустую от заголовка', () => {
    const doc = new LaunchDoc('a.md', '# А\n\n## Знания проекта\n');
    expect(doc.with(LINE, 'Знания проекта')).toBe(
      `# А\n\n## Знания проекта\n\n${LINE}\n`,
    );
  });

  test('раздел не назван — в конец начала файла, до первого раздела; пустая строка перед разделом цела', () => {
    const doc = new LaunchDoc(
      'docs/index.md',
      '# Оглавление\n\n---\n\n## Гайды\n\n- [а](./a.md) — а\n',
    );
    const first = doc.with(LINE);
    expect(first).toBe(
      `# Оглавление\n\n---\n\n${LINE}\n\n## Гайды\n\n- [а](./a.md) — а\n`,
    );
    expect(
      new LaunchDoc('docs/index.md', first).with('- [б](./b.md) — б'),
    ).toBe(
      `# Оглавление\n\n---\n\n${LINE}\n- [б](./b.md) — б\n\n## Гайды\n\n- [а](./a.md) — а\n`,
    );
  });

  test('разделов нет или названного нет — в конец файла; после текста — через пустую строку', () => {
    const doc = new LaunchDoc(
      'docs/index.md',
      '# Оглавление\n\n- [а](./a.md) — а\n',
    );
    const appended = `# Оглавление\n\n- [а](./a.md) — а\n${LINE}\n`;
    expect(doc.with(LINE)).toBe(appended);
    expect(doc.with(LINE, 'Нет такого')).toBe(appended);
    expect(new LaunchDoc('a.md', '# А\n\nТекст.\n').with(LINE)).toBe(
      `# А\n\nТекст.\n\n${LINE}\n`,
    );
  });
});
