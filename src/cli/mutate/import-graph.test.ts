import { describe, expect, test } from 'bun:test';
import { ImportGraph } from './import-graph';
import type { ModuleLinks } from './module-links';

const ROOT = '/repo';

/** Связи модуля из одних путей: имена — все */
const whole = (paths: readonly string[]): ModuleLinks => ({
  imports: paths.map((path) => ({ path, names: '*' })),
});

/** Связи по файлам: импорты `путь → имена`, вход — `путь → имя наружу` */
type Files = Record<
  string,
  {
    imports?: Record<string, '*' | string[]>;
    entry?: [string, '*' | Record<string, string>][];
  }
>;

function linked(files: Files, tests: string[]) {
  return new ImportGraph(ROOT, tests, (file) => {
    const { imports = {}, entry } = files[file.slice(ROOT.length + 1)] ?? {};
    const out: ModuleLinks = {
      imports: Object.entries(imports).map(([to, names]) => ({
        path: `${ROOT}/${to}`,
        names,
      })),
    };
    return entry === undefined
      ? out
      : {
          ...out,
          entry: entry.map(([to, names]) => ({
            path: `${ROOT}/${to}`,
            names: names === '*' ? '*' : new Map(Object.entries(names)),
          })),
        };
  });
}

/** Импорты по файлу: пути от корня → абсолютные, как отдаёт резолвер. */
function graph(edges: Record<string, string[]>, tests: string[]) {
  const scanned: string[] = [];
  const g = new ImportGraph(ROOT, tests, (file) => {
    scanned.push(file);
    return whole(
      (edges[file.slice(ROOT.length + 1)] ?? []).map((to) => `${ROOT}/${to}`),
    );
  });
  return { g, scanned };
}

describe('ImportGraph', () => {
  test('тест, импортирующий файл через цепочку, держит его; чужой — нет', () => {
    const { g } = graph(
      {
        'src/a.test.ts': ['src/a.ts'],
        'src/a.ts': ['src/b.ts'],
        'src/c.test.ts': ['src/c.ts'],
      },
      ['src/a.test.ts', 'src/c.test.ts'],
    );
    expect(g.near('src/b.ts')).toEqual(['src/a.test.ts']);
    expect(g.near('src/c.ts')).toEqual(['src/c.test.ts']);
    expect(g.near('src/d.ts')).toEqual([]);
  });

  test('дальше двух шагов — не держит: сборка и e2e — интеграция; ближние — первыми', () => {
    const { g } = graph(
      {
        'src/far.test.ts': ['src/app.ts'],
        'src/app.ts': ['src/uc.ts'],
        'src/uc.ts': ['src/ar.ts'],
        'src/uc.test.ts': ['src/uc.ts'],
        'src/ar-kit.test.ts': ['src/ar.ts'],
      },
      ['src/far.test.ts', 'src/uc.test.ts', 'src/ar-kit.test.ts'],
    );
    expect(g.near('src/ar.ts')).toEqual([
      'src/ar-kit.test.ts',
      'src/uc.test.ts',
    ]);
    expect(g.near('src/uc.ts')).toEqual(['src/uc.test.ts', 'src/far.test.ts']);
  });

  test('цикл импортов не зацикливает; файл сканируется один раз', () => {
    const { g, scanned } = graph(
      {
        'src/a.test.ts': ['src/a.ts', 'src/b.ts'],
        'src/b.test.ts': ['src/b.ts'],
        'src/a.ts': ['src/b.ts'],
        'src/b.ts': ['src/a.ts'],
      },
      ['src/a.test.ts', 'src/b.test.ts'],
    );
    expect(g.near('src/a.ts')).toEqual(['src/a.test.ts', 'src/b.test.ts']);
    expect(g.near('src/b.ts')).toEqual(['src/a.test.ts', 'src/b.test.ts']);
    expect([...scanned].sort()).toEqual(
      ['src/a.test.ts', 'src/a.ts', 'src/b.test.ts', 'src/b.ts'].map(
        (f) => `${ROOT}/${f}`,
      ),
    );
  });

  test('вне корня и в node_modules — не узлы графа', () => {
    const scanned: string[] = [];
    const g = new ImportGraph(ROOT, ['src/a.test.ts'], (file) => {
      scanned.push(file);
      return whole(
        file === `${ROOT}/src/a.test.ts`
          ? [
              '/elsewhere/x.ts',
              `${ROOT}/node_modules/dmg-x/y.ts`,
              `${ROOT}-2/z.ts`,
            ]
          : [],
      );
    });
    expect(g.near('src/a.ts')).toEqual([]);
    expect(scanned).toEqual([`${ROOT}/src/a.test.ts`]);
  });

  describe('файл-вход прозрачен', () => {
    const test_ = 'a.test.ts';
    const entry: Files['index.ts'] = {
      entry: [
        ['a.ts', { a: 'a' }],
        ['b.ts', { renamed: 'b' }],
      ],
    };
    const reaches = (files: Files, ...targets: string[]) => {
      const g = linked(files, [test_]);
      return targets.map((t) => g.near(t).length > 0);
    };

    test('взято имя — держит его модуль, а не соседние', () => {
      const files: Files = {
        [test_]: { imports: { 'index.ts': ['renamed'] } },
        'index.ts': entry,
      };
      expect(reaches(files, 'a.ts', 'b.ts')).toEqual([false, true]);
    });

    test('вход не считается шагом: тест → UC → вход → Def держит Def', () => {
      const files: Files = {
        [test_]: { imports: { 'uc.ts': '*' } },
        'uc.ts': { imports: { 'index.ts': ['a'] } },
        'index.ts': entry,
      };
      expect(reaches(files, 'a.ts', 'b.ts')).toEqual([true, false]);
    });

    test.each([
      ['импорт целиком', '*' as const],
      ['имя не найдено', ['нет']],
    ])('%s — все модули входа', (_, names) => {
      const files: Files = {
        [test_]: { imports: { 'index.ts': names } },
        'index.ts': entry,
      };
      expect(reaches(files, 'a.ts', 'b.ts')).toEqual([true, true]);
    });

    test('звезда — только если имени нет среди названных', () => {
      const files: Files = {
        [test_]: { imports: { 'index.ts': ['a'] } },
        'index.ts': {
          entry: [
            ['a.ts', { a: 'a' }],
            ['s.ts', '*'],
          ],
        },
      };
      expect(reaches(files, 'a.ts', 's.ts')).toEqual([true, false]);
      files[test_] = { imports: { 'index.ts': ['z'] } };
      expect(reaches(files, 'a.ts', 's.ts')).toEqual([false, true]);
    });

    test('вход во входе — до модуля имени; `* as n` — вход целиком; цикл входов не зацикливает', () => {
      const files: Files = {
        [test_]: { imports: { 'index.ts': ['deep'] } },
        'index.ts': {
          entry: [
            ['sub.ts', '*'],
            ['index.ts', '*'],
          ],
        },
        'sub.ts': {
          entry: [
            ['c.ts', { deep: 'x' }],
            ['d.ts', { other: 'other' }],
            ['index.ts', '*'],
          ],
        },
      };
      expect(reaches(files, 'c.ts', 'd.ts')).toEqual([true, false]);
      files['index.ts'] = { entry: [['sub.ts', { deep: '*' }]] };
      files['sub.ts'] = {
        entry: [
          ['c.ts', '*'],
          ['d.ts', { other: 'other' }],
        ],
      };
      expect(reaches(files, 'c.ts', 'd.ts')).toEqual([true, true]);
      files[test_] = { imports: { 'index.ts': '*' } };
      files['index.ts'] = {
        entry: [
          ['index.ts', '*'],
          ['c.ts', '*'],
        ],
      };
      expect(reaches(files, 'c.ts')).toEqual([true]);
    });
  });

  describe('дальние тесты', () => {
    /** Цепочка `тест → a → b → x.ts`; `steps` — лишние звенья */
    const chain = (tests: Record<string, number>) => {
      const edges: Record<string, string[]> = {};
      for (const [t, steps] of Object.entries(tests)) {
        let from = t;
        for (let i = 1; i < steps; i++) {
          const link = `links/${t}/${i}.ts`;
          edges[from] = [link];
          from = link;
        }
        edges[from] = ['src/dir/x.ts'];
      }
      return graph(edges, Object.keys(tests)).g;
    };

    test('дальше двух шагов — в дальних, ближние — нет', () => {
      const g = chain({ 'a.test.ts': 1, 'b.test.ts': 2, 'c.test.ts': 3 });
      expect(g.near('src/dir/x.ts')).toEqual(['a.test.ts', 'b.test.ts']);
      expect(g.far('src/dir/x.ts')).toEqual(['c.test.ts']);
      expect(g.far('src/none.ts')).toEqual([]);
    });

    test('сперва каталог файла, затем меньше шагов, затем ближе по пути, затем по имени', () => {
      const tests = {
        'other/deep/er/a.test.ts': 3,
        'src/b.test.ts': 4,
        'src/dir/c.test.ts': 6,
        'src/other/d.test.ts': 3,
        'src/e.test.ts': 3,
        'src/f.test.ts': 3,
      };
      const order = [
        'src/dir/c.test.ts',
        'src/e.test.ts',
        'src/f.test.ts',
        'src/other/d.test.ts',
        'other/deep/er/a.test.ts',
        'src/b.test.ts',
      ];
      expect(chain(tests).far('src/dir/x.ts')).toEqual(order);
      // порядок тестов на входе не решает
      const reversed = Object.fromEntries(Object.entries(tests).reverse());
      expect(chain(reversed).far('src/dir/x.ts')).toEqual(order);
    });

    test('ближе по пути — каталогами, а не длиной имён', () => {
      const g = chain({
        'src/a/b/c.test.ts': 3,
        'src/verylongdirectoryname/d.test.ts': 3,
      });
      expect(g.far('src/dir/x.ts')).toEqual([
        'src/verylongdirectoryname/d.test.ts',
        'src/a/b/c.test.ts',
      ]);
    });

    test('не больше десяти', () => {
      const g = chain(
        Object.fromEntries(
          Array.from({ length: 12 }, (_, i) => [`t${10 + i}.test.ts`, 3]),
        ),
      );
      expect(g.far('src/dir/x.ts')).toHaveLength(10);
    });
  });
});
