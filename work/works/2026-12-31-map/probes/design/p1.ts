import {manifest,shape,rules,Manifest,manifestEntries,instanceEntries} from './lib';import * as v from 'valibot';
console.log('пример',(await manifest('/tmp/claude-1000/s/897866899956/scratchpad/design/server.json')).errors);
const base=await Bun.file('server.json').json();const t=(n:string,f:(m:any)=>void)=>{const m=structuredClone(base);f(m);const s=shape(Manifest,m);console.log(n.padEnd(26),'=>',(s.errors.length?s.errors:rules(s.ok)).join(' | ')||'ПРИНЯТ')};
t('опечатка поля',m=>{m.instances['open-polis'].procesess=m.instances['open-polis'].processes;delete m.instances['open-polis'].processes});
t('опечатка верх',m=>{m.instanses={}});t('нет name',m=>{delete m.name});t('пустой title',m=>{m.instances.herald.title=' '});
t('порт строкой',m=>{m.instances.herald.processes.herald=['4513']});t('порт числом без списка',m=>{m.instances.herald.processes.herald=4513});t('порт 70000',m=>{m.instances.herald.processes.herald=[70000]});t('порт 1.5',m=>{m.instances.herald.processes.herald=[1.5]});
t('порт занят',m=>{m.instances.herald.processes.herald=[4530]});t('порт nginx',m=>{m.instances.herald.processes.herald=[443]});t('процесс дважды',m=>{m.instances.herald.processes={'u7-hub':[]}});
t('needs опечатка',m=>{m.instances.herald.needs=['telegramm']});t('needs себе',m=>{m.instances['open-polis'].needs=['polis']});t('needs именем экземпляра',m=>{m.instances.herald.needs=['open-polis']});t('needs повтор',m=>{m.instances.herald.needs=['telegram','telegram']});
t('граф и title',m=>{m.instances['u7-dev'].title='x'});t('без графа и title',m=>{delete m.instances.herald.title});
t('open false',m=>{m.instances['u7-hub'].sites[0].open=false});t('site лишнее',m=>{m.instances['u7-hub'].sites[0].path='/'});t('путь без /',m=>{m.instances['u7-hub'].sites[0].paths=['api']});t('путь дважды',m=>{m.instances.herald.sites=[{domain:'u7-hub.kz',paths:['/']}]});
t('имя ../x',m=>{m.instances['../x']={title:'a'}});t('экземпляр null',m=>{m.instances.herald=null});t('instances {}',m=>{m.instances={}});t('instances []',m=>{m.instances=[]});t('external=app',m=>{m.external.polis='x'});t('settings сегодня',m=>{m.instances['open-school'].settings={}});t('ports ключ',m=>{m.ports={ssh:'22'}});t('undefined',m=>{m.instances.herald.needs=undefined});t('два экземпляра',m=>{m.instances['open-school-2']={app:'open-school',graph:'open-school',processes:{'o-school-2':[4600]}}});
for(const x of [null,[],'a'])console.log(JSON.stringify(x),shape(Manifest,x).errors);
// будущее
const settings=v.optional(v.strictObject({app:v.optional(v.record(v.string(),v.any())),modules:v.optional(v.record(v.string(),v.record(v.string(),v.any())))}));
const Future=v.strictObject({...manifestEntries,instances:v.record(v.string(),v.strictObject({...instanceEntries,settings,rule:v.optional(v.strictObject({max:v.number()}))}))});
const s1={name:'u7',instances:{'open-school':{graph:'open-school',processes:{'o-school-bot':[4511]},settings:{modules:{stream:{topicDays:14}}}}}};
const s2={name:'u7-2',instances:{'open-school-almaty':{app:'open-school',graph:'open-school',processes:{'o-school-almaty':[4511]},settings:{app:{BOT_TOKEN:{secret:true}},modules:{stream:{topicDays:30}}}}}};
for(const s of [s1,s2,base])console.log('future',s.name,v.safeParse(Future,s).success);
const strip=(s:any)=>{const c=structuredClone(s);for(const i of Object.values<any>(c.instances))delete i.settings;return c};for(const s of [s1,s2]){const r=shape(Manifest,strip(s));console.log('сегодня без settings',s.name,r.errors,r.ok&&rules(r.ok))}
for(const f of ['comma','trail','dup','eof','empty','comment'])console.log(f,(await manifest(import.meta.dir+'/syn/'+f+'.json')).errors);
