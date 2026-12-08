import { describe, expect, test } from 'bun:test';
import { homedir, tmpdir } from 'node:os';
import manifest from '../../../package.json' with { type: 'json' };
import { shopApp } from './docs.fixture';
import {
  anchor,
  at,
  LEGACY_MARKER,
  lineWith,
  linkTo,
  MARKER,
  page,
  rowWith,
  shopFiles,
  shopFilesWith,
  TreeLinks,
} from './docs.test-kit';
import { DocsGenError } from './docs-gen-error';
import { StateDocs } from './state-docs';

const NO_DESCRIPTION = /MAN-0[12]/;

const item = (id: string, label: string) => ({
  kind: 'item',
  id,
  label,
  description: `${label}.`,
  props: { price: 1 },
});

/** Набор путей фикстуры: учебный домен, «магазин», «дополнение», каталоги. */
const EXPECTED_PATHS = [
  'index.md',
  // учебный домен: модули (L1), агрегаты и UC — страницы
  'example/todo/index.md',
  'example/todo/events.md',
  'example/todo/errors.md',
  'example/todo/task.md',
  'example/todo/assignTask.md',
  'example/todo/completeTask.md',
  'example/todo/completeTasks.md',
  'example/todo/createTask.md',
  'example/todo/getTask.md',
  'example/todo/getTaskAssignee.md',
  'example/todo/listAssignedTasks.md',
  'example/todo/listTasks.md',
  'example/users/index.md',
  'example/users/events.md',
  'example/users/errors.md',
  'example/users/user.md',
  'example/users/getUser.md',
  'example/users/removeUser.md',
  // «магазин»: отделы — L1, товары и заказ — страницы; метки — строки
  'shop/food/index.md',
  'shop/food/bare.md',
  'shop/food/bread.md',
  'shop/food/combo.md',
  'shop/food/milk.md',
  'shop/tools/index.md',
  'shop/tools/saw.md',
  'depot/stock/index.md',
  'depot/stock/pallet.md',
  // «дополнение»: без порта `docs`, виды — по умолчанию страницы
  'annex/inbox/index.md',
  'annex/inbox/memo1.md',
].sort();

describe('StateDocs: детерминизм', () => {
  test('два прогона на одном приложении — одинаковые файлы и порядок', () => {
    const app = shopApp();
    expect(new StateDocs(app).files()).toEqual(new StateDocs(app).files());
  });

  test('порядок поставщиков и вклада не влияет на результат', () => {
    const straight = new StateDocs(shopApp()).files();
    const reversed = new StateDocs(shopApp({ reversed: true })).files();
    expect(reversed).toEqual(straight);
  });

  test('в тексте нет времени, абсолютных путей и версий', () => {
    const all = [...shopFiles().values()].join('\n');
    for (const forbidden of [
      process.cwd(),
      tmpdir(),
      homedir(),
      manifest.version,
      '7.3.9',
      '2.0.1',
    ]) {
      expect(all).not.toContain(forbidden);
    }
    expect(all).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
  });

  test('каждый файл: маркер первой строкой, LF, один перевод строки в конце', () => {
    for (const [path, text] of shopFiles()) {
      expect(text.split('\n')[0], path).toBe(MARKER);
      expect(text, path).not.toContain('\r');
      expect(text.endsWith('\n'), path).toBe(true);
      expect(text.endsWith('\n\n'), path).toBe(false);
    }
  });
});

describe('StateDocs: стабильные имена файлов', () => {
  test('набор путей фикстуры перечислен точно', () => {
    expect([...shopFiles().keys()].sort()).toEqual(EXPECTED_PATHS);
  });

  test('у корней страниц нет, строчные узлы отдельных файлов не получают', () => {
    const paths = [...shopFiles().keys()];
    for (const absent of [
      'shop.md',
      'shop/index.md',
      'depot/index.md',
      'example/index.md',
      'annex/index.md',
    ]) {
      expect(paths).not.toContain(absent);
    }
    expect(
      paths.filter((path) => /sale|organic|fresh|banner|blank/.test(path)),
    ).toEqual([]);
  });

  test('страница с последним сегментом index и страница единицы — DocsGenError с обоими id', () => {
    const extra = [
      {
        kind: 'item',
        id: 'shop/food/index',
        label: 'Индекс',
        description: 'Товар с именем index.',
        props: { price: 1 },
      },
    ];
    const run = () => shopFilesWith({ extraNodes: extra });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/shop\/food\/index/);
    expect(run).toThrow(/shop\/food(?![\w/-])/);
  });

  test('id, различающиеся только регистром, — DocsGenError с обоими id', () => {
    const extra = [
      {
        kind: 'item',
        id: 'shop/food/Bread',
        label: 'Хлеб заглавный',
        description: 'Второй хлеб.',
        props: { price: 2 },
      },
    ];
    const run = () => shopFilesWith({ extraNodes: extra });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/shop\/food\/Bread/);
    expect(run).toThrow(/shop\/food\/bread(?![\w/-])/);
  });
});

describe('StateDocs: коллизия файла и каталога', () => {
  test('страница x.md и страница под каталогом x.md/ — DocsGenError с обоими id', () => {
    const extra = [
      item('shop/food/milk.md', 'Молоко-точка'),
      item('shop/food/milk.md/x', 'Под молоком'),
    ];
    const run = () => shopFilesWith({ extraNodes: extra });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/shop\/food\/milk(?![\w/.-])/);
    expect(run).toThrow(/shop\/food\/milk\.md\/x/);
  });

  test('корневой файл дерева index.md и каталог страницы index.md/ — DocsGenError с путём и id', () => {
    const extra = [
      {
        kind: 'shop',
        id: 'index.md',
        label: 'Точка',
        description: 'Корень с именем файла дерева.',
      },
      {
        kind: 'dept',
        id: 'index.md/m',
        label: 'Отдел',
        description: 'Отдел под ним.',
      },
    ];
    const run = () => shopFilesWith({ extraNodes: extra });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/index\.md\/m/);
  });
});

describe('StateDocs: коллизия файла каталога модуля', () => {
  test('страница узла example/todo/events и файл каталога — DocsGenError с путём и id', () => {
    const run = () =>
      shopFilesWith({ extraNodes: [item('example/todo/events', 'События')] });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/example\/todo\/events\.md/);
    expect(run).toThrow(/example\/todo\/events(?![\w./-])/);
  });

  test('регистр: example/todo/Errors и файл errors.md — DocsGenError', () => {
    const run = () =>
      shopFilesWith({ extraNodes: [item('example/todo/Errors', 'Ошибки')] });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/example\/todo\/Errors/);
    expect(run).toThrow(/example\/todo\/errors\.md/);
  });

  test('файл каталога и каталог страницы events.md/ — DocsGenError с путём и id', () => {
    const run = () =>
      shopFilesWith({
        extraNodes: [
          item('example/todo/events.md', 'Точка'),
          item('example/todo/events.md/x', 'Под точкой'),
        ],
      });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/example\/todo\/events\.md(?!\/)/);
    expect(run).toThrow(/example\/todo\/events\.md\/x/);
  });

  test('единица без событий: узел shop/food/events коллизии не даёт, это страница', () => {
    const files = shopFilesWith({
      extraNodes: [item('shop/food/events', 'События магазина')],
    });
    expect(files.has('shop/food/events.md')).toBe(true);
  });
});

describe('StateDocs: пометка без description', () => {
  test('страница без описания несёт пометку со ссылкой на MAN, рендер не падает', () => {
    const bare = page(shopFiles(), 'shop/food/bare.md');
    expect(bare).toMatch(NO_DESCRIPTION);
    expect(bare).toContain('Без описания');
  });

  test('строка без описания несёт ту же пометку, строка с описанием — нет', () => {
    const tools = page(shopFiles(), 'shop/tools/index.md');
    expect(
      rowWith(tools, TreeLinks.rowAnchor('shop/tools', 'shop/tools/blank')),
    ).toMatch(NO_DESCRIPTION);
    expect(
      rowWith(tools, TreeLinks.rowAnchor('shop/tools', 'shop/tools/sale')),
    ).not.toMatch(NO_DESCRIPTION);
  });

  test('страница с описанием пометки не содержит', () => {
    expect(page(shopFiles(), 'shop/food/bread.md')).not.toMatch(NO_DESCRIPTION);
  });
});

describe('StateDocs: раскладка', () => {
  test('шапка страницы: заголовок, id, описание; «поставщик» нет', () => {
    const bread = page(shopFiles(), 'shop/food/bread.md');
    expect(bread).toContain('Хлеб');
    expect(lineWith(bread, 'Вид:')).toBe(
      'Вид: Товар (`item`) · id: `shop/food/bread`',
    );
    expect(bread).toContain('Хлеб на каждый день.');
    expect([...shopFiles().values()].join('\n')).not.toContain('поставщик');
  });

  test('у страниц якоря нет — id только в шапке; у секций корней index.md якорь остаётся', () => {
    const files = shopFiles();
    for (const path of [
      'shop/food/bread.md',
      'example/todo/createTask.md',
      'example/todo/task.md',
      'example/todo/index.md',
    ]) {
      const text = page(files, path);
      expect(text, path).not.toMatch(/^<a id=/m);
      expect(text, path).toContain('id: `');
    }
    const map = page(files, 'index.md');
    for (const root of ['example', 'shop', 'depot', 'annex']) {
      expect(map).toContain(`\n${anchor(root)}\n`);
    }
  });

  test('строка — на странице ближайшего предка со страницей, якорь короткий', () => {
    const files = shopFiles();
    expect(page(files, 'shop/tools/index.md')).toContain(
      TreeLinks.rowAnchor('shop/tools', 'shop/tools/sale'),
    );
    expect(page(files, 'shop/food/index.md')).toContain(
      TreeLinks.rowAnchor('shop/food', 'shop/food/fresh'),
    );
    expect(page(files, 'shop/food/bread.md')).toContain(
      TreeLinks.rowAnchor('shop/food/bread', 'shop/food/bread/organic'),
    );
  });

  test('якоря строк: хвост от хозяина — sale, organic; корневая строка — полный depot/banner', () => {
    const files = shopFiles();
    expect(page(files, 'shop/tools/index.md')).toContain('<a id="sale"></a>');
    expect(page(files, 'shop/food/bread.md')).toContain('<a id="organic"></a>');
    expect(page(files, 'index.md')).toContain('<a id="depot/banner"></a>');
    expect(lineWith(page(files, 'shop/food/bread.md'), 'Соседи:')).toMatch(
      linkTo('../../index.md#depot/banner'),
    );
  });

  test('строка в таблице не дублируется на других страницах как «дом»', () => {
    const files = shopFiles();
    const homes = [...files].filter(([, text]) =>
      text.includes(TreeLinks.rowAnchor('shop/tools', 'shop/tools/sale')),
    );
    expect(homes.map(([path]) => path)).toEqual(['shop/tools/index.md']);
  });

  test('строка корня идёт в секцию L0 (index.md) с полным id, корень файла не получает', () => {
    const files = shopFiles();
    const map = page(files, 'index.md');
    expect(map).toContain(TreeLinks.rowAnchor('depot', 'depot/banner'));
    for (const root of ['example', 'shop', 'depot', 'annex']) {
      expect(map).toContain(anchor(root));
    }
    expect(map).toMatch(linkTo('shop/food/index.md'));
    expect(map).toMatch(linkTo('depot/stock/index.md'));
  });

  test('страничный узел — строкой (ссылка и описание) в таблице страницы-родителя', () => {
    const food = page(shopFiles(), 'shop/food/index.md');
    const row = rowWith(food, 'Хлеб на каждый день.');
    expect(row).toMatch(linkTo('bread.md'));
    const module = page(shopFiles(), 'example/todo/index.md');
    expect(module).toMatch(linkTo('createTask.md'));
    expect(module).toMatch(linkTo('task.md'));
  });

  test('секции L1: по порядку объявления docs(), затем виды без объявления; внутри — по id', () => {
    const food = page(shopFiles(), 'shop/food/index.md');
    const fresh = at(food, 'Привезли сегодня.');
    const bare = at(food, linkTo('bare.md'));
    const bread = at(food, linkTo('bread.md'));
    const milk = at(food, linkTo('milk.md'));
    const combo = at(food, linkTo('combo.md'));
    // tag объявлен первым, item вторым (против алфавита), order не объявлен
    expect(fresh).toBeLessThan(bare);
    expect(bare).toBeLessThan(bread);
    expect(bread).toBeLessThan(milk);
    expect(milk).toBeLessThan(combo);
  });
});

describe('StateDocs: пометки', () => {
  test('visible: true — пометка «открыт человеку» в шапке, у остальных её нет', () => {
    const files = shopFiles();
    expect(page(files, 'example/todo/createTask.md')).toContain(
      'открыт человеку',
    );
    expect(page(files, 'example/todo/getTask.md')).not.toContain(
      'открыт человеку',
    );
  });
});

describe('StateDocs.owns: свой файл — по первой строке, маркер нынешний или прежний', () => {
  test('новый маркер и прежний — свои', () => {
    expect(StateDocs.owns(`${MARKER}\n\nтекст\n`)).toBe(true);
    expect(StateDocs.owns(`${LEGACY_MARKER}\n\nтекст\n`)).toBe(true);
    expect(StateDocs.owns(MARKER)).toBe(true);
  });

  test.each([
    ['без маркера', '# Заметка\n'],
    ['маркер не первой строкой', `# Заметка\n${MARKER}\n`],
    ['маркер с хвостом на строке', `${MARKER} правка\n`],
  ])('не свой: %s', (_name, text) => {
    expect(StateDocs.owns(text)).toBe(false);
  });
});
