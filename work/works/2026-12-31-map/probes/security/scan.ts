const O='/tmp/claude-1000/s/897866899956/scratchpad/security/out/';
const P:Record<string,RegExp>={
 uuid:/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i, mail:/[\w.+-]+@[\w-]+\.[a-z]{2,}/i, at:/(^|[\s(«])@[a-z]\w{3,}/i, ip:/\b\d{1,3}(\.\d{1,3}){3}\b/,
 path:/(\/(srv|home|var|etc|tmp|opt|root|usr)\b|~\/|\bsrc\/|node_modules|runners\/|\.tsx?\b|\.json\b|\.md\b|\.env|\.sqlite|\.db\b|\.cjs)/,
 url:/https?:\/\/|t\.me|\b[\w-]+\.(kz|ru|com|org|dev|io|me|local)\b/i, phone:/(\+7|\b8)[\d ()-]{9,}/, longnum:/-?\d{7,}/,
 env:/\b[A-Z][A-Z0-9]+(_[A-Z0-9]+)+\b/, hex:/\b[0-9a-f]{16,}\b/i, b64:/\b[A-Za-z0-9+/_-]{32,}\b/, token:/\d{8,10}:[\w-]{30,}|sk-[\w-]{10,}|gh[pousr]_|AKIA|Bearer/i,
 host:/localhost|127\.0\.0\.1|:\d{4,5}\b/,
 svc:/deepseek|openai|gemini|claude|anthropic|chronicle|herald|asema|dmg-feed|pm2|nginx|astra\b|webhook|вебхук/i,
 secretword:/секрет|токен|пароль|ключ|token|secret|password|api.?key/i,
 names:/Нурболат|nurbolat|\bnur\b|recode|[А-ЯЁ][а-яё]+(ов|ев|ин|ова|ева|ина|улы|кызы)\b/,
 debt:/TODO|FIXME|DEBT-?\d|D-\d+|DISC-?\d+|R-\d+|уязвим|дыр|обход|временн|костыл|не проверя|без проверки|пока не/i,
};
for (const a of ['users','pls','dev','scl']) {
 const g=JSON.parse(await Bun.file(O+a+'.slim.json').text()); console.log('##########',a);
 const hits:Record<string,Map<string,string[]>>={};
 const walk=(v:any,at:string,id:string)=>{ if(typeof v==='string'||typeof v==='number'){const s=String(v);for(const [n,r] of Object.entries(P)){const m=s.match(r);if(m){const mm=(hits[n]??=new Map());const l=mm.get(at)??[];l.push(id+' ⇒ '+s.slice(Math.max(0,m.index!-50),m.index!+70).replace(/\s+/g,' '));mm.set(at,l)}}}
  else if(Array.isArray(v))v.forEach(x=>walk(x,at+'[]',id)); else if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){walk(k,at+'.{key}',id);walk(x,at+'.'+k,id)}};
 walk(g.app,'app','');walk(g.externals,'externals','');
 for(const n of g.nodes){for(const [k,v] of Object.entries(n))if(!['provider','kind'].includes(k))walk(v,n.kind+'.'+k,n.id)}
 for(const e of g.edges)walk(e.props,'edge '+e.kind+'.props',e.from);
 for(const [n,m] of Object.entries(hits)){console.log('---',n);for(const [at,l] of m){console.log('  ',at,l.length);if(!['hex','b64','token'].includes(n))for(const x of l.slice(0,3))console.log('       ',x.slice(0,220));else console.log('       ',l.map(x=>x.split(' ⇒ ')[0]).slice(0,3))}}
}
