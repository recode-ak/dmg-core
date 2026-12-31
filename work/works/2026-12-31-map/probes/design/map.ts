import type {M} from './lib';
type N={id:string;kind:string;label:string;description:string;parent?:string;props:any};type G={app:{name:string;version:string};nodes:N[];edges:{kind:string;from:string;to:string}[]};
const rel=(id:string)=>id.split('/').slice(1).join('/');
export type Snap={at:string;processes:Record<string,boolean>;ports:number[];sites:{domain:string;paths:string[]}[];watched:string[];versions:Record<string,string>;clients:Record<string,Record<string,string>>};
export function build(m:M,graphs:Record<string,G>,snap:Snap|undefined,opts:{open:boolean}){
 const issues:string[]=[];const entries=Object.entries(m.instances).filter(([,i])=>!(opts.open&&i.retiring));
 const seen=new Map<string,number>();const idOf=new Map<string,string>();
 for(const [k,i] of entries){const app=i.app??k;const n=(seen.get(app)??0)+1;seen.set(app,n);idOf.set(k,n===1?app:`${app}~${n}`)}
 const W=new Map(entries.flatMap(([k])=>graphs[k]?[[k,{g:graphs[k]!,by:new Map(graphs[k]!.nodes.map(n=>[n.id,n])),rel:new Set(graphs[k]!.nodes.map(n=>rel(n.id)))}] as const]:[]));
 const up=(by:Map<string,N>,id:string,kind:string)=>{for(let n=by.get(id);n;n=n.parent?by.get(n.parent):undefined)if(n.kind===kind)return n};
 const mod=(k:string,n:N)=>`${idOf.get(k)}/${rel(n.id)}`;
 const links=new Map<string,any>();
 const owners=(k:string,ext:N,used:string[])=>{const o=ext.props.owner as string|undefined;
  if(o){const r=[...W.keys()].filter(x=>(m.instances[x]!.app??x)===o);if(!r.length)issues.push(`${k}: хозяин «${o}» модуля «${rel(ext.id)}» без графа или не описан`);return r}
  const c=[...W.keys()].filter(x=>x!==k&&[...W.get(x)!.by.values()].some(n=>n.kind==='module'&&!n.props.external&&rel(n.id)===rel(ext.id)));
  const apps=(xs:string[])=>new Set(xs.map(x=>m.instances[x]!.app??x)).size;
  if(apps(c)<=1){if(!c.length)issues.push(`${k}: модуль «${rel(ext.id)}» — хозяин не назван и по имени не нашёлся`);return c}
  const fit=c.filter(x=>used.every(u=>W.get(x)!.rel.has(u)));if(apps(fit)===1)return fit;
  issues.push(`${k}: модуль «${rel(ext.id)}» есть у нескольких: ${c.join(', ')} — нужен owner`);return []};
 for(const [k,{g,by}] of W){const uses=new Map<string,{t:N;src:N;by:string;how:string}[]>();
  for(const e of g.edges){const t=by.get(e.to);if(!t||(t.kind!=='useCase'&&!(t.kind==='event'&&e.kind==='subscribes')))continue;
   const tm=up(by,e.to,'module'),src=up(by,e.from,'module')??up(by,e.from,'uiModule');if(!tm||!src||src.id===tm.id||src.props.external)continue;
   const how=t.kind==='event'?'слушает событие':e.kind==='agentReads'?'читает для агента':t.props.type==='query'?'спрашивает':'просит сделать';
   (uses.get(tm.id)??uses.set(tm.id,[]).get(tm.id)!).push({t,src,by:by.get(e.from)!.label,how})}
  for(const [tid,us] of uses){const tm=by.get(tid)!;const used=[...new Set(us.map(u=>rel(u.t.id)))];
   const to=tm.props.external?owners(k,tm,used).map(o=>{const miss=used.filter(u=>!W.get(o)!.rel.has(u));if(miss.length)issues.push(`${k} → ${o}: у хозяина нет ${miss.join(', ')}`);return `${idOf.get(o)}/${rel(tid)}`}):[mod(k,tm)];
   for(const t of to.length?to:[`?/${rel(tid)}`])for(const u of us){const from=mod(k,u.src),key=from+'>'+t;const l=links.get(key)??{from,to:t,uses:new Map()};links.set(key,l);const x=l.uses.get(u.how+rel(u.t.id))??{label:u.t.label,how:u.how,by:[]};if(!x.by.includes(u.by))x.by.push(u.by);l.uses.set(u.how+rel(u.t.id),x)}}}
 const apps=entries.map(([k,i])=>{const w=W.get(k);const root=w?.g.nodes.find(n=>n.kind==='app');
  return{id:idOf.get(k)!,label:root?.label??i.title!,...(root?{about:root.description}:{}),...(snap?.versions[k]?{version:snap.versions[k]}:{}),domains:[...new Set((i.sites??[]).filter(s=>s.open).map(s=>s.domain))],page:!!w,
   neighbours:Object.fromEntries(Object.entries(snap?.clients[k]??{}).flatMap(([n,x])=>idOf.has(n)?[[idOf.get(n)!,x]]:[])),
   modules:w?w.g.nodes.filter(n=>n.kind==='module'&&!n.props.external).map(n=>({id:mod(k,n),label:n.label,about:n.description})):[],
   screens:w?w.g.nodes.filter(n=>n.kind==='uiApp').map(c=>{const ids=new Set(w.g.edges.filter(e=>e.from===c.id&&['includes','entry'].includes(e.kind)).map(e=>up(w.by,e.to,'uiModule')?.id));return{label:c.label,modules:w.g.nodes.filter(n=>ids.has(n.id)).map(n=>({id:mod(k,n),label:n.label,about:n.description}))}}):[]}});
 const data:any={...(snap?{at:snap.at}:{}),apps,links:[...links.values()].map(l=>({from:l.from,to:l.to,uses:[...l.uses.values()]}))};
 return{open:data,issues}}
export function reconcile(m:M,s:Snap):string[]{const o:string[]=[];const P=new Map<string,string>(),Q=new Map<number,string>(),S=new Map<string,string>();
 for(const [k,i] of Object.entries(m.instances)){for(const [p,ps] of Object.entries(i.processes??{})){P.set(p,k);for(const x of ps)Q.set(x,k);if(!(p in s.processes))o.push(`процесс ${p} (${k}) — в манифесте есть, на сервере нет`);else if(!s.processes[p])o.push(`процесс ${p} (${k}) — стоит`);if(!i.retiring&&!s.watched.includes(p))o.push(`процесс ${p} (${k}) — работает без присмотра: в списке проверок его нет`)}for(const x of i.sites??[])for(const p of x.paths)S.set(x.domain+p,k)}
 for(const p of Object.keys(m.ports??{}))Q.set(Number(p),'сервер');
 for(const p of Object.keys(s.processes))if(!P.has(p))o.push(`процесс ${p} — на сервере есть, в манифесте нет`);
 for(const [p,k] of Q)if(!s.ports.includes(p))o.push(`порт ${p} (${k}) — в манифесте есть, никто не слушает`);
 for(const p of new Set(s.ports))if(!Q.has(p))o.push(`порт ${p} — слушают, в манифесте нет`);
 const real=new Set(s.sites.flatMap(x=>x.paths.map(p=>x.domain+p)));for(const [p,k] of S)if(!real.has(p))o.push(`адрес ${p} (${k}) — в манифесте есть, в nginx нет`);for(const p of real)if(!S.has(p))o.push(`адрес ${p} — в nginx есть, в манифесте нет`);return o}
