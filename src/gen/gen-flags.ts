import { GenError } from './gen-error';

/**
 * Общие флаги `dmg-core gen` — у своих видов и видов поставщиков один разбор:
 * `--write`, `--dry-run` (побеждает последний), `--adopt`, повторяемый
 * `--calls <модуль>.<uc>`, `--schedule <расписание>` и `--as <заготовка>` (смысл —
 * `parseArgs`, у видов поставщиков — отказ в `runGen`). Прочий аргумент на `--` — `GenError` с подсказкой usage.
 */
export class GenFlags {
  static parse(argv: readonly string[], usage: string): GenFlags {
    const positional: string[] = [];
    const calls: string[] = [];
    let write = false;
    let adopt = false;
    let schedule: string | undefined;
    let as: string | undefined;
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] ?? '';
      if (!arg.startsWith('--')) positional.push(arg);
      else if (arg === '--write') write = true;
      else if (arg === '--dry-run') write = false;
      else if (arg === '--adopt') adopt = true;
      else if (arg === '--calls') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) {
          throw new GenError('--calls: нужно значение <модуль>.<uc>');
        }
        calls.push(value);
      } else if (arg === '--schedule') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) {
          throw new GenError('--schedule: нужно значение — вид расписания');
        }
        schedule = value;
      } else if (arg === '--as') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) {
          throw new GenError(
            '--as: нужно значение — create, update, get или list',
          );
        }
        as = value;
      } else throw new GenError(`Неизвестная опция ${arg}\n${usage}`);
    }
    return new GenFlags(positional, write, adopt, calls, schedule, as);
  }

  private constructor(
    /** Аргументы без флагов, в порядке ввода; первый — вид */
    readonly positional: readonly string[],
    readonly write: boolean,
    /** Режим перевода legacy-модуля: существующие точки входа не перезаписываются */
    readonly adopt: boolean,
    /** Значения `--calls` в порядке ввода: UC чужих модулей у `gen er` */
    readonly calls: readonly string[],
    /** Значение `--schedule` (последнее): вид расписания у `gen job` */
    readonly schedule: string | undefined,
    /** Значение `--as` (последнее): заготовка у `gen uc` */
    readonly as: string | undefined,
  ) {}
}
