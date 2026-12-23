import {
  mkdir,
  readdir,
  readFile,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { FieldPrint } from '../../graph/docs/field-print';
import type { DocsFile } from '../../graph/docs/graph-docs.types';
import { StateDocs } from '../../graph/docs/state-docs';
import { DirScan } from '../dir-scan';
import type { GeneratedDiff, GeneratedWrite } from './docs.types';

/**
 * Каталог дерева состояния на диске (D-121): сверка с пересборкой и запись.
 * Свой файл — с маркером первой строкой (`StateDocs.owns`): только такие
 * лишние файлы удаляются; файл без маркера по пути страницы — расхождение
 * «чужой файл», прочие чужие не видны. Совпавшие файлы не трогаются.
 * @see src/cli/main-docs-gen.test.ts
 */
export class GeneratedTree {
  constructor(
    private readonly root: string,
    private readonly dir: string,
  ) {}

  /** Расхождения по пути: правка, нет файла, чужой файл, лишний файл с маркером. */
  async diff(files: readonly DocsFile[]): Promise<GeneratedDiff[]> {
    const present = await this.read();
    const expected = new Map(files.map((file) => [file.path, file.text]));
    const diffs: GeneratedDiff[] = [];
    for (const [path, text] of expected) {
      const found = present.get(path);
      if (found === undefined) diffs.push({ kind: 'нет файла', path });
      else if (!StateDocs.owns(found)) {
        diffs.push({ kind: 'чужой файл', path });
      } else if (found !== text) {
        diffs.push({
          kind: 'изменён',
          path,
          ...(FieldPrint.changed(found, text) ? { reprinted: true } : {}),
        });
      }
    }
    for (const [path, text] of present) {
      if (!expected.has(path) && StateDocs.owns(text)) {
        diffs.push({ kind: 'лишний файл', path });
      }
    }
    return diffs.sort((a, b) =>
      a.path === b.path ? 0 : a.path < b.path ? -1 : 1,
    );
  }

  /**
   * Применяет расхождения `diff(files)` без чужих файлов (их отсекает
   * вызывающий): сначала удаляет лишние с маркером, затем пишет — на ФС без
   * учёта регистра смена регистра `id` не удалит только что записанный файл.
   */
  async write(
    files: readonly DocsFile[],
    diffs: readonly GeneratedDiff[],
  ): Promise<GeneratedWrite> {
    const texts = new Map(files.map((file) => [file.path, file.text]));
    const stale = diffs.filter((diff) => diff.kind === 'лишний файл');
    const fresh = diffs.filter((diff) => diff.kind !== 'лишний файл');
    for (const { path } of stale) {
      const full = resolve(this.root, this.dir, path);
      await unlink(full);
      await this.prune(dirname(full));
    }
    for (const { path } of fresh) {
      const full = resolve(this.root, this.dir, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, texts.get(path) ?? '');
    }
    return { written: fresh.length, removed: stale.length };
  }

  /** Файлы каталога: путь от него → текст; нет каталога — пусто. */
  private async read(): Promise<Map<string, string>> {
    const paths = await new DirScan(this.root).paths(this.dir, '**/*');
    const present = new Map<string, string>();
    for (const path of paths) {
      present.set(
        path,
        await readFile(join(this.root, this.dir, path), 'utf8'),
      );
    }
    return present;
  }

  // Каталог, опустевший после удаления, убирается вверх до каталога дерева.
  private async prune(dir: string): Promise<void> {
    const top = resolve(this.root, this.dir);
    let current = dir;
    while (current.startsWith(`${top}${sep}`)) {
      if ((await readdir(current)).length > 0) return;
      await rmdir(current);
      current = dirname(current);
    }
  }
}
