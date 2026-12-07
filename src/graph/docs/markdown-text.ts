/**
 * Разметка Markdown дерева состояния (D-121) на уровне заголовков раздела:
 * экземпляр знает свой уровень, `deeper()` — подраздел. Статические — ячейка
 * таблицы, текст ссылки, якорь по `id`, сборка из блоков: одно место правил
 * разметки для страниц, свойств и каталогов.
 */
export class MarkdownText {
  constructor(private readonly level = 1) {}

  heading(text: string): string {
    return `${'#'.repeat(this.level)} ${text}`;
  }

  deeper(): MarkdownText {
    return new MarkdownText(this.level + 1);
  }

  /** Ячейка таблицы: `|` экранирован, переводы строк — `<br>`. */
  static cell(text: string): string {
    return text.replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
  }

  static row(cells: readonly string[]): string {
    return `| ${cells.map(MarkdownText.cell).join(' | ')} |`;
  }

  /** Квадратные скобки не закрывают ссылку раньше времени. */
  static linkText(text: string): string {
    return text.replace(/[[\]]/g, '\\$&');
  }

  static anchor(id: string): string {
    return `<a id="${id}"></a>`;
  }

  /** Блоки через пустую строку; пустые блоки пропускаются. */
  static blocks(blocks: readonly (readonly string[])[]): string[] {
    return blocks
      .filter((block) => block.length > 0)
      .flatMap((block, i) => (i === 0 ? [...block] : ['', ...block]));
  }
}
