import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * JSON-файл хранилища (D-118): `read` отдаёт разобранное содержимое, `write`
 * пишет JSON во временный файл того же каталога и заменяет им прежний
 * `rename`. Читатель видит прежний файл или новый целиком; разбор схемой Def и
 * сверка версии остаются у репозитория (D-36).
 */
export class JsonFile {
  constructor(readonly path: string) {}

  /** Разобранное содержимое; файла нет — `undefined`, битый JSON — исключение. */
  async read(): Promise<unknown> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
    return JSON.parse(text);
  }

  /**
   * Запись целиком: JSON с отступом 2 в `<path>.<pid>.<uuid>.tmp`, затем
   * `rename`; каталога нет — создаётся, сбой — временный файл удаляется.
   */
  async write(value: unknown): Promise<void> {
    const text = JSON.stringify(value, undefined, 2);
    const tmp = `${this.path}.${process.pid}.${randomUUID()}.tmp`;
    await mkdir(dirname(this.path), { recursive: true });
    try {
      await writeFile(tmp, text);
      await rename(tmp, this.path);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
  }
}

/** Файла нет — ошибка `ENOENT` от `readFile`. */
function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}
