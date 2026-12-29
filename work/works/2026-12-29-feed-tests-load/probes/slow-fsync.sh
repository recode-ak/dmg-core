#!/bin/sh
# sh work/works/2026-12-29-feed-tests-load/probes/slow-fsync.sh 80 src/app/sqlite/sqlite-repository.kill.test.ts [-t имя]
# Диск занят по-настоящему: каждый fsync у теста и всех его процессов дольше на N мс (strace).
ms=$1; shift
exec strace -f -qq -o /dev/null -e trace=fsync,fdatasync \
  -e inject=fsync,fdatasync:delay_enter="${ms}000" \
  bun test --timeout 60000 "$@" < /dev/null
