import { posix } from 'node:path';
import { DocLinks } from './doc-links';
import type { DocReport } from './doc-report';
import type { Shipment } from './docs.types';
import type { MarkdownDoc } from './markdown-doc';

const RULE = 'DOC-04';
/** Строка вывода `bun pm pack --dry-run`: `packed 1.1KB LICENSE` */
const PACKED_RE = /^packed \S+ (.+)$/gm;

/**
 * Ссылки поставляемых документов на то, что есть в репо, но не едет в поставку
 * (DOC-04): у потребителя они битые. Состав — `bun pm pack` корня; пакет без
 * `files` не проверяется. Цели, которых нет вовсе, — у `DocLinks`.
 * @see src/cli/docs/shipped-links.test.ts
 */
export class ShippedLinks {
  constructor(
    private readonly docs: readonly MarkdownDoc[],
    private readonly exists: (path: string) => boolean,
    private readonly shipment: Shipment | undefined,
  ) {}

  /** Состав поставки пакета с `files`; скрипты пакета не запускаются, на диск ничего не пишется */
  static pack(root: string): Shipment {
    // Тот же bun, что исполняет CLI: `bun` в PATH может не быть.
    const run = Bun.spawnSync(
      [process.execPath, 'pm', 'pack', '--dry-run', '--ignore-scripts'],
      { cwd: root, stdin: 'ignore' },
    );
    // Под `bun run --parallel` в терминале вывод цветной.
    const text = (out: Buffer) => Bun.stripANSI(out.toString());
    if (run.exitCode !== 0) {
      const error = text(run.stderr)
        .trim()
        .replace(/\s*\n\s*/g, ' ');
      return { error: error || `код ${run.exitCode}` };
    }
    const files = [...text(run.stdout).matchAll(PACKED_RE)].map(
      ([, path = '']) => path,
    );
    return files.includes('package.json')
      ? { files }
      : { error: 'вывод не разобран: в нём нет package.json' };
  }

  report(into: DocReport): void {
    if (this.shipment === undefined) return;
    if ('error' in this.shipment) {
      into.add(
        RULE,
        'package.json',
        undefined,
        `состав поставки не собрать (bun pm pack: ${this.shipment.error}): исправь package.json`,
      );
      return;
    }
    const shipped = ShippedLinks.withDirs(this.shipment.files);
    for (const doc of this.docs) {
      if (!shipped.has(doc.path)) continue;
      for (const { href, target, line } of doc.links()) {
        const path = DocLinks.resolve(doc.path, target);
        if (path.startsWith('..') || !this.exists(path)) continue;
        if (shipped.has(path.replace(/\/$/, ''))) continue;
        into.add(
          RULE,
          doc.path,
          line,
          `ссылка ${href} ведёт в ${path}: файл не едет в поставку (files в package.json), у потребителя она битая: нужен потребителю — добавь в files; нужен только команде пакета — путь кодом или полный адрес в репозитории`,
        );
      }
    }
  }

  /** Файлы поставки и все каталоги над ними, корень — `.` */
  private static withDirs(files: readonly string[]): ReadonlySet<string> {
    const paths = new Set(files);
    for (const file of files) {
      for (
        let dir = posix.dirname(file);
        !paths.has(dir);
        dir = posix.dirname(dir)
      ) {
        paths.add(dir);
      }
    }
    return paths;
  }
}
