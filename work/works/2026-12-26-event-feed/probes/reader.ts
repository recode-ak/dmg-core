// Читатель: режим claim-first — постоянный Inbox, отметка до реакции (ловушка);
// done-after — Inbox в памяти, закладка и отметки прошедших реакций — после.
import { appendFileSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { ReactionFromDef } from '../../../../src/app/index.ts';
import { ModuleFacades } from '../../../../src/app/index.ts';
import { ok } from '../../../../src/index.ts';
import { testAppContext } from '../../../../src/testing/index.ts';
import { Bot, RemindEr } from './defs.ts';
const [, , mode, port, dir, hangOn] = process.argv as string[];
const log = (s: string) => appendFileSync(dir + '/effects.log', s + '\n');
const load = (f: string, d: any) => existsSync(dir + f) ? JSON.parse(readFileSync(dir + f, 'utf8')) : d;
const save = (f: string, x: unknown) => { writeFileSync(dir + f + '.tmp', JSON.stringify(x)); renameSync(dir + f + '.tmp', dir + f); };
class Remind extends (ReactionFromDef as any) {
  constructor(deps: unknown) { super(RemindEr, deps, Bot); }
  async react(event: any) {
    log('начало ' + event.payload.n);
    if (String(event.payload.n) === hangOn) { console.log('в реакции'); await Bun.sleep(60_000); }
    log('ГОТОВО ' + event.payload.n);
    return ok();
  }
}
const { app } = testAppContext();
const claimed = new Set<string>(load('/inbox.json', []));
const durable = {
  claim: async (d: any) => { if (claimed.has(d.eventId)) return false; claimed.add(d.eventId); save('/inbox.json', [...claimed]); return true; },
  release: async (d: any) => { claimed.delete(d.eventId); save('/inbox.json', [...claimed]); },
};
const deps = { app: mode === 'claim-first' ? { ...app, inbox: durable } : app, facades: new ModuleFacades() };
const er = new Remind(deps) as any;
let after: number = load('/bookmark.json', 0);
for (;;) {
  const page = await (await fetch('http://127.0.0.1:' + port + '/?after=' + after)).json() as any[];
  for (const { n, envelope } of page) {
    const res = await er.handle(envelope);
    if (res.ok) { after = n; save('/bookmark.json', after); }
  }
  if (page.length === 0) { console.log('дочитано ' + after); break; }
}
process.exit(0);
