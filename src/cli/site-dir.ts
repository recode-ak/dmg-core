import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

/** Страницы читает веб-сервер от другого пользователя */
const DIR_MODE = 0o755;
const FILE_MODE = 0o644;

/**
 * Каталог страниц, который появляется целиком или не появляется: всё пишется
 * во временный рядом и переименовывается.
 * @see src/cli/main-map.test.ts
 */
export class SiteDir {
  private readonly path: string;

  constructor(
    private readonly root: string,
    private readonly name: string,
  ) {
    this.path = resolve(root, name);
  }

  /** Причина, по которой сюда писать нельзя; `undefined` — можно */
  async refusal(): Promise<string | undefined> {
    const { name, path } = this;
    if (path === resolve(this.root)) {
      return `--out ${name} — текущий каталог: назови новый`;
    }
    const found = await lstat(path).catch(() => undefined);
    if (found?.isSymbolicLink()) {
      return `${name} — ссылка, а не каталог: назови сам каталог`;
    }
    if (found && !found.isDirectory()) return `${name} — файл, а не каталог`;
    if (found && (await readdir(path)).length > 0) {
      return `каталог ${name} не пуст — собери в новый`;
    }
    const parent = await lstat(dirname(path)).catch(() => undefined);
    if (!parent) return `нет каталога ${dirname(name)} — создай его`;
    return undefined;
  }

  /** `files` — путь внутри каталога и содержимое */
  async write(files: ReadonlyMap<string, string>): Promise<void> {
    const prefix = join(dirname(this.path), `.${basename(this.path)}-`);
    const temp = await mkdtemp(prefix);
    try {
      await chmod(temp, DIR_MODE);
      for (const [file, content] of files) {
        const target = join(temp, file);
        if (dirname(target) !== temp) {
          await mkdir(dirname(target), { recursive: true });
          await chmod(dirname(target), DIR_MODE);
        }
        await writeFile(target, content);
        await chmod(target, FILE_MODE);
      }
      await rename(temp, this.path);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}
