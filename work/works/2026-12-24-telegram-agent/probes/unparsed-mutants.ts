// bun work/works/2026-12-24-telegram-agent/probes/unparsed-mutants.ts < /dev/null — какие мутанты Ф2б не разбираются (из корня репо)
import { changedLines, mutantsOf, parses } from '../../../../src/cli/mutate/mutants.ts';
const sh=(...a:string[])=>Bun.spawnSync(['git',...a],{stdin:'ignore'}).stdout.toString();
for (const [b,h] of [['faa0707','c5d95f5'],['c5d95f5','073b8ed']]) {
  let tot=0,bad=0;
  for (const f of sh('diff','--name-only','--diff-filter=AM',b!,h!,'--','src').split('\n').filter(x=>/\.ts$/.test(x)&&!/test|\.types\.|kit/.test(x))) {
    const text=sh('show',`${h}:${f}`); const lines=text.split('\n');
    if(!parses(f,text)) continue;
    for (const n of changedLines(sh('diff','-U0',b!,h!,'--',f))) for (const m of mutantsOf(lines[n-1]??'')) {
      tot++; const c=[...lines]; c[n-1]=m.text;
      if(!parses(f,c.join('\n'))){bad++;console.log(b,f+':'+n,m.change,'|',(lines[n-1]??'').trim().slice(0,110));}
    }
  }
  console.log(b,h,'мутантов',tot,'не разобрано',bad);
}
