import { readdirSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { HttpFeedSource } from '../../../../src/app/feed/http-feed-source.ts';
import { HttpCommandTransport } from '../../../../src/app/remote/http-command-transport.ts';
import { CommandEndpoint } from '../../../../src/app/remote/command-endpoint.ts';
import { SqliteEventFeed } from '../../../../src/app/sqlite/sqlite-event-feed.ts';
import { testAppContext } from '../../../../src/testing/app-context.ts';
import { UserCaller } from '../../../../src/kernel/caller/caller.ts';
import { Trace } from '../../../../src/kernel/trace/trace.ts';
process.on('unhandledRejection', e => console.log('UNHANDLED', e));
const fds = () => readdirSync('/proc/self/fd').length;
const rss = () => Math.round(process.memoryUsage().rss/1e6);
const srv = (f:any) => { const s = Bun.serve({hostname:'127.0.0.1',port:0,idleTimeout:60,fetch:f}); return [s,`http://127.0.0.1:${s.port}`] as const };
const tryRead = async (url:string, after?:any, app='школа') => { const t=performance.now(); let r:any; try { r = await new HttpFeedSource({url}).read(app, after)} catch(e:any){ r = `${e.name}/${e.kind}/${e.reason}`} return [Math.round(performance.now()-t), typeof r==='string'?r:JSON.stringify(r).slice(0,150)] };
const { app, logs } = testAppContext();
const page = {kind:'page',events:[],next:{seq:5,eventId:'e'}};
// D
{ const p = `${process.env.TMPDIR ?? "/tmp"}/feed-wire/${Date.now()}/feed.db`; const feed = new SqliteEventFeed(p, Date.now);
  const [s,u]=srv(new CommandEndpoint({dispatchByName: async()=>({ok:true,value:1}) as any}, [], app.logger,{feed}).handle);
  console.log('D до', existsSync(p), await tryRead(u), 'после', existsSync(p));
  const r = await fetch(u+'/feed',{headers:{'dmg-app':'x',host:'evil.example'}}); console.log('O host evil', r.status, [...r.headers]);
  for (const n of ['%0Aline','%00','%20','x'.repeat(12000),'a, b']) console.log('K', n.slice(0,8), (await fetch(u+'/feed',{headers:{'dmg-app':n}})).status);
  console.log('OPTIONS', (await fetch(u+'/feed',{method:'OPTIONS'})).status);
  s.stop(true); }
// A unread bodies
{ let open=0, cancelled=0; const [s,u]=srv(()=>new Response(new ReadableStream({start(c){open++;c.enqueue(new Uint8Array(1000))},cancel(){cancelled++}}),{status:500}));
  const f0=fds(); for(let i=0;i<50;i++) await tryRead(u); console.log('A сразу: открыто',open,'закрыто',cancelled,'fd',f0,fds()); await Bun.sleep(4000); console.log('A через 4с: закрыто',cancelled,'fd',fds()); s.stop(true)}
// B
{ const [s,u]=srv(()=>new Response(new ReadableStream({async start(c){for(;;){try{c.enqueue(new TextEncoder().encode(' '))}catch{return} await Bun.sleep(100)}}}))); console.log('B капает', await tryRead(u)); s.stop(true)}
{ const l = Bun.listen({hostname:'127.0.0.1',port:0,socket:{data(k){k.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"kind"');k.flush();setTimeout(()=>k.end(),50)}}}); console.log('R обрыв тела', await tryRead(`http://127.0.0.1:${l.port}`)); l.stop(true)}
// C
{ const z = gzipSync(Buffer.alloc(600e6,32)); console.log('gz', z.length); const [s,u]=srv(()=>new Response(z,{headers:{'content-encoding':'gzip'}})); const m=rss(); let peak=0; const iv=setInterval(()=>peak=Math.max(peak,rss()),5); console.log('C', await tryRead(u), 'rss', m, peak, rss()); clearInterval(iv); s.stop(true)}
// H
for (const status of [200,500]) { const [s,u]=srv(()=>Response.json(page,{status})); const f=fds(), src=new HttpFeedSource({url:u}); Bun.gc(true); const m=rss(); for(let i=0;i<8000;i++) await src.read('a').catch(()=>{}); Bun.gc(true); console.log('H',status,'fd',f,fds(),'rss',m,rss()); s.stop(true)}
// J
{ for (const [n,b,a] of [['lost на том же месте',{kind:'lost',head:{seq:5,eventId:'e'}},{seq:5,eventId:'e'}],['next тот же номер, чужой id',{kind:'page',events:[],next:{seq:5,eventId:'other'}},{seq:5,eventId:'e'}],['пустой eventId',{kind:'page',events:[],next:{seq:5,eventId:''}},undefined],['события при первом подключении',{kind:'page',events:[{seq:5,envelope:1}],next:{seq:5,eventId:'e'}},undefined],['next дальше последнего при null',{kind:'page',events:[],next:{seq:9,eventId:'e'}},null]] as any) { const [s,u]=srv(()=>Response.json(b)); console.log('J',n, await tryRead(u,a)); s.stop(true)} }
// N
{ const [s,u]=srv((r:Request)=>new Response(r.url,{status:404})); const seen:any[]=[]; for (const x of ['?a=1','#h']) { const [s2,u2]=srv((r:Request)=>{seen.push(new URL(r.url).pathname+new URL(r.url).search);return Response.json(page)}); console.log('N',x,await tryRead(u2+x),seen.at(-1)); s2.stop(true)}  s.stop(true)}
// E,F,G
{ const def:any={name:'m',external:true,useCases:[{name:'x'}]}; const okApi:any={dispatchByName:async()=>({ok:true,value:1})}; const send=async(opts:any,n:number)=>{ const [s,u]=srv(new CommandEndpoint(okApi,[def],app.logger,opts).handle); logs.length=0; const t=new HttpCommandTransport({url:u,app:'a',logger:app.logger}); const r=await t.send('m',{uc:'x',input:'z'.repeat(n)} as any,new UserCaller({uuid:'u'}) as any,Trace.fromRequest({requestId:'r'})); console.log(JSON.stringify(r), JSON.stringify(logs).slice(0,400)); s.stop(true)};
 console.log('F 401'); await send({identify:()=>undefined},10); console.log('E 401 3МБ'); await send({identify:()=>undefined},3e6); console.log('G identify читает тело'); await send({identify:async(r:Request)=>{await r.text();return 'a'}},10); }
process.exit(0)
