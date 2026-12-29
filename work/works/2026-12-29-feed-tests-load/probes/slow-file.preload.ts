// SLOW_MS=60 bun test --preload ./work/works/2026-12-29-feed-tests-load/probes/slow-file.preload.ts --timeout 60000 src/app/feed/event-stages.test.ts -t "зависшая реакция"
// SLOW_MS=80 … src/app/feed/feed-reader.bus.test.ts -t "у каждого события свой"
// Диск занят: каждая запись JsonFile (закладка читателя) дольше на SLOW_MS.
import { JsonFile } from '../../../../src/app/storage/json-file';

const ms = Number(process.env.SLOW_MS ?? 60);
// Своя ссылка: иначе паузу пробы видит шпион теста на Bun.sleep.
const sleep = Bun.sleep;
const write = JsonFile.prototype.write;
JsonFile.prototype.write = async function (value) {
  await sleep(ms);
  return write.call(this, value);
};
