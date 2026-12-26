// Общее проб Ф3в. REPO=<клон>. Сроки короче настоящих в 20 раз; часы шины — во столько же быстрее.
const R = process.env.REPO!;
export const kit = await import(`${R}/src/app/feed/feed-reader.test-kit.ts`);
export const { MemoryFeed } = await import(`${R}/src/app/feed/memory-feed.ts`);
export const { SqliteFeed } = await import(`${R}/src/app/sqlite/sqlite-feed.ts`);
export const { FeedSender } = await import(`${R}/src/app/feed/feed-sender.ts`);
export const { FeedError } = await import(`${R}/src/app/feed/feed-error.ts`);
export const { PublisherLoop } = await import(`${R}/src/app/feed/publisher-loop.ts`);
export const { EventStages } = await import(`${R}/src/app/feed/event-stages.ts`);
export const { route } = await import(`${R}/src/app/feed/route.ts`);
export const { MemoryLogger } = await import(`${R}/src/testing/memory-logger.ts`);
export const { ok } = await import(`${R}/src/kernel/result/result.ts`);
export const { CoreErrors } = await import(`${R}/src/kernel/errors/core-errors.ts`);
export const K = 20;
const t0 = Date.now();
export const fast = () => t0 + (Date.now() - t0) * K;
export const nap = (ms: number) => Bun.sleep(ms / K);
export const fail = () => CoreErrors.SERVER_INTERNAL.err();
/** Издатель: настоящий FeedSender; kill() — шина его больше не слышит, без прощания. */
export function maker(bus: any) {
  const pending: any[] = []; const sent = new Set<string>();
  const st: any = { alive: false, serving: false, sender: undefined, cut: undefined, runs: 0 };
  const store: any = {
    modules: [kit.BoardModuleDef],
    outgoing: { modules: [kit.BoardModuleDef], routes: [route(kit.CardEvents.added, 'all'), route(kit.CardEvents.closed, 'all')] },
    pending: async (n: number) => pending.filter((e) => !sent.has(e.eventId)).slice(0, n),
    mark: async (ms: any[]) => { for (const m of ms) sent.add(m.eventId); },
    resend: async () => 0, state: async () => ({ new: 0, refused: 0 }),
  };
  st.up = (serveAfter = 0) => {
    const cut = { dead: false }; st.cut = cut; st.runs++; st.alive = true;
    const feed = { send: (a: string, b: any) => cut.dead ? Promise.reject(new FeedError('unavailable', 'мёртв')) : bus.send(a, b), from: (p: string) => bus.from(p) };
    st.sender = new FeedSender({ app: 'board', feed, stores: [store], api: { defs: [] }, logger: new MemoryLogger(), clock: fast }, { pollMs: 1000 / K, markMs: 10000 / K, downMs: 10000 / K });
    st.sender.start();
    if (serveAfter === 0) st.serving = true;
    else void nap(serveAfter).then(() => { if (!cut.dead) st.serving = true; });
  };
  st.kill = () => { st.cut.dead = true; st.alive = st.serving = false; void st.sender.stop(); };
  st.stop = async () => { st.alive = st.serving = false; await st.sender.stop(); };
  st.put = (...e: any[]) => pending.push(...e);
  return st;
}
export const TIMES = { pollMs: 2000 / K, downMs: 10000 / K, resyncWaitMs: 60000 / K, resyncMs: 60000 / K, resyncMaxMs: 3600000 / K };
export function looper(w: any, spec: any, feed: any) {
  return new PublisherLoop({ app: 'school', publisher: spec, feed, logger: w.app.logger, clock: fast, times: TIMES,
    stages: new EventStages({ api: w.api, bus: w.bus, logger: w.app.logger, times: { stageMs: 60000 / K, retryMs: [1000 / K, 5000 / K] } }) });
}
export const dir = (await import('node:fs')).mkdtempSync(`${process.env.TMPDIR ?? '/tmp'}/p3v-`);
export const msgs = (w: any) => w.ctx.logs.filter((l: any) => l.source === 'feed-reader').map((l: any) => `${l.level}: ${l.message}`);
