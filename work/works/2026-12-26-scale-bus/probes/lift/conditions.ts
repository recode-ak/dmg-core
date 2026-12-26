import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Проба ревью Ф4б: чем «своя таблица подхватится» и «сервис без адреса шины» оборачиваются на деле.
// Запуск из корня: `bun work/works/2026-12-26-scale-bus/probes/lift/conditions.ts`.
const R=join(import.meta.dir,'../../../../../src');
const { SqliteRepository, SqliteStore } = await import(R+'/app/sqlite/index.ts');
const { TaskAr, TaskArDef, TaskEvents, TodoModuleDef } = await import(R+'/testing/example/platform/domain/todo/index.ts');
const { ExternalTodoModuleDef } = await import(R+'/testing/example/feed/feed-example.app.ts');
const { route, FeedSender, MemoryFeed } = await import(R+'/app/index.ts');
const { testUuid } = await import(R+'/testing/index.ts');
const dir=mkdtempSync(join(tmpdir(),'dmg-lift-'));
let now=Date.UTC(2027,0,1); const clock=()=>now;
const mk=(i:any,t='СЛОВО-ТАЙНА')=>{const r=TaskAr.create({uuid:testUuid(i),ownerId:testUuid('o'),title:t},now); return r.value};
class Repo extends SqliteRepository<any,any>{ constructor(s:any,schema:string,private cols=(ar:any)=>({owner:ar.ownerId})){super(TaskArDef,s,schema,TaskAr.restore)} columns(ar:any){return this.cols(ar)} }
const t=async(n:string,f:()=>any)=>{try{console.log(n,'→',await f())}catch(e:any){console.log(n,'✗',e.constructor.name,e.message)}};
// 1. без уникальности uuid
{const p=join(dir,'a.db');const schema='CREATE TABLE IF NOT EXISTS task (uuid TEXT NOT NULL, version INTEGER, owner TEXT, state TEXT)';new Database(p,{create:true}).run(schema);
 const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema); const ar=mk(1);
 await t('1 первая вставка',()=>r.store.commit([r.writeOf(ar)],[])); await t('1 та же uuid второй раз (должен VersionConflict)',()=>r.store.commit([r.writeOf(mk(1,'другая'))],[]));
 console.log('  строк с uuid:',new Database(p).query('select count(*) n from task').get());}
// 2. лишний NOT NULL столбец
{const p=join(dir,'b.db');const schema='CREATE TABLE IF NOT EXISTS task (uuid TEXT PRIMARY KEY, version INTEGER, owner TEXT, created_at INTEGER NOT NULL, state TEXT)';new Database(p,{create:true}).run(schema);
 const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema); await t('2 NOT NULL столбец вне columns',()=>r.store.commit([r.writeOf(mk(1))],[]));}
// 3. версия только в столбце / расходится
{const p=join(dir,'c.db');const schema='CREATE TABLE IF NOT EXISTS task (uuid TEXT PRIMARY KEY, version INTEGER, owner TEXT, state TEXT)';const d=new Database(p,{create:true});d.run(schema);
 const s:any=mk(1).snapshot(); const {version,...rest}=s; d.query('insert into task values(?,?,?,?)').run(s.uuid,3,s.ownerId??'x',JSON.stringify(rest)); 
 const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema); await t('3 version только столбцом: чтение',()=>r.findById(s.uuid));
 d.query('update task set state=?').run(JSON.stringify({...rest,version:1})); await t('3b state.version=1, столбец 3: checkRecords',()=>r.checkRecords()); await t('3b запись',async()=>{const a=await r.findById(s.uuid); a.complete?.(now); await r.store.commit([r.writeOf(a)],[]); return 'ok'});}
// 4. WAL
{const p=join(dir,'w.db');const schema='CREATE TABLE IF NOT EXISTS task (uuid TEXT PRIMARY KEY, version INTEGER, owner TEXT, state TEXT)';const d=new Database(p,{create:true});d.run('PRAGMA journal_mode=WAL');d.run(schema);d.close();
 const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema); await r.store.commit([r.writeOf(mk(1,'СЛОВО-ТАЙНА'))],[]);
 const raw=new Database(p); raw.run('PRAGMA secure_delete=ON'); console.log('4 journal_mode после пакета',raw.query('pragma journal_mode').get());
 const st=mk(1,'СЛОВО-ТАЙНА').snapshot(); const a=TaskAr.restore({...st,title:'x'}); await r.store.commit([r.writeOf(a)],[]);
 const row=raw.query('select state from task').get() as any; console.log('  в записи слово:',row.state.includes('ТАЙНА'));
 for(const f of readdirSync(dir).filter(f=>f.startsWith('w.')))console.log('  ',f,'слово в байтах:',readFileSync(join(dir,f)).includes('СЛОВО-ТАЙНА'));}
// 5. прежде удалённое без secure_delete
{const p=join(dir,'s.db');const schema='CREATE TABLE IF NOT EXISTS task (uuid TEXT PRIMARY KEY, version INTEGER, owner TEXT, state TEXT)';const d=new Database(p,{create:true});console.log('5 secure_delete bun по умолчанию',d.query('pragma secure_delete').get());d.run('PRAGMA secure_delete=OFF');d.run(schema);d.query('insert into task values(?,?,?,?)').run('q',1,'o','ПРЕЖНЕЕ-СЛОВО');d.run('delete from task');d.close();
 const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema);await r.store.commit([r.writeOf(mk(1))],[]);console.log('  слово, стёртое до переезда, в файле:',readFileSync(p).includes('ПРЕЖНЕЕ-СЛОВО'));}
// 6. регистр имени
{const p=join(dir,'k.db');const schema='CREATE TABLE IF NOT EXISTS Task (uuid TEXT PRIMARY KEY, version INTEGER, owner TEXT, state TEXT)';const r=new Repo(new SqliteStore({path:p,modules:[TodoModuleDef],clock}),schema);await t('6 регистр',()=>r.store.commit([r.writeOf(mk(1))],[]));}
// 7. шина через год
{const p=join(dir,'o.db'); const names=(ExternalTodoModuleDef.aggregates[0] as any).events; console.log('exposed',Object.values(names).filter((e:any)=>e.exposed).map((e:any)=>e.name));
 const full={modules:[ExternalTodoModuleDef],routes:[route(TaskEvents.assigned,'all')]}; const empty={modules:[],routes:[]};
 const st=(o:any)=>new SqliteStore({path:p,modules:[TodoModuleDef],clock,outgoing:o});
 const env=(i:any)=>({eventId:testUuid('e'+i),aggregateId:testUuid(1),name:TaskEvents.assigned.name,occurredAt:now,payload:{taskId:testUuid(1),assigneeId:testUuid(2),app:'x'},cause:{kind:'request',requestId:'r'},correlationId:'c'} as any);
 const s1=st(full); for(let i=0;i<150;i++) await s1.commit([],[env(i)]); 
 const cr={eventId:testUuid('cr'),aggregateId:testUuid(1),name:TaskEvents.created.name,occurredAt:now,payload:{title:'СЛОВА-СОЗДАНИЯ'},cause:{kind:'request',requestId:'r'},correlationId:'c'} as any; await s1.commit([],[cr]);
 now+=365*864e5; console.log('7 через год без записей: new',await s1.state(),'строк',new Database(p).query('select status,count(*) n from dmg_event group by status').all(),'слова внутр. события в файле',readFileSync(p).includes('СЛОВА-СОЗДАНИЯ'));
 const s2=st(empty); await s2.commit([],[env('z')]); console.log('  пустое объявление: ',new Database(p).query('select status,count(*) n from dmg_event group by status').all(), 'state', await s2.state());
 { const drain=st({modules:[ExternalTodoModuleDef],routes:[route(TaskEvents.assigned,()=>null)]}); const f=new MemoryFeed({clock}); await new FeedSender({app:'todo',feed:f,stores:[drain],api:{defs:[TodoModuleDef]},logger:{info(){},warn(){},error(){},debug(){}} as any,clock}).flush(); const p2=await f.from('todo').read('school',null) as any; console.log('  маршрут () => null: ждёт',(await drain.state()).new,'ушло',p2.events.length); }
 const s3=st(full); await s3.commit([],[env('после')]); console.log('  объявление вернули: ждёт',(await s3.state()).new);
 const logger:any={info(){},warn(...a:any[]){console.log('warn',a[1])},error(...a:any[]){console.log('error',a[1])},debug(){}};
 const feed=new MemoryFeed({clock,logger}); const sender=new FeedSender({app:'todo',feed,stores:[s3],api:{defs:[TodoModuleDef]},logger,clock}); 
 await sender.flush(); const pg=await feed.from('todo').read('school',null) as any; console.log('  ушло событий', pg.events.length, 'возраст первого, дней', (now-pg.events[0].envelope.occurredAt)/864e5);
}

rmSync(dir,{recursive:true,force:true});
