const d='/tmp/claude-1000/s/897866899956/scratchpad/graphs-sha/';
for(const k of ['scl','dev']){const g=await Bun.file(d+k+'.json').json();const by=new Map(g.nodes.map((n:any)=>[n.id,n]));
for(const n of g.nodes.filter((n:any)=>!n.parent))console.log(k,n.kind,n.id,JSON.stringify(n.props).slice(0,200));
const ui=g.edges.filter((e:any)=>['uiApp','uiSet'].includes((by.get(e.from) as any)?.kind));console.log(JSON.stringify(ui.map((e:any)=>[e.kind,e.from,e.to,(by.get(e.to) as any)?.kind]).slice(0,40)));
console.log(g.nodes.filter((n:any)=>n.kind==='uiModule').map((n:any)=>n.id+' <'+n.parent).join(' | '));
console.log(JSON.stringify(g.edges.filter((e:any)=>e.kind==='agentReads').slice(0,4)));
console.log(JSON.stringify(g.providers.flatMap((p:any)=>p.edgeKinds).find((e:any)=>e.kind==='agentReads')));
const a=new Map();for(const e of g.edges.filter((e:any)=>e.kind==='agentReads')){const x=(by.get(e.from) as any).kind+'>'+((by.get(e.to) as any)?.kind??'ext');a.set(x,(a.get(x)??0)+1)}console.log([...a]);
}
for (const t of ['{"a":1 "b":2}','{"a":1,}','{"a":1,\n"b":2,\n}','{\n "a":1\n "b":2}','{"a":1,"a":2}']){for(const [n,p] of [['JSON',JSON.parse],['JSONC',(Bun as any).JSONC?.parse],['JSON5',(Bun as any).JSON5?.parse],['YAML',(Bun as any).YAML?.parse]] as any){try{console.log(n,JSON.stringify(t),'=>',JSON.stringify(p(t)))}catch(e:any){console.log(n,JSON.stringify(t),'ERR',e.name,e.message,JSON.stringify(e),e.position&&JSON.stringify(e.position), e.line)}}}
