const O='/tmp/claude-1000/s/897866899956/scratchpad/security/out/';
for (const a of ['users','pls','dev','scl']) {
 const h=await Bun.file(O+a+'.html').text();
 const m=h.match(/<script type="application\/json" id="graph">(.*?)<\/script>/s)!;
 const g=JSON.parse(m[1]); await Bun.write(O+a+'.slim.json',JSON.stringify(g,null,1));
 console.log('##',a,Object.keys(g),JSON.stringify(g.app??'').slice(0,300));
 const k:Record<string,Record<string,number>>={};
 for(const n of g.nodes){const r=k[n.kind]??={}; r['#']=(r['#']??0)+1; for(const p of Object.keys(n))if(p!=='props')r['.'+p]=(r['.'+p]??0)+1; for(const p of Object.keys(n.props))r[p]=(r[p]??0)+1;}
 for(const [x,y] of Object.entries(k))console.log(x,JSON.stringify(y));
 const e:Record<string,number>={};for(const x of g.edges){const s=x.kind+':'+Object.keys(x).join(',')+(x.props?'|'+Object.keys(x.props):'');e[s]=(e[s]??0)+1}
 console.log(JSON.stringify(e));
}
