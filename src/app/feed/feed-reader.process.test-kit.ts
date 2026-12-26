/**
 * Приложение отдельным процессом: `bun feed-reader.process.test-kit.ts
 * <каталог> <адрес шины> <адрес издателя> <ускорение> [die]`. Настоящий
 * `FeedReader`; своё
 * — `cards.json`, что происходило — `journal.log`. Stdin закрыт — остановка и
 * выход с кодом 0.
 *
 * `die` — где убить себя `SIGKILL`: `<шаг>:<title>` — до строки журнала о шаге;
 * `mark:<title>` — `first` исполнена, отметка не записана; `resync` — после
 * строки `resync`, до самой сверки. `hang:<шаг>:<title>` — шаг не возвращается.
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { ok } from '#core/kernel/result/result';
import type { EventEnvelope } from '../events/event-envelope';
import type { JobReport } from '../job/job-from-def';
import { JsonFile } from '../storage/json-file';
import { Lock } from '../uow/lock';
import { FEED_READER_SOURCE } from './event-stages';
import { FeedReader } from './feed-reader';
import { BoardModuleDef, CardEvents, world } from './feed-reader.test-kit';
import { HttpFeed } from './http-feed';

const [dir = '', busUrl = '', publisherUrl = '', speed = '1', die] =
  process.argv.slice(2);

/** Паузы и сроки от секунды — в `speed` раз короче. */
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((
  handler: (...args: unknown[]) => void,
  ms = 0,
  ...args: unknown[]
) =>
  realTimeout(
    handler,
    ms >= 1000 ? ms / Number(speed) : ms,
    ...args,
  )) as typeof setTimeout;

const journal = (line: string) =>
  appendFileSync(join(dir, 'journal.log'), `${line}\n`);
const crash = (point: string) => {
  if (die === point) process.kill(process.pid, 'SIGKILL');
};
const step = (name: string, envelope: EventEnvelope) => {
  const line = `${name}:${(envelope.payload as { title: string }).title}`;
  crash(line);
  journal(line);
  return line;
};

/** Своё приложения: названия карточек издателя. */
const cards = new JsonFile(join(dir, 'cards.json'));
const Titles = v.array(v.string());
const own = new Lock();

const { api, bus, behaviour } = world();

/** `first` исполнена, следующая запись закладки — её отметка. */
let marking = false;
behaviour.set('first', (envelope) =>
  own.run(async () => {
    const { title } = envelope.payload as { title: string };
    const titles = v.parse(Titles, (await cards.read()) ?? []);
    if (!titles.includes(title)) await cards.write([...titles, title]);
    step('first', envelope);
    marking = die === `mark:${title}`;
  }),
);
for (const name of ['second', 'wide']) {
  behaviour.set(name, async (envelope) => {
    step(name, envelope);
  });
}
for (const name of ['a', 'b']) {
  bus.subscribe(CardEvents.added, async (envelope) => {
    const line = step(name, envelope);
    if (die === `hang:${line}`) await new Promise(() => {});
  });
}

const bookmark = new JsonFile(join(dir, 'feed', 'board.json'));
const log = (level: string) => (source: string) => {
  if (source === FEED_READER_SOURCE) journal(`log:${level}`);
};

const reader = new FeedReader({
  app: 'board-reader',
  api,
  context: {
    bus,
    clock: Date.now,
    logger: {
      debug: () => {},
      info: log('info'),
      warn: log('warn'),
      error: log('error'),
    },
  },
  feed: new HttpFeed({ url: busUrl }, 25_000),
  publishers: [
    {
      name: 'board',
      modules: [BoardModuleDef],
      progress: {
        read: () => bookmark.read(),
        write: async (value) => {
          if (marking) crash(die ?? '');
          await bookmark.write(value);
        },
      },
      // Своё — в точности записи издателя.
      resync: () =>
        own.run(async () => {
          journal('resync');
          crash('resync');
          const response = await fetch(`${publisherUrl}/records`, {
            keepalive: false,
            signal: AbortSignal.timeout(3000),
          });
          const titles = v.parse(Titles, await response.json());
          await cards.write(titles);
          journal('resync-ok');
          return ok<JobReport>({ processed: titles.length, failed: 0 });
        }),
    },
  ],
});

reader.start();
for await (const _ of Bun.stdin.stream());
await reader.stop();
process.exit(0);
