import { realpathSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import * as v from 'valibot';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { F } from '../kernel/fields/fields';
import { Trace } from '../kernel/trace/trace';
import type { CallApp, CallAppFactory } from './call-command.types';
import type { DocsResult } from './docs-command.types';

/** Разобранные аргументы `call` */
type CallArgs = {
  readonly module: string;
  readonly uc: string;
  readonly input: unknown;
  readonly user?: string;
  readonly live: boolean;
};

/** Ошибка ввода `call`: сообщение — пользователю, код 2 */
class CallArgsError extends Error {}

/** Отказ по состоянию проекта: сообщение — пользователю, код 1 */
class CallRefusal extends Error {}

const USER_ID = F.uuid('пользователя');

const GUIDE = '(гайд call.md)';

/**
 * Команда `dmg-core call <модуль>.<uc> [--input '<json>'] [--user <uuid>]
 * [--live]` (R-19): UC приложения по имени. Фабрика — `export default` файла
 * `call.app`, каталог данных — `APP_DATA_DIR` (путь от корня запуска).
 * Каталог из `call.live` или внутри него — отказ без `--live` до загрузки
 * кода приложения; сравнение — по `realpath`, симлинк не обходит. Result
 * UC и отказ резолвера — JSON в `out`; `Err` — код 1, ошибка ввода — 2.
 * @see docs/guides/call.md
 */
export class CallCommand {
  constructor(
    private readonly root: string,
    private readonly env: Readonly<Record<string, string | undefined>>,
  ) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const args = CallCommand.parse(argv);
      const config = await ProjectConfig.read(this.root);
      const section = config?.call;
      if (section === undefined) {
        throw new CallRefusal(
          `call: задай call.app в ${ProjectConfig.file} — файл фабрики приложения ${GUIDE}`,
        );
      }
      const dataDir = this.dataDir(section.live, args.live);
      const app = await this.load(section.app, dataDir);
      return await CallCommand.call(app, args);
    } catch (error) {
      if (error instanceof CallArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof CallRefusal) {
        return { ok: false, messages: [error.message] };
      }
      if (error instanceof ProjectConfigError) {
        return { ok: false, messages: [`call: ${error.message}`] };
      }
      throw error;
    }
  }

  /**
   * Каталог данных из окружения; живой без `--live` — отказ. Фабрике уходит
   * проверенный `realpath`: подмена симлинка после проверки не уводит в живой.
   */
  private dataDir(live: readonly string[], allowLive: boolean): string {
    const raw = this.env.APP_DATA_DIR;
    if (raw === undefined || raw === '') {
      throw new CallRefusal(
        `call: задай APP_DATA_DIR — каталог данных приложения; живые данные — только с --live ${GUIDE}`,
      );
    }
    const dir = resolve(this.root, raw);
    const real = CallCommand.real(dir);
    if (allowLive) return real;
    const hit = live.some((path) =>
      CallCommand.within(real, CallCommand.real(resolve(this.root, path))),
    );
    if (hit) {
      throw new CallRefusal(
        `call: каталог данных ${dir} — живой (call.live): останови приложение, сделай копию и вызывай на копии, или добавь --live ${GUIDE}`,
      );
    }
    return real;
  }

  /** Фабрика `call.app` → приложение; форма проверяется по признакам */
  private async load(file: string, dataDir: string): Promise<CallApp> {
    const path = resolve(this.root, file);
    if (!(await Bun.file(path).exists())) {
      throw new CallRefusal(`call: нет файла ${file}`);
    }
    const entry: { default?: unknown } = await import(path);
    if (typeof entry.default !== 'function') {
      throw new CallRefusal(
        `call: ${file} — нужен export default (dataDir: string) => CallApp`,
      );
    }
    const app: unknown = await (entry.default as CallAppFactory)(dataDir);
    const problem = CallCommand.shapeProblem(app);
    if (problem) {
      throw new CallRefusal(
        `call: ${file} — фабрика вернула не CallApp: ${problem}`,
      );
    }
    return app as CallApp;
  }

  private static async call(app: CallApp, args: CallArgs): Promise<DocsResult> {
    const stop = app.start?.();
    try {
      const trace = Trace.fromRequest({
        requestId: crypto.randomUUID(),
        channel: { name: 'cli' },
      });
      const resolved = await app.callers.resolve(args.user, trace);
      if (!resolved.ok) {
        return { ok: false, messages: [], out: [JSON.stringify(resolved)] };
      }
      const result = await app.api.dispatchByName(
        args.module,
        { uc: args.uc, input: args.input },
        resolved.value,
        trace,
      );
      return { ok: result.ok, messages: [], out: [JSON.stringify(result)] };
    } finally {
      // Остановка — форма не проверена заранее: не функция не перекрывает итог.
      if (typeof stop === 'function') await stop();
    }
  }

  private static shapeProblem(app: unknown): string | undefined {
    const candidate = app as Partial<Record<string, Record<string, unknown>>>;
    if (typeof candidate?.api?.dispatchByName !== 'function') {
      return 'нет api.dispatchByName';
    }
    if (typeof candidate.callers?.resolve !== 'function') {
      return 'нет callers.resolve';
    }
    const { start } = candidate as { start?: unknown };
    if (start !== undefined && typeof start !== 'function') {
      return 'start — функция';
    }
    return undefined;
  }

  /** `realpath` пути; нет на диске — ближайшего существующего предка и хвост */
  private static real(path: string): string {
    try {
      return realpathSync(path);
    } catch {
      const parent = dirname(path);
      if (parent === path) return path;
      return join(CallCommand.real(parent), basename(path));
    }
  }

  /** `dir` — сам `base` или внутри него */
  private static within(dir: string, base: string): boolean {
    const rel = relative(base, dir);
    return (
      rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../'))
    );
  }

  private static parse(argv: readonly string[]): CallArgs {
    const [address, ...rest] = argv;
    if (address === undefined || address.startsWith('-')) {
      throw new CallArgsError('call: нужен адрес <модуль>.<uc>');
    }
    const [module, uc, ...extra] = address.split('.');
    if (!module || !uc || extra.length > 0) {
      throw new CallArgsError(
        `call: адрес «${address}» — ожидается <модуль>.<uc>`,
      );
    }
    const seen = new Set<string>();
    let input: unknown = {};
    let user: string | undefined;
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i] ?? '';
      if (!flag.startsWith('-')) {
        throw new CallArgsError(`call: лишний аргумент ${flag}`);
      }
      if (!['--input', '--user', '--live'].includes(flag)) {
        throw new CallArgsError(`call: неизвестный флаг ${flag}`);
      }
      if (seen.has(flag)) {
        throw new CallArgsError(`call: ${flag} указан дважды`);
      }
      seen.add(flag);
      if (flag === '--live') continue;
      const value = rest[++i];
      if (value === undefined) {
        throw new CallArgsError(`call: нет значения у ${flag}`);
      }
      if (flag === '--input') input = CallCommand.json(value);
      else if (!v.is(USER_ID, value)) {
        throw new CallArgsError(`call: --user — не uuid: ${value}`);
      } else user = value.toLowerCase();
    }
    const live = seen.has('--live');
    return user === undefined
      ? { module, uc, input, live }
      : { module, uc, input, user, live };
  }

  private static json(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch (error) {
      throw new CallArgsError(
        `call: --input — не JSON: ${(error as Error).message}`,
      );
    }
  }
}
