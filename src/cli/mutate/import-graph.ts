/**
 * Граф импортов тестов (D-151, D-184): какие тесты держат файл. Ближние —
 * импортируют его сами или через один модуль (кит, UC над Ar); дальние —
 * глубже, ими проверяют только выжившего. Файл-вход (только `export … from`)
 * прозрачен: тест связан с модулями взятых имён, и вход шагом не считается.
 * Связи файла даёт `links` (`Bun.Transpiler` у `ProcessRunner`, подмена в
 * тестах); узлы — пути от корня, вне корня и в `node_modules` — не узлы.
 * Файл разбирается один раз; окрестности тестов строятся при первом вопросе.
 * @see src/cli/mutate/import-graph.test.ts
 */
import { dirname, relative } from 'node:path';
import type { ModuleLinks } from './module-links';

/** Шагов импорта от теста до файла, который он держит */
const DEPTH = 2;
/** Сколько дальних тестов проверяют выжившего */
const FAR = 10;

/** Файлы от теста — с числом шагов */
type Around = ReadonlyMap<string, number>;

export class ImportGraph {
  private readonly modules = new Map<string, ModuleLinks>();
  private readonly edges = new Map<string, readonly string[]>();
  private close: ReadonlyMap<string, Around> | undefined;
  private whole: ReadonlyMap<string, Around> | undefined;

  /**
   * `root` — корень репо (реальный путь); `tests` — файлы тестов от корня;
   * `links` — связи абсолютного файла с абсолютными путями.
   */
  constructor(
    private readonly root: string,
    private readonly tests: readonly string[],
    private readonly links: (file: string) => ModuleLinks,
  ) {}

  /** Тесты в двух шагах от файла: ближние первыми, затем в порядке `tests` */
  near(file: string): string[] {
    this.close ??= new Map(this.tests.map((t) => [t, this.around(t, DEPTH)]));
    const at = (t: string) => this.close?.get(t)?.get(file);
    return this.tests
      .filter((t) => at(t) !== undefined)
      .sort((a, b) => (at(a) ?? 0) - (at(b) ?? 0));
  }

  /**
   * До `FAR` тестов дальше двух шагов: сперва из каталога файла, затем по
   * числу шагов, затем ближние по пути.
   */
  far(file: string): string[] {
    this.whole ??= new Map(
      this.tests.map((t) => [t, this.around(t, Number.POSITIVE_INFINITY)]),
    );
    const home = dirname(file);
    return this.tests
      .flatMap((test) => {
        const steps = this.whole?.get(test)?.get(file);
        if (steps === undefined || steps <= DEPTH) return [];
        const dir = dirname(test);
        const path = ImportGraph.distance(home, dir);
        return [{ test, away: dir === home ? 0 : 1, steps, path }];
      })
      .sort(
        (a, b) =>
          a.away - b.away ||
          a.steps - b.steps ||
          a.path - b.path ||
          (a.test < b.test ? -1 : 1),
      )
      .slice(0, FAR)
      .map(({ test }) => test);
  }

  /** Каталогов вверх и вниз от `a` до `b` */
  private static distance(a: string, b: string): number {
    return relative(a, b).split('/').filter(Boolean).length;
  }

  /** Файлы в `depth` шагах импорта от теста */
  private around(test: string, depth: number): Around {
    const steps = new Map<string, number>([[test, 0]]);
    let layer = [test];
    for (let step = 1; step <= depth && layer.length > 0; step++) {
      const next: string[] = [];
      for (const file of layer) {
        for (const to of this.targets(file)) {
          if (steps.has(to)) continue;
          steps.set(to, step);
          next.push(to);
        }
      }
      layer = next;
    }
    return steps;
  }

  /** Модули в одном шаге: вход заменён модулями взятых имён */
  private targets(file: string): readonly string[] {
    let found = this.edges.get(file);
    if (found === undefined) {
      found = this.module(file).imports.flatMap(({ path, names }) => {
        if (this.module(path).entry === undefined) return [path];
        const taken =
          names === '*'
            ? []
            : names.map((name) => this.named(path, name, new Set()));
        // имя не найдено или импорт целиком — все модули входа
        return names === '*' || taken.some((t) => t.length === 0)
          ? this.all(path, new Set())
          : taken.flat();
      });
      this.edges.set(file, found);
    }
    return found;
  }

  /** Модули, дающие входу `entry` имя `name`; звёзды — если оно не названо */
  private named(entry: string, name: string, seen: Set<string>): string[] {
    const key = `${entry}\n${name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const statements = this.module(entry).entry ?? [];
    const own = statements.flatMap(({ path, names }) => {
      const from = names === '*' ? undefined : names.get(name);
      return from === undefined ? [] : [{ path, from }];
    });
    if (own.length === 0) {
      return statements
        .filter(({ names }) => names === '*')
        .flatMap(({ path }) =>
          this.module(path).entry === undefined
            ? [path]
            : this.named(path, name, seen),
        );
    }
    return own.flatMap(({ path, from }) => {
      if (this.module(path).entry === undefined) return [path];
      return from === '*'
        ? this.all(path, new Set())
        : this.named(path, from, seen);
    });
  }

  /** Все модули входа, вложенные входы — насквозь */
  private all(entry: string, seen: Set<string>): string[] {
    if (seen.has(entry)) return [];
    seen.add(entry);
    return (this.module(entry).entry ?? []).flatMap(({ path }) =>
      this.module(path).entry === undefined ? [path] : this.all(path, seen),
    );
  }

  /** Связи файла — только узлы графа, пути от корня */
  private module(file: string): ModuleLinks {
    let found = this.modules.get(file);
    if (found === undefined) {
      const { imports, entry } = this.links(`${this.root}/${file}`);
      const inside = <T extends { readonly path: string }>(
        list: readonly T[],
      ): T[] =>
        list
          .map((item) => ({ ...item, path: relative(this.root, item.path) }))
          .filter(
            ({ path }) =>
              !path.startsWith('..') &&
              !path.startsWith('/') &&
              !path.split('/').includes('node_modules'),
          );
      found = {
        imports: inside(imports),
        entry: entry === undefined ? undefined : inside(entry),
      };
      this.modules.set(file, found);
    }
    return found;
  }
}
