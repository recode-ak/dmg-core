import {readdirSync,readFileSync} from 'node:fs';
for(const f of readdirSync('syn')){const p=import.meta.dir+'/syn/'+f;
 let r;try{r=await Bun.build({entrypoints:[p],throw:false})}catch(e:any){console.log(f,'throw',e.message);continue}
 console.log('build',f,r.success,r.logs.map((l:any)=>[l.level,l.message,l.position?.line,l.position?.column,l.position?.lineText]));
 try{const o=new Bun.Transpiler({loader:'json' as any}).transformSync(readFileSync(p,'utf8'));console.log('  transp ok',o.slice(0,60).replaceAll('\n','~'))}catch(e:any){const l=e.errors?.[0]??e;console.log('  transp',e.name,l.message,l.position?.line,l.position?.column)}
}
