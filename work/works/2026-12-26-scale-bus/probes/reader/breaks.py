# Поломки ревью сверх сдачи. python3 breaks.py <каталог scratchpad>
import os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
S=sys.argv[1]; R=f'{S}/review-3v'; F='src/app/feed/'
L=F+'publisher-loop.ts'; E=F+'event-stages.ts'; B=F+'bookmark.ts'; T=F+'feed-reader.bus.test.ts'
BR={
 'spy-leak (первый случай с подменой сломан)':[(T,"expect(needed(s.need)).toEqual([['start']]);","expect(needed(s.need)).toEqual([['x']]);")],
 'outlived не запоминает новый запуск':[(L,"    this.notice(now);\n    return !restarted;","    return !restarted;")],
 'запуск страницы не запоминается':[(L,"    this.notice(page.publisher);\n","    this.seenRun ??= page.publisher?.run;\n")],
 'Gone без записи о пропаже':[(L,"        this.missed(error.why);\n","")],
 'cancel после отказа не зовётся на последней':[(E,"        await marks.cancel(name);","        if (delay !== undefined) await marks.cancel(name);")],
 'shift без сброса этапов':[(B,"  shift(cursor: FeedCursor | null, waiting: Waiting): Promise<void> {\n    this.counted.clear();","  shift(cursor: FeedCursor | null, waiting: Waiting): Promise<void> {")],
 'негодный конверт: место не пишется вовсе':[(L,"    if ((page.next?.seq ?? 0) > (this.bookmark.cursor?.seq ?? 0)) {","    if (page.events.length === 0 && (page.next?.seq ?? 0) > (this.bookmark.cursor?.seq ?? 0)) {")],
 'shift при lost':[(L,"await this.bookmark.moveTo(head, waiting);","await this.bookmark.shift(head, waiting);")],
 'новая попытка без сверки: повод теряется':[(L,"    const restarted = now !== undefined && now.run !== this.seenRun;\n    this.notice(now);","    const restarted = now !== undefined && now.run !== this.seenRun;\n    this.seenRun = now?.run;")],
}
TS=['feed-reader.bus.test.ts','publisher-loop.test.ts','feed-reader.test.ts','event-stages.test.ts','feed-reader.bus.processes.test.ts']
def go(i):
    n=list(BR)[i]; d=f'{S}/rb-{i}'
    shutil.rmtree(d,ignore_errors=True)
    subprocess.run(['git','clone','-qs',R,d],check=True,stdin=subprocess.DEVNULL)
    os.symlink(os.readlink(R+'/node_modules'),d+'/node_modules')
    for f,o,w in BR[n]:
        s=open(f'{d}/{f}').read(); assert s.count(o)==1,(n,s.count(o)); open(f'{d}/{f}','w').write(s.replace(o,w))
    r=subprocess.run(['timeout','90','bun','test',*[F+t for t in TS]],cwd=d,capture_output=True,text=True,stdin=subprocess.DEVNULL)
    out=r.stdout+r.stderr
    print(f'== {n}: код {r.returncode}',[l.strip() for l in out.splitlines() if l.endswith((' pass',' fail'))],*sorted({l.split(" [")[0] for l in out.splitlines() if l.startswith("(fail)")}),sep='\n  ',flush=True)
    shutil.rmtree(d)
with ThreadPoolExecutor(2) as x: list(x.map(go,range(len(BR))))
