// Выдаёт ли Bun.serve({ port: 0 }) двум живым серверам один порт — как Bench: проба порта и шина рядом.
let dup = 0, taken = 0, refused = 0; const N = 6000;
for (let i = 0; i < N; i += 5) {
  const set = await Promise.all(Array.from({ length: 5 }, async (_, j) => {
    const free = (async () => { const p = Bun.serve({ port: 0, fetch: () => new Response() }); const port = p.port!; await p.stop(true); return port; })();
    const bus = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(`${j}`) });
    return { free: await free, bus };
  }));
  const buses = set.map((s) => s.bus.port!); if (new Set(buses).size < 5) dup++;
  if (set.some((s) => buses.includes(s.free))) taken++;
  for (const { bus } of set) await bus.stop(true);
}
console.log({ пятёрок: N / 5, 'две шины на одном порту': dup, 'свободный порт издателя занят шиной': taken });
