import { describe, expect, test } from 'bun:test';
import { type ModuleLinks, moduleLinks } from './module-links';

/** Резолвер подмены: `./a` → `/r/a.ts`; `pkg` — без файла */
const resolve = (spec: string) =>
  spec.startsWith('./') ? `/r/${spec.slice(2)}.ts` : undefined;
const specs = (text: string) =>
  new Bun.Transpiler({ loader: 'ts' })
    .scanImports(text)
    .map(({ path }) => path);
const links = (...lines: string[]): ModuleLinks => {
  const text = lines.join('\n');
  return moduleLinks(text, specs(text), resolve);
};
/** Имена импорта из `./m` */
const names = (...lines: string[]) => links(...lines).imports[0]?.names;
const USE = 'use(d, a, b, c, n);';

describe('moduleLinks: имена импортов', () => {
  test('default, псевдонимы, типы — мимо', () => {
    expect(names("import d, { a as b, type C } from './m';", USE)).toEqual([
      'default',
      'a',
    ]);
    expect(names("import d from './m';", USE)).toEqual(['default']);
    expect(names("export { a, default as b } from './m';", 'x();')).toEqual([
      'a',
      'default',
    ]);
  });

  test('несколько строк и комментарии в скобках', () => {
    expect(
      names(
        'import {',
        '  a, // первый { не скобка',
        '  /* c, */ b,',
        "} from './m'; // import x from './m';",
        USE,
      ),
    ).toEqual(['a', 'b']);
  });

  test('имя `type` и значение по умолчанию `type` — не тип', () => {
    expect(names("import { type as a } from './m';", USE)).toEqual(['type']);
    expect(names("import type from './m';", 'use(type);')).toEqual(['default']);
  });

  test.each([
    "import * as n from './m';",
    "import d, * as n from './m';",
    "import './m';",
    "const x = await import('./m');",
    "const x = require('./m');",
    "export * from './m';",
    "export * as n from './m';",
  ])('целиком — `*`: %s', (line) => {
    expect(names(line, USE)).toBe('*');
  });

  test('одно и то же с двух сторон: имена складываются, `*` сильнее', () => {
    expect(
      names("import { a } from './m';", "import { b } from './m';", USE),
    ).toEqual(['a', 'b']);
    expect(names("import { a } from './m';", "await import('./m');", USE)).toBe(
      '*',
    );
  });

  test('`* as` сильнее имён следующей строки; пустые скобки — `*`', () => {
    expect(
      names("import * as n from './m';", "import { a } from './m';", USE),
    ).toBe('*');
    expect(
      moduleLinks("import {} from './m';", ['./m'], resolve).imports,
    ).toEqual([{ path: '/r/m.ts', names: '*' }]);
  });

  test('только типы и пакет без файла — не связь', () => {
    expect(
      links(
        "export type { T } from './m';",
        "import type { U } from './m';",
        "import { x } from 'pkg';",
        'x();',
      ).imports,
    ).toEqual([]);
  });

  test('путь есть, а имён разбор не дал — `*`', () => {
    expect(moduleLinks('unreadable', ['./m'], resolve).imports).toEqual([
      { path: '/r/m.ts', names: '*' },
    ]);
  });

  test('строки со словами import не считаются модулем-входом', () => {
    expect(links('const s = "export * from \'./m\';";').entry).toBeUndefined();
  });
});

describe('moduleLinks: файл-вход', () => {
  test('только `export … from`: имя наружу → имя в модуле', () => {
    const { entry } = links(
      '/** Вход */',
      "export { a as b, c } from './m';",
      "export * as n from './o';",
      "export type { T } from './t';",
      "export * from './p'",
    );
    expect(entry).toEqual([
      {
        path: '/r/m.ts',
        names: new Map([
          ['b', 'a'],
          ['c', 'c'],
        ]),
      },
      { path: '/r/o.ts', names: new Map([['n', '*']]) },
      { path: '/r/p.ts', names: '*' },
    ]);
  });

  test('есть строка кода или импорт — обычный модуль', () => {
    const line = "export * from './m';";
    expect(links(line, 'export const x = 1;').entry).toBeUndefined();
    expect(links("import './o';", line).entry).toBeUndefined();
    expect(
      links("import { a } from './o';", line, 'a();').entry,
    ).toBeUndefined();
    expect(links("import { a } from './o';", line).entry).toBeUndefined();
    expect(links('').entry).toBeUndefined();
  });
});
