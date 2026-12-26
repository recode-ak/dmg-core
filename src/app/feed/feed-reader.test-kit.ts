// Общее тестов читателя: два издателя-договора и приложение с тремя реакциями
// на настоящем `ApiApp`, шина в памяти, закладка — `JsonFile`.
import * as v from 'valibot';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { EventReactionDef } from '#core/domain/contracts/event-reaction-def';
import {
  type AnyModuleDef,
  ModuleDef,
} from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { ok, type Result } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import { testEnvelope } from '#core/testing/test-envelope';
import { ApiApp } from '../api-app/api-app';
import type { ModuleFactory } from '../api-app/api-app.types';
import type { ModuleDeps } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EventEnvelope } from '../events/event-envelope';
import { InProcEventBus } from '../events/in-proc-event-bus';
import type { JobReport } from '../job/job-from-def';
import { ModuleFromDef } from '../module/module-from-def';
import { ReactionFromDef } from '../reaction/reaction-from-def';
import { JsonFile } from '../storage/json-file';
import { EnvelopeSchema } from './envelope-schema';
import type {
  Audience,
  Feed,
  FeedCursor,
  FeedPage,
  FeedSource,
  Publisher,
  PublisherSign,
} from './feed.types';
import { MemoryFeed } from './memory-feed';
import type { UnsignedPage } from './page';

const event = <P extends v.GenericSchema>(payload: P) => ({
  label: 'Событие',
  description: 'Событие соседа.',
  exposed: true,
  payload,
});

const card = v.object({ title: F.string('текст') });

export const CardEvents = EventDef.define('board.card', {
  added: event(card),
  closed: event(card),
});

export const PersonEvents = EventDef.define('people.person', {
  joined: event(v.object({ title: F.string('имя') })),
});

export const contract = (
  name: string,
  aggregate: string,
  events: Record<string, EventDef>,
) =>
  ModuleDef.define({
    name,
    label: name,
    description: `Договор ${name}.`,
    external: true,
    dependsOn: [],
    aggregates: [
      AggregateDef.define({
        name: aggregate,
        label: aggregate,
        description: `Агрегат ${aggregate}.`,
        state: v.object({ ...BaseEntityFields }),
        events,
        errors: ErrorDef.define(aggregate.toUpperCase(), {}),
      }),
    ],
    useCases: [],
    reactions: [],
    jobs: [],
  });

export const BoardModuleDef = contract('board', 'card', CardEvents);
export const PeopleModuleDef = contract('people', 'person', PersonEvents);

const reaction = (
  name: string,
  on: readonly [typeof CardEvents.added, ...(typeof CardEvents.closed)[]],
) =>
  EventReactionDef.define({
    name,
    label: name,
    description: `Реакция ${name}.`,
    on,
    touches: [],
    emits: [],
  });

const First = reaction('first', [CardEvents.added]);
const Second = reaction('second', [CardEvents.added]);
const Wide = reaction('wide', [CardEvents.added, CardEvents.closed]);
type AnyReaction = typeof First | typeof Hello;

const moduleDef = (
  name: string,
  dependsOn: readonly AnyModuleDef[],
  reactions: readonly AnyReaction[],
) =>
  ModuleDef.define({
    name,
    label: name,
    description: `Модуль ${name}.`,
    dependsOn,
    aggregates: [],
    useCases: [],
    reactions,
    jobs: [],
  });

const Base = moduleDef('base', [], [First, Second]);
const Top = moduleDef('top', [Base], [Wide]);

export const added = (title: string): EventEnvelope =>
  testEnvelope(CardEvents.added, { title });
export const closed = (title: string): EventEnvelope =>
  testEnvelope(CardEvents.closed, { title });

export type Behaviour = (
  envelope: EventEnvelope,
) => Result<void, never> | Promise<unknown>;

/** Реакция на событие второго издателя — только по просьбе теста. */
const Hello = EventReactionDef.define({
  name: 'hello',
  label: 'hello',
  description: 'Реакция hello.',
  on: [PersonEvents.joined],
  touches: [],
  emits: [],
});

export function world(options: { bus?: EventBus; people?: boolean } = {}) {
  /** Что исполнялось: `реакция:title`. */
  const calls: string[] = [];
  const behaviour = new Map<string, Behaviour>();
  const impl = (def: AnyReaction) =>
    class extends ReactionFromDef<AnyReaction, ModuleDeps> {
      constructor(deps: ModuleDeps, module: AnyModuleDef) {
        super(def, deps, module);
      }

      protected async react(envelope: EventEnvelope) {
        const { title } = envelope.payload as { title: string };
        calls.push(`${def.name}:${title}`);
        const answer = await behaviour.get(def.name)?.(envelope);
        return (answer ?? ok()) as Result<void, never>;
      }
    };
  const factory = (
    def: AnyModuleDef,
    reactions: readonly AnyReaction[],
  ): ModuleFactory<never> => ({
    def,
    create: (deps) =>
      new ModuleFromDef(
        def,
        {
          useCases: {},
          reactions: Object.fromEntries(
            reactions.map((r) => [r.name, impl(r)]),
          ),
          jobs: {},
        },
        deps,
      ),
  });
  const ctx = testAppContext();
  const bus = options.bus ?? new InProcEventBus(ctx.app.logger);
  const app = { ...ctx.app, bus };
  const greet = options.people
    ? [factory(moduleDef('greet', [], [Hello]), [Hello])]
    : [];
  const api = new ApiApp<never>(app, [
    factory(Top, [Wide]),
    factory(Base, [First, Second]),
    ...greet,
  ]);
  const feed = journal(app.clock);
  /** Записи самого читателя: у реакций и шины свой источник. */
  const logged = () =>
    ctx.logs
      .filter((l) => l.source === 'feed-reader')
      .map((l) => [l.level, l.meta] as const);
  const send = (...envelopes: EventEnvelope[]) =>
    feed.append(envelopes.map((envelope) => ({ envelope, to: 'all' })));
  return { ctx, app, api, bus, feed, calls, behaviour, logged, send };
}

/** `JsonFile`, чьи записи видны тесту и по приказу отказывают. */
export function watched(path: string) {
  const file = new JsonFile(path);
  const writes: unknown[] = [];
  const control = { fail: (_value: unknown): boolean => false };
  return {
    file,
    writes,
    control,
    read: () => file.read(),
    async write(value: unknown) {
      if (control.fail(value)) throw new Error('диск полон');
      writes.push(structuredClone(value));
      await file.write(value);
    },
  };
}

/** Шина, у которой есть только этот источник. */
export function behind(source: FeedSource): Feed {
  return {
    send: () => Promise.reject(new Error('издатель пишет мимо стенда')),
    from: () => source,
  };
}

/** Ответ подменённого источника: отметку издателя допишет `spied`. */
type Stub = UnsignedPage & { readonly publisher?: PublisherSign };

/** Запуск тот же, что у `journal`: смена запуска была бы поводом сверке. */
const STUB_SIGN: PublisherSign = { run: 'memory', mark: 1 };

/** Издатель с подсчётом сверок. */
export function publisher(
  source: FeedSource,
  progress: Publisher['progress'],
  overrides: Partial<Publisher> = {},
) {
  const resyncs = { count: 0 };
  const value: Publisher = {
    name: 'board',
    modules: [BoardModuleDef],
    feed: behind(source),
    progress,
    resync: async () => {
      resyncs.count += 1;
      return ok<JobReport>({ processed: 0, failed: 0 });
    },
    ...overrides,
  };
  return Object.assign(value, { resyncs });
}

/** Источник поверх ленты: считает вопросы, ответ можно подменить. */
export function spied(feed: FeedSource) {
  const asked: (FeedCursor | null | undefined)[] = [];
  const control: {
    answer?: (after: FeedCursor | null | undefined) => Promise<Stub>;
  } = {};
  return {
    asked,
    control,
    read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
      asked.push(after);
      const page =
        control
          .answer?.(after)
          .then((stub): FeedPage => ({ publisher: STUB_SIGN, ...stub })) ??
        feed.read(app, after);
      // Ответ — через таймер, как по сети: цикл без паузы не запирает тест.
      return page.then(async (ready) => {
        await Bun.sleep(0);
        return ready;
      });
    },
  };
}

/** Ждёт условие; не дождалось за 4 с — исключение. */
export async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('условие не наступило');
    await Bun.sleep(1);
  }
}

export function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/**
 * Шина в памяти глазами читателя `board`. «Не конверт» шина не принимает:
 * вместо него она пишет заготовку, а на странице источник подменяет обратно.
 */
export function journal(clock: () => number, name = 'board') {
  const bus = new MemoryFeed({ clock, alive: [name] });
  /** Что отдать вместо заготовки, по её `eventId`. */
  const spoiled = new Map<string, unknown>();
  const stand = (envelope: EventEnvelope): EventEnvelope => {
    if (v.is(EnvelopeSchema, envelope)) return envelope;
    const placeholder = added('заготовка');
    spoiled.set(placeholder.eventId, envelope);
    return placeholder;
  };
  return {
    bus,
    async read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
      const page = await bus.from(name).read(app, after);
      if (page.kind !== 'page') return page;
      const events = page.events.map(({ seq, envelope }) => {
        const { eventId } = envelope as EventEnvelope;
        return { seq, envelope: spoiled.get(eventId) ?? envelope };
      });
      return { ...page, events };
    },
    async append(
      entries: readonly { envelope: EventEnvelope; to: Audience }[],
    ) {
      for (const { envelope, to } of entries) {
        await bus.put(name, stand(envelope), to);
      }
    },
  };
}
