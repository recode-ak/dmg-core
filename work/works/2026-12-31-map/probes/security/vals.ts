const O='/tmp/claude-1000/s/897866899956/scratchpad/security/out/';
for (const a of ['users','pls','dev','scl']) {
 const g=JSON.parse(await Bun.file(O+a+'.slim.json').text()); console.log('##########',a);
 const m:Record<string,Set<string>>={};
 const walk=(v:any,at:string)=>{ if(v===null||typeof v!=='object'){(m[at]??=new Set()).add(String(v))}else if(Array.isArray(v))v.forEach(x=>walk(x,at+'[]'));else for(const[k,x]of Object.entries(v))walk(x,at+'.'+(/properties$|transitions$|rejects$|\.to$/.test(at)?'*':k))};
 for(const n of g.nodes)for(const[k,v]of Object.entries(n.props))walk(v,n.kind+'.'+k);
 for(const e of g.edges)walk(e.props,'EDGE '+e.kind);
 for(const p of g.providers)console.log('provider',p.name,p.version);
 for(const[k,s]of Object.entries(m)){const l=[...s];console.log(k.padEnd(48),l.length,'|',l.slice(0,5).map(x=>x.slice(0,90).replace(/\s+/g,' ')).join(' ¦ '))}
}
