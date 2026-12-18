/**
 * Граф импортов тестов (D-151): какие тесты держат файл — импортируют его
 * сами или через один модуль (кит, UC над Ar), внутри корня репо. Дальше —
 * сборка, бот, e2e: интеграция, а не держатель строки (замер open-school:
 * Ar достижим из 383 тестов из 612, на двух шагах — из 50). Импорты файла
 * даёт `imports` (резолвер Bun у `ProcessRunner`, подмена в тестах); узлы — пути от корня, вне корня и в
 * `node_modules` — не узлы. Файл сканируется один раз; окрестности тестов
 * строятся при первом вопросе.
 */
import { relative } from 'node:path';

/** Шагов импорта от теста до файла, который он держит */
const DEPTH = 2;

export class ImportGraph {
  private readonly edges = new Map<string, readonly string[]>();
  private near: ReadonlyMap<string, ReadonlyMap<string, number>> | undefined;

  /**
   * `root` — корень репо (реальный путь); `tests` — файлы тестов от корня;
   * `imports` — абсолютные пути импортов абсолютного файла.
   */
  constructor(
    private readonly root: string,
    private readonly tests: readonly string[],
    private readonly imports: (file: string) => readonly string[],
  ) {}

  /** Тесты, держащие файл (от корня): ближние первыми, затем в порядке `tests` */
  testsOf(file: string): string[] {
    this.near ??= new Map(this.tests.map((t) => [t, this.around(t)]));
    const at = (t: string) => this.near?.get(t)?.get(file);
    return this.tests
      .filter((t) => at(t) !== undefined)
      .sort((a, b) => (at(a) ?? 0) - (at(b) ?? 0));
  }

  /** Файлы в `DEPTH` шагах импорта от теста — с числом шагов */
  private around(test: string): ReadonlyMap<string, number> {
    const steps = new Map<string, number>([[test, 0]]);
    let layer = [test];
    for (let depth = 1; depth <= DEPTH; depth++) {
      const next: string[] = [];
      for (const file of layer) {
        for (const to of this.direct(file)) {
          if (steps.has(to)) continue;
          steps.set(to, depth);
          next.push(to);
        }
      }
      layer = next;
    }
    return steps;
  }

  /** Прямые импорты файла — узлы графа (от корня) */
  private direct(file: string): readonly string[] {
    let found = this.edges.get(file);
    if (found === undefined) {
      found = this.imports(`${this.root}/${file}`)
        .map((path) => relative(this.root, path))
        .filter(
          (path) =>
            !path.startsWith('..') &&
            !path.startsWith('/') &&
            !path.split('/').includes('node_modules'),
        );
      this.edges.set(file, found);
    }
    return found;
  }
}
