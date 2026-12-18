import { describe, expect, test } from 'bun:test';
import { ImportGraph } from './import-graph';

const ROOT = '/repo';

/** Импорты по файлу: пути от корня → абсолютные, как отдаёт резолвер. */
function graph(edges: Record<string, string[]>, tests: string[]) {
  const scanned: string[] = [];
  const g = new ImportGraph(ROOT, tests, (file) => {
    scanned.push(file);
    return (edges[file.slice(ROOT.length + 1)] ?? []).map(
      (to) => `${ROOT}/${to}`,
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
    expect(g.testsOf('src/b.ts')).toEqual(['src/a.test.ts']);
    expect(g.testsOf('src/c.ts')).toEqual(['src/c.test.ts']);
    expect(g.testsOf('src/d.ts')).toEqual([]);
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
    expect(g.testsOf('src/ar.ts')).toEqual([
      'src/ar-kit.test.ts',
      'src/uc.test.ts',
    ]);
    expect(g.testsOf('src/uc.ts')).toEqual([
      'src/uc.test.ts',
      'src/far.test.ts',
    ]);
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
    expect(g.testsOf('src/a.ts')).toEqual(['src/a.test.ts', 'src/b.test.ts']);
    expect(g.testsOf('src/b.ts')).toEqual(['src/a.test.ts', 'src/b.test.ts']);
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
      return file === `${ROOT}/src/a.test.ts`
        ? [
            '/elsewhere/x.ts',
            `${ROOT}/node_modules/dmg-x/y.ts`,
            `${ROOT}-2/z.ts`,
          ]
        : [];
    });
    expect(g.testsOf('src/a.ts')).toEqual([]);
    expect(scanned).toEqual([`${ROOT}/src/a.test.ts`]);
  });
});
