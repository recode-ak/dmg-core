import { posix } from 'node:path';
import { ITEM_RE, MarkdownDoc } from '../docs/markdown-doc';

/**
 * Файл, в котором лист каркаса должен быть назван: ссылается ли он на путь
 * листа и его текст со строкой листа в конце раздела.
 * @see src/cli/launch/launch-doc.test.ts
 */
export class LaunchDoc {
  private readonly doc: MarkdownDoc;

  constructor(
    /** Путь файла от корня проекта */
    readonly path: string,
    readonly text: string,
  ) {
    this.doc = new MarkdownDoc(path, text);
  }

  /** Есть ли ссылка вне кода на файл `target` (путь от корня проекта) */
  names(target: string): boolean {
    const dir = posix.dirname(this.path);
    return this.doc
      .links()
      .some((link) => posix.normalize(posix.join(dir, link.target)) === target);
  }

  /** Есть ли раздел под заголовком `under` */
  has(under: string): boolean {
    return this.doc.headings().some((heading) => heading.text === under);
  }

  /**
   * Текст со строкой `line` после последней строки раздела под заголовком
   * `under`; раздел не назван — в начале файла, до первого раздела; названного
   * заголовка нет — в конце файла. Между пунктами списка пустой строки нет,
   * после прочего текста — есть.
   */
  with(line: string, under?: string): string {
    const lines = this.text.split('\n');
    const headings = this.doc.headings();
    const head = headings.find((heading) => heading.text === under);
    const next =
      under === undefined
        ? headings.find((heading) => heading.level > 1)
        : head &&
          headings.find((h) => h.line > head.line && h.level <= head.level);
    // Номер строки заголовка (с 1) — индекс первой строки под ним.
    const start = head?.line ?? 0;
    let end = next ? next.line - 1 : lines.length;
    while (end > start && (lines[end - 1] ?? '').trim() === '') end--;
    const last = lines[end - 1] ?? '';
    const joined = ITEM_RE.test(last) && ITEM_RE.test(line);
    lines.splice(end, 0, ...(joined || end === 0 ? [line] : ['', line]));
    const text = lines.join('\n');
    return text.endsWith('\n') ? text : `${text}\n`;
  }
}
