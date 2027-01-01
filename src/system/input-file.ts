import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Разобранный вход команды: значение или все причины отказа */
export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] };

/**
 * JSON-файл, написанный человеком (D-192): отказ называет строку и столбец,
 * повтор ключа — тоже отказ. `JSON.parse` не делает ни того, ни другого,
 * поэтому текст сначала разбирает `Bun.build`.
 * @see src/system/input-file.test.ts
 */
export class InputFile {
  constructor(private readonly root: string) {}

  /** `name` — путь, как его назвал человек; `undefined` — файла нет */
  async read(name: string): Promise<Parsed<unknown> | undefined> {
    const raw = await readFile(resolve(this.root, name), 'utf8').catch(
      () => undefined,
    );
    if (raw === undefined) return undefined;
    const text = raw.replace(/^\uFEFF/, '');
    if (text.trim() === '') return { ok: false, errors: [`${name} пуст`] };
    const errors = await this.faults(name, text);
    if (errors.length > 0) return { ok: false, errors };
    // `Bun.build` мягче JSON: кавычки `'`, `0x10`, второй документ.
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, errors: [`${name} — не JSON: ${reason}`] };
    }
  }

  /** Ошибки и предупреждения разбора; загрузчик — json при любом расширении */
  private async faults(name: string, text: string): Promise<string[]> {
    const { logs } = await Bun.build({
      entrypoints: ['input:file'],
      throw: false,
      plugins: [
        {
          name: 'input-file',
          setup(build) {
            build.onResolve({ filter: /^input:/ }, () => ({
              path: 'file',
              namespace: 'input',
            }));
            build.onLoad({ filter: /.*/, namespace: 'input' }, () => ({
              contents: text,
              loader: 'json',
            }));
          },
        },
      ],
    });
    return logs.map(({ message, position }) => {
      const at = position ? `:${position.line}:${position.column}` : '';
      return `${name}${at} — ${message}`;
    });
  }
}
