#!/usr/bin/env bash
# bash work/works/2026-12-28-app-contract/probes/consumers-links.sh <каталог с тегами: polis/v*, open-users/v*> <репо polis с node_modules>
# Каждому распакованному тегу — node_modules из ссылок: чужие пакеты из репо, свои @polis/* — из самого тега.
set -eo pipefail
tags="$1"; repo="$2"
for t in "$tags"/polis/v* "$tags"/open-users/v*; do
  rm -rf "$t/node_modules"; mkdir -p "$t/node_modules/@polis"
  for p in dmg-core dmg-ui valibot open-users @valibot; do ln -s "$(readlink -f "$repo/node_modules/$p")" "$t/node_modules/$p"; done
  for p in platform/kernel:kernel platform/domain:domain platform/tasks-ui:tasks-ui backend/app:be-app backend/polis:be-polis backend/projects:be-projects backend/artifacts:be-artifacts backend/labor:be-labor backend/history:be-history backend/apps:be-apps; do
    if [ -d "$t/${p%%:*}" ]; then ln -s "$t/${p%%:*}" "$t/node_modules/@polis/${p##*:}"; fi
  done
done
