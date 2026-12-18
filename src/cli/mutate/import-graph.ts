/**
 * Граф импортов тестов (D-151): какие тесты держат файл — по замыканию их
 * импортов внутри корня репо. Импорты файла даёт `imports` (резолвер Bun у
 * `ProcessRunner`, подмена в тестах); узлы — пути от корня, вне корня и в
 * `node_modules` — не узлы. Файл сканируется один раз; замыкания тестов
 * строятся при первом вопросе.
 */
import { relative } from 'node:path';

export class ImportGraph {
  private readonly edges = new Map<string, readonly string[]>();
  private closures: ReadonlyMap<string, ReadonlySet<string>> | undefined;

  /**
   * `root` — корень репо (реальный путь); `tests` — файлы тестов от корня;
   * `imports` — абсолютные пути импортов абсолютного файла.
   */
  constructor(
    private readonly root: string,
    private readonly tests: readonly string[],
    private readonly imports: (file: string) => readonly string[],
  ) {}

  /** Тесты, чьё замыкание импортов содержит файл (от корня), в порядке `tests` */
  testsOf(file: string): string[] {
    this.closures ??= new Map(this.tests.map((t) => [t, this.closure(t)]));
    return this.tests.filter((t) => this.closures?.get(t)?.has(file));
  }

  private closure(test: string): ReadonlySet<string> {
    const seen = new Set<string>([test]);
    const queue = [test];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      for (const next of this.direct(file)) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return seen;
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
