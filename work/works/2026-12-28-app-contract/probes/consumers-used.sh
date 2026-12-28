#!/usr/bin/env bash
# bash work/works/2026-12-28-app-contract/probes/consumers-used.sh <каталог с выводом consumers-dump.ts>
# Что сверка сказала бы приложению на его теге о более новом сервисе: по всему договору и только по операциям, которые
# приложение зовёт (страницы docs/state коммита со строкой «← Вызывает/Читает UC»).
set -eo pipefail
json="$1"; here="$(cd "$(dirname "$0")" && pwd)"; tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
one() { # репо, приложение в docs/state, коммит, тег клиента, тег сервиса
  rm -rf "$tmp/s"; mkdir -p "$tmp/s"
  git -C "$1" archive "$3" docs/state | tar -x -C "$tmp/s"
  python3 - "$tmp/s/docs/state/$2" "$json/polis-$4.json" "$json/polis-$5.json" "$tmp" <<'P'
import glob, json, os, sys
state, a, b, tmp = sys.argv[1:]
used = set()
for m in ('polis', 'projects', 'labor', 'history', 'apps'):
    for f in glob.glob(f'{state}/{m}/*.md'):
        t = open(f).read()
        if 'Вид: UC' in t and any(l.startswith('- ← ') for l in t.splitlines()):
            used.add((m, os.path.basename(f)[:-3]))
for src, out in ((a, 'a'), (b, 'b')):
    d = json.load(open(src))
    d = {m: {**x, 'ops': {o: y for o, y in x['ops'].items() if (m, o) in used}} for m, x in d.items()}
    json.dump(d, open(f'{tmp}/{out}.json', 'w'))
print('  зовёт операций:', len(used), 'из', sum(len(x['ops']) for m, x in json.load(open(a)).items() if os.path.isdir(f'{state}/{m}')))
P
  echo "== $(basename "$1") $3: клиент $4, сервис $5"
  echo "  весь договор:  $(python3 "$here/consumers-diff.py" "$json/polis-$4.json" "$json/polis-$5.json" < /dev/null | head -1)"
  echo "  своё:          $(python3 "$here/consumers-diff.py" "$tmp/a.json" "$tmp/b.json" < /dev/null | head -1)"
  python3 "$here/consumers-diff.py" "$tmp/a.json" "$tmp/b.json" --full < /dev/null | { grep ' | ' || true; } | cut -c1-150 | head -40
}
u="$HOME/dev/u7-dev/u7-dev"; s="$HOME/dev/gis-expert/open-school"
one "$u" u7-dev cd8f934 v0.4.0 v0.5.0
one "$u" u7-dev 4632951 v0.5.0 v0.6.0
one "$u" u7-dev 7bf3184 v0.6.0 v0.7.0
one "$u" u7-dev d01db6e v0.7.0 v0.8.0
one "$u" u7-dev d01db6e v0.7.0 v0.9.0
one "$u" u7-dev c254ad7 v0.9.0 v0.10.0
one "$u" u7-dev c254ad7 v0.9.0 v0.12.0
one "$u" u7-dev bb68b74 v0.13.0 v0.15.0
one "$s" open-school v0.35.0 v0.11.0 v0.14.0
one "$s" open-school a033d2774 v0.14.0 v0.15.0
