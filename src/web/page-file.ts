import { join } from 'node:path';

/** Начертания шрифта страницы: только те, которыми она пишет. */
const FACES = [
  {
    set: 'cyrillic',
    range: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  },
  {
    set: 'latin',
    range:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
];
const WEIGHTS = [400, 700];

/** Из чего собрана страница: пути файлов и `id` тега с данными. */
export interface PageParts {
  /** Разметка с местами `<!--style-->` и `<!--script-->`. */
  readonly page: string;
  readonly styles: readonly string[];
  /** Код страницы: собирается `Bun.build` в момент вызова. */
  readonly entry: string;
  readonly dataId: string;
}

/**
 * Страница одним HTML-файлом: данные, код, стили и шрифт внутри, из сети не
 * берёт ничего.
 * @see src/web/web-page.test.ts
 */
export class PageFile {
  constructor(private readonly parts: PageParts) {}

  async html(value: unknown): Promise<string> {
    const [page, styles, script, faces] = await Promise.all([
      Bun.file(this.parts.page).text(),
      Promise.all(this.parts.styles.map((path) => Bun.file(path).text())),
      this.script(),
      this.faces(),
    ]);
    const style = `<style>${faces}\n${styles.join('\n')}</style>`;
    // «<» внутри данных и кода не должен закрыть тег.
    const data = JSON.stringify(value).replaceAll('<', '\\u003c');
    const scripts = [
      `<script type="application/json" id="${this.parts.dataId}">${data}</script>`,
      `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>`,
    ].join('\n');
    // Замена функцией: `$&` в данных — не подстановка.
    return page
      .replace('<!--style-->', () => style)
      .replace('<!--script-->', () => scripts);
  }

  private async script(): Promise<string> {
    const built = await Bun.build({
      entrypoints: [this.parts.entry],
      target: 'browser',
      format: 'esm',
      minify: true,
    });
    const text = await built.outputs[0]?.text();
    if (text === undefined) throw new Error('Код страницы не собрался');
    return text;
  }

  private async faces(): Promise<string> {
    const faces = FACES.flatMap(({ set, range }) =>
      WEIGHTS.map(async (weight) => {
        const name = `fonts/roboto-condensed-${set}-${weight}-normal.woff2`;
        const bytes = await Bun.file(join(import.meta.dir, name)).bytes();
        const data = Buffer.from(bytes).toString('base64');
        return `@font-face{font-family:"Roboto Condensed";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range}}`;
      }),
    );
    return (await Promise.all(faces)).join('\n');
  }
}
