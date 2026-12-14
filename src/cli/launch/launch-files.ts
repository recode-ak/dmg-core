import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LaunchProject } from './launch-plan.types';

/**
 * Состояние проекта на диске для плана каркаса контура: тексты файлов от
 * корня и входы графа `scripts/*.graph.ts`.
 * @see src/cli/main-launch.test.ts
 */
export class LaunchFiles {
  constructor(private readonly root: string) {}

  /** Текст файла от корня проекта; нет файла или это каталог — undefined */
  read(path: string): string | undefined {
    try {
      return readFileSync(join(this.root, path), 'utf8');
    } catch {
      return undefined;
    }
  }

  project(): LaunchProject {
    const graphs = [
      ...new Bun.Glob('scripts/*.graph.ts').scanSync({ cwd: this.root }),
    ].sort();
    return { read: (path) => this.read(path), graphs };
  }
}
