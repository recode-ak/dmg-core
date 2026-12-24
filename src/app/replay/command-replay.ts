import { createHash } from 'node:crypto';
import type { Command } from '#core/domain/contracts/command';
import type { AnyUseCaseDef } from '#core/domain/contracts/use-case-def';
import type { Caller } from '#core/kernel/caller/caller';
import { type CoreError, CoreErrors } from '#core/kernel/errors/core-errors';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { ok, type Result } from '#core/kernel/result/result';
import { SchemaMark } from '#core/kernel/schema/schema-mark';
import type { Trace } from '#core/kernel/trace/trace';
import type { AppContext } from '../context';
import type { ReplayClaim } from './replay-store';

/**
 * Обход метки секрета на процесс: кэш `contains` живёт в экземпляре.
 * Неразбираемый вид выхода (`lazy`…) считается секретом: ответ не хранится,
 * повтор — `executed`.
 */
const SECRET = new SchemaMark('secret');

/** Метка личного во входе; `F.secret` и неразбираемое — тоже. */
const SENSITIVE = new SchemaMark('sensitive');

/**
 * Отсев повторов command UC модуля по `requestId` клиента (D-56) поверх
 * порта `app.replay`. Ключ — модуль, вызывающий и `requestId`; вход —
 * канонический JSON `{ uc, input }`, у входа с меткой — его отпечаток; `requestId` в логе — только в `meta`.
 * Кого отсеивает и что при сбоях —
 * @see docs/concepts/uc-path.md
 * @see src/app/module/module-from-def.test.ts
 */
export class CommandReplay {
  /**
   * Маркер «исполнено» вместо ответа с `F.secret` (D-116): плоский JSON-объект
   * `{ '~dmg-replay': 'executed' }`, переживает JSON-хранилище. Ключ с `~`
   * у ответа UC по схемам `F.*` нереален — остаточная коллизия принята.
   */
  private static readonly MARKER = '~dmg-replay';
  private static readonly EXECUTED = { [CommandReplay.MARKER]: 'executed' };

  constructor(
    private readonly module: string,
    private readonly app: Pick<AppContext, 'replay' | 'logger'>,
  ) {}

  async run<O, E>(
    def: AnyUseCaseDef,
    command: Command,
    caller: Caller,
    trace: Trace,
    execute: () => Promise<Result<O, E>>,
  ): Promise<Result<O, E | CoreError>> {
    const requestId = trace.clientRequestId;
    const who = CommandReplay.callerKey(caller, trace);
    if (
      def.type !== 'command' ||
      requestId === undefined ||
      who === undefined
    ) {
      return execute();
    }
    const source = `${this.module}.${command.uc}`;
    const key = JSON.stringify([this.module, ...who, requestId]);
    const input = CommandReplay.fingerprint(
      def,
      key,
      CommandReplay.canonical({ uc: command.uc, input: command.input }),
    );
    let claim: ReplayClaim;
    try {
      claim = await this.app.replay.claim(key, input);
    } catch (error) {
      this.app.logger.error(source, 'Не удалось занять запрос', {
        requestId,
        ...serializeError(error),
      });
      return CoreErrors.SERVER_INTERNAL.err();
    }
    const secret = SECRET.contains(def.output);
    if (claim.kind === 'answered') {
      // На чтении решает схема, а не форма: ответ, записанный до появления
      // метки, тоже не уходит; маркер при снятой метке не уходит как `O`.
      if (secret || CommandReplay.isExecuted(claim.answer)) {
        return this.conflict(source, requestId, 'executed');
      }
      this.app.logger.info(source, 'Повтор запроса: сохранённый ответ', {
        requestId,
      });
      // Ответ сохранён под тем же ключом и тем же `{ uc, input }`, а имя UC
      // в модуле уникально: это `Ok` того же UC, то есть его выход `O`.
      return ok(claim.answer as O);
    }
    if (claim.kind === 'conflict') {
      return this.conflict(source, requestId, claim.reason);
    }
    const { token } = claim;
    let res: Result<O, E>;
    try {
      res = await execute();
    } catch (error) {
      await this.settle(source, requestId, () =>
        this.app.replay.release(key, token),
      );
      throw error;
    }
    await this.settle(source, requestId, () =>
      res.ok
        ? this.app.replay.complete(
            key,
            token,
            secret ? CommandReplay.EXECUTED : res.value,
          )
        : this.app.replay.release(key, token),
    );
    return res;
  }

  private conflict(
    source: string,
    requestId: string,
    reason: 'input' | 'in_progress' | 'executed',
  ): Result<never, CoreError> {
    this.app.logger.info(source, 'Повтор запроса отклонён', {
      requestId,
      reason,
    });
    return CoreErrors.REQUEST_CONFLICT.err({ requestId, reason });
  }

  /** `complete` или `release`; сбой — `error` в логгер (ERR-07). */
  private async settle(
    source: string,
    requestId: string,
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await write();
    } catch (error) {
      this.app.logger.error(source, 'Не удалось записать итог запроса', {
        requestId,
        ...serializeError(error),
      });
    }
  }

  /** Сохранённый ответ — маркер «исполнено»: проверка формы, не ссылки. */
  private static isExecuted(answer: unknown): boolean {
    if (typeof answer !== 'object' || answer === null) return false;
    return (
      Object.keys(answer).length === 1 &&
      (answer as Record<string, unknown>)[CommandReplay.MARKER] === 'executed'
    );
  }

  /**
   * Часть ключа о вызывающем: `user` — субъект, `delegate` — субъект и
   * заместитель, гость — канал и посетитель. Нет — без отсева: `system`
   * (повтор определяет внешняя операция) и гость без посетителя (иначе один
   * гость получит ответ другого).
   */
  private static callerKey(
    caller: Caller,
    trace: Trace,
  ): readonly string[] | undefined {
    const log = caller.toLog();
    switch (log.kind) {
      case 'user':
        return ['user', log.subjectId];
      case 'delegate':
        return ['delegate', log.subjectId, log.actorId];
      case 'guest': {
        const { channel } = trace;
        if (channel?.visitorId === undefined) return undefined;
        return ['guest', channel.name, channel.visitorId];
      }
      case 'system':
        return undefined;
    }
  }

  /**
   * Что лежит в хранилище отсева как вход: у операции с меткой — отпечаток,
   * сами данные там не оседают. Ключ внутри — чтобы одинаковый вход разных
   * людей не совпадал.
   */
  private static fingerprint(
    def: AnyUseCaseDef,
    key: string,
    input: string,
  ): string {
    if (!SENSITIVE.contains(def.input)) return input;
    const hash = createHash('sha256').update(`${key}\n${input}`);
    return `sha256:${hash.digest('hex')}`;
  }

  /** JSON с отсортированными ключами объектов: порядок ключей — не вход. */
  private static canonical(value: unknown): string {
    return JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        return item;
      }
      return Object.fromEntries(
        Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    });
  }
}
