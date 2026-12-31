const h=await Bun.file('/tmp/claude-1000/s/897866899956/scratchpad/security/evil.html').text();
console.log([...new Set(h.match(/LEAK-[\w-]+/g))]);
const tags:string[]=[]; await new HTMLRewriter().on('*',{element(e){if(['script','img','b','title'].includes(e.tagName))tags.push(e.tagName+' '+(e.getAttribute('type')??'')+(e.getAttribute('id')??''))}}).transform(new Response(h)).text(); console.log(tags);
const d=h.match(/id="graph">(.*?)<\/script>/s)![1]; console.log('json ok',!!JSON.parse(d),'raw < in data',d.includes('<'));
