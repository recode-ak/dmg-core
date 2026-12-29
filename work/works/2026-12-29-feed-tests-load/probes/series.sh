#!/bin/sh
# flock "$HEAVY_RUN_LOCK" sh work/works/2026-12-29-feed-tests-load/probes/series.sh 3
# N прогонов тестов ленты под своей нагрузкой: по два вечных цикла на ядро и один писатель с fsync.
# Нагрузка гаснет с концом серии, но не позже 100 с; код 1 — был красный.
runs=${1:-3}
[ $# -gt 0 ] && shift
[ $# -gt 0 ] || set -- src/app/feed src/app/sqlite/sqlite-feed.test.ts src/app/sqlite/sqlite-repository.kill.test.ts \
  src/cli/main-feed.test.ts src/cli/feed-command.test.ts
dir=$(mktemp -d)
pids=""
stop() { kill $pids 2>/dev/null; rm -rf "$dir"; }
trap stop EXIT INT TERM
for _ in $(seq $(($(nproc) * 2))); do
  timeout 100 sh -c 'while :; do :; done' & pids="$pids $!"
done
timeout 100 sh -c "while :; do dd if=/dev/zero of=$dir/f bs=64k count=20 oflag=dsync 2>/dev/null; done" & pids="$pids $!"
red=0
for n in $(seq "$runs"); do
  bun test --parallel=4 --timeout 60000 "$@" < /dev/null > "$dir/log" 2>&1 || red=1
  echo "прогон $n: $(grep -aE '^ *[0-9]+ (pass|fail)|^Ran' "$dir/log" | tr '\n' ' ') load $(cut -d' ' -f1 /proc/loadavg)"
  grep -aE -B 25 '^\(fail\)' "$dir/log"
done
exit $red
