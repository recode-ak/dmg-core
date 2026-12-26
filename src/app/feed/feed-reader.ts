import { resolve } from 'node:path';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { AppContext, Logger } from '../context';
import { JsonFile } from '../storage/json-file';
import { Lock } from '../uow/lock';
import { EventStages, FEED_READER_SOURCE } from './event-stages';
import type { Feed, FeedApi, Publisher } from './feed.types';
import { PublisherLoop } from './publisher-loop';
import { quiet } from './quietly';

/**
 * Читатель событий соседей: у каждого издателя свой цикл. Событие доходит до
 * реакций приложения и подписчиков шины, место чтения — в файле издателя.
 * Шина одна на приложение; у издателя может быть своя (`feed`).
 */
export class FeedReader {
  private readonly loops: readonly PublisherLoop[];
  private readonly halt = new AbortController();
  private running: Promise<unknown> | undefined;
  /** Вызовы `catchUp` — по одному: два разбора одной страницы повторили бы реакции. */
  private readonly catching = new Lock();

  constructor(spec: {
    app: string;
    api: FeedApi;
    context: Pick<AppContext, 'bus' | 'logger' | 'clock'>;
    feed?: Feed;
    publishers: readonly Publisher[];
  }) {
    const { bus, clock } = spec.context;
    // Бросивший логгер кончил бы цикл издателя.
    const logger = quiet(spec.context.logger);
    check(spec.app, spec.publishers);
    warnOrphans(spec.api.defs, spec.publishers, logger);
    const stages = new EventStages({ api: spec.api, bus, logger });
    this.loops = spec.publishers.map(
      (publisher) =>
        new PublisherLoop({
          app: spec.app,
          publisher,
          feed: spec.feed,
          stages,
          logger,
          clock,
        }),
    );
  }

  /** Запускает циклы издателей; повторный и после `stop()` — исключение. */
  start(): void {
    if (this.running !== undefined || this.halt.signal.aborted) {
      throw new Error('FeedReader: start() — один раз и не после stop()');
    }
    // Идущий `catchUp` разбирает те же страницы: сначала он.
    this.running = this.catching
      .run(async () => {})
      .then(() =>
        Promise.all(this.loops.map((loop) => loop.run(this.halt.signal))),
      );
  }

  /** Прерывает паузы и запросы; идущему этапу даёт закончить. */
  async stop(): Promise<void> {
    this.halt.abort();
    await this.running;
    await this.catching.run(async () => {});
  }

  /** Дочитать до конца без пауз — для тестов приложения. */
  catchUp(): Promise<void> {
    if (this.running !== undefined || this.halt.signal.aborted) {
      return Promise.reject(
        new Error('FeedReader: catchUp() — не после start() или stop()'),
      );
    }
    return this.catching.run(async () => {
      const drains = this.loops.map((loop) => loop.drain(this.halt.signal));
      // Замок держится, пока идут все: сбой одного не отпускает остальных.
      for (const result of await Promise.allSettled(drains)) {
        if (result.status === 'rejected') throw result.reason;
      }
    });
  }
}

/** Неверное объявление — исключение сборки. */
function check(app: string, publishers: readonly Publisher[]): void {
  const refuse = (text: string): never => {
    throw new Error(`FeedReader: ${text}`);
  };
  if (!app) refuse('пустое имя приложения');
  const names = new Set<string>();
  const modules = new Map<string, string>();
  const files = new Set<unknown>();
  for (const { name, modules: contracts, progress } of publishers) {
    if (!name) refuse('пустое имя издателя');
    if (name === app) refuse(`издатель ${name} — это само приложение`);
    if (names.has(name)) refuse(`два издателя с именем ${name}`);
    names.add(name);
    for (const m of contracts) {
      if (!m.external) {
        refuse(`модуль ${m.name} — не внешний контракт: нужен external: true`);
      }
      const owner = modules.get(m.name);
      if (owner !== undefined && owner !== name) {
        refuse(`модуль ${m.name} — у издателей ${owner} и ${name}`);
      }
      modules.set(m.name, name);
    }
    const file =
      progress instanceof JsonFile ? resolve(progress.path) : progress;
    if (files.has(file)) refuse(`издатель ${name}: закладка занята другим`);
    files.add(file);
  }
}

/**
 * Реакция на событие не своего модуля, которого не даёт ни один издатель, —
 * `warn`, а не отказ: его может давать мост (D-37).
 */
function warnOrphans(
  defs: readonly AnyModuleDef[],
  publishers: readonly Publisher[],
  logger: Logger,
): void {
  const eventNames = (modules: readonly AnyModuleDef[]) =>
    modules.flatMap((m) =>
      m.aggregates.flatMap((a) => Object.values(a.events).map((e) => e.name)),
    );
  const known = new Set([
    ...eventNames(defs.filter((m) => !m.external)),
    ...eventNames(publishers.flatMap((p) => p.modules)),
  ]);
  for (const module of defs) {
    for (const reaction of module.reactions) {
      for (const { name } of reaction.on) {
        if (known.has(name)) continue;
        const id = `${module.name}/${reaction.name}`;
        logger.warn(
          FEED_READER_SOURCE,
          `Реакция ${id} на событие ${name}: издателя нет в publishers`,
          { reaction: id, event: name },
        );
      }
    }
  }
}
