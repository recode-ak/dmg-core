import {readdirSync} from 'node:fs';
for(const f of readdirSync('site')){const t=await Bun.file('site/'+f).text();const d=t.match(/<script type="application\/json" id="graph">([\s\S]*?)<\/script>/)![1]!;
const P:any={uuid:/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/g,mail:/[\w.+-]+@[\w-]+\.[a-z]{2,}/g,ip:/\b\d{1,3}(?:\.\d{1,3}){3}\b/g,srv:/\/(?:srv|home|var|etc)\/[\w/-]*/g,phone:/\+7[\d ()-]{10,}/g,tgtoken:/\d{8,10}:[\w-]{35}/g,env:/\b[A-Z]{2,}(?:_[A-Z]+)+\b/g,port:/(?:localhost|127\.0\.0\.1|:\d{4,5}\b)[\w:]*/g};
console.log(f,Object.fromEntries(Object.entries(P).map(([k,r]:any)=>[k,[...new Set(d.match(r)??[])].slice(0,6)])))}
