import { describe, expect, test } from 'bun:test';
import { shopWithStock } from '../external.test-kit';
import { lineWith, page, render, rowWith, sections } from './docs.test-kit';

const files = render({ def: shopWithStock(false, 'dmg-stock') });
const WORDS = 'поставляет пакет `dmg-stock`';

describe('StateDocs: модуль из пакета', () => {
  test('шапка страницы модуля называет пакет после id; у потомков и своих слов нет', () => {
    expect(lineWith(page(files, 'shop/stock/index.md'), 'Вид: ')).toBe(
      `Вид: Модуль (\`module\`) · id: \`shop/stock\` · ${WORDS}`,
    );
    for (const path of [
      'shop/stock/reserve.md',
      'shop/orders/index.md',
      'shop/orders/place.md',
    ]) {
      expect(page(files, path), path).not.toContain('поставляет пакет');
    }
  });

  test('«Свойства» страницы пакет не повторяют, таблица index.md — называет', () => {
    expect(sections(page(files, 'shop/stock/index.md'))).not.toContain(
      '## Свойства',
    );
    expect(page(files, 'shop/stock/index.md')).not.toContain('suppliedBy');
    const index = page(files, 'index.md');
    expect(rowWith(index, 'Модуль другого приложения.')).toContain('dmg-stock');
    expect(rowWith(index, 'Свой модуль.')).not.toContain('dmg-stock');
  });
});
