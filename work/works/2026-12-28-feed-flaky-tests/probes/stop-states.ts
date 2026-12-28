// bun work/works/2026-12-28-feed-flaky-tests/probes/stop-states.ts [N] — что делает остановка шины с запросом в каждом состоянии.
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testUuid } from '#core/testing/test-uuid';

const N = Number(process.argv[2] ?? 3);
const sleep = Bun.sleep;

const bodyOf = (n: number, size = 0) =>
  JSON.stringify({
    run: 'run-1',
    events: [{ from: 'shop', to: 'all', envelope: {
      name: 'todo.task.created', payload: { t: 'x'.repeat(size) }, eventId: testUuid(n),
      occurredAt: Date.now(), aggregateId: testUuid(1),
      cause: { kind: 'request', requestId: 'r' }, correlationId: 'c',
    } }],
  });
const head = (body: string, extra = '') =>
  `POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: shop\r\n${extra}content-length: ${Buffer.byteLength(body)}\r\n\r\n`;

/** Сокет клиента: что пришло и чем кончилось. */
function client(port: number) {
  const s: Socket = connect(port, '127.0.0.1');
  const got: Buffer[] = [];
  let end = '';
  const closed = new Promise<void>((r) => {
    s.on('error', (e: Error & { code?: string }) => { end = e.code ?? e.message; });
    s.on('end', () => { end ||= 'FIN'; });
    s.on('close', () => { end ||= 'close'; r(); });
  });
  s.on('data', (d) => got.push(d as Buffer));
  const text = () => Buffer.concat(got).toString('latin1');
  return {
    s, closed, text,
    opened: new Promise<void>((r) => s.on('connect', () => r())),
    outcome: () => {
      const t = text();
      const statuses = [...t.matchAll(/HTTP\/1\.1 (\d+)/g)].map((m) => m[1]);
      const len = Number(/content-length: (\d+)/i.exec(t)?.[1] ?? 0);
      const body = t.length - t.indexOf('\r\n\r\n') - 4;
      const whole = statuses.length > 0 ? (body >= len ? '' : ` ТЕЛО ${body} из ${len}`) : '';
      return `${statuses.join('+') || 'нет ответа'}${whole}, ${end || 'открыт'}`;
    },
  };
}

async function bus() {
  const dir = mkdtempSync(join(tmpdir(), 'stop-states-'));
  mkdirSync(join(dir, 'bus'));
  const seen: Record<string, unknown> = {};
  const child = Bun.spawn(['bun', join(import.meta.dir, 'bus-child.ts'), dir], {
    ipc: (m) => { Object.assign(seen, m); }, stdout: 'inherit', stderr: 'inherit',
  });
  const wait = async (key: string) => {
    for (let i = 0; !(key in seen); i++) {
      if (i > 5000) throw new Error(`нет ${key}`);
      await sleep(2);
    }
    return seen[key];
  };
  const url = (await wait('url')) as string;
  const file = join(dir, 'bus', 'feed.db');
  return {
    port: Number(new URL(url).port), child, wait, file,
    stop: () => child.send({ stop: true }),
    /** Процесс стоит `ms`, затем остановка в том же ходе. */
    async blockStop(ms: number) { child.send({ block: ms, stop: true }); await wait('blocked'); },
    took: async () => Math.round((await wait('done') as number) - (await wait('stopping') as number)),
    count: () => { const db = new Database(file, { readonly: true });
      const { n } = db.query<{ n: number }, []>("SELECT count(*) AS n FROM events WHERE name LIKE 'todo%'").get()!; db.close(); return n; },
    async [Symbol.asyncDispose]() { child.kill('SIGKILL'); await child.exited; rmSync(dir, { recursive: true }); },
  };
}
type Bus = Awaited<ReturnType<typeof bus>>;
type Client = ReturnType<typeof client>;
const occupy = (file: string) => {
  const db = new Database(file); db.run('BEGIN EXCLUSIVE');
  return () => { db.run('COMMIT'); db.close(); };
};
const body = bodyOf(10);
const full = head(body) + body;

const cases: Record<string, (b: Bus) => Promise<Client>> = {
  'A  очередь ядра: весь запрос пришёл, не accept’нут': async (b) => {
    await b.blockStop(300);
    const c = client(b.port); await c.opened; c.s.write(full);
    return c;
  },
  'B1 соединение открыто, байтов нет; запрос после остановки': async (b) => {
    const c = client(b.port); await c.opened; await sleep(1500);
    b.stop(); await sleep(100); c.s.write(full);
    return c;
  },
  'B2 принято, половина заголовков; остальное после остановки': async (b) => {
    const c = client(b.port); await c.opened; c.s.write(full.slice(0, 30)); await sleep(200);
    b.stop(); await sleep(100); c.s.write(full.slice(30));
    return c;
  },
  'B3 принято, остальное уже в сокете, не прочитано': async (b) => {
    const c = client(b.port); await c.opened; c.s.write(full.slice(0, 30)); await sleep(200);
    await b.blockStop(300); c.s.write(full.slice(30));
    return c;
  },
  'C1 заголовки прочитаны, половина тела; остальное после остановки': async (b) => {
    const cut = head(body).length + 20;
    const c = client(b.port); await c.opened; c.s.write(full.slice(0, cut)); await sleep(200);
    b.stop(); await sleep(300); c.s.write(full.slice(cut));
    return c;
  },
  'C2 то же, остальное уже в сокете, не прочитано': async (b) => {
    const cut = head(body).length + 20;
    const c = client(b.port); await c.opened; c.s.write(full.slice(0, cut)); await sleep(200);
    await b.blockStop(300); c.s.write(full.slice(cut));
    return c;
  },
  'D  обработчик ждёт файл; отпущен через 500 мс после остановки': async (b) => {
    const release = occupy(b.file);
    const c = client(b.port); await c.opened; c.s.write(full); await sleep(200);
    b.stop(); await sleep(500); release();
    return c;
  },
  'D2 обработчик ждёт файл, соединение connection: close': async (b) => {
    const release = occupy(b.file);
    const c = client(b.port); await c.opened;
    c.s.write(head(body, 'connection: close\r\n') + body); await sleep(200);
    b.stop(); await sleep(500); release();
    return c;
  },
  'G  сокет послал партию, за ним /ping; остановка — по ответу на /ping': async (b) => {
    const release = occupy(b.file);
    b.child.send({ block: 300 }); await b.wait('blocked');
    const c = client(b.port); await c.opened; c.s.write(full);
    await (await fetch(`http://127.0.0.1:${b.port}/ping`, { keepalive: false })).text();
    b.stop(); await sleep(200); release();
    return c;
  },
  'E  ответ пишется: страница, клиент не читает 700 мс': async (b) => {
    for (let i = 0; i < 6; i++) {
      const big = bodyOf(20 + i, 200_000);
      const c = client(b.port); await c.opened; c.s.write(head(big, 'connection: close\r\n') + big); await c.closed;
    }
    const c = client(b.port); await c.opened; c.s.pause();
    c.s.write('GET /events?from=shop&after=0 HTTP/1.1\r\nhost: x\r\ndmg-app: school\r\n\r\n');
    await sleep(300);
    const ss = await Bun.$`ss -tnH sport = :${b.port}`.text();
    console.log(`     у ядра шины не отдано, байт: ${ss.trim().split('\n').map((l) => l.split(/\s+/)[2])}`);
    b.stop(); await sleep(700); c.s.resume();
    await Promise.race([c.closed, sleep(3000)]);
    console.log(`     пришло клиенту, байт: ${c.text().length}`);
    return c;
  },
  'F1 keep-alive простаивает; второй запрос после остановки': async (b) => {
    const c = client(b.port); await c.opened;
    c.s.write('GET /ping HTTP/1.1\r\nhost: x\r\n\r\n'); await sleep(200);
    b.stop(); await sleep(100); c.s.write(full);
    return c;
  },
  'F2 keep-alive: второй запрос уже в сокете, не прочитан': async (b) => {
    const c = client(b.port); await c.opened;
    c.s.write('GET /ping HTTP/1.1\r\nhost: x\r\n\r\n'); await sleep(200);
    await b.blockStop(300); c.s.write(full);
    return c;
  },
};

const only = process.argv[3];
for (const [name, run] of Object.entries(cases)) {
  if (only && !name.startsWith(only)) continue;
  const tally = new Map<string, number>();
  const outcomes = await Promise.all(Array.from({ length: N }, async () => {
    await using b = await bus();
    const c = await run(b);
    await Promise.race([c.closed, sleep(5000)]);
    const took = await b.took();
    return `${c.outcome()}; событий: ${b.count()}; остановка ${took < 100 ? '<100' : `~${Math.round(took / 100) * 100}`} мс`;
  }));
  for (const o of outcomes) tally.set(o, (tally.get(o) ?? 0) + 1);
  console.log(name);
  for (const [o, n] of tally) console.log(`     ${n}/${N}: ${o}`);
}
