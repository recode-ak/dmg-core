import * as v from 'valibot';
import type { DelegationClaim } from '#core/app/index';
import type { Command } from '#core/domain/contracts/command';
import { F } from '#core/kernel/fields/fields';
import { err, ok, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import {
  CreateTaskUcDef,
  ListTasksUcDef,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/contract';
import type { App } from '../assembly/app';
import type { CliIo } from './runner-cli.types';

/**
 * Коды выхода: успех, ошибка ввода, бизнес-отказ (`Err` операции), ошибка
 * окружения (`EXIT_CONFIG` ставит `main.ts`: до CLI дело не доходит).
 */
export const EXIT_OK = 0;
export const EXIT_USAGE = 1;
export const EXIT_REJECTED = 2;
export const EXIT_CONFIG = 3;

export const USAGE =
  'Использование: create-task --title <текст> [--user <uuid>] [--on-behalf <uuid> --delegation <id>] | list-tasks [--user <uuid>] [--on-behalf <uuid> --delegation <id>]';

/**
 * Опции каждой команды; `--user` — общая, без неё вызов от гостя.
 * `--on-behalf` и `--delegation` — заявка на делегирование (D-89), вместе.
 */
const OPTIONS = {
  'create-task': ['title', 'user', 'on-behalf', 'delegation'],
  'list-tasks': ['user', 'on-behalf', 'delegation'],
} as const;

const USER_ID = F.uuid('пользователя');

type CliCommand = keyof typeof OPTIONS;
type OptionOf<C extends CliCommand> = (typeof OPTIONS)[C][number];
type Options<C extends CliCommand> = Partial<Record<OptionOf<C>, string>>;

/** Разобранная команда CLI. */
type CliRequest =
  | {
      readonly command: 'create-task';
      readonly title: string;
      readonly user?: string;
      readonly claim?: DelegationClaim;
    }
  | {
      readonly command: 'list-tasks';
      readonly user?: string;
      readonly claim?: DelegationClaim;
    };

/** UC `todo`, которые умеет CLI: одна точка `dispatch` на все команды. */
type TodoUcDef = typeof CreateTaskUcDef | typeof ListTasksUcDef;

/**
 * CLI-раннер учебного приложения (D-50) — транспорт: argv → `Trace` (канал
 * `cli`, новый `requestId`) → `Caller` от резолвера → UC `todo` через
 * `api.dispatch`, `Result` JSON в stdout. Решений не принимает. Новая
 * команда — опции в `OPTIONS`, вариант `CliRequest`, ветки `parse`/`command`.
 */
export class RunnerCli {
  constructor(private readonly app: App) {}

  async run(argv: readonly string[], io: CliIo): Promise<number> {
    const parsed = RunnerCli.parse(argv);
    if (!parsed.ok) {
      io.err(parsed.error);
      io.err(USAGE);
      return EXIT_USAGE;
    }
    const request = parsed.value;
    const trace = Trace.fromRequest({
      requestId: crypto.randomUUID(),
      channel: { name: 'cli' },
    });
    const resolved = await this.app.callers.resolve(
      request.user,
      trace,
      request.claim,
    );
    if (!resolved.ok) {
      io.out(JSON.stringify(resolved));
      return EXIT_REJECTED;
    }
    const caller = resolved.value;
    const res = await this.app.api.dispatch(
      TodoModuleDef,
      RunnerCli.command(request),
      caller,
      trace,
    );
    io.out(JSON.stringify(res));
    return res.ok ? EXIT_OK : EXIT_REJECTED;
  }

  /** Запрос CLI → команда UC. */
  private static command(request: CliRequest): Command<TodoUcDef> {
    switch (request.command) {
      case 'create-task':
        return CreateTaskUcDef.command({ title: request.title });
      case 'list-tasks':
        return ListTasksUcDef.command({});
    }
  }

  /** argv → запрос; ошибка ввода — текст для stderr. */
  private static parse(argv: readonly string[]): Result<CliRequest, string> {
    const [command, ...args] = argv;
    if (!RunnerCli.isCommand(command)) {
      return err(`неизвестная команда: ${command ?? '—'}`);
    }
    const parsed = RunnerCli.options(command, args);
    if (!parsed.ok) return parsed;
    const { title } = parsed.value;
    // Резолверу — строчными, как отдаёт `F.uuid`: `v.is` значение не меняет.
    const user = parsed.value.user?.toLowerCase();
    if (user !== undefined && !v.is(USER_ID, user)) {
      return err(`--user: не uuid — ${user}`);
    }
    const claim = RunnerCli.claim(parsed.value);
    if (!claim.ok) return claim;
    switch (command) {
      case 'create-task':
        if (title === undefined) return err('create-task: нужен --title');
        return ok({ command, title, user, claim: claim.value });
      case 'list-tasks':
        return ok({ command, user, claim: claim.value });
    }
  }

  /** `--on-behalf` и `--delegation` — обе или ни одной; заместитель — `--user`. */
  private static claim(
    options: Partial<Record<'user' | 'on-behalf' | 'delegation', string>>,
  ): Result<DelegationClaim | undefined, string> {
    const principalId = options['on-behalf']?.toLowerCase();
    const delegationId = options.delegation;
    if (principalId === undefined && delegationId === undefined) {
      return ok(undefined);
    }
    if (principalId === undefined || delegationId === undefined) {
      return err('--on-behalf и --delegation задаются вместе');
    }
    if (!v.is(USER_ID, principalId)) {
      return err(`--on-behalf: не uuid — ${principalId}`);
    }
    // Заместитель — `--user`; без него заявка заведомо отклоняется резолвером.
    return ok({
      principalId,
      actorId: options.user?.toLowerCase() ?? '',
      delegationId,
    });
  }

  private static isCommand(name: string | undefined): name is CliCommand {
    return name !== undefined && Object.hasOwn(OPTIONS, name);
  }

  /** Пары `--имя значение` из разрешённых для команды, каждая — один раз. */
  private static options<C extends CliCommand>(
    command: C,
    args: readonly string[],
  ): Result<Options<C>, string> {
    const allowed: readonly OptionOf<C>[] = OPTIONS[command];
    const options: Options<C> = {};
    for (let i = 0; i < args.length; i += 2) {
      const flag = args[i] ?? '';
      const value = args[i + 1];
      const name = allowed.find((option) => `--${option}` === flag);
      if (name === undefined) {
        return err(`${command}: неизвестная опция ${flag}`);
      }
      if (options[name] !== undefined) {
        return err(`${command}: ${flag} указан дважды`);
      }
      if (value === undefined || value.startsWith('--')) {
        return err(`${command}: нет значения у ${flag}`);
      }
      options[name] = value;
    }
    return ok(options);
  }
}
