/**
 * Проба Ф2б: доходит ли 413 до клиента, который ещё шлёт тело, и сохраняется ли
 * порядок одновременных запросов. Запуск: `bun limit.ts`, около 5 с.
 */
const LIMIT = 4 * 1024 * 1024;
const MIB = 1024 * 1024;

if (process.argv[2] === 'server') {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname === '/early') {
        return new Response('', { status: 401 });
      }
      let size = 0;
      for await (const chunk of request.body ?? []) {
        size += chunk.byteLength;
        if (size > LIMIT) return new Response('', { status: 413 });
      }
      return new Response('');
    },
  });
  console.log(server.port);
} else {
  const child = Bun.spawn(['bun', import.meta.path, 'server'], {
    stdout: 'pipe',
  });
  const { value } = await child.stdout.getReader().read();
  const port = Number(new TextDecoder().decode(value));
  for (const path of ['/stop', '/early']) {
    for (const mib of [1, 4.5, 8, 30, 130]) {
      const body = 'x'.repeat(mib * MIB);
      const seen: Record<string, number> = {};
      for (let i = 0; i < (mib > 20 ? 5 : 40); i++) {
        const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: 'POST',
          body,
          keepalive: false,
          signal: AbortSignal.timeout(3000),
        }).then(
          ({ status }) => String(status),
          (error) => String(error.code ?? error.name),
        );
        seen[answer] = (seen[answer] ?? 0) + 1;
      }
      console.log(path, `${mib} МиБ`, JSON.stringify(seen));
    }
  }
  child.kill();

  const order: string[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      order.push(await request.text());
      return new Response('');
    },
  });
  let broken = 0;
  for (let i = 0; i < 300; i++) {
    order.length = 0;
    await Promise.all(
      ['0', '1', '2', '3'].map((body) =>
        fetch(server.url, { method: 'POST', body, keepalive: false }),
      ),
    );
    if (order.join('') !== '0123') broken++;
  }
  server.stop(true);
  console.log(`порядок четырёх запросов нарушен: ${broken} из 300`);
}
