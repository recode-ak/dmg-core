// bun work/works/2026-12-31-sqlite-reads/probes/erase.ts [секунд=50] — D-191
// голый bun:sqlite: случайные вставки/правки/стирания, поиск прежнего текста; затем VACUUM другим соединением.
// Прогон кончается первым обрывком: `found` — прогоны с обрывком, `checks` — проверки всех прогонов.
import { Database } from 'bun:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'erase-'));
const limit = Number(process.argv[2] ?? 50) * 1000;
let checks=0,found=0,left=0; const t0=performance.now();
let seed=7; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648};
for(let run=0;performance.now()-t0<limit;run++){
  const f=join(dir,'erase.db'); rmSync(f,{force:true});
  const db=new Database(f); db.run('PRAGMA secure_delete=ON'); db.run('PRAGMA synchronous=OFF'); db.run('CREATE TABLE d(uuid TEXT PRIMARY KEY, version INTEGER, state TEXT)');
  const live=new Map<string,string>(); let n=0;
  const word=()=>{const tag=`W${run}x${n++}_`;return tag.repeat(Math.ceil((30+rnd()*1500)/tag.length))};
  for(let k=0;k<150;k++){
    const keys=[...live.keys()]; const r=rnd(); let old:string|undefined;
    if(keys.length<5||r<0.4){const id=crypto.randomUUID();const w=word();db.query('INSERT INTO d VALUES(?,?,?)').run(id,0,w);live.set(id,w)}
    else{const id=keys[Math.floor(rnd()*keys.length)]!;old=live.get(id);
      if(r<0.75){const w=word();db.query('UPDATE d SET state=? WHERE uuid=?').run(w,id);live.set(id,w)}else{db.query('DELETE FROM d WHERE uuid=?').run(id);live.delete(id)}}
    if(old){checks++;const tag=old.slice(0,old.indexOf('_')+1);
      if(readFileSync(f).includes(tag)){found++;db.close();const v=new Database(f);v.run('VACUUM');v.close();if(readFileSync(f).includes(tag))left++;break}}
  }
  try{db.close()}catch{}
}
rmSync(dir,{recursive:true,force:true});
console.log({checks,found,leftAfterVacuum:left});
