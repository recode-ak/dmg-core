import { describe, expect, test } from 'bun:test';
import {
  anchor,
  at,
  lineWith,
  linkTo,
  page,
  rowWith,
  shopFiles,
} from './docs.test-kit';

describe('StateDocs: рёбра на странице узла', () => {
  const tools = () => page(shopFiles(), 'shop/tools/index.md');

  test('группы — по виду ребра, заголовок — label вида из поставщика; ships раньше uses', () => {
    const text = tools();
    expect(at(text, 'Поставляет')).toBeLessThan(at(text, 'Использует'));
  });

  test('внутри группы — по id назначения, внешний конец без ссылки', () => {
    const text = tools();
    expect(at(text, linkTo('../food/index.md'))).toBeLessThan(
      at(text, 'vendor/catalog'),
    );
    expect(lineWith(text, 'vendor/catalog')).not.toMatch(/\]\(/);
  });

  test('исходящие идут раньше входящих, входящие — по id источника', () => {
    const text = tools();
    const lastOut = at(text, 'vendor/catalog');
    const inFood = text.lastIndexOf('(../food/index.md');
    const inBread = at(text, '(../food/bread.md');
    expect(lastOut).toBeLessThan(inBread);
    expect(inFood).toBeLessThan(inBread);
  });

  test('свойства ребра — скалярами в скобках', () => {
    expect(lineWith(tools(), '../../depot/stock/index.md')).toMatch(
      /\(days[^)]*3[^)]*\)/,
    );
  });

  test('label вида ребра берётся у поставщика ребра, а не из кода ядра', () => {
    const bread = page(shopFiles(), 'shop/food/bread.md');
    expect(bread).toContain('Ссылается');
    expect(bread).toMatch(linkTo('../../annex/inbox/memo1.md'));
  });
});

describe('StateDocs: ссылки между корнями и на строки', () => {
  test('страница модуля домена ссылается в страницу другого корня через ..', () => {
    const module = page(shopFiles(), 'example/todo/index.md');
    expect(module).toMatch(linkTo('../../shop/food/index.md'));
    expect(page(shopFiles(), 'shop/food/index.md')).toMatch(
      linkTo('../../example/todo/index.md'),
    );
  });

  test('строка выводит исходящие рёбра, а ссылка на строку — путь страницы-дома с id', () => {
    const files = shopFiles();
    const row = rowWith(
      page(files, 'shop/tools/index.md'),
      anchor('shop/tools/sale'),
    );
    expect(row).toMatch(linkTo('saw.md'));
    expect(page(files, 'shop/tools/saw.md')).toMatch(
      linkTo('index.md#shop/tools/sale'),
    );
  });
});
