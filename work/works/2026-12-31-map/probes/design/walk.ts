import * as v from 'valibot';import {Manifest,manifestEntries,instanceEntries} from './lib';
// пути полей схемы и пути, заполненные в образце: словарь — «*», список — «[]»
const fields=(s:any,p=''):string[]=>s.wrapped?fields(s.wrapped,p):s.pipe?fields(s.pipe[0],p):s.entries?Object.entries(s.entries).flatMap(([k,x])=>fields(x,`${p}.${k}`)):s.type==='record'?[`${p}.*`,...fields(s.value,`${p}.*`)]:s.item?fields(s.item,`${p}[]`):[p];
const full:any={name:'M-server',instances:{'m-inst':{app:'app-one',title:'T',graph:'m-repo',processes:{'m-proc':[41001]},sites:[{domain:'open.example',paths:['/m-p'],open:true}],needs:['m-ext'],retiring:true}},external:{'m-ext':'M-t'},ports:{'41002':'M-pt'}};
const filled=(s:any,j:any,p=''):string[]=>j===undefined?[]:s.wrapped?filled(s.wrapped,j,p):s.pipe?filled(s.pipe[0],j,p):s.entries?Object.entries(s.entries).flatMap(([k,x])=>filled(x,j[k],`${p}.${k}`)):s.type==='record'?Object.values(j).flatMap(x=>[`${p}.*`,...filled(s.value,x,`${p}.*`)]):s.item?j.flatMap((x:any)=>filled(s.item,x,`${p}[]`)):[p];
const miss=(s:any)=>{const f=new Set(filled(s,full));return fields(s).filter(x=>!f.has(x))};
console.log(fields(Manifest));console.log('сегодня не заполнено',miss(Manifest));
console.log('добавили settings',miss(v.strictObject({...manifestEntries,instances:v.record(v.string(),v.strictObject({...instanceEntries,settings:v.optional(v.record(v.string(),v.string()))}))})));
