import subprocess,sys
d='packages/web-ui/src/client/'
W,C,R=d+'page-words.ts',d+'page-client.ts',d+'page-regions.ts'
M=[
(C,"(pressed\n            ? this.regions.asked(region, since)\n            : this.regions.pending(region) !== undefined)","this.regions.pending(region) !== undefined",'Р1: по нажатию мешает любой вопрос'),
(C,"? this.regions.asked(region, since)","? false",'Р1: по нажатию вопрос не мешает вовсе'),
(R,"words.kept(this.ticket());","words;",'Р2: kept'),
(W,"w.doubt && w.note !== PAGE_NOTES.earlier","w.doubt && w.note !== undefined",'Р2: covered и earlier'),
(W,"${own ?? doubt.check}","${doubt.check}",'Р3: own'),
(W,"this.list.find((w) => w.doubt?.unsaved)","this.list.find((w) => w.doubt)",'Р3: own только об отправке'),
(W,"      const { offline: _o, ...rest } = w;\n","      const rest = w;\n",'проверка и обрыв: offline'),
(R,"if (visit > since) return true;","",'Р4: visit'),
(R,"press !== undefined && press.at > since && press.instance !== instance","false",'Р4: нажатие'),
(R,"press !== undefined && press.at > since && press.instance !== instance","press !== undefined && press.instance !== instance",'Р4: нажатие после'),
(R,"press !== undefined && press.at > since && press.instance !== instance","press !== undefined && press.at > since",'Р4: другой экземпляр'),
(C,"if (this.overtaken(target, act)) {","if (false) {",'Р4: moved, занята цель'),
(C,"if (target === region || this.overtaken(region, act)) return;","if (target === region) return;",'Р4: moved, занята область действия'),
(C,"if (this.overtaken(region, act)) {\n      this.kept(region, act, note);","if (false) {\n      this.kept(region, act, note);",'Р4: exited, занята область действия'),
(C,"} else if (this.overtaken(PAGE_ROOT_REGION, act)) {","} else if (false) {",'Р4: exited, занят корень'),
(C,"if (!this.overtaken(region, act)) this.clear(region);","this.clear(region);",'Р4: exited, окно открыто заново'),
(C,"      !layered &&\n","",'Р4: назад и слои'),
(C,"this.clear(region, this.arrived(act, note));","this.clear(region);",'Р4: слова закрытого слоя'),
(C,"      { ...act.gesture, done: true },\n      this.arrived(act, note),","      act.gesture,\n      this.arrived(act, note),",'Р4: оставшийся закрывает сомнение'),
(C,"return this.commands(act) ? DONE : undefined;\n  }\n\n  /** Переход","return undefined;\n  }\n\n  /** Переход",'Р4: «выполнено» у оставшегося'),
(C,"    this.regions.settled(region, { ...act.gesture, done: true });\n    await this.openJson(","    await this.openJson(",'Р5: сомнение закрыто до открытия'),
(W,".filter((w) => !(again && same(w) && !newer(w)))",".filter((w) => !(again && same(w)))",'Р6: новое не снимается'),
(W,"newer(w) && (w.doubt?.unsaved || same(w)) ? w","newer(w) && w.doubt?.unsaved ? w",'Р6: новое не earlier'),
(W,"  offline: PAGE_NOTES.done,\n","",'Р7: offline'),
(R,"slot.words = slot.behind ? words.broken(slot.ticket) : words;","slot.words = words;",'Р7: открытие без связи'),
(R,"doubted && !slot.behind && online","doubted && !slot.behind",'Р8: check без связи'),
(R,"        this.unchecked(slot);\n        continue;","        continue;",'Р8: disconnect пустой'),
(R,"      this.unchecked(slot);\n    }\n  }","    }\n  }",'Р8: connect пустой'),
(W,"        !w.passing &&\n        (w.at > at","        (w.at > at",'мимолётное: жест'),
(W,"(w) => !w.passing && (w.at > since","(w) => (w.at > since",'мимолётное: «Проверить»'),
(R,"passing: true, note: PAGE_NOTES.failed","note: PAGE_NOTES.failed",'мимолётное: не открылся'),
(C,"{ at, passing: true, note: PAGE_NOTES.pending }","{ at, note: PAGE_NOTES.pending }",'мимолётное: «позже»'),
(C,"{ note, passing: true }","{ note }",'мимолётное: «недоступно»'),
(C,"} else if ((replaced || unread) && this.commands(act)) {","} else if (replaced || unread) {",'stayed: без команды'),
(C,"said = replaced || this.regions.behind(region) ? DONE : UNREAD;","said = replaced ? DONE : UNREAD;",'stayed: behind'),
]
only=sys.argv[1:]
for f,a,b,n in M:
    if only and not any(o in n for o in only): continue
    s=open(f).read()
    if s.count(a)!=1: print('??',s.count(a),n); continue
    open(f,'w').write(s.replace(a,b))
    try:
        r=subprocess.run(['timeout','60','bun','test','packages/web-ui/src/client'],stdin=subprocess.DEVNULL,capture_output=True,text=True)
        k=[l for l in (r.stderr+r.stdout).split('\n') if l.startswith('(fail)')]
        fz=sum(1 for l in k if 'обещаний слов' in l)
        print('OK  ' if r.returncode else 'LIVE',len(k),'fuzz' if fz else '    ',n,flush=True)
    finally: open(f,'w').write(s)
