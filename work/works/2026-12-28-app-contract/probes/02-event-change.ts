// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/02-event-change.ts < /dev/null
// Что видит старый читатель, когда издатель изменил поля события. Настоящие:
// ApiApp с реакцией, FeedReader, закладка JsonFile; шина — MemoryFeed.
// После каждой изменённой вести идёт обычная — видно, стоит ли очередь.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import { ApiApp } from '#core/app/api-app/api-app';
import type { ModuleDeps } from '#core/app/context';
import { FeedReader } from '#core/app/feed/feed-reader';
import { MemoryFeed } from '#core/app/feed/memory-feed';
import { ModuleFromDef } from '#core/app/module/module-from-def';
import { ReactionFromDef } from '#core/app/reaction/reaction-from-def';
import { remoteModule } from '#core/app/remote/remote-module';
import { JsonFile } from '#core/app/storage/json-file';
import {
  AggregateDef, BaseEntityFields, ErrorDef, EventDef, EventReactionDef, F, ModuleDef,
} from '#core/index';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import { testEnvelope } from '#core/testing/test-envelope';

async function run(title: string, payload: v.GenericSchema, good: unknown, odd: unknown, name = 'added') {
  const Events = EventDef.define('board.card', {
    added: { label: 'Событие', description: 'Событие.', exposed: true, payload: payload as any },
  });
  const Board = ModuleDef.define({
    name: 'board', label: 'Доска', description: 'Договор.', external: true, dependsOn: [],
    aggregates: [AggregateDef.define({
      name: 'card', label: 'Карточка', description: 'Карточка.',
      state: v.object(BaseEntityFields), events: Events, errors: ErrorDef.define('CARD', {}),
    })],
    useCases: [], reactions: [], jobs: [],
  });
  const Er = EventReactionDef.define({
    name: 'onAdded', label: 'Реакция', description: 'Реакция.', on: [Events.added], touches: [], emits: [],
  });
  const Own = ModuleDef.define({
    name: 'own', label: 'Свой', description: 'Свой.', dependsOn: [Board], aggregates: [],
    useCases: [], reactions: [Er], jobs: [],
  });
  const seen: unknown[] = [];
  class OnAdded extends ReactionFromDef<any, ModuleDeps> {
    constructor(deps: ModuleDeps, module: any) { super(Er as any, deps, module); }
    protected async react(event: any) { seen.push(event.payload); return ok() as any; }
  }
  const { app, logs } = testAppContext();
  const api = new ApiApp<never>(app, [{
    def: Own,
    create: (deps) => new ModuleFromDef(Own, { useCases: {}, reactions: { onAdded: OnAdded }, jobs: {} } as never, deps) as never,
  }, { def: Board, create: (deps) => remoteModule(Board, {} as never, deps) }]);
  const dir = mkdtempSync(join(tmpdir(), 'probe-'));
  let resyncs = 0;
  const feed = new MemoryFeed({ clock: app.clock, alive: ['board-app'] });
  const feeds = new FeedReader({
    app: 'reader', api, context: app, feed,
    publishers: [{
      name: 'board-app', modules: [Board], progress: new JsonFile(join(dir, 'mark.json')),
      resync: async () => { resyncs += 1; return ok() as any; },
    }],
  });
  await feeds.catchUp();
  const atStart = resyncs;
  const env = (n: string, p: unknown) =>
    ({ ...testEnvelope(Events.added, good as never), name: `board.card.${n}`, payload: p }) as never;
  await feed.put('board-app', env(name, odd));
  await feed.put('board-app', env('added', good));
  await feeds.catchUp();
  await feeds.catchUp();
  rmSync(dir, { recursive: true });
  console.log(`\n## ${title}`);
  console.log(`  реакция получила: ${JSON.stringify(seen)}`);
  console.log(`  сверок после подключения: ${resyncs - atStart} (при подключении — ${atStart})`);
  for (const l of logs) console.log(`  лог: ${l.level} «${l.message}»`);
}

const title = v.object({ title: F.string('текст') });
const list = v.object({ title: F.picklist(['one'], 'текст') });
await run('0. Не менялось', title, { title: 'а' }, { title: 'б' });
await run('1. Новое поле', title, { title: 'а' }, { title: 'б', more: 1 });
await run('1а. Новое поле, схема strictObject', v.strictObject({ title: F.string('текст') }), { title: 'а' }, { title: 'б', more: 1 });
await run('2. Обязательное поле убрано или стало необязательным и не пришло', title, { title: 'а' }, {});
await run('3. Новое значение закрытого списка', list, { title: 'one' }, { title: 'two' });
await run('4. Событие переименовано или новое', title, { title: 'а' }, { title: 'б' }, 'renamed');
process.exit(0);
