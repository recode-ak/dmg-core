import { describe, expect, test } from 'bun:test';
import { DocReport } from './doc-report';
import { MarkdownDoc } from './markdown-doc';
import { NearestBase } from './nearest-base';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

type Files = Record<string, string>;

const REL = 'processes/stages/design.md';
const CORE = `node_modules/dmg-core/docs/product/${REL}`;
const UI = `node_modules/dmg-ui/docs/product/${REL}`;
const CH = `node_modules/dmg-ch/docs/product/${REL}`;

/** Лист основы без «Основы»: лист ядра или свой лист поставщика */
const SHEET = md('---', 'process: design', '---', '# Проектирование');
/** Дополнение поставщика: «Основа» путём кодом на лист другого пакета */
const addition = (base: string) =>
  md('# Проектирование — дополнение', '', `**Основа:** \`${base}\``);

/** Дополнение продукта на своём пути, основа — ссылкой в `node_modules/` */
const PRODUCT = `docs/product/${REL}`;
const linked = (base: string) =>
  md(
    '# Проектирование — дополнение продукта',
    '',
    `**Основа:** [проектирование](../../../../${base})`,
  );

/** Нарушения DOC-10 по документам дерева, поставщикам и файлам на диске */
function check(docs: Files, providers: string[], disk: Files): string[] {
  const read = (path: string) => {
    const text = disk[path];
    return text === undefined ? undefined : new MarkdownDoc(path, text);
  };
  const into = new DocReport();
  new NearestBase({
    docs: Object.entries(docs).map(([p, t]) => new MarkdownDoc(p, t)),
    providers,
    exists: (path) => path in disk,
    read,
  }).report(into);
  return into.violations().map((v) => {
    expect(v.rule).toBe('DOC-10');
    return v.message;
  });
}

const notNearest = (pkg: string) =>
  `${PRODUCT}:3 — основа — не ближайшая: у ${pkg} есть лист на том же пути — поправь «Основу» на node_modules/${pkg}/docs/product/${REL} (extending.md, «Порядок чтения»)`;

describe('основа — ближайшая', () => {
  test('основа на ядро, у поставщика есть лист на том же пути — нарушение у строки «Основа»', () => {
    expect(
      check({ [PRODUCT]: linked(CORE) }, ['dmg-ui'], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
      }),
    ).toEqual([notNearest('dmg-ui')]);
  });

  test('основа путём кодом — то же', () => {
    expect(
      check({ [PRODUCT]: addition(CORE) }, ['dmg-ui'], {
        [CORE]: SHEET,
        [UI]: SHEET,
      }),
    ).toEqual([notNearest('dmg-ui')]);
  });

  test('основа на поставщика — молчит', () => {
    expect(
      check({ [PRODUCT]: linked(UI) }, ['dmg-ui'], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
      }),
    ).toEqual([]);
  });

  test('поставщика нет в providers — молчит', () => {
    expect(
      check({ [PRODUCT]: linked(CORE) }, [], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
      }),
    ).toEqual([]);
  });

  test('у поставщика нет листа на этом пути — молчит', () => {
    expect(
      check({ [PRODUCT]: linked(CORE) }, ['dmg-ui'], { [CORE]: SHEET }),
    ).toEqual([]);
  });

  test('оба поставщики: выше тот, чей лист цепочкой «Основы» ведёт на лист другого', () => {
    const disk = { [CORE]: SHEET, [UI]: addition(CORE), [CH]: addition(UI) };
    expect(
      check({ [PRODUCT]: linked(UI) }, ['dmg-ui', 'dmg-ch'], disk),
    ).toEqual([notNearest('dmg-ch')]);
    expect(
      check({ [PRODUCT]: linked(CORE) }, ['dmg-ui', 'dmg-ch'], disk),
    ).toEqual([notNearest('dmg-ch')]);
    expect(
      check({ [PRODUCT]: linked(CH) }, ['dmg-ui', 'dmg-ch'], disk),
    ).toEqual([]);
  });

  test('оба поставщики без цепочки между листами — молчит', () => {
    expect(
      check({ [PRODUCT]: linked(UI) }, ['dmg-ui', 'dmg-ch'], {
        [UI]: SHEET,
        [CH]: SHEET,
      }),
    ).toEqual([]);
  });

  test('цикл «Основы» между листами двух поставщиков — проверка завершается, порядок не определён — молчит', () => {
    const disk = { [CORE]: SHEET, [UI]: addition(CH), [CH]: addition(UI) };
    expect(
      check({ [PRODUCT]: linked(UI) }, ['dmg-ui', 'dmg-ch'], disk),
    ).toEqual([]);
    expect(
      check({ [PRODUCT]: linked(CH) }, ['dmg-ui', 'dmg-ch'], disk),
    ).toEqual([]);
  });

  test('основа на ядро, лист у двух поставщиков без цепочки — нарушение называет всех кандидатов', () => {
    expect(
      check({ [PRODUCT]: linked(CORE) }, ['dmg-ui', 'dmg-ch'], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
        [CH]: addition(CORE),
      }),
    ).toEqual([
      `${PRODUCT}:3 — основа — не ближайшая: лист на том же пути есть у dmg-ui, dmg-ch — поправь «Основу» на лист того из них, что стоит выше (extending.md, «Порядок чтения»)`,
    ]);
  });

  test('scope-пакет поставщика выше ядра', () => {
    const scoped = `node_modules/@acme/ui/docs/product/${REL}`;
    expect(
      check({ [PRODUCT]: linked(CORE) }, ['@acme/ui'], {
        [CORE]: SHEET,
        [scoped]: addition(CORE),
      }),
    ).toEqual([notNearest('@acme/ui')]);
  });

  test('цепочка длиннее одного шага: x → ch → ui — выше всех x', () => {
    const x = `node_modules/dmg-x/docs/product/${REL}`;
    expect(
      check({ [PRODUCT]: linked(UI) }, ['dmg-ui', 'dmg-ch', 'dmg-x'], {
        [UI]: SHEET,
        [CH]: addition(UI),
        [x]: addition(CH),
      }),
    ).toEqual([notNearest('dmg-x')]);
  });

  test('основа не лист пакета под docs/product/ — молчит', () => {
    expect(
      check(
        { 'docs/a.md': addition('node_modules/dmg-core/docs/a.md') },
        ['dmg-ui'],
        { 'node_modules/dmg-ui/docs/a.md': SHEET },
      ),
    ).toEqual([]);
  });
});

describe('свой лист на пути листа пакета без «Основы»', () => {
  const own = (pkg: string) =>
    `${PRODUCT} — лист на пути листа ${pkg} без «Основы»: впиши под заголовком «**Основа:**» на node_modules/${pkg}/docs/product/${REL} и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)`;

  test('у ядра есть лист на том же пути — нарушение', () => {
    expect(
      check({ [PRODUCT]: md('# Проектирование', '', 'Своё.') }, [], {
        [CORE]: SHEET,
      }),
    ).toEqual([own('dmg-core')]);
  });

  test('лист есть у ядра и поставщика — называется поставщик', () => {
    expect(
      check({ [PRODUCT]: md('# Проектирование') }, ['dmg-ui'], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
      }),
    ).toEqual([own('dmg-ui')]);
  });

  test('лист у двух поставщиков без цепочки — нарушение называет всех кандидатов', () => {
    expect(
      check({ [PRODUCT]: md('# Проектирование') }, ['dmg-ui', 'dmg-ch'], {
        [CORE]: SHEET,
        [UI]: addition(CORE),
        [CH]: addition(CORE),
      }),
    ).toEqual([
      `${PRODUCT} — лист на пути листа dmg-ui, dmg-ch без «Основы»: впиши под заголовком «**Основа:**» на лист того из них, что стоит выше, и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)`,
    ]);
  });

  test('у пакетов нет листа на этом пути или лист вне docs/product/ — молчит', () => {
    expect(
      check(
        {
          'docs/product/about/product.md': md('# Продукт'),
          'docs/guides/design.md': md('# Гайд'),
        },
        ['dmg-ui'],
        {
          [CORE]: SHEET,
          'node_modules/dmg-core/docs/guides/design.md': SHEET,
        },
      ),
    ).toEqual([]);
  });

  test('лист поставщика вне providers не считается', () => {
    expect(
      check({ [PRODUCT]: md('# Проектирование') }, [], { [UI]: SHEET }),
    ).toEqual([]);
  });
});

describe('пакеты ближайшей основы листа на пути', () => {
  const bases = (providers: string[], disk: Files) =>
    new NearestBase({
      docs: [],
      providers,
      exists: (path) => path in disk,
      read: (path) =>
        disk[path] === undefined
          ? undefined
          : new MarkdownDoc(path, disk[path]),
    }).bases(REL);

  test('лист только у ядра — ядро; у поставщика тоже — поставщик; цепочка — верхний; ни у кого — пусто', () => {
    expect(bases(['dmg-ui'], { [CORE]: SHEET })).toEqual(['dmg-core']);
    expect(bases(['dmg-ui'], { [CORE]: SHEET, [UI]: SHEET })).toEqual([
      'dmg-ui',
    ]);
    expect(
      bases(['dmg-ui', 'dmg-ch'], {
        [CORE]: SHEET,
        [UI]: addition(CH),
        [CH]: addition(CORE),
      }),
    ).toEqual(['dmg-ui']);
    expect(bases(['dmg-ui'], {})).toEqual([]);
  });

  test('два поставщика без цепочки — оба, в порядке providers', () => {
    expect(
      bases(['dmg-ch', 'dmg-ui'], { [CORE]: SHEET, [UI]: SHEET, [CH]: SHEET }),
    ).toEqual(['dmg-ch', 'dmg-ui']);
  });
});
