const f='server.json';let t=await Bun.file(f).text();const r=(a:string,b:string)=>{if(!t.includes(a))throw a;t=t.replace(a,b)};
r('{ "domain": "polis.example", "paths": ["/intake"] }','{ "domain": "polis.u7-hub.kz", "paths": ["/session-parts", "/projects", "/traps/", "/deeds/"] }');
r('[4511]','[8443]');r('/school-webhook','/tg-webhook');r('[4512]','[3101]');r('[4513]','[4518]');r('[4514]','[4517]');
await Bun.write(f,t);
