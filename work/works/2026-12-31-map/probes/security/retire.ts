import {manifest} from './lib';import {build} from './map';
const D='/tmp/claude-1000/s/897866899956/scratchpad/';const m:any=(await manifest(D+'security/fs/server.json')).ok;
const gs:any={};for(const [k,f] of [['open-users','users'],['open-polis','pls'],['u7-dev','dev'],['open-school','scl']])gs[k!]=await Bun.file(`${D}graphs-sha/${f}.json`).json();
m.instances['open-polis'].retiring=true;
const r=build(m,gs,undefined,{open:true});const c=r.open.links.filter((l:any)=>l.to.startsWith('?'));
console.log('polis под снос: apps',r.open.apps.map((a:any)=>a.id),'связей к снятому осталось',c.length,'операций',new Set(c.flatMap((l:any)=>l.uses.map((u:any)=>u.label))).size,[...new Set(c.map((l:any)=>l.to))]);
delete m.instances['open-polis'].retiring;
const o=build(m,gs,{at:'x',processes:{},ports:[],sites:[],watched:[],versions:{'open-users':'fatal: not a git repository: /srv/open-users'},clients:{'open-school':{'open-polis':'git+ssh://git@host/own/repo.git#v1'}}} as any,{open:true}).open;
console.log(o.apps.map((a:any)=>[a.id,a.label,a.version,JSON.stringify(a.neighbours),a.domains.join()]));
console.log('--- описания'); for(const a of o.apps){console.log('#',a.id,'::',a.about);for(const x of [...a.modules,...a.screens.flatMap((s:any)=>s.modules)])console.log('  ',x.id,'::',x.about.replace(/\s+/g,' ').slice(0,330))}
// имена из манифеста
import * as v from 'valibot';import {Manifest,rules} from './lib';
for(const n of ['..','.','a/../b','index.html','a..','%2e%2e','-x'])console.log(JSON.stringify(n),v.safeParse(Manifest,{name:'s',instances:{x:{app:n,title:'t'}}}).success);
for(const n of ['javascript:alert(1)','u7-hub.kz','a.kz/"><x'])console.log('domain',n,v.safeParse(Manifest,{name:'s',instances:{x:{title:'t',sites:[{domain:n,paths:['/']}]}}}).success);
