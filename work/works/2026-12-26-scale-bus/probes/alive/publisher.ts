// Издатель: сначала слушает, потом отмечается у шины; SIGTERM — прощается.
// bun publisher.ts <порт> <адрес шины> <ускорение>
const [port, bus, speed] = process.argv.slice(2);
const run = crypto.randomUUID();
let service;
for (;;) {
  try {
    service = Bun.serve({ hostname: '127.0.0.1', port: Number(port), fetch: () => new Response('ok') });
    break;
  } catch { await Bun.sleep(20); }
}
const say = (bye = false) => fetch(`${bus}/mark`, { method: 'POST', keepalive: false, body: JSON.stringify({ run, bye }) }).catch(() => {});
process.on('SIGTERM', async () => { await say(true); await service.stop(true); process.exit(0); });
console.log('ready');
await say();
setInterval(say, 10_000 / Number(speed));
