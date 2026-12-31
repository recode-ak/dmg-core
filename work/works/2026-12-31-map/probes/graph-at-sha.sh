#!/bin/bash
# at-sha.sh <имя> <репо> <sha>
S=/tmp/claude-1000/s/897866899956/scratchpad; mkdir -p $S/sha $S/graphs-sha; t0=$(date +%s)
[ -d $S/sha/$1 ] || git clone -q --shared --no-checkout "$2" $S/sha/$1
cd $S/sha/$1 && git checkout -q --detach $3 || exit 1
bun install --frozen-lockfile --ignore-scripts </dev/null >$S/sha/$1.install.log 2>&1; ic=$?; t1=$(date +%s)
bunx --no-install dmg-core graph --out $S/graphs-sha/$1.json </dev/null >$S/sha/$1.graph.log 2>&1; gc=$?; t2=$(date +%s)
echo "$1 $3 install=$ic $((t1-t0))s graph=$gc $((t2-t1))s | $(tail -1 $S/sha/$1.graph.log | cut -c1-200)"
[ $ic = 0 ] || tail -4 $S/sha/$1.install.log
