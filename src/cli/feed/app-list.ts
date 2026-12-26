import * as v from 'valibot';
import { GuestCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import type { Clock, Logger } from '../../app/context';
import { Outage } from '../../app/feed/outage';
import { FEED_SOURCE } from '../../app/feed/presence';
import { HttpCommandTransport } from '../../app/remote/http-command-transport';
import { JsonFile } from '../../app/storage/json-file';

/** Имя шины у сервиса: заголовок `dmg-app` и след вопроса. */
const APP = 'dmg-feed';

/** Пауза от ответа до следующего вопроса. */
const PAUSE_MS = 10 * 60_000;

const Name = v.pipe(v.string(), v.minLength(1));
const Listed = v.object({ apps: v.array(v.object({ name: Name })) });
const Copy = v.array(Name);

/**
 * Имена приложений из сервиса (`apps.listApps`) с копией в файле: сервис лежит
 * — работает прежний список.
 * @see docs/reference/transport-bus.md
 */
export class AppList {
  private names: readonly string[] | undefined;
  /** Что лежит в копии: пишем только отличное от этого. */
  private saved: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** Почему не ответил сервис — запись транспорта. */
  private fault:
    | { readonly reason: string; readonly meta?: Record<string, unknown> }
    | undefined;
  private readonly transport: HttpCommandTransport;
  private readonly copy: JsonFile;
  private readonly outage: Outage;

  constructor(
    private readonly spec: {
      url: string;
      copy: string;
      logger: Logger;
      clock: Clock;
    },
    private readonly pauseMs = PAUSE_MS,
  ) {
    const keep: Logger['warn'] = (_, message, meta) => {
      this.fault = { reason: message.replace('Сервис недоступен: ', ''), meta };
    };
    this.transport = new HttpCommandTransport({
      url: spec.url,
      app: APP,
      logger: { debug: keep, info: keep, warn: keep, error: keep },
    });
    this.copy = new JsonFile(spec.copy);
    this.outage = new Outage(spec.logger, spec.clock, FEED_SOURCE);
  }

  /** С копией не ждёт ответа; без неё ждёт: иначе предупредил бы о знакомых. */
  async start(): Promise<void> {
    await this.restore();
    const first = this.ask();
    if (this.names === undefined) await first;
  }

  has(name: string): boolean {
    return this.names?.includes(name) ?? false;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async restore(): Promise<void> {
    try {
      const read = await this.copy.read();
      if (read === undefined) return;
      this.names = v.parse(Copy, read);
      this.saved = JSON.stringify(this.names);
    } catch (error) {
      this.warn('Копия списка приложений не читается', error);
    }
  }

  private async ask(): Promise<void> {
    const wire = await this.transport.send(
      'apps',
      { uc: 'listApps', input: {} },
      new GuestCaller(),
      Trace.forJob({ name: APP }),
    );
    const { fault } = this;
    this.fault = undefined;
    if (this.stopped) return;
    const listed = wire.ok ? v.safeParse(Listed, wire.value) : undefined;
    if (listed?.success) {
      await this.take(listed.output.apps.map(({ name }) => name).sort());
    } else {
      const reason =
        fault?.reason ??
        (wire.ok ? 'ответ не по форме' : `ошибка ${wire.error.code}`);
      this.outage.failed('warn', `Список приложений не получен: ${reason}`, {
        url: this.spec.url,
        ...fault?.meta,
      });
    }
    this.timer = setTimeout(() => this.ask(), this.pauseMs);
  }

  private async take(names: readonly string[]): Promise<void> {
    this.outage.over('Список приложений снова получен', { url: this.spec.url });
    this.names = names;
    const text = JSON.stringify(names);
    if (text === this.saved) return;
    try {
      await this.copy.write(names);
      this.saved = text;
    } catch (error) {
      this.warn('Копия списка приложений не записана', error);
    }
  }

  private warn(message: string, error: unknown): void {
    this.spec.logger.warn(FEED_SOURCE, message, {
      file: this.copy.path,
      reason: String(error),
    });
  }
}
