// Отправитель: убит после ответа шины до отметки, если argv[4] = kill.
import { Store } from './store';
const [, , url, path, path2, mode] = process.argv;
const stores = [new Store(path!), new Store(path2!)];
for (;;) {
  const batch = stores.flatMap((s, i) => s.pending(100).map((e) => ({ i, e }))).sort((a, b) => a.e.occurredAt - b.e.occurredAt).slice(0, 100);
  if (batch.length === 0) break;
  const r = await fetch(url!, { method: 'POST', body: JSON.stringify(batch.map((x) => x.e)) });
  if (!r.ok) throw new Error(String(r.status));
  if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
  stores.forEach((s, i) => s.mark(batch.filter((x) => x.i === i).map((x) => x.e.eventId)));
}
