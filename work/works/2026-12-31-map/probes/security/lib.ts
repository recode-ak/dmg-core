import * as v from 'valibot';
import {basename} from 'node:path';
const text=v.pipe(v.string('строка'),v.check(s=>s.trim()!=='','непустая строка'));
const NAME=/^[a-z0-9][a-z0-9.-]*$/;
const name=v.pipe(v.string('имя строкой'),v.regex(NAME,'имя: строчные латинские буквы, цифры, «-» и «.»'));
const port=v.pipe(v.number('число'),v.integer('целое число'),v.minValue(1,'порт от 1 до 65535'),v.maxValue(65535,'порт от 1 до 65535'));
const path=v.pipe(v.string('строка'),v.startsWith('/','путь начинается с «/»'));
export const instanceEntries={
 app:v.optional(name),title:v.optional(text),graph:v.optional(name),
 processes:v.optional(v.record(name,v.array(port,'список портов; портов нет — []'))),
 sites:v.optional(v.array(v.strictObject({domain:name,paths:v.array(path,'список путей'),open:v.optional(v.literal(true,'true или без поля'))}))),
 needs:v.optional(v.array(name)),retiring:v.optional(v.literal(true,'true или без поля')),
};
export const manifestEntries={name,instances:v.record(name,v.strictObject(instanceEntries)),external:v.optional(v.record(name,text)),ports:v.optional(v.record(v.pipe(v.string(),v.regex(/^[1-9]\d{0,4}$/,'номер порта')),text))};
export const Manifest=v.strictObject(manifestEntries);
export type M=v.InferOutput<typeof Manifest>;
const dist=(a:string,b:string)=>{const d=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)] as number[]);for(let j=1;j<=b.length;j++)d[0]![j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)d[i]![j]=Math.min(d[i-1]![j]!+1,d[i]![j-1]!+1,d[i-1]![j-1]!+(a[i-1]===b[j-1]?0:1));return d[a.length]![b.length]!};
const near=(w:string,all:string[])=>{const b=all.map(x=>[dist(w,x),x] as const).sort((x,y)=>x[0]-y[0])[0];return b&&b[0]<=2?` — похоже на «${b[1]}»`:''};
const fieldsAt=(at:string)=>/^instances\.[^/]+$/.test(at)||at.startsWith('instances.')?(at.includes('.sites.')?['domain','paths','open']:Object.keys(instanceEntries)):Object.keys(manifestEntries);
export function shape(schema:any,json:unknown):{ok?:any,errors:string[]}{const r=v.safeParse(schema,json);if(r.success)return{ok:r.output,errors:[]};
 return{errors:r.issues.map((i:any)=>{const p=(i.path??[]).map((x:any)=>String(x.key));const last=i.path?.at(-1);
  if(i.type==='strict_object'&&i.expected==='never')return `${p.join('.')} — нет такого поля${near(p.at(-1)!,fieldsAt(p.slice(0,-1).join('.')))}`;
  if(i.type==='strict_object'&&last?.origin==='key')return `${p.join('.')} — поле обязательно`;
  if(last?.origin==='key')return `${p.join('.')} — ${i.message}`;
  return `${p.join('.')||'манифест'} — ${/^Invalid/.test(i.message)?'ожидался объект':i.message}`})}}
export function rules(m:M):string[]{const e:string[]=[];const ports=new Map(Object.entries(m.ports??{}).map(([p,t])=>[Number(p),t])),procs=new Map<string,string>(),paths=new Map<string,string>();
 const apps=new Set(Object.entries(m.instances).map(([k,i])=>i.app??k));const targets=[...apps,...Object.keys(m.external??{})];
 if(!Object.keys(m.instances).length)e.push('instances — нет ни одного экземпляра');
 for(const x of Object.keys(m.external??{}))if(apps.has(x))e.push(`external.${x} — так уже зовут приложение`);
 for(const [k,i] of Object.entries(m.instances)){const at=`instances.${k}`;
  if(i.graph&&i.title)e.push(`${at}.title — лишнее: у приложения с графом название берётся из графа`);
  if(!i.graph&&!i.title)e.push(`${at}.title — нужно: графа нет, название взять неоткуда`);
  for(const [p,ps] of Object.entries(i.processes??{})){if(procs.has(p))e.push(`${at}.processes.${p} — процесс уже записан у «${procs.get(p)}»`);procs.set(p,k);for(const n of ps){if(ports.has(n))e.push(`${at}.processes.${p} — порт ${n} уже занят: ${ports.get(n)}`);ports.set(n,k)}}
  for(const s of i.sites??[])for(const p of s.paths){const id=s.domain+p;if(paths.has(id))e.push(`${at}.sites — ${id} уже записан у «${paths.get(id)}»`);paths.set(id,k)}
  const seen=new Set();for(const n of i.needs??[]){if(!targets.includes(n))e.push(`${at}.needs — «${n}» нет ни среди приложений, ни в external${near(n,targets)}`);else if(n===(i.app??k))e.push(`${at}.needs — приложение нужно само себе`);if(seen.has(n))e.push(`${at}.needs — повтор «${n}»`);seen.add(n)}
 }return e}
export async function readJson(p:string):Promise<{json?:unknown,errors:string[]}>{const b=await Bun.build({entrypoints:[p],throw:false});const errors=b.logs.map((l:any)=>`${basename(p)}:${l.position?.line}:${l.position?.column} — ${l.message}`);if(errors.length)return{errors};const t=await Bun.file(p).text();if(!t.trim())return{errors:[`${basename(p)} пуст`]};return{json:JSON.parse(t),errors:[]}}
export async function manifest(p:string){const r=await readJson(p);if(r.errors.length)return r;const s=shape(Manifest,r.json);if(s.errors.length)return s;const e=rules(s.ok);return e.length?{errors:e}:s}
