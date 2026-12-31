import { InputFile } from '../system/input-file';
import { parseServerManifest } from '../system/server-manifest';
import type { CliResult } from './dmg-core-cli';

/** Ошибка ввода `map`: сообщение — пользователю, код 2. */
class MapArgsError extends Error {}

/**
 * Команда `dmg-core map <манифест> --check` (D-192): проверка манифеста сервера.
 * Проект не загружается — читается только названный файл; все отказы сразу.
 * @see src/cli/main-map.test.ts
 */
export class MapCommand {
  constructor(private readonly root: string) {}

  async run(
    argv: readonly string[],
  ): Promise<CliResult & { readonly usage?: true }> {
    let file: string;
    try {
      file = this.parse(argv);
    } catch (error) {
      if (!(error instanceof MapArgsError)) throw error;
      return { ok: false, usage: true, messages: [error.message] };
    }
    const read = await new InputFile(this.root).read(file);
    if (read === undefined) {
      return { ok: false, messages: [`map: нет файла ${file}`] };
    }
    const manifest = read.ok ? parseServerManifest(read.value) : read;
    if (!manifest.ok) return { ok: false, messages: [...manifest.errors] };
    const count = Object.keys(manifest.value.instances).length;
    return {
      ok: true,
      messages: [`${file}: манифест в порядке, экземпляров — ${count}`],
    };
  }

  /** Путь манифеста; без `--check` команда пока ничего не умеет */
  private parse(argv: readonly string[]): string {
    let file: string | undefined;
    let check = false;
    for (const arg of argv) {
      if (arg === '--check') check = true;
      else if (arg.startsWith('-')) {
        throw new MapArgsError(`map: неизвестный флаг ${arg}`);
      } else if (file !== undefined) {
        throw new MapArgsError(`map: лишний аргумент ${arg}`);
      } else {
        file = arg;
      }
    }
    if (file === undefined) {
      throw new MapArgsError('map: нужен файл манифеста сервера');
    }
    if (!check) {
      throw new MapArgsError(
        'map: нужен --check — страниц команда пока не пишет',
      );
    }
    return file;
  }
}
