import subprocess,sys
d='packages/web-ui/src/client/'
W,C,R,D=d+'page-words.ts',d+'page-client.ts',d+'page-regions.ts',d+'page-doubt.ts'
M=[
(W,"        w.at > at ||\n","        w.at >= at ||\n",'жест: > → >='),
(W,"        PageWords.waits(w) ||\n","",'жест снимает непоказанное'),
(W,"(w.doubt !== undefined && !w.doubt.checked)","w.doubt !== undefined",'проверенное не снимается'),
(W,"return [shown ? { ...next, at: now } : next];","return [next];",'показанное не датируется'),
(W,"!(again && key !== undefined && w.doubt?.key === key)","true",'удача не закрывает сомнение'),
(W,"w.doubt?.unsaved && w.at > gesture.at ? w","w.doubt?.unsaved ? w",'unsaved навсегда'),
(W,"w.doubt?.unsaved && w.at > gesture.at ? w","false ? w",'unsaved сразу earlier'),
(W,"const same = word.doubt?.unsaved || !next.doubted;","const same = true;",'второе сомнение своими словами'),
(W,"!(covered && text === PAGE_NOTES.earlier)","true",'covered'),
(W,"(w) => w.doubt === undefined || w.at > since),\n    ).unread","() => true),\n    ).unread",'отказ не закрывает'),
(W,"w.doubt === undefined || w.at > since),\n    ).unread","w.doubt === undefined),\n    ).unread",'отказ закрывает новое'),
(W,"      w.doubt === undefined || w.at > since\n        ? w","      w.doubt === undefined\n        ? w",'checked новое'),
(W,"if (w.doubt === undefined || w.at > since) return w;","if (w.doubt === undefined) return w;",'unchecked новое'),
(C,"this.regions.visit(region) === act.visit","this.regions.instance(region) === act.instance",'исход: экземпляр вместо visit'),
(C,"if (this.regions.visit(region) !== visit) return outcome;","",'выбор: без visit'),
(C,"return same ? this.local(region, name, input, at) : outcome;","return this.local(region, name, input, at);",'выбор: без сверки состояния'),
(C,"return same ? this.local(region, name, input, at) : outcome;","return same ? this.local(region, name, input) : outcome;",'выбор: новое время'),
(C,"          outcome.reason === 'closed' &&\n          this.regions.instance(region) !== act.instance","          false",'действие closed'),
(C,"const shown = replaced || this.regions.behind(region) ? DONE : UNREAD;","const shown = UNREAD;",'DONE'),
(C,"note === undefined && !replaced && !unread","note === undefined && !unread",'replaced'),
(C,"return this.commands(act) ? DONE_UNREAD : undefined;","return undefined;",'done'),
(C,"return this.commands(act) ? DONE_UNREAD : undefined;","return DONE_UNREAD;",'done без команды'),
(C,"if (moved && refusal === undefined) {","if (moved) {",'probe refusal'),
(C,"          restored.close();\n          if (this.regions.instance(region) !== instance) return;\n          if (!wait.over) continue;","          restored.close();\n          if (!wait.over) continue;",'probe выход по экземпляру'),
(C,"pressed ? words.pressed(since) : words;","words;",'heard'),
(C,"pressed ? words.checked(since, this.regions.now()) : words,","words,",'checked'),
(C,"pressed ? words.checked(since, this.regions.now()) : words,","words.checked(since, this.regions.now()),",'checked без нажатия'),
(C,"((own === undefined && busy.length > 0) || moved)","(busy.length > 0 || moved)",'reread own'),
(C,"((own === undefined && busy.length > 0) || moved)","(own === undefined && (busy.length > 0 || moved))",'конфликт без moved'),
(C,"late ? words.say({ at: 0, note: PAGE_NOTES.pending }) : words","words",'pending'),
(C,"busy.some((act) => !own?.includes(act))","busy.length > 0",'pending о своём'),
(C,"{ note: PageClient.note(reason) }, true)","{ note: PageClient.note(reason) })",'passing'),
(C,"{ ...act.gesture, done },","act.gesture,",'executed закрывает'),
(C,"const gesture = { ...act.gesture, done: true };","const gesture = act.gesture;",'stayed закрывает'),
(C,"this.regions.settled(region, { ...act.gesture, done: true });","this.regions.settled(region, act.gesture);",'moved закрывает'),
(C,"!this.regions.doubted(region) || this.regions.refreshing(region)","!this.regions.doubted(region)",'check refreshing'),
(R,"return refresh !== undefined || resync !== undefined;","return resync !== undefined;",'refreshing без refresh'),
(R,"slot.words = slot.behind ? words.broken(now) : words;","slot.words = words;",'speak без broken'),
(R,"if (view?.status === 'refused' && !slot.behind) this.heard(slot);","if (view?.status === 'refused') this.heard(slot);",'changed behind'),
(R,"if (view?.status === 'refused' && !slot.behind) this.heard(slot);","",'changed'),
(R,"this.heard(slot, ticket);","this.heard(slot);",'replace since'),
(D,"{ offline: PAGE_NOTES.interrupted }","{}",'interrupted offline'),
(D,"        offline: PAGE_NOTES.unconfirmedOffline,\n","",'input offline'),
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
        print('OK  ' if r.returncode else 'LIVE',len(k),n)
    finally: open(f,'w').write(s)
