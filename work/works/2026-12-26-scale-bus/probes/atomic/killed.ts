// Умирает на шаге argv[3] внутри транзакции: 1–2 записи, 3–4 события, 5 — после фиксации.
import { Store, put } from './store';
const [, , path, at] = process.argv;
const s = new Store(path!);
const die = (n: number) => { if (n === Number(at)) process.kill(process.pid, 'SIGKILL'); };
const ev = (i: number) => ({ eventId: `e${at}-${i}`, name: 'x', aggregateId: 'a', occurredAt: i });
await s.commit([put(`a${at}`, undefined, 1), put(`b${at}`, undefined, 1)], [ev(1), ev(2)], die);
die(5);
